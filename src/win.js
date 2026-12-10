import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// The Windows side of mac.js. The registry starts StillHere.exe at login and opens stillhere:// links with it, no admin needed.
const RUN_KEY ='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const PROTOCOL_KEY = 'HKCU\\Software\\Classes\\stillhere';
const AUTOSTART_NAME = 'stillhere';
export const program = (dir) => join(dir, 'StillHere.exe');

const env = (dir) => (dir ? { ...process.env, STILLHERE_DIR: dir } : process.env);
const run = (file, args, dir) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: env(dir) });
function attempt(file, args, dir) {
  try {
    return run(file, args, dir);
  } catch {
    return null;
  }
}
const reg = (...args) => run('reg.exe', args);

const escape = (char) => (char.charCodeAt(0) > 127 ? '[^"\\\\]{1,2}' : char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

function pointsAt(dir, key, ...value) {
  let text;
  try {
    text = execFileSync('reg.exe', ['query', key, ...value], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).toString('latin1');
  } catch {
    return false;
  }
  return new RegExp([...`"${program(dir)}"`].map(escape).join(''), 'i').test(text);
}

/** The program knows: it runs once per data folder. */
export const appRunning = (dir) => existsSync(program(dir)) && attempt(program(dir), ['running'], dir)?.trim() === 'yes';

export async function stopApp(dir) {
  if (existsSync(program(dir))) attempt(program(dir), ['quit'], dir);
  for (let i = 0; i < 25 && appRunning(dir); i++) await sleep(200);
  if (pointsAt(dir, RUN_KEY, '/v', AUTOSTART_NAME)) attempt('reg.exe', ['delete', RUN_KEY, '/v', AUTOSTART_NAME, '/f']);
  if (pointsAt(dir, `${PROTOCOL_KEY}\\shell\\open\\command`, '/ve')) attempt('reg.exe', ['delete', PROTOCOL_KEY, '/f']);
}

/** Starts the app now and at every login. Unlike launchd, Windows does not bring it back after a crash: running stillhere does. */
export async function startApp(dir) {
  const exe = program(dir);
  reg('add', PROTOCOL_KEY, '/ve', '/d', 'URL:stillhere', '/f');
  reg('add', PROTOCOL_KEY, '/v', 'URL Protocol', '/d', '', '/f');
  reg('add', `${PROTOCOL_KEY}\\shell\\open\\command`, '/ve', '/d', `"${exe}" open "%1"`, '/f');
  reg('add', RUN_KEY, '/v', AUTOSTART_NAME, '/d', `"${exe}"`, '/f');
  spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: true, env: env(dir) }).on('error', () => {}).unref();
  for (let i = 0; i < 25 && !appRunning(dir); i++) await sleep(200);
}
