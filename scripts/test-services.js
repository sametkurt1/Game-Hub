const path = require('path');
const fs = require('fs');
const { MetadataService } = require('../dist-electron/main/services/metadata.service');

async function runTests() {
  console.log('=== TEST 1: GAME NAME GUESSING ===');
  const metadataService = new MetadataService(path.join(__dirname, 'temp_covers'));

  const testPaths = [
    'D:\\Games\\Palworld\\Palworld.exe',
    'C:\\Games\\Forza6\\Forza6.exe',
    'D:\\Games\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe',
    'E:\\Games\\Elden Ring\\Game\\eldenring.exe',
    'D:\\Games\\The_Witcher_3_Wild_Hunt\\bin\\x64\\game.exe',
    'C:\\Games\\Grand_Theft_Auto_V\\GTA5_Launcher.exe',
    'C:\\Games\\Hades2\\Hades2_x64.exe'
  ];

  for (const p of testPaths) {
    const guessed = metadataService.guessGameName(p);
    console.log(`Path: ${p}\n  -> Guessed Name: "${guessed}"`);
  }

  console.log('\n=== TEST 2: STEAM STOREFRONT METADATA & COVER SEARCH ===');
  const gamesToSearch = ['Palworld', 'Cyberpunk 2077', 'Elden Ring'];

  for (const title of gamesToSearch) {
    console.log(`Searching for "${title}"...`);
    const result = await metadataService.searchGameMetadata(title);
    if (result) {
      console.log(`  ✓ Found: "${result.name}"`);
      console.log(`    Cover URL: ${result.coverUrl}`);
      console.log(`    Developer: ${result.developer || 'N/A'}`);
      console.log(`    Release Date: ${result.releaseDate || 'N/A'}`);
      console.log(`    Genres: ${result.genres ? result.genres.join(', ') : 'N/A'}`);
    } else {
      console.log(`  ✗ No result found for "${title}"`);
    }
  }

  console.log('\nAll service logic tests completed successfully.');
}

runTests().catch(console.error);
