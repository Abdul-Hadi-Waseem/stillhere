import { LIMIT_RANGE } from './constants.js';

/** `90s`, `3m`, `3h`, or a plain number in minutes → seconds. NaN for anything else. */
function seconds(text) {
  const match = /^(\d+(?:\.\d+)?)\s*(s|m|h)?$/i.exec(String(text).trim());
  return match ? Math.round(Number(match[1]) * { s: 1, m: 60, h: 3600 }[(match[2] ?? 'm').toLowerCase()]) : NaN;
}

export function parseLimit(text) {
  const limit = seconds(text);
  if (!(limit >= LIMIT_RANGE.min && limit <= LIMIT_RANGE.max)) throw new Error('Type a time from 1 minute to 4 hours, like 90s or 3m.');
  return limit;
}

export function formatLimit(limit) {
  if (limit % 60) return `${limit} seconds`;
  return limit === 60 ? '1 minute' : `${limit / 60} minutes`;
}

/** When `stillhere off` ends, in seconds since 1970. 0 = until it is turned on. */
export function parseOff(text, now = new Date()) {
  if (text === undefined) return 0;
  if (text === 'tomorrow') return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() / 1000;
  const time = seconds(text);
  if (!(time >= 60 && time <= 7 * 24 * 3600)) throw new Error('Type how long, like 30m or 3h, or tomorrow.');
  return Math.floor(now.getTime() / 1000) + time;
}
