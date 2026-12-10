import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const PREVIOUS_FILE = 'previous-statusline.json';   // statusline.sh reads it too
const onWindows = process.platform === 'win32';
const CLAUDE_FILES = onWindows ? ['claude.exe', 'claude.cmd', 'claude'] : ['claude'];
const slashes = (path) => path.replaceAll('\\', '/');

function isExecutable(file) {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Claude on this Mac. `settingsFile` is where Claude Code's settings are, or would be. */
export function findClaude(env = process.env, home = homedir(), appsDirs = defaultAppsDirs(env, home)) {
  const dirs = [...(env.PATH ?? '').split(delimiter).filter(Boolean), join(home, '.local/bin')];
  const configDir = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  return {
    terminal: dirs.some((dir) => CLAUDE_FILES.some((name) => isExecutable(join(dir, name)))),
    desktop: appsDirs.some((dir) => existsSync(onWindows ? dir : join(dir, 'Claude.app'))),
    settingsFile: join(configDir, 'settings.json'),
  };
}

function defaultAppsDirs(env, home) {
  if (!onWindows) return ['/Applications', join(home, 'Applications')];
  const local = env.LOCALAPPDATA || join(home, 'AppData/Local');
  return [join(local, 'AnthropicClaude'), join(local, 'Programs/Claude'), join(local, 'Packages/AnthropicPBC.Claude_fnn82j28hfe8t')];
}

function readSettings(file) {
  if (!existsSync(file)) return { text: '', settings: {} };
  const text = readFileSync(file, 'utf8');
  let settings;
  try {
    settings = text.trim() ? JSON.parse(text) : {};
  } catch {
    settings = null;
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error(`${file} is not valid JSON, so it was left alone. Fix it and run stillhere again.`);
  }
  return { text, settings };
}

/** Keeps the file's indentation, final newline and permissions, and follows a symlink (dotfiles repos). */
function writeSettings(file, settings, oldText) {
  mkdirSync(dirname(file), { recursive: true });
  const target = existsSync(file) ? realpathSync(file) : file;
  const indent = oldText.match(/^[ \t]+(?=")/m)?.[0] ?? '  ';
  const end = oldText && !oldText.endsWith('\n') ? '' : '\n';
  const temp = `${target}.stillhere`;
  writeFileSync(temp, JSON.stringify(settings, null, indent) + end, { mode: existsSync(target) ? statSync(target).mode : 0o600 });
  renameSync(temp, target);
}

function commandFor(installDir) {
  if (!onWindows) return `'${join(installDir, 'statusline.sh').replaceAll("'", `'\\''`)}'`;
  const file = `${slashes(installDir)}/statusline.mjs`;
  if (!/[$`]/.test(file)) return `node "${file}"`;
  if (!file.includes("'")) return `node '${file}'`;
  throw new Error(`The Claude Code status line cannot run from ${installDir}: its path has both ' and $ or \`.`);
}
const isOurs = (command, installDir) => command === commandFor(installDir)
  || (onWindows && typeof command === 'string' && command.endsWith(` "${slashes(installDir)}/statusline.mjs"`));

export function claudeShell(env = process.env) {
  const gitDirs = (env.PATH ?? '').split(delimiter).filter((dir) => dir && existsSync(join(dir, 'git.exe'))).map((dir) => dirname(dir));
  const installs = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')].filter(Boolean).map((dir) => join(dir, 'Git'));
  const bash = [env.CLAUDE_CODE_GIT_BASH_PATH, ...[...gitDirs, ...installs].map((dir) => join(dir, 'bin', 'bash.exe'))]
    .find((file) => file && existsSync(file));
  return bash ? [bash, '-c'] : ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command'];
}

/** Only what setup needs to know. Throws if the settings file is not valid JSON. */
export function statusLineState(settingsFile, installDir) {
  const { settings } = readSettings(settingsFile);
  const ours = isOurs(settings.statusLine?.command, installDir);
  return { ours, other: Boolean(settings.statusLine) && !ours, hidden: settings.disableAllHooks === true };
}

/** Puts our status line in, remembering the one that was there so it keeps showing above ours. */
export function addStatusLine(settingsFile, installDir) {
  const { text, settings } = readSettings(settingsFile);
  const command = commandFor(installDir);
  if (settings.statusLine?.command === command) return;
  if (isOurs(settings.statusLine?.command, installDir)) {
    settings.statusLine.command = command;
    return writeSettings(settingsFile, settings, text);
  }
  const statusLine = settings.statusLine ?? null;
  writeFileSync(join(installDir, PREVIOUS_FILE), JSON.stringify({ settingsFile, statusLine }, null, 2), { mode: 0o600 });
  settings.statusLine = { ...statusLine, type: 'command', command, refreshInterval: 1 };
  writeSettings(settingsFile, settings, text);
}

/** Puts the old status line back. If someone changed it since, theirs is kept. Returns true if it changed anything. */
export function removeStatusLine(installDir) {
  const previousFile = join(installDir, PREVIOUS_FILE);
  if (!existsSync(previousFile)) return false;
  const { settingsFile, statusLine } = JSON.parse(readFileSync(previousFile, 'utf8'));
  const { text, settings } = readSettings(settingsFile);
  const ours = isOurs(settings.statusLine?.command, installDir);
  if (ours) {
    if (statusLine) settings.statusLine = statusLine;
    else delete settings.statusLine;
    writeSettings(settingsFile, settings, text);
  }
  rmSync(previousFile);
  return ours;
}

/** Runs the installed status line once, as Claude Code would, and returns what it prints. */
export function previewStatusLine(installDir) {
  const [file, ...args] = onWindows ? [...claudeShell(), commandFor(installDir)] : [join(installDir, 'statusline.sh')];
  return execFileSync(file, args, {
    input: '{}', encoding: 'utf8', timeout: 10_000, windowsHide: true, env: { ...process.env, COLUMNS: '100', STILLHERE_PREVIEW: '1' },
  }).trimEnd();
}
