import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * Common trackers and their default idle limit in seconds, from each maker's help pages (December 2026). Companies can
 * change most of these, so the limit is only a suggestion. `app` is the name in /Applications, where it is known.
 */
export const TRACKERS = [
  { name: 'ActivTrak', limit: 120 },
  { name: 'Clockify', limit: 1200, app: 'Clockify Desktop.app', win: 'Clockify' },
  { name: 'DeskTime', app: 'DeskTime.app' },
  { name: 'Harvest', limit: 600, app: 'Harvest.app' },
  { name: 'Hubstaff', limit: 300, app: 'Hubstaff.app', win: 'Hubstaff' },
  { name: 'Insightful', limit: 120 },
  { name: 'Teramind', limit: 600 },
  { name: 'Time Doctor', limit: 180 },
  { name: 'TimeCamp', limit: 300, app: 'TimeCamp.app', win: 'TimeCamp' },
];

const APPS = '/Applications';
const LAUNCH_DIRS = ['/Library/LaunchAgents', '/Library/LaunchDaemons', join(homedir(), 'Library/LaunchAgents')];

const onWindows = process.platform === 'win32';
const LOCAL = process.env.LOCALAPPDATA || join(homedir(), 'AppData/Local');
const ROOTS = [...new Set([process.env.ProgramFiles, process.env['ProgramFiles(x86)'], join(LOCAL, 'Programs')].filter(Boolean))];
const RUN_KEYS = ['HKCU\\Software', 'HKLM\\Software', 'HKLM\\Software\\WOW6432Node'].map((key) => `${key}\\Microsoft\\Windows\\CurrentVersion\\Run`);
const NOT_TRACKERS = /^(?:(?:Microsoft|Windows)\b.*|WindowsApps|Common Files|Google|OneDrive|Teams|Edge|\.stillhere)$/i;
const NOT_APPS_IN_LOCAL = /^(?:Temp|Packages|Programs)$/i;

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
export function findTrackers({ appsDir = APPS, launchDirs = LAUNCH_DIRS, ...where } = {}) {
  if (onWindows) return findOnWindows(where);
  const known = TRACKERS.filter((t) => t.app && existsSync(join(appsDir, t.app))).map((t) => ({ ...t, app: join(appsDir, t.app), known: true }));
  const others = autostartApps(launchDirs, appsDir)
    .filter((app) => !known.some((t) => t.app === app))
    .map((app) => ({ name: basename(app, '.app'), app, known: false }));
  return [...known, ...others];
}

/** `Hubstaff`, `My Tracker` or `/Applications/My Tracker.app` → a tracker. Throws if there is no such app or known name. */
export function parseTracker(text, { appsDir = APPS, ...where } = {}) {
  if (onWindows) return parseOnWindows(text, where);
  const wanted = text.trim().replace(/\/+$/, '');
  const known = TRACKERS.find((t) => t.name.toLowerCase() === wanted.toLowerCase());
  const file = known ? known.app : wanted.endsWith('.app') ? wanted : `${wanted}.app`;
  const path = file && (file.startsWith('/') ? file : join(appsDir, file));
  const app = wanted && path && existsSync(path) ? realpathSync(path) : undefined;
  if (!known && !app) throw new Error(`No app called "${wanted}" in ${appsDir}. Type its name as it is shown there.`);
  return { name: known?.name ?? basename(app, '.app'), limit: known?.limit, app };
}

function readRunEntries() {
  const commands = [];
  for (const key of RUN_KEYS) {
    let text;
    try {
      text = execFileSync('reg.exe', ['query', key], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    } catch {
      continue;
    }
    for (const [, command] of text.matchAll(/^ +\S.*? {4}REG_(?:EXPAND_)?SZ {4}(.+)$/gm)) commands.push(command.trim());
  }
  return commands;
}

function readTasksAndServices() {
  const script = "$ErrorActionPreference='SilentlyContinue'; (Get-ScheduledTask | Where-Object State -ne 'Disabled').Actions.Execute; (Get-CimInstance Win32_Service -Filter \"StartMode='Auto'\").PathName";
  try {
    const text = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 20_000 });
    return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function exeOf(command) {
  const expanded = command.replace(/%([^%]+)%/g, (all, name) => process.env[name] ?? all);
  return /^"([^"]+)"/.exec(expanded)?.[1] ?? /^(.+?\.exe)(?:\s|$)/i.exec(expanded)?.[1];
}

function topFolder(path, roots) {
  for (const root of roots) {
    const prefix = root.replace(/[\\/]+$/, '') + sep;
    if (!path.toLowerCase().startsWith(prefix.toLowerCase())) continue;
    const [name, ...rest] = path.slice(prefix.length).split(/[\\/]/);
    if (name && rest.length) return join(root, name);
  }
  return undefined;
}

const findIn = (dirs, name) => dirs.map((dir) => join(dir, name)).find((path) => existsSync(path) && statSync(path).isDirectory());

function appFolder(exe, roots, localDir) {
  const folder = topFolder(exe, roots) ?? topFolder(exe, [localDir]);
  if (!folder || NOT_TRACKERS.test(basename(folder))) return undefined;
  const inLocal = dirname(folder).toLowerCase() === resolve(localDir).toLowerCase();
  return inLocal && NOT_APPS_IN_LOCAL.test(basename(folder)) ? undefined : folder;
}

function findOnWindows({ roots = ROOTS, localDir = LOCAL, runEntries = readRunEntries(), taskEntries = readTasksAndServices() }) {
  const known = TRACKERS.filter((t) => t.win)
    .map((t) => ({ ...t, app: findIn([...roots, localDir], t.win), known: true }))
    .filter((t) => t.app);
  const folders = new Map();
  for (const command of [...runEntries, ...taskEntries]) {
    const exe = exeOf(command);
    const folder = exe && appFolder(exe, roots, localDir);
    if (folder && existsSync(folder)) folders.set(folder.toLowerCase(), folder);
  }
  const others = [...folders.values()].sort()
    .filter((app) => !known.some((t) => t.app.toLowerCase() === app.toLowerCase()))
    .map((app) => ({ name: basename(app), app, known: false }));
  return [...known, ...others];
}

function parseOnWindows(text, { roots = ROOTS, localDir = LOCAL }) {
  const wanted = text.trim().replace(/[\\/]+$/, '');
  const known = TRACKERS.find((t) => t.name.toLowerCase() === wanted.toLowerCase());
  const dirs = [...roots, localDir];
  const inside = (dir) => {
    const path = relative(resolve(dir), resolve(dir, wanted));
    return path && !path.startsWith('..') && !isAbsolute(path);
  };
  const path = known ? known.win && findIn(dirs, known.win) : wanted && (isAbsolute(wanted) ? wanted : findIn(dirs.filter(inside), wanted));
  const app = path && existsSync(path) && statSync(path).isDirectory() ? realpathSync(path) : undefined;
  if (!known && !app) throw new Error(`No app called "${wanted}" in Program Files. Type its folder name as it is shown there.`);
  return { name: known?.name ?? basename(realpathSync.native(app)), limit: known?.limit, app };
}
