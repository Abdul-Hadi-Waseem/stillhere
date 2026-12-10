import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { APP_NAME, LAUNCH_LABEL } from './constants.js';

const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const job = () => `gui/${process.getuid()}/${LAUNCH_LABEL}`;
const plistFile = join(homedir(), 'Library/LaunchAgents', `${LAUNCH_LABEL}.plist`);
const xml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
export const program = (dir) => join(dir, APP_NAME, 'Contents/MacOS/StillHere');

const run = (file, ...args) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
function attempt(file, ...args) {
  try {
    return run(file, ...args);
  } catch {
    return null;
  }
}

/** The running background app. It can also have been started by a click on a stillhere:// link, which launchd does not know. */
function appPids(dir) {
  const lines = run('/bin/ps', '-xww', '-o', 'pid=,args=').split('\n').map((line) => /^\s*(\d+) (.*)$/.exec(line));
  return lines.filter((match) => match?.[2].trimEnd() === program(dir)).map((match) => Number(match[1]));
}
export const appRunning = (dir) => appPids(dir).length > 0;

export async function stopApp(dir) {
  attempt('/bin/launchctl', 'bootout', job());
  for (let i = 0; i < 25 && attempt('/bin/launchctl', 'print', job()) !== null; i++) await sleep(200);   // bootout returns before the job is gone
  rmSync(plistFile, { force: true });
  for (const pid of appPids(dir)) {
    try {
      process.kill(pid);
    } catch {
      // it has just stopped by itself
    }
  }
  for (let i = 0; i < 25 && appRunning(dir); i++) await sleep(200);
  if (existsSync(join(dir, APP_NAME))) attempt(LSREGISTER, '-u', join(dir, APP_NAME));
}

/** Starts the app now and at every login. After "Quit until next login" it stays away; after a crash it comes back. */
export async function startApp(dir) {
  run(LSREGISTER, '-f', join(dir, APP_NAME));   // so macOS opens it for stillhere:// links
  mkdirSync(dirname(plistFile), { recursive: true });
  writeFileSync(plistFile, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LAUNCH_LABEL}</string>
  <key>ProgramArguments</key><array><string>${xml(program(dir))}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
`);
  run('/bin/launchctl', 'bootstrap', `gui/${process.getuid()}`, plistFile);
  for (let i = 0; i < 25 && !appRunning(dir); i++) await sleep(200);
}
