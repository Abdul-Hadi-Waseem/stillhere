import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Cancelled } from '../src/ask.js';
import { askSetup } from '../src/setup.js';

const DOWN = '\x1b[B';
const ENTER = '\r';
const HUBSTAFF = { name: 'Hubstaff', limit: 300, app: '/made/up/Hubstaff.app', known: true };
const ACME = { name: 'Acme', app: '/made/up/Acme.app', known: false };

/** Presses the keys one by one, with time for the next question to appear. */
async function answer(keys, options) {
  const input = new PassThrough();
  const output = new PassThrough();
  let text = '';
  output.on('data', (chunk) => (text += chunk));
  const result = askSetup({ input, output }, { flags: {}, current: null, trackers: [], claude: { terminal: true, desktop: true }, ...options });
  result.catch(() => {});
  for (const key of keys) {
    await sleep(30);
    input.write(key);
  }
  return { answers: await result, text };
}

test('Enter four times, nothing found: no tracker, 2 minutes, both Claudes', async () => {
  const { answers } = await answer([ENTER, ENTER, ENTER, ENTER]);
  assert.deepEqual(answers, { tracker: null, limit: 120, sound: 'speakers', use: 'both' });
});

test('a known tracker is offered first, with its usual idle time', async () => {
  const { answers, text } = await answer([ENTER, ENTER, ENTER, ENTER], { trackers: [HUBSTAFF, ACME] });
  assert.deepEqual(answers, { tracker: HUBSTAFF, limit: 300, sound: 'speakers', use: 'both' });
  assert.match(text, process.platform === 'win32' ? /Which tracker is on this PC\?[^]*Hubstaff \(found on this PC\)/ : /Hubstaff \(found on this Mac\)/);
  assert.match(text, /5 minutes \(usual for Hubstaff\)/);
});

test('another app that starts at login is only used when picked', async () => {
  assert.equal((await answer([ENTER, ENTER, ENTER, ENTER], { trackers: [ACME] })).answers.tracker, null);
  assert.equal((await answer(['1', ENTER, ENTER, ENTER, ENTER], { trackers: [ACME] })).answers.tracker, ACME);
});

test('another tracker from the list', async () => {
  const { answers } = await answer(['1', ENTER, '1', ENTER, ENTER, ENTER, ENTER]);
  assert.equal(answers.tracker.name, 'ActivTrak');
  assert.equal(answers.limit, 120);
});

test('custom idle time after a wrong one, other sound, other place', async () => {
  const { answers, text } = await answer([ENTER, '6', ENTER, 'soon\r', '4m\r', DOWN, ENTER, '2', ENTER]);
  assert.deepEqual(answers, { tracker: null, limit: 240, sound: 'normal', use: 'desktop' });
  assert.match(text, /Type a time/);
});

test('the place is detected', async () => {
  for (const [claude, use] of [[{ terminal: true }, 'terminal'], [{ desktop: true }, 'desktop'], [{}, 'none']]) {
    assert.equal((await answer([ENTER, ENTER, ENTER, ENTER], { claude })).answers.use, use);
  }
});

test('running it again starts from the current answers', async () => {
  const current = { tracker: { name: 'Acme' }, limit: 90, sound: 'off', use: 'desktop' };
  const { answers } = await answer([ENTER, ENTER, ENTER, ENTER], { current, trackers: [HUBSTAFF, ACME] });
  assert.deepEqual(answers, { tracker: ACME, limit: 90, sound: 'off', use: 'desktop' });
});

test('flags skip their questions', async () => {
  const { answers } = await answer([ENTER], { flags: { tracker: null, limit: 300, use: 'none' } });
  assert.deepEqual(answers, { tracker: null, limit: 300, sound: 'speakers', use: 'none' });
});

test('Ctrl+C cancels', async () => {
  await assert.rejects(answer([ENTER, '\x03']), Cancelled);
});
