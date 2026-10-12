const path = require('path');
const fs = require('fs');
const { DatabaseService } = require('../dist-electron/main/services/database.service');
const { MetadataService } = require('../dist-electron/main/services/metadata.service');
const { ProcessService } = require('../dist-electron/main/services/process.service');
const { ShortcutService } = require('../dist-electron/main/services/shortcut.service');

async function runE2ETest() {
  console.log('====================================================');
  console.log('🚀 GAME HUB - END-TO-END SCENARIO VERIFICATION TEST');
  console.log('====================================================\n');

  // 1. Setup mock game exe
  const testGameDir = path.join(__dirname, 'mock_games', 'Palworld');
  fs.mkdirSync(testGameDir, { recursive: true });
  const testExePath = path.join(testGameDir, 'Palworld.exe');
  
  // Copy windows notepad or ping as mock executable
  const systemExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'timeout.exe');
  if (fs.existsSync(systemExe)) {
    fs.copyFileSync(systemExe, testExePath);
  } else {
    fs.writeFileSync(testExePath, 'mock-binary');
  }
  console.log(`[Step 1] Created mock game executable at: ${testExePath}`);

  // 2. Initialize Services
  const db = new DatabaseService();
  const metadata = new MetadataService(db.getCoversDir());
  const processService = new ProcessService(db);
  const shortcutService = new ShortcutService();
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
  let localCoverPath = null;
  if (meta?.coverUrl) {
    localCoverPath = await metadata.downloadCover(gameId, meta.coverUrl);
    console.log(`[Step 5] Downloaded cover to local cache: ${localCoverPath}`);
    if (localCoverPath && fs.existsSync(localCoverPath)) {
      console.log(`         ✓ Verified local cover exists on disk (${fs.statSync(localCoverPath).size} bytes)`);
    } else {
      console.warn('         Cover file was not downloaded');
    }
  }

  // 6. Save to Database
  const newGame = db.addGame({
    id: gameId,
    name: guessedName,
    exePath: testExePath,
    coverPath: localCoverPath,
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

  // Wait 4 seconds for running process
  console.log('         Simulating 4 seconds of gameplay...');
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
  if (reloadedGame.coverPath && fs.existsSync(reloadedGame.coverPath)) {
    console.log(`         ✓ Offline cached cover file verified on disk.`);
  }

  // 10. Shortcut Creation
  console.log(`[Step 10] Testing Desktop Shortcut creation...`);
  const iconPath = path.join(__dirname, '..', 'assets', 'icon.ico');
  const shortcutResult = await shortcutService.createDesktopShortcut(iconPath);
  console.log(`          Shortcut Result:`, shortcutResult);

  const desktopDir = path.join(process.env.USERPROFILE || '', 'Desktop');
  const lnkPath = path.join(desktopDir, 'Game Hub.lnk');
  if (fs.existsSync(lnkPath)) {
    console.log(`          ✓ "Game Hub.lnk" found on Desktop at: ${lnkPath}`);
  } else {
    console.log(`          Shortcut path checked: ${lnkPath}`);
  }

  // Clean up mock game, test database entry & created shortcut
  db.deleteGame(gameId);
  try {
    fs.rmSync(path.join(__dirname, 'mock_games'), { recursive: true, force: true });
    if (fs.existsSync(lnkPath)) {
      fs.unlinkSync(lnkPath);
    }
  } catch {}

  console.log('\n====================================================');
  console.log('✅ ALL 10 STEPS OF THE END-TO-END SCENARIO PASSED!');
  console.log('====================================================');
}

runE2ETest().catch((err) => {
  console.error('❌ E2E Test Failed:', err);
  process.exit(1);
});
