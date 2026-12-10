import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { findClaude, statusLineState } from '../src/claude.js';
import { install, uninstall } from '../src/install.js';
import { parseLimit, parseOff } from '../src/times.js';
import { findTrackers, parseTracker } from '../src/trackers.js';
import { ANSWERS, fakeApps, fakeHome, fakePrograms, fakeSystem, onWindows } from './helpers.js';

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

test('on Windows, our status line run by another Node is still ours', { skip: !onWindows }, async () => {
  const { dir, settingsFile } = fakeHome();
  const system = fakeSystem();
  const before = '{"statusLine":{"type":"command","command":"echo mine"}}';
  writeFileSync(settingsFile, before);
  await install(ANSWERS, { dir, settingsFile, system });
  const settings = JSON.parse(read(settingsFile));
  const command = settings.statusLine.command;
  settings.statusLine.command = command.replace(/^node /, '"C:/old/node.exe" ');
  assert.notEqual(settings.statusLine.command, command);
  writeFileSync(settingsFile, JSON.stringify(settings));
  assert.equal(statusLineState(settingsFile, dir).ours, true);
  await install(ANSWERS, { dir, settingsFile, system });
  assert.equal(JSON.parse(read(settingsFile)).statusLine.command, command);
  assert.equal(await uninstall({ dir, system }), true);
  assert.deepEqual(JSON.parse(read(settingsFile)), JSON.parse(before));
});

