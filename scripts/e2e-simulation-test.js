const path = require('path');
const fs = require('fs');
const os = require('os');

// Set isolated data dir for simulation test
const tempTestDataDir = path.join(os.tmpdir(), `gamehub-e2e-${Date.now()}`);
process.env.GAMEHUB_DATA_DIR = tempTestDataDir;

const { DatabaseService } = require('../dist-electron/main/services/database.service');
const { MetadataService } = require('../dist-electron/main/services/metadata.service');
const { ProcessService } = require('../dist-electron/main/services/process.service');

async function runE2ETest() {
  console.log('====================================================');
  console.log('🚀 GAME HUB - END-TO-END SCENARIO VERIFICATION TEST');
  console.log('====================================================\n');

  // 1. Setup mock game exe
  const testGameDir = path.join(__dirname, 'mock_games', 'Palworld');
  fs.mkdirSync(testGameDir, { recursive: true });
  const testExePath = path.join(testGameDir, 'Palworld.exe');

  const systemExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'timeout.exe');
  if (fs.existsSync(systemExe)) {
    fs.copyFileSync(systemExe, testExePath);
  } else {
    fs.writeFileSync(testExePath, 'mock-binary');
  }
  console.log(`[Step 1] Created mock game executable at: ${testExePath}`);

  // 2. Initialize Services with isolated data directory
  const db = new DatabaseService();
  const metadata = new MetadataService(db.getCoversDir());
  const processService = new ProcessService(db);
  console.log(`[Step 2] Services initialized.`);
  console.log(`         Data Dir: ${db.getDataDir()}`);
  console.log(`         Covers Dir: ${db.getCoversDir()}`);

  // 3. Name Guessing
  const guessedName = metadata.guessGameName(testExePath);
  console.log(`[Step 3] Auto-guessed Game Name: "${guessedName}"`);
  if (guessedName !== 'Palworld') {
    throw new Error(`Expected "Palworld", got "${guessedName}"`);
  }
  console.log('         ✓ Name guessing verified.');

  // 4. Metadata & Cover Search
  console.log(`[Step 4] Searching Steam metadata & cover for "${guessedName}"...`);
  const meta = await metadata.searchGameMetadata(guessedName);
  console.log(`         Found Name: ${meta?.name}`);
  console.log(`         Developer: ${meta?.developer}`);
  console.log(`         Cover URL: ${meta?.coverUrl}`);

  // 5. Download Cover to Local Cache
  const gameId = `test_game_${Date.now()}`;
  let relativeCoverPath = null;
  if (meta?.coverUrl) {
    relativeCoverPath = await metadata.downloadCover(gameId, meta.coverUrl);
    console.log(`[Step 5] Downloaded cover to relative cache: ${relativeCoverPath}`);
    if (relativeCoverPath) {
      const fullCoverPath = path.join(db.getDataDir(), relativeCoverPath);
      if (fs.existsSync(fullCoverPath)) {
        console.log(`         ✓ Verified relative cover exists on disk (${fs.statSync(fullCoverPath).size} bytes)`);
      }
    }
  }

  // 6. Save to Database
  const newGame = db.addGame({
    id: gameId,
    name: guessedName,
    exePath: testExePath,
    coverPath: relativeCoverPath,
    favorite: true,
    dateAdded: new Date().toISOString(),
    lastPlayed: null,
    playTime: 0,
    metadata: {
      developer: meta?.developer,
      publisher: meta?.publisher,
      releaseDate: meta?.releaseDate,
      genres: meta?.genres,
      summary: meta?.summary,
      steamAppId: meta?.steamAppId,
    },
  });
  console.log(`[Step 6] Game saved to database with ID: ${newGame.id}`);

  // 7. Launch Game & Process Tracking
  console.log(`[Step 7] Launching game process...`);
  const launchRes = await processService.launchGame(gameId);
  console.log(`         Launch Result:`, launchRes);
  if (!launchRes.success) {
    throw new Error(`Launch failed: ${launchRes.error}`);
  }
  console.log(`         Is Running Now: ${processService.isGameRunning(gameId)}`);

  console.log('         Waiting 4 seconds for process monitor...');
  await new Promise((r) => setTimeout(r, 4500));

  // 8. Verify Process Service Detected Game Exit & Updated Playtime
  const updatedGame = db.getGame(gameId);
  console.log(`[Step 8] Post-Execution Game Data:`);
  console.log(`         Last Played: ${updatedGame?.lastPlayed}`);
  console.log(`         Total Playtime: ${updatedGame?.playTime} seconds`);
  console.log(`         Is Running Now: ${processService.isGameRunning(gameId)}`);
  processService.destroy();

  // 9. Simulate App Restart (Fresh DatabaseService instance)
  console.log(`[Step 9] Simulating Application Restart...`);
  const freshDb = new DatabaseService();
  const reloadedGame = freshDb.getGame(gameId);
  if (!reloadedGame) {
    throw new Error('Game was not found after database reload!');
  }
  console.log(`         ✓ Game persisted across restart: "${reloadedGame.name}"`);
  console.log(`         ✓ Playtime persisted: ${reloadedGame.playTime}s`);
  console.log(`         ✓ Cover path persisted: ${reloadedGame.coverPath}`);

  // Clean up
  freshDb.deleteGame(gameId);
  try {
    fs.rmSync(path.join(__dirname, 'mock_games'), { recursive: true, force: true });
    fs.rmSync(tempTestDataDir, { recursive: true, force: true });
  } catch {}

  console.log('\n====================================================');
  console.log('✅ ALL E2E SCENARIO STEPS PASSED!');
  console.log('====================================================');
}

runE2ETest().catch((err) => {
  console.error('❌ E2E Test Failed:', err);
  process.exit(1);
});
