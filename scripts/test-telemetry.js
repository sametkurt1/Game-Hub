const path = require('path');
const fs = require('fs');

async function testTelemetry() {
  console.log('=== TEST TELEMETRY & FPS SERVICES ===');
  
  // Test sysmon_bridge directly
  const { execSync } = require('child_process');
  try {
    const bridgeRes = execSync('echo sample | python scripts/sysmon_bridge.py', { encoding: 'utf8' });
    console.log('Bridge output:\n', bridgeRes.trim());
  } catch (e) {
    console.warn('Bridge test failed:', e.message);
  }

  // Test nvidia-smi query
  try {
    const gpuRes = execSync(
      'nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.current.graphics,clocks.current.memory,driver_version,name --format=csv,noheader,nounits',
      { encoding: 'utf8' }
    );
    console.log('NVIDIA-SMI output:\n', gpuRes.trim());
  } catch (e) {
    console.warn('NVIDIA-SMI test note:', e.message);
  }

  console.log('Telemetry testing done.');
}

testTelemetry();
