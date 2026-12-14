import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { findClaude, statusLineState } from '../src/claude.js';
import { install, uninstall } from '../src/install.js';
import { parseLimit, parseOff, parseStart } from '../src/times.js';
import { findTrackers, parseTracker } from '../src/trackers.js';
import { ANSWERS, fakeApps, fakeHome, fakeSystem } from './helpers.js';

const read = (file) => readFileSync(file, 'utf8');

for (const [name, before] of Object.entries({
  'a status line': '{\n  "model": "opus",\n  "statusLine": {\n    "type": "command",\n    "command": "echo mine",\n    "padding": 2\n  },\n  "theme": "dark"\n}\n',
  'no status line': '{\n  "theme": "dark"\n}\n',
  'tabs and no final newline': '{\n\t"theme": "dark",\n\t"list": [\n\t\t1\n\t]\n}',
})) {
  test(`settings with ${name} come back byte for byte, also after installing twice`, async () => {
    const { dir, settingsFile } = fakeHome();
    const system = fakeSystem();
    writeFileSync(settingsFile, before);
    await install(ANSWERS, { dir, settingsFile, system });
    await install(ANSWERS, { dir, settingsFile, system });
    const { statusLine, ...rest } = JSON.parse(read(settingsFile));
    const { statusLine: old, ...restBefore } = JSON.parse(before);
    assert.equal(statusLine.refreshInterval, 1);
    assert.equal(statusLine.padding, old?.padding);
    assert.deepEqual(rest, restBefore);
    assert.equal(await uninstall({ dir, system }), true);
    assert.equal(read(settingsFile), before);
    assert.equal(existsSync(dir), false);
  });
}

test('broken settings: stops before changing anything', async () => {
  const { dir, settingsFile } = fakeHome();
  const system = fakeSystem();
  writeFileSync(settingsFile, '{ "theme": ');
  await assert.rejects(install(ANSWERS, { dir, settingsFile, system }), /not valid JSON/);
  assert.equal(read(settingsFile), '{ "theme": ');
  assert.equal(existsSync(dir), false);
  assert.deepEqual(system.calls, []);
});

test('a status line changed after install is kept on uninstall', async () => {
  const { dir, settingsFile } = fakeHome();
  const system = fakeSystem();
  writeFileSync(settingsFile, '{}');
  await install(ANSWERS, { dir, settingsFile, system });
  const newer = '{"statusLine":{"type":"command","command":"echo newer"}}';
  writeFileSync(settingsFile, newer);
  assert.equal(await uninstall({ dir, system }), false);
  assert.equal(read(settingsFile), newer);
});

test('where Claude is used decides what is added, also when it changes later', async () => {
  const { dir, settingsFile } = fakeHome();
  const system = fakeSystem();
  writeFileSync(settingsFile, '{}');
  const added = async (use) => {
    await install({ ...ANSWERS, use }, { dir, settingsFile, system });
    return 'statusLine' in JSON.parse(read(settingsFile));
  };
  assert.equal(await added('terminal'), true);
  assert.equal(await added('desktop'), false);
  assert.equal(await added('both'), true);
  assert.equal(await added('none'), false);
});

test('someone who does not use the terminal is not stopped by broken Claude Code settings', async () => {
  const { dir, settingsFile } = fakeHome();
  writeFileSync(settingsFile, '{ broken');
  await install({ ...ANSWERS, use: 'desktop' }, { dir, settingsFile, system: fakeSystem() });
  assert.equal(read(settingsFile), '{ broken');
});

test('a settings file that is a symlink stays a symlink', async () => {
  const { home, dir, settingsFile } = fakeHome();
  writeFileSync(settingsFile, '{}');
  renameSync(settingsFile, join(home, 'dotfile.json'));
  symlinkSync(join(home, 'dotfile.json'), settingsFile);
  await install(ANSWERS, { dir, settingsFile, system: fakeSystem() });
  assert.ok(lstatSync(settingsFile).isSymbolicLink());
  assert.equal(statusLineState(settingsFile, dir).ours, true);
});

test('disableAllHooks is reported', () => {
  const { dir, settingsFile } = fakeHome();
  writeFileSync(settingsFile, '{"disableAllHooks":true}');
  assert.deepEqual(statusLineState(settingsFile, dir), { ours: false, other: false, hidden: true });
});

test('finds Claude in the terminal and Claude Desktop', () => {
  const { home, settingsFile } = fakeHome();
  const { appsDir } = fakeApps(home, []);
  const find = (env = {}) => findClaude({ PATH: '', ...env }, home, [appsDir]);
  assert.deepEqual(find(), { terminal: false, desktop: false, settingsFile });
  mkdirSync(join(home, '.local/bin'), { recursive: true });
  writeFileSync(join(home, '.local/bin/claude'), '', { mode: 0o755 });
  fakeApps(home, ['Claude']);
  assert.deepEqual(find(), { terminal: true, desktop: true, settingsFile });
  assert.equal(find({ CLAUDE_CONFIG_DIR: '/made/up' }).settingsFile, '/made/up/settings.json');
});

test('trackers: known ones first, then apps that start at login, or by name', () => {
  const { home } = fakeHome();
  const where = fakeApps(home, ['Hubstaff', 'Acme & Co Watcher', 'Photos Editor'], ['Acme & Co Watcher', 'Deleted App']);
  assert.deepEqual(findTrackers(where).map((t) => [t.name, t.limit, t.known]), [['Hubstaff', 300, true], ['Acme & Co Watcher', undefined, false]]);
  assert.deepEqual(parseTracker('hubstaff', where), { name: 'Hubstaff', limit: 300, app: join(where.appsDir, 'Hubstaff.app') });
  assert.deepEqual(parseTracker('Teramind', where), { name: 'Teramind', limit: 600, app: undefined });
  assert.equal(parseTracker(join(where.appsDir, 'Photos Editor.app/'), where).name, 'Photos Editor');
  for (const bad of ['', 'Nope']) assert.throws(() => parseTracker(bad, where), /No app called/);
});

test('times: idle time and how long the popup is off', () => {
  assert.deepEqual(['90s', '3m', '3', ' 1.5 M ', '1h'].map(parseLimit), [90, 180, 180, 90, 3600]);
  for (const bad of ['', '5s', 'abc', '-3', '999', '3; rm x']) assert.throws(() => parseLimit(bad), /Type a time/);
  const now = new Date(2026, 0, 31, 14, 0);
  assert.equal(parseOff(undefined, now), 0);
  assert.equal(parseOff('3h', now), now.getTime() / 1000 + 3 * 3600);
  assert.equal(parseOff('tomorrow', now), new Date(2026, 1, 1).getTime() / 1000);
  for (const bad of ['soon', '5s', '30000h']) assert.throws(() => parseOff(bad, now), /how long/);
  const at = (h, m) => new Date(2026, 0, 31, h, m).getTime() / 1000;
  assert.equal(parseStart(undefined, now), at(14, 0));
  assert.deepEqual(['8:15', '8:15am', ' 8:15 AM ', '12:30pm', '12am', '13:05', '1pm'].map((t) => parseStart(t, now)), [at(8, 15), at(8, 15), at(8, 15), at(12, 30), at(0, 0), at(13, 5), at(13, 0)]);
  for (const bad of ['15:00', '3pm', '8:75', '24:00', '13pm', 'soon', '8.15']) assert.throws(() => parseStart(bad, now), /earlier today/);
});