test('on Windows, the status line command starts with node, which every shell runs the same way', { skip: !onWindows }, async () => {
  const { home, settingsFile } = fakeHome();
  const command = async (name) => {
    const dir = join(home, name, '.stillhere');
    await install(ANSWERS, { dir, settingsFile, system: fakeSystem() });
    return JSON.parse(read(settingsFile)).statusLine.command;
  };
  assert.equal(await command('Zoë'), `node "${join(home, 'Zoë').replaceAll('\\', '/')}/.stillhere/statusline.mjs"`);
  writeFileSync(settingsFile, '{}');
  await assert.rejects(command('a$b'), /both ' and \$/);
  const { dir } = fakeHome();
  const plain = join(dir, '..', '..', 'a$b `c', '.stillhere');
  await install(ANSWERS, { dir: plain, settingsFile, system: fakeSystem() });
  assert.equal(JSON.parse(read(settingsFile)).statusLine.command, `node '${plain.replaceAll('\\', '/')}/statusline.mjs'`);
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

test('a settings file that is a symlink stays a symlink', async (t) => {
  const { home, dir, settingsFile } = fakeHome();
  writeFileSync(settingsFile, '{}');
  renameSync(settingsFile, join(home, 'dotfile.json'));
  try {
    symlinkSync(join(home, 'dotfile.json'), settingsFile);
  } catch (err) {
    if (onWindows && err.code === 'EPERM') return t.skip('making a symlink on Windows needs Developer Mode or admin');
    throw err;
  }
  await install(ANSWERS, { dir, settingsFile, system: fakeSystem() });
  assert.ok(lstatSync(settingsFile).isSymbolicLink());
  assert.equal(statusLineState(settingsFile, dir).ours, true);
});

test('disableAllHooks is reported', () => {
  const { dir, settingsFile } = fakeHome();
  writeFileSync(settingsFile, '{"disableAllHooks":true}');
  assert.deepEqual(statusLineState(settingsFile, dir), { ours: false, other: false, hidden: true });
});

test('finds Claude in the terminal and Claude Desktop', { skip: onWindows }, () => {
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

test('finds Claude in the terminal and Claude Desktop on Windows', { skip: !onWindows }, () => {
  const { home, settingsFile } = fakeHome();
  const desktop = join(home, 'AppData/Local/AnthropicClaude');
  const find = (env = {}) => findClaude({ PATH: '', ...env }, home, [desktop]);
  assert.deepEqual(find(), { terminal: false, desktop: false, settingsFile });
  mkdirSync(join(home, '.local/bin'), { recursive: true });
  writeFileSync(join(home, '.local/bin/claude.exe'), '');
  mkdirSync(desktop, { recursive: true });
  assert.deepEqual(find(), { terminal: true, desktop: true, settingsFile });
  assert.equal(find({ CLAUDE_CONFIG_DIR: 'C:\\made\\up' }).settingsFile, 'C:\\made\\up\\settings.json');
});

test('trackers: known ones first, then apps that start at login, or by name', { skip: onWindows }, () => {
  const { home } = fakeHome();
  const where = fakeApps(home, ['Hubstaff', 'Acme & Co Watcher', 'Photos Editor'], ['Acme & Co Watcher', 'Deleted App']);
  assert.deepEqual(findTrackers(where).map((t) => [t.name, t.limit, t.known]), [['Hubstaff', 300, true], ['Acme & Co Watcher', undefined, false]]);
  assert.deepEqual(parseTracker('hubstaff', where), { name: 'Hubstaff', limit: 300, app: join(where.appsDir, 'Hubstaff.app') });
  assert.deepEqual(parseTracker('Teramind', where), { name: 'Teramind', limit: 600, app: undefined });
  assert.equal(parseTracker(join(where.appsDir, 'Photos Editor.app/'), where).name, 'Photos Editor');
  for (const bad of ['', 'Nope']) assert.throws(() => parseTracker(bad, where), /No app called/);
});

test('trackers on Windows: known folders first, then apps that start at login, or by name', { skip: !onWindows }, () => {
  const { home } = fakeHome();
  const where = fakePrograms(home, ['Hubstaff', 'Acme & Co Watcher', 'Photos Editor', 'Microsoft OneDrive'], ['Acme & Co Watcher', 'Deleted App', 'Microsoft OneDrive', 'Hubstaff']);
  where.runEntries.push('%windir%\\System32\\SecurityHealthSystray.exe', `${join(where.roots[1], 'Plain', 'run.exe')} /background`);
  mkdirSync(join(where.roots[1], 'Plain'), { recursive: true });
  mkdirSync(join(where.localDir, 'TimeCamp'), { recursive: true });
  mkdirSync(join(where.roots[0], 'Office Activity'), { recursive: true });
  where.taskEntries.push(join(where.roots[0], 'Office Activity', 'agent.exe'), `"${join(where.roots[0], 'Google', 'updater.exe')}" --system`);
  assert.deepEqual(findTrackers(where).map((t) => [t.name, t.limit, t.known, t.app]), [
    ['Hubstaff', 300, true, join(where.roots[0], 'Hubstaff')],
    ['TimeCamp', 300, true, join(where.localDir, 'TimeCamp')],
    ['Acme & Co Watcher', undefined, false, join(where.roots[0], 'Acme & Co Watcher')],
    ['Office Activity', undefined, false, join(where.roots[0], 'Office Activity')],
    ['Plain', undefined, false, join(where.roots[1], 'Plain')],
  ]);
  assert.deepEqual(parseTracker('hubstaff', where), { name: 'Hubstaff', limit: 300, app: join(where.roots[0], 'Hubstaff') });
  assert.deepEqual(parseTracker('Teramind', where), { name: 'Teramind', limit: 600, app: undefined });
  assert.equal(parseTracker('photos editor', where).name, 'Photos Editor');
  assert.equal(parseTracker(`${join(where.roots[0], 'Photos Editor')}\\`, where).name, 'Photos Editor');
  for (const bad of ['', 'Nope']) assert.throws(() => parseTracker(bad, where), /No app called "[^"]*" in Program Files\. Type its folder name/);
});

test('trackers on Windows: vendor folders are skipped by whole name, per-user apps are found, paths stay inside', { skip: !onWindows }, () => {
  const { home } = fakeHome();
  const names = ['KnowledgeTrack', 'Hedge Time', 'Steam Teamster', 'Microsoft Teams', 'Windows Defender', 'WindowsApps', 'Google', 'Edge', 'Common Files'];
  const where = fakePrograms(home, names, names);
  const local = (...parts) => join(where.localDir, ...parts);
  for (const name of ['Vendor Watch', 'Microsoft', 'Temp', 'Packages', 'Programs']) {
    mkdirSync(local(name, 'app'), { recursive: true });
    where.runEntries.push(`"${local(name, 'app', 'run.exe')}"`);
  }
  where.runEntries.push(join(home, 'Windows', 'System32', 'SecurityHealthSystray.exe'));
  assert.deepEqual(findTrackers(where).map((t) => t.name), ['Vendor Watch', 'Hedge Time', 'KnowledgeTrack', 'Steam Teamster']);
  assert.equal(parseTracker('hedge time', where).name, 'Hedge Time');
  for (const bad of ['..', '.', 'KnowledgeTrack\\..\\..', '..\\Local']) assert.throws(() => parseTracker(bad, where), /No app called/, bad);
  assert.equal(parseTracker(home, where).app, home);
});

test('times: idle time and how long the popup is off', () => {
  assert.deepEqual(['90s', '3m', '3', ' 1.5 M ', '1h'].map(parseLimit), [90, 180, 180, 90, 3600]);
  for (const bad of ['', '5s', 'abc', '-3', '999', '3; rm x']) assert.throws(() => parseLimit(bad), /Type a time/);
  const now = new Date(2026, 0, 31, 14, 0);
  assert.equal(parseOff(undefined, now), 0);
  assert.equal(parseOff('3h', now), now.getTime() / 1000 + 3 * 3600);
  assert.equal(parseOff('tomorrow', now), new Date(2026, 1, 1).getTime() / 1000);
  for (const bad of ['soon', '5s', '30000h']) assert.throws(() => parseOff(bad, now), /how long/);
});
