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

/** `stillhere reset`: a time today, like 8:15, 8:15am or 20:30, in seconds since 1970. No time = now. */
export function parseStart(text, now = new Date()) {
  if (text === undefined) return Math.floor(now.getTime() / 1000);
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(String(text).trim());
  let [hours, minutes] = match ? [Number(match[1]), Number(match[2] ?? 0)] : [NaN, NaN];
  const half = match?.[3]?.toLowerCase();
  if (half && hours >= 1 && hours <= 12) hours = (hours % 12) + (half === 'pm' ? 12 : 0);
  else if (half) hours = NaN;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes);
  if (!(hours <= 23 && minutes <= 59 && start <= now)) throw new Error('Type a time from earlier today, like 8:15 or 8:15am.');
  return Math.floor(start.getTime() / 1000);
}

/** When `stillhere off` ends, in seconds since 1970. 0 = until it is turned on. */
export function parseOff(text, now = new Date()) {
  if (text === undefined) return 0;
  if (text === 'tomorrow') return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() / 1000;
  const time = seconds(text);
  if (!(time >= 60 && time <= 7 * 24 * 3600)) throw new Error('Type how long, like 30m or 3h, or tomorrow.');
  return Math.floor(now.getTime() / 1000) + time;
}
