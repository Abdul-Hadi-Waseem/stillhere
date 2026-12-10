import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test as nodeTest } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { claudeShell } from '../src/claude.js';
import { install } from '../src/install.js';
import system from '../src/system.js';
import { ANSWERS, fakeApps, fakeHome, fakeSystem, onWindows } from './helpers.js';

const { program } = system;
const SKIP = onWindows && !existsSync(new URL('../files-win/StillHere.exe', import.meta.url))
  && 'files-win/StillHere.exe is not built yet: npm run build:win';
const test = (name, fn) => nodeTest(name, { skip: SKIP }, fn);
function nodeCommand(script) {
  const file = join(fakeHome().home, 'before.mjs');
  writeFileSync(file, script);
  return [process.execPath, file].map((part) => `"${part.replaceAll('\\', '/')}"`).join(' ');
}

const children = [];
after(() => children.forEach((child) => child.kill('SIGKILL')));

async function until(ready) {
  for (let i = 0; i < 100 && !ready(); i++) await sleep(100);
  assert.ok(ready(), 'did not happen within 10 s');
}

/** Installed in a made-up home: idle limit 180 s, 1 h active and 15 m idle today. */
async function installed({ settings = {}, tracker = null } = {}) {
  const { home, dir, settingsFile } = fakeHome();
  writeFileSync(settingsFile, JSON.stringify(settings));
  await install({ ...ANSWERS, tracker }, { dir, settingsFile, system: fakeSystem() });
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  writeFileSync(join(dir, 'today.json'), JSON.stringify({ date, active: 3600, idle: 900, keys: 5230, clicks: 812 }));
  const env = { ...process.env, STILLHERE_DIR: dir, STILLHERE_FAKE_APP: 'Editor' };
  const run = (idle, args) => spawnSync(program(dir), args, { encoding: 'utf8', env: { ...env, STILLHERE_FAKE_IDLE: String(idle) } }).stdout.trimEnd();
  const line = (idle, width = 200) => run(idle, ['line', '--width', String(width)]);
  const command = onWindows ? JSON.parse(readFileSync(settingsFile, 'utf8')).statusLine.command : join(dir, 'statusline.sh');
  const [file, ...args] = onWindows ? [...claudeShell(), command] : [command];
  const statusLine = (session = 'one') =>
    spawnSync(file, args, { encoding: 'utf8', env: { ...env, STILLHERE_FAKE_IDLE: '5' }, input: JSON.stringify({ session_id: session, cost: { total_duration_ms: Math.random() } }) }).stdout;
  return { home, dir, env, run, line, statusLine, asks: (idle) => run(idle, ['should-ask']) };
}

test('the line: normal, close to idle, idle', async () => {
  const { line } = await installed();
  assert.equal(line(5), 'StillHere │ app in front: Editor │ ▰▰▰▰▰▰▰▰▱▱ 80% active (1h00m), 15m idle │ 🔔 popup on');
  assert.equal(line(90), 'StillHere │ app in front: Editor │ ⏳ idle in 1:30 ▰▰▰▰▰▱▱▱▱▱ │ 80% active (1h00m), 15m idle │ 🔔 popup on');
  assert.equal(line(180), 'StillHere │ app in front: Editor │ 💤 idle now │ 80% active (1h00m), 15m idle │ 🔔 popup on');
});

test('the first day says since when it counts', async () => {
  const { dir, line, run } = await installed();
  rmSync(join(dir, 'today.json'));
  assert.match(line(5), /│ counting since \d/);
  assert.match(run(5, ['status']), /0m active · 0m idle since \d/);
});

test('the line drops parts instead of wrapping', async () => {
  const { line } = await installed();
  assert.equal(line(5, 80), 'StillHere │ Editor │ ▰▰▰▰▰▰▰▰▱▱ 80% active (1h00m), 15m idle │ 🔔 popup on');
  assert.equal(line(5, 65), 'StillHere │ Editor │ 80% active (1h00m), 15m idle │ 🔔 popup on');
  assert.equal(line(5, 50), 'StillHere │ Editor │ 80% active │ 🔔 popup on');
  assert.equal(line(5, 38), 'StillHere │ 80% active │ 🔔 popup on');
  assert.equal(line(5, 10), '80% active │ 🔔 popup on');
  assert.equal(line(90, 50), 'StillHere │ Editor │ ⏳ idle in 1:30 │ 🔔 popup on');
});

