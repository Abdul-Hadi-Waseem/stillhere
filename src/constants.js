import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const { version: VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const REPO = 'https://github.com/Abdul-Hadi-Waseem/stillhere';
export const INSTALL_DIR = join(homedir(), '.stillhere');
export const APP_NAME = 'StillHere.app';
export const LAUNCH_LABEL = 'stillhere.app';

export const Sound = { Speakers: 'speakers', Normal: 'normal', Off: 'off' };
/** Where someone uses Claude. The terminal gets a status line. Everyone gets the menu bar item. */
export const Use = { Terminal: 'terminal', Desktop: 'desktop', Both: 'both', None: 'none' };
export const usesStatusLine = (use) => use === Use.Terminal || use === Use.Both;

export const DEFAULTS = { limit: 120, sound: Sound.Speakers };
/** Seconds. The popup comes 25 s before the limit, so a shorter limit would nag all the time. */
export const LIMIT_RANGE = { min: 60, max: 4 * 3600 };
export const LIMIT_CHOICES = [120, 180, 300, 600, 1200];

export const ExitCode = { Ok: 0, Failed: 1, Usage: 2, Cancelled: 130 };

export const HELP = `stillhere: asks "Still here?" before you are counted as idle

  stillhere             set it up, and after that: see your day, turn the popup off, change your answers

You don't need the rest, but they are there:
  stillhere setup       change your answers
  stillhere status      what is running, today's time and counts
  stillhere off [time]  popup off, until you turn it on or for a time: 30m, 3h, tomorrow
  stillhere on          popup on
  stillhere reset [time]  count today from now, or from a time like 8:15 (when your tracker started later)
  stillhere line        one line of text, for tmux, Starship or your own prompt
  stillhere uninstall   remove everything and put your old status line back

Answers for setup, to skip the questions:
  --tracker <app>       a tracker's name or app, like Hubstaff, or none
  --limit <time>        when you are counted as idle, like 90s, 3m or 3 (minutes)
  --sound <where>       speakers (laptop speakers, even when muted), normal or off
  --claude <where>      terminal or both add the Claude Code status line; desktop or none just the menu bar item`;
