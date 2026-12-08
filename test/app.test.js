import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { install } from '../src/install.js';
import { program } from '../src/mac.js';
import { ANSWERS, fakeApps, fakeHome, fakeSystem } from './helpers.js';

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
  const statusLine = (session = 'one') =>
    spawnSync(join(dir, 'statusline.sh'), { encoding: 'utf8', env: { ...env, STILLHERE_FAKE_IDLE: '5' }, input: JSON.stringify({ session_id: session, cost: { total_duration_ms: Math.random() } }) }).stdout;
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
  const app = join(fakeApps(home, ['Acme']).appsDir, 'Acme.app');
  const { asks, line, run, dir, env } = await installed({ tracker: { name: 'Acme', app } });
  assert.equal(asks(155), 'no');
  assert.match(line(155), /^StillHere │ ○ Acme off/);
  const fake = join(app, 'Contents/MacOS/sleeper');
  assert.equal(spawnSync('/usr/bin/swiftc', ['-o', fake, '-'], { input: 'import Darwin\nsleep(60)\n' }).status, 0);
  children.push(spawn(fake, { stdio: 'ignore' }));
  await until(() => asks(155) === 'yes');
  assert.match(line(5), /^StillHere │ ● Acme on │ app in front: Editor/);
  assert.match(line(5, 60), /^StillHere │ ● Acme on │ Editor/);
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ limit: 180, sound: 'off', menuBar: false, tracker: { name: 'Acme Employee Watcher', app } }));
  assert.match(line(5), /^StillHere │ ● Acme Employee Watcher on │ app in front: Editor/);
  assert.match(line(5, 62), /^StillHere │ ● tracker on │ Editor/);
  assert.match(run(5, ['status']), /Keyboard: not listening right now/);
  const listening = spawnSync(program(dir), ['line'], { encoding: 'utf8', env: { ...env, STILLHERE_FAKE_IDLE: '5', STILLHERE_FAKE_LISTENING: '1' } }).stdout;
  assert.match(listening, /^StillHere │ ● Acme Employee Watcher on ⚠ listens to your keyboard │ app in front: Editor/);
  assert.match(run(5, ['status']), /● Acme Employee Watcher is running.*app in front: Editor[^]*1h00m active · 15m idle[^]*5[.,\s]?230 keys · 812 clicks/);
});

test('control characters in an app name never reach the terminal', async () => {
  const { dir, env } = await installed();
  const { stdout } = spawnSync(program(dir), ['line'], { encoding: 'utf8', env: { ...env, STILLHERE_FAKE_IDLE: '5', STILLHERE_FAKE_APP: 'Bad\x1b]0;x\x07\nName' } });
  assert.match(stdout, /^StillHere │ app in front: Bad\]0;xName │/);
});

test('an existing status line that takes 3 s shows above ours, with one cache file per session', async () => {
  const { dir, statusLine } = await installed({ settings: { statusLine: { type: 'command', command: 'sleep 3; grep -o "session_id" | tr -d "\\n"' } } });
  const started = Date.now();
  statusLine();
  assert.ok(Date.now() - started < 2000, 'does not wait for the slow one');
  statusLine('two');
  await until(() => statusLine().startsWith('session_id\n'));
  assert.match(statusLine().split('\n')[1], /^[^]*Editor.*stillhere:\/\/toggle.*🔔 popup on.*stillhere:\/\/menu.*☰ menu/);
  await until(() => readdirSync(join(dir, 'cache')).sort().join() === 'one,two');
});

test('an existing status line keeps refreshing when Claude Code kills the run', async () => {
  const { dir, env } = await installed({ settings: { statusLine: { type: 'command', command: 'sleep 1; echo mine' } } });
  const child = spawn(join(dir, 'statusline.sh'), { env, detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  child.stdin.end('{"session_id":"killed"}');
  await until(() => existsSync(join(dir, 'cache/killed.lock')));
  await sleep(300);   // the background part is on its own now
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // it had already finished
  }
  await until(() => existsSync(join(dir, 'cache/killed')));
});
