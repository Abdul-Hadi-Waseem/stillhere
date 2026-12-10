import { choose, paint } from './ask.js';
import { DEFAULTS, LIMIT_CHOICES, Sound, Use } from './constants.js';
import { formatLimit, parseLimit } from './times.js';
import { TRACKERS, parseTracker } from './trackers.js';

const SOUNDS = [
  { value: Sound.Speakers, label: process.platform === 'win32' ? 'Speakers, even when muted' : 'Laptop speakers, even when muted' },
  { value: Sound.Normal, label: 'Wherever sound plays now' },
  { value: Sound.Off, label: 'No sound, just the popup' },
];
const USES = [
  { value: Use.Terminal, label: 'In the terminal (adds a Claude Code status line)' },
  { value: Use.Desktop, label: 'Claude Desktop' },
  { value: Use.Both, label: 'Both (adds a Claude Code status line)' },
  { value: Use.None, label: 'I don’t use Claude' },
];
const OTHER = Symbol('another tracker');
const COMPUTER = process.platform === 'win32' ? 'PC' : 'Mac';

async function askTracker(io, found, current) {
  const choices = found.map((t) => ({ value: t, label: t.known ? `${t.name} (found on this ${COMPUTER})` : t.name }));
  choices.push({ value: OTHER, label: 'Another tracker' }, { value: null, label: 'No tracker, just remind me' });
  let preferred = current ? choices.findIndex((c) => (c.value?.name ?? null) === (current.tracker?.name ?? null)) : -1;
  if (preferred < 0) preferred = found[0]?.known ? 0 : choices.length - 1;
  const picked = await choose(io, `Which tracker is on this ${COMPUTER}?`, choices, preferred);
  if (picked !== OTHER) return picked;
  return choose(io, 'Which one?', TRACKERS.map((t) => ({ value: parseTracker(t.name), label: t.name })), 0, parseTracker);
}

/**
 * Asks whatever the flags did not answer. It starts from the current answers, then from what was found on this Mac:
 * `trackers` from trackers.js and `claude` from claude.js.
 */
export async function askSetup(io, { flags, current, trackers, claude }) {
  const answers = { ...flags };
  if (answers.tracker === undefined) answers.tracker = await askTracker(io, trackers, current);

  if (answers.limit === undefined) {
    const { tracker } = answers;
    const same = current && (current.tracker?.name ?? null) === (tracker?.name ?? null);
    const preferred = (same ? current.limit : tracker?.limit) ?? DEFAULTS.limit;
    const limits = [...new Set([...LIMIT_CHOICES, preferred])].sort((a, b) => a - b);
    const choices = limits.map((value) => ({ value, label: formatLimit(value) + (value === tracker?.limit ? ` (usual for ${tracker.name})` : '') }));
    io.output.write(`  ${paint('dim', 'How long without typing or mouse until you are counted as idle? The popup comes 25 seconds before.')}\n`);
    answers.limit = await choose(io, 'Idle time', choices, limits.indexOf(preferred), parseLimit);
  }
  if (answers.sound === undefined) {
    answers.sound = await choose(io, 'Sound', SOUNDS, Math.max(0, SOUNDS.findIndex((s) => s.value === current?.sound)));
  }
  if (answers.use === undefined) {
    const preferred = current?.use ?? detectedUse(claude);
    answers.use = await choose(io, 'Where do you use Claude?', USES, USES.findIndex((u) => u.value === preferred));
  }
  return answers;
}

export function detectedUse({ terminal, desktop }) {
  if (terminal && desktop) return Use.Both;
  return terminal ? Use.Terminal : desktop ? Use.Desktop : Use.None;
}
