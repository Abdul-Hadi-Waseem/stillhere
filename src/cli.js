#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Cancelled, choose, paint } from './ask.js';
import { findClaude, previewStatusLine, statusLineState } from './claude.js';
import { DEFAULTS, ExitCode, HELP, INSTALL_DIR as dir, REPO, Sound, Use, VERSION, usesStatusLine } from './constants.js';
import { install, readConfig, uninstall } from './install.js';
import { appRunning, program } from './mac.js';
import { askSetup } from './setup.js';
import { formatLimit, parseLimit, parseOff, parseStart } from './times.js';
import { findTrackers, parseTracker } from './trackers.js';

const ok = (text) => console.log(`  ${paint('green', '✔')} ${text}`);
const note = (text) => console.log(`  ${paint('yellow', '!')} ${text}`);

class UsageError extends Error {}
function usage(parse, ...args) {
  try {
    return parse(...args);
  } catch (err) {
    throw new UsageError(err.message);
  }
}
function oneOf(flag, value, allowed) {
  if (!Object.values(allowed).includes(value)) throw new UsageError(`--${flag} is one of: ${Object.values(allowed).join(', ')}.`);
  return value;
}

function readFlags({ tracker, limit, sound, claude }) {
  const flags = {};
  if (tracker !== undefined) flags.tracker = tracker === 'none' ? null : usage(parseTracker, tracker);
  if (limit !== undefined) flags.limit = usage(parseLimit, limit);
  if (sound !== undefined) flags.sound = oneOf('sound', sound, Sound);
  if (claude !== undefined) flags.use = oneOf('claude', claude, Use);
  return flags;
}

async function runSetup(flags) {
  const claude = findClaude();
  const current = readConfig(dir);
  console.log(`\n  ${paint('bold', 'Stillhere')} ${paint('dim', 'asks "Still here?" before you are counted as idle. Enter keeps the default.')}\n`);
  let answers;
  if (process.stdin.isTTY && process.stdout.isTTY) {
    answers = await askSetup({ input: process.stdin, output: process.stdout }, { flags, current, trackers: findTrackers(), claude });
  } else {
    // No one to ask: never change Claude Code's settings unless told to.
    answers = { tracker: null, use: Use.None, sound: DEFAULTS.sound, ...current, ...flags };
    answers.limit = flags.limit ?? current?.limit ?? flags.tracker?.limit ?? DEFAULTS.limit;
  }

  await install(answers, { dir, settingsFile: claude.settingsFile });
  console.log('');
  if (!appRunning(dir)) throw new Error('Stillhere did not start. Run stillhere again, or stillhere uninstall to undo.');
  ok(`Running in the background, also after a restart. Idle time: ${formatLimit(answers.limit)}`);
  ok('Menu bar item added at the top right of your screen. Stop and resume the popup from there.');
  if (usesStatusLine(answers.use)) {
    const now = statusLineState(claude.settingsFile, dir);
    if (!now.ours) throw new Error('The Claude Code status line was not saved. Run stillhere again.');
    if (now.hidden) note('Status line added, but "disableAllHooks" is on in your Claude Code settings, which hides status lines.');
    else ok('Claude Code status line updated. Open sessions show it by themselves:');
    console.log(`\n      ${previewStatusLine(dir)}\n`);
    console.log(`  ${paint('dim', 'Cmd+click ☰ menu or the bell in that line. (Not in the macOS Terminal app: type stillhere there.)')}`);
  }
  console.log(`  ${paint('dim', 'To see your day or change anything later, just type: stillhere')}`);
  console.log(`\n  Made with ❤️  by Abdul Hadi Waseem. ${paint('dim', `If it helps you, a star means a lot: ${REPO}`)}\n`);
}

function needSetup() {
  if (!readConfig(dir)) throw new Error('stillhere is not set up. Run: stillhere');
}

/** Prints what the Mac program says, in colour only when someone is looking. */
function show(view) {
  needSetup();
  const { status } = spawnSync(program(dir), [view, ...(process.stdout.isTTY && !process.env.NO_COLOR ? ['--color'] : [])], { stdio: 'inherit' });
  if (status !== 0) throw new Error('Could not read the status. Run stillhere again to repair it.');
}

