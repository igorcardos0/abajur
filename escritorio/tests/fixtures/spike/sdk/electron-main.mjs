// (f2) Minimal Electron main: forks the f1 probe in a utilityProcess with an explicit env allowlist.
// Run: <electron.exe> electron-main.mjs   (no ELECTRON_RUN_AS_NODE)
import { app, utilityProcess } from 'electron';
import { join } from 'node:path';
import { SPIKE_DIR, baseEnv } from './lib.mjs';

app.whenReady().then(() => {
  console.log(`[main] electron=${process.versions.electron} node=${process.versions.node}`);
  const child = utilityProcess.fork(
    join(SPIKE_DIR, 'f1-login.mjs'),
    ['--tag', 'f2-electron-utility'],
    {
      env: baseEnv(),
      stdio: 'pipe',
      serviceName: 'spike-sdk-host',
    },
  );
  child.stdout?.on('data', (d) => process.stdout.write(`[utility] ${d}`));
  child.stderr?.on('data', (d) => process.stdout.write(`[utility:stderr] ${d}`));
  child.on('exit', (code) => {
    console.log(`[main] utilityProcess exit code=${code}`);
    app.quit();
  });
});
