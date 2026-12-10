import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const THIS_FILE = fileURLToPath(import.meta.url);
const DIR = dirname(THIS_FILE);
const PREVIOUS = join(DIR, 'previous-statusline.json');
const CACHE = join(DIR, 'cache');
const MAX_AGE = 5;
const STUCK_AFTER = 20;
const FORGET_AFTER = 60 * 60;

const age = (file) => {
  try {
    return Date.now() / 1000 - statSync(file).mtimeMs / 1000;
  } catch {
    return Infinity;
  }
};

function previousCommand() {
  try {
    const command = JSON.parse(readFileSync(PREVIOUS, 'utf8')).statusLine?.command;
    return typeof command === 'string' && command ? command : null;
  } catch {
    return null;
  }
}

function claudeShell(env = process.env) {
  const gitDirs = (env.PATH ?? '').split(delimiter).filter((dir) => dir && existsSync(join(dir, 'git.exe'))).map((dir) => dirname(dir));
  const installs = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')].filter(Boolean).map((dir) => join(dir, 'Git'));
  const bash = [env.CLAUDE_CODE_GIT_BASH_PATH, ...[...gitDirs, ...installs].map((dir) => join(dir, 'bin', 'bash.exe'))]
    .find((file) => file && existsSync(file));
  return bash ? [bash, '-c'] : ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command'];
}

function print(text) {
  try {
    writeSync(1, text);
  } catch (err) {
    if (err.code !== 'EPIPE') throw err;
  }
}

function refresh(out) {
  try {
    const command = previousCommand();
    if (command) {
      const [shell, ...args] = claudeShell();
      const { stdout } = spawnSync(shell, [...args, command], {
        input: readFileSync(`${out}.in`), windowsHide: true, maxBuffer: 1024 * 1024, timeout: 10_000,
      });
      writeFileSync(`${out}.new`, stdout ?? '');
      renameSync(`${out}.new`, out);
    }
  } catch {
  } finally {
    rmSync(`${out}.in`, { force: true });
    try {
      rmdirSync(`${out}.lock`);
    } catch {
    }
    for (const name of existsSync(CACHE) ? readdirSync(CACHE) : []) {
      if (age(join(CACHE, name)) > FORGET_AFTER) rmSync(join(CACHE, name), { recursive: true, force: true });
    }
  }
}

function readInput() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function showPrevious(input) {
  const session = /"session_id"\s*:\s*"([A-Za-z0-9_-]+)"/.exec(input)?.[1] ?? 'default';
  const out = join(CACHE, session);
  mkdirSync(CACHE, { recursive: true });
  try {
    const cached = readFileSync(out, 'utf8').replace(/[\r\n]+$/, '');
    if (cached) print(`${cached}\n`);
  } catch {
  }
  return out;
}

function startRefresh(out, input) {
  if (existsSync(`${out}.lock`) && age(`${out}.lock`) > STUCK_AFTER) {
    try {
      rmdirSync(`${out}.lock`);
    } catch {
    }
  }
  if (age(out) < MAX_AGE) return;
  try {
    mkdirSync(`${out}.lock`);
  } catch {
    return;
  }
  writeFileSync(`${out}.in`, input);
  spawn(process.execPath, [THIS_FILE, '--refresh', out], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
}

if (process.argv[2] === '--refresh') {
  refresh(process.argv[3]);
} else {
  const input = readInput();
  if (!process.env.STILLHERE_PREVIEW && previousCommand()) {
    try {
      startRefresh(showPrevious(input), input);
    } catch {
    }
  }
  const width = (Number.parseInt(process.env.COLUMNS, 10) || 100) - 4;
  const { stdout } = spawnSync(join(DIR, 'StillHere.exe'), ['line', '--color', '--link', '--width', String(width)], {
    env: { ...process.env, STILLHERE_DIR: DIR }, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 2000,
  });
  if (stdout?.length) print(stdout);
}
