import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addStatusLine, removeStatusLine, statusLineState } from './claude.js';
import { VERSION, usesStatusLine } from './constants.js';
import thisComputer from './system.js';

const SOURCE = fileURLToPath(new URL(process.platform === 'win32' ? '../files-win/' : '../files/', import.meta.url));

/** The saved answers, or null if it was never set up. StillHere.app reads the same file, and changes it from its menu. */
export function readConfig(dir) {
  const file = join(dir, 'config.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

/** `system` is replaced in tests, so they never touch the real app. */
export async function install({ tracker, limit, sound, use }, { dir, settingsFile, system = thisComputer }) {
  if (usesStatusLine(use)) statusLineState(settingsFile, dir);   // stops here, before any change, if the settings are broken
  await system.stopApp(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(SOURCE)) {
    rmSync(join(dir, name), { recursive: true, force: true, maxRetries: 5 });
    cpSync(join(SOURCE, name), join(dir, name), { recursive: true });
  }
  const config = { limit, sound, tracker: tracker ? { name: tracker.name, app: tracker.app } : undefined, use, version: VERSION };
  writeFileSync(join(dir, 'config.json'), JSON.stringify(config), { mode: 0o600 });
  await system.startApp(dir);
  if (usesStatusLine(use)) addStatusLine(settingsFile, dir);
  else removeStatusLine(dir);
}

export async function uninstall({ dir, system = thisComputer }) {
  const restored = removeStatusLine(dir);   // first: if the settings are broken, nothing has been removed yet
  await system.stopApp(dir);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  return restored;
}