function turnOff(time) {
  const end = usage(parseOff, time);
  writeFileSync(join(dir, 'off'), String(end));
  console.log(end ? `popup off until ${new Date(end * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'popup off');
}
/** The app owns today's totals, so it is asked to start counting again: it does that the moment it gets the link. */
function startAt(at) {
  if (!appRunning(dir)) throw new Error('Stillhere is not running. Run stillhere to start it, then try again.');
  spawnSync('/usr/bin/open', ['-g', `stillhere://start?at=${at}`]);
  const when = new Date(at * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  console.log(`Counting today from ${when}. What came before is no longer in today's time.`);
}
function turnOn() {
  rmSync(join(dir, 'off'), { force: true });
  console.log('popup on');
}
async function runUninstall() {
  const restored = await uninstall({ dir });
  console.log(`stillhere is removed.${restored ? ' Your Claude Code status line is back to how it was.' : ''}\nTo remove the command too: npm uninstall -g stillhere`);
}

const chooseStart = () => choose({ input: process.stdin, output: process.stdout }, 'Count today from (type a time like 8:15)',
  [{ label: 'Now, from zero', value: parseStart(undefined) }], 0, parseStart);

/** `stillhere` once it is set up: the day so far, then what to do. The only command anyone has to remember. */
async function runHome() {
  const config = readConfig(dir);
  if (config.version !== VERSION || !appRunning(dir)) {
    await install(config, { dir, settingsFile: findClaude().settingsFile });
    ok(config.version === VERSION ? 'Stillhere was not running. Started it again.' : `Updated to ${VERSION}`);
  }
  show('status');
  const isOff = existsSync(join(dir, 'off'));
  const todo = await choose({ input: process.stdin, output: process.stdout }, 'What do you want to do?', [
    { label: 'Nothing, just looking', value: () => {} },
    ...(isOff ? [{ label: 'Turn the popup on', value: turnOn }] : []),
    { label: 'Turn the popup off for 1 hour', value: () => turnOff('1h') },
    { label: 'Turn the popup off for 3 hours', value: () => turnOff('3h') },
    { label: 'Turn the popup off until I turn it on', value: () => turnOff() },
    { label: 'Count today from a time (if your tracker started later)', value: async () => startAt(await chooseStart()) },
    { label: 'Change my answers (tracker, idle time, sound, Claude)', value: () => runSetup({}) },
    { label: 'Uninstall', value: runUninstall },
  ]);
  return todo();
}

async function main() {
  const { values, positionals: [command, ...rest] } = usage(parseArgs, {
    allowPositionals: true,
    options: {
      tracker: { type: 'string' }, limit: { type: 'string' }, sound: { type: 'string' }, claude: { type: 'string' },
      help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.help) return console.log(HELP);
  if (values.version) return console.log(VERSION);
  if (process.platform !== 'darwin') throw new Error('stillhere works on macOS only.');
  if (command === 'reset' && rest.length) rest.splice(0, rest.length, rest.join(' '));   // 8:15 am
  if (rest.length > (command === 'off' || command === 'reset' ? 1 : 0)) throw new UsageError(`Unexpected: ${rest.join(' ')}`);

  switch (command) {
    case undefined:
      if (readConfig(dir) && process.stdin.isTTY && process.stdout.isTTY && !Object.keys(values).length) return runHome();
      return runSetup(readFlags(values));
    case 'setup':
    case 'install': return runSetup(readFlags(values));
    case 'line': return show('line');
    case 'status':
      show('status');
      if (!appRunning(dir)) note('Stillhere is not running, so nothing is counted and no popup comes. Run stillhere to start it.');
      return;
    case 'on':
      needSetup();
      return turnOn();
    case 'off':
      needSetup();
      return turnOff(rest[0]);
    case 'reset':
      needSetup();
      return startAt(usage(parseStart, rest[0]));
    case 'uninstall':
      needSetup();
      return runUninstall();
    default: throw new UsageError(`Unknown command: ${command}`);
  }
}

main().catch((err) => {
  if (err instanceof Cancelled) {
    console.error('\n  Cancelled. Nothing was changed.');
    process.exitCode = ExitCode.Cancelled;
  } else if (err instanceof UsageError) {
    console.error(`${err.message}\nRun stillhere --help to see the options.`);
    process.exitCode = ExitCode.Usage;
  } else {
    console.error(`${paint('red', '✖')} ${err.message}`);
    process.exitCode = ExitCode.Failed;
  }
});
