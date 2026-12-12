// launch-hidden.js
// Launches cue detached from the calling terminal with no console window and
// without ELECTRON_RUN_AS_NODE, so the terminal can close immediately and never
// appears during screen recordings.

const { spawn } = require('child_process');
const path = require('path');

const electronBinary = require('electron');
const projectRoot = path.join(__dirname, '..');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBinary, [projectRoot], {
  cwd: projectRoot,
  env,
  detached: true,
  stdio: 'ignore',
  windowsHide: true
});

child.unref();
