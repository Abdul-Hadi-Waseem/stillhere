import { emitKeypressEvents } from 'node:readline';
import { createInterface } from 'node:readline/promises';

const CODES = { bold: 1, dim: 2, red: 31, green: 32, yellow: 33, cyan: 36 };
const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
export const paint = (style, text) => (useColor ? `\x1b[${CODES[style]}m${text}\x1b[0m` : text);

const CLEAR = '\x1b[2K';
const up = (rows) => `\x1b[${rows}A`;

/** Ctrl+C in a question. */
export class Cancelled extends Error {}

/**
 * Arrow-key menu: ↑/↓ move, Enter selects, 1–9 jump. `parseCustom` adds a Custom… row and throws to reject an answer.
 * Afterwards the menu folds into one `✔ Prompt: answer` line. Returns the chosen value.
 */
export async function choose({ input, output }, prompt, choices, defaultIndex = 0, parseCustom) {
  const rows = choices.map((c, i) => (i === defaultIndex ? `${c.label}  ${paint('dim', '(default)')}` : c.label));
  if (parseCustom) rows.push('Custom…');
  let current = defaultIndex;
  const draw = () => rows.forEach((row, i) => output.write(`${CLEAR}${i === current ? paint('cyan', `  ❯ ${row}`) : `    ${row}`}\n`));

  output.write(`\x1b[?25l${paint('bold', `? ${prompt}`)} ${paint('dim', '(↑/↓ move · Enter select)')}\n`);
  draw();
  const picked = await new Promise((done, fail) => {
    emitKeypressEvents(input);
    input.setRawMode?.(true);
    input.resume();
    const finish = (then) => {
      input.off('keypress', onKey);
      input.setRawMode?.(false);
      input.pause();
      output.write('\x1b[?25h');
      then();
    };
    const onKey = (text, key) => {
      if (key?.ctrl && key.name === 'c') return finish(() => fail(new Cancelled()));
      if (key?.name === 'return' || key?.name === 'enter') return finish(() => done(current));
      if (key?.name === 'up') current = (current - 1 + rows.length) % rows.length;
      else if (key?.name === 'down') current = (current + 1) % rows.length;
      else if (/^[1-9]$/.test(text ?? '') && Number(text) <= rows.length) current = Number(text) - 1;
      else return;
      output.write(up(rows.length));
      draw();
    };
    input.on('keypress', onKey);
  });

  output.write(up(rows.length + 1) + `${CLEAR}\n`.repeat(rows.length + 1) + up(rows.length + 1));
  const choice = choices[picked] ?? (await askCustom({ input, output }, prompt, parseCustom));
  output.write(`  ${paint('green', '✔')} ${prompt.replace(/\?$/, '')}: ${paint('bold', choice.label)}\n`);
  return choice.value;
}

async function askCustom({ input, output }, prompt, parse) {
  for (;;) {
    const rl = createInterface({ input, output, terminal: true });
    const cancelled = new Promise((_, fail) => rl.once('SIGINT', () => fail(new Cancelled())));
    try {
      const text = await Promise.race([rl.question(`  ${prompt}: `), cancelled]);
      return { value: parse(text), label: text.trim() };
    } catch (err) {
      if (err instanceof Cancelled) throw err;
      output.write(`  ${paint('red', '✖')} ${err.message}\n`);
    } finally {
      rl.close();
    }
  }
}
