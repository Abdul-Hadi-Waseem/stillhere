import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A made-up home folder with a space and a quote in its name, which paths on real Macs can have. */
export function fakeHome() {
  const home = join(realpathSync(mkdtempSync(join(tmpdir(), 'stillhere-'))), "Sam O'Test");
  mkdirSync(join(home, '.claude'), { recursive: true });
  return { home, dir: join(home, '.stillhere'), settingsFile: join(home, '.claude/settings.json') };
}

/** Stands in for src/mac.js, so tests never start the real app. */
export function fakeSystem() {
  const calls = [];
  return { calls, startApp: async () => void calls.push('start'), stopApp: async () => void calls.push('stop') };
}

export const onWindows = process.platform === 'win32';

/** An /Applications folder with made-up apps, and a login item for each name in `autostart`. */
export function fakeApps(home, apps, autostart = []) {
  const appsDir = join(home, 'Applications');
  const launchDir = join(home, 'LaunchAgents');
  apps.forEach((name) => mkdirSync(join(appsDir, `${name}.app/Contents/MacOS`), { recursive: true }));
  mkdirSync(launchDir, { recursive: true });
  autostart.forEach((name) => writeFileSync(join(launchDir, `${name}.plist`), `<?xml version="1.0"?><plist version="1.0"><dict>
    <key>ProgramArguments</key><array><string>${appsDir}/${name.replace('&', '&amp;')}.app/Contents/MacOS/x</string></array></dict></plist>`));
  return { appsDir, launchDirs: [launchDir, join(home, 'not-there')] };
}

export const ANSWERS = { tracker: null, limit: 180, sound: 'off', use: 'terminal' };

export function fakePrograms(home, folders, autostart = []) {
  const roots = [join(home, 'Program Files'), join(home, 'Programs')];
  const localDir = join(home, 'Local');
  folders.forEach((name) => mkdirSync(join(roots[0], name), { recursive: true }));
  const runEntries = autostart.map((name) => `"${join(roots[0], name, 'bin', 'start.exe')}" --hidden`);
  return { roots, localDir, runEntries, taskEntries: [] };
}
