import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

/**
 * Common trackers and their default idle limit in seconds, from each maker's help pages (December 2026). Companies can
 * change most of these, so the limit is only a suggestion. `app` is the name in /Applications, where it is known.
 */
export const TRACKERS = [
  { name: 'ActivTrak', limit: 120 },
  { name: 'Clockify', limit: 1200, app: 'Clockify Desktop.app' },
  { name: 'DeskTime', app: 'DeskTime.app' },
  { name: 'Harvest', limit: 600, app: 'Harvest.app' },
  { name: 'Hubstaff', limit: 300, app: 'Hubstaff.app' },
  { name: 'Insightful', limit: 120 },
  { name: 'Teramind', limit: 600 },
  { name: 'Time Doctor', limit: 180 },
  { name: 'TimeCamp', limit: 300, app: 'TimeCamp.app' },
];

const APPS = '/Applications';
const LAUNCH_DIRS = ['/Library/LaunchAgents', '/Library/LaunchDaemons', join(homedir(), 'Library/LaunchAgents')];

/** Apps that start by themselves at login. Trackers do, so one that is not in the list above usually shows up here. */
function autostartApps(launchDirs, appsDir) {
  const found = new Set();
  for (const dir of launchDirs.filter(existsSync)) {
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.plist'))) {
      let text;
      try {
        text = execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', join(dir, file)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      } catch {
        continue;   // unreadable or broken: not ours to fix
      }
      for (const [, path] of text.matchAll(/<string>([^<]*?\.app)\//g)) {
        const app = path.replaceAll('&amp;', '&');
        if (app.startsWith(`${appsDir}/`) && existsSync(app)) found.add(app);
      }
    }
  }
  return [...found].sort();
}

/** Trackers on this Mac: the known ones first, then other apps that start at login. */
export function findTrackers({ appsDir = APPS, launchDirs = LAUNCH_DIRS } = {}) {
  const known = TRACKERS.filter((t) => t.app && existsSync(join(appsDir, t.app))).map((t) => ({ ...t, app: join(appsDir, t.app), known: true }));
  const others = autostartApps(launchDirs, appsDir)
    .filter((app) => !known.some((t) => t.app === app))
    .map((app) => ({ name: basename(app, '.app'), app, known: false }));
  return [...known, ...others];
}

/** `Hubstaff`, `My Tracker` or `/Applications/My Tracker.app` → a tracker. Throws if there is no such app or known name. */
export function parseTracker(text, { appsDir = APPS } = {}) {
  const wanted = text.trim().replace(/\/+$/, '');
  const known = TRACKERS.find((t) => t.name.toLowerCase() === wanted.toLowerCase());
  const file = known ? known.app : wanted.endsWith('.app') ? wanted : `${wanted}.app`;
  const path = file && (file.startsWith('/') ? file : join(appsDir, file));
  const app = wanted && path && existsSync(path) ? realpathSync(path) : undefined;
  if (!known && !app) throw new Error(`No app called "${wanted}" in ${appsDir}. Type its name as it is shown there.`);
  return { name: known?.name ?? basename(app, '.app'), limit: known?.limit, app };
}