test('active, idle and away: lid closed, short wake-ups, lock and shutdown', async () => {
  const { dir, env, line, run } = await installed();   // idle limit 180 s, 3600 s active and 900 s idle so far, in a file without "away"
  const replay = (...lines) => spawnSync(program(dir), ['replay'], { encoding: 'utf8', env, input: lines.join('\n') }).stdout.trim();
  assert.equal(replay('1 0 5 0'), 'active 3601 idle 900 away 0 here');
  assert.equal(replay('1 0 200 0'), 'active 3600 idle 901 away 0 here');
  assert.equal(replay('1 1800 50 0'), 'active 3600 idle 900 away 1801 away', 'lid closed for 30 minutes');
  assert.equal(replay('1 900 50 0', '20 0 70 0', '1 900 160 0'), 'active 3600 idle 900 away 1822 away', 'waking itself is not idle and not active');
  assert.equal(replay('1 1800 50 0', '1 0 1 0', '1 0 1 0'), 'active 3601 idle 900 away 1802 here', 'back when something is touched');
  assert.equal(replay('60 0 90 1', '1 1800 100 1', '1 0 150 0', '1 0 151 0'), 'active 3601 idle 900 away 1862 here', 'back when unlocked, also with a fingerprint');
  const now = Math.floor(Date.now() / 1000);
  const today = JSON.parse(readFileSync(join(dir, 'today.json'), 'utf8'));
  const save = (more) => writeFileSync(join(dir, 'today.json'), JSON.stringify({ ...today, ...more }));
  save({ seen: now - 3600 });
  assert.equal(replay(`${now} ${now - 60}`), 'active 3600 idle 900 away 3600 here', 'shut down for an hour');
  assert.equal(replay(`${now} ${now - 7200}`), 'active 3600 idle 900 away 0 here', 'only the app was stopped');
  save({ active: 0, idle: 0 });
  assert.equal(replay('1 28800 50 0'), 'active 0 idle 0 away 0 away', 'the night does not count');
  save({ away: 3900 });
  assert.equal(line(5), 'StillHere │ app in front: Editor │ ▰▰▰▰▰▰▰▰▱▱ 80% active (1h00m), 15m idle, 1h05m away │ 🔔 popup on');
  assert.match(run(5, ['status']), /1h00m active · 15m idle · 1h05m away/);
});

test('the popup comes 25 s before the limit, and not while off', async () => {
  const { asks, dir, line } = await installed();
  const off = (until) => writeFileSync(join(dir, 'off'), String(until));
  assert.deepEqual([154, 155, 179, 180].map(asks), ['no', 'yes', 'yes', 'no']);
  off(0);
  assert.equal(asks(155), 'no');
  assert.match(line(5), /🔕 popup off$/);
  off(Math.floor(Date.now() / 1000) + 60);
  assert.equal(asks(155), 'no');
  off(Math.floor(Date.now() / 1000) - 1);
  assert.equal(asks(155), 'yes', 'the time is over');
  rmSync(join(dir, 'off'));
  assert.equal(asks(155), 'yes');
});

test('with a tracker, the popup works only while the tracker runs', async () => {
  const { home } = fakeHome();
  const app = onWindows ? join(home, 'Program Files', 'Acme') : join(fakeApps(home, ['Acme']).appsDir, 'Acme.app');
  if (onWindows) mkdirSync(app, { recursive: true });
  const { asks, line, run, dir, env } = await installed({ tracker: { name: 'Acme', app } });
  assert.equal(asks(155), 'no');
  assert.match(line(155), /^StillHere │ ○ Acme off/);
  if (onWindows) {
    const fake = join(app, 'sleeper.exe');
    try {
      linkSync(process.execPath, fake);
    } catch {
      copyFileSync(process.execPath, fake);
    }
    children.push(spawn(fake, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }));
  } else {
    const fake = join(app, 'Contents/MacOS/sleeper');
    assert.equal(spawnSync('/usr/bin/swiftc', ['-o', fake, '-'], { input: 'import Darwin\nsleep(60)\n' }).status, 0);
    children.push(spawn(fake, { stdio: 'ignore' }));
  }
  await until(() => asks(155) === 'yes');
  assert.match(line(5), /^StillHere │ ● Acme on │ app in front: Editor/);
  assert.match(line(5, 60), /^StillHere │ ● Acme on │ Editor/);
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ limit: 180, sound: 'off', tracker: { name: 'Acme Employee Watcher', app } }));
  assert.match(line(5), /^StillHere │ ● Acme Employee Watcher on │ app in front: Editor/);
  assert.match(line(5, 62), /^StillHere │ ● tracker on │ Editor/);
  if (!onWindows) {
    assert.match(run(5, ['status']), /Keyboard: not listening right now/);
    const listening = spawnSync(program(dir), ['line'], { encoding: 'utf8', env: { ...env, STILLHERE_FAKE_IDLE: '5', STILLHERE_FAKE_LISTENING: '1' } }).stdout;
    assert.match(listening, /^StillHere │ ● Acme Employee Watcher on ⚠ listens to your keyboard │ app in front: Editor/);
  }
  assert.match(run(5, ['status']), /● Acme Employee Watcher is running.*app in front: Editor[^]*1h00m active · 15m idle[^]*5[.,\s]?230 keys · 812 clicks/);
});

test('control characters in an app name never reach the terminal', async () => {
  const { dir, env } = await installed();
  const { stdout } = spawnSync(program(dir), ['line'], { encoding: 'utf8', env: { ...env, STILLHERE_FAKE_IDLE: '5', STILLHERE_FAKE_APP: 'Bad\x1b]0;x\x07\nName' } });
  assert.match(stdout, /^StillHere │ app in front: Bad\]0;xName │/);
});

test('an existing status line that takes 3 s shows above ours, with one cache file per session', async () => {
  const command = onWindows
    ? nodeCommand("setTimeout(() => { let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => process.stdout.write(s.match(/session_id/)[0])); }, 3000);")
    : 'sleep 3; grep -o "session_id" | tr -d "\\n"';
  const { dir, line, statusLine } = await installed({ settings: { statusLine: { type: 'command', command } } });
  if (onWindows) line(5);
  const started = Date.now();
  statusLine();
  assert.ok(Date.now() - started < 2000, 'does not wait for the slow one');
  statusLine('two');
  await until(() => statusLine().startsWith('session_id\n'));
  assert.match(statusLine().split('\n')[1], /^[^]*Editor.*stillhere:\/\/toggle.*🔔 popup on.*stillhere:\/\/menu.*☰ menu/);
  await until(() => readdirSync(join(dir, 'cache')).sort().join() === 'one,two');
});

test('an existing status line keeps refreshing when Claude Code kills the run', async () => {
  const command = onWindows ? nodeCommand("setTimeout(() => console.log('mine'), 1000);") : 'sleep 1; echo mine';
  const { dir, env } = await installed({ settings: { statusLine: { type: 'command', command } } });
  const child = onWindows
    ? spawn(process.execPath, [join(dir, 'statusline.mjs')], { env, stdio: ['pipe', 'ignore', 'ignore'] })
    : spawn(join(dir, 'statusline.sh'), { env, detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  child.stdin.end('{"session_id":"killed"}');
  await until(() => existsSync(join(dir, 'cache/killed.lock')));
  await sleep(300);   // the background part is on its own now
  try {
    if (onWindows) child.kill();
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    // it had already finished
  }
  await until(() => existsSync(join(dir, 'cache/killed')));
});

nodeTest('on Windows, an existing status line runs in Git Bash like in Claude Code', { skip: SKIP || !onWindows || claudeShell()[1] !== '-c' }, async () => {
  const { statusLine } = await installed({ settings: { statusLine: { type: 'command', command: 'echo "$((1+1))" ~/x' } } });
  statusLine();
  await until(() => /^2 \/.+\/x\n/.test(statusLine()));
});
