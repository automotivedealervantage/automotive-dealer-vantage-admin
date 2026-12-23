/**
 * Finds an Indian number plate in a photo and its number in the text read from it. It only suggests: the user
 * compares the number with the photo before it is used.
 */

export interface PlateHit {
  /** without spaces, e.g. DL01AB1234 */
  number: string;
  /** how much was put right to fit the pattern (0/O, 8/B, one too many ...): 0 = read as it is */
  changed: number;
}

const STATES = new Set("AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TG TN TR TS UK UP UA WB".split(" "));
const TO_DIGIT: Record<string, string> = { O: "0", Q: "0", D: "0", U: "0", C: "0", I: "1", L: "1", J: "1", T: "1", Z: "2", A: "4", S: "5", G: "6", B: "8" };
const TO_LETTER: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "4": "A", "5": "S", "6": "G", "8": "B" };

/** The series has no I or O, they look like 1 and 0. */
const TO_SERIES: Record<string, string> = { ...TO_LETTER, "0": "D", O: "D", "1": "J", I: "J" };

/** Text that fits a pattern of A (letter), S (letter of the series), 9 (digit) and fixed letters, with look-alikes put right; null if it does not fit. */
function fit(text: string, pattern: string): PlateHit | null {
  let number = "";
  let changed = 0;
  for (let i = 0; i < pattern.length; i++) {
    const want = pattern[i];
    const digit = /\d/.test(text[i]);
    const c = want === "9" ? (digit ? text[i] : TO_DIGIT[text[i]]) : want === "S" ? TO_SERIES[text[i]] ?? (digit ? undefined : text[i]) : digit ? TO_LETTER[text[i]] : text[i];
    if (!c || (want !== "9" && want !== "A" && want !== "S" && c !== want)) return null;
    if (c !== text[i]) changed++;
    number += c;
  }
  return { number, changed };
}

// longest first, so no character of a long number is dropped
const STATE_PATTERNS = ["AA99SSS9999", "AA99SS9999", "AA9SSS9999", "AA99S9999", "AA9SS9999", "AA9S9999"];
const BH_PATTERNS = ["99BH9999SS", "99BH9999S"];

/** The number in the text of one plate, or null. Only a valid state code or a BH number counts. */
export function plateNumber(text: string): PlateHit | null {
  const clean = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  // the edge of the plate or a screw can be read as one more character: also tried without each one
  const tries = [{ t: clean, extra: 0 }, ...Array.from(clean, (_, i) => ({ t: clean.slice(0, i) + clean.slice(i + 1), extra: 1 }))];
  let best: PlateHit | null = null;
  for (const { t, extra } of tries) {
    for (const pattern of [...STATE_PATTERNS, ...BH_PATTERNS]) {
      const hit = t.length === pattern.length ? fit(t.replace(/^([GR])[1I]/, "$1J"), pattern) : null;
      if (!hit) continue;
      const { number } = hit;
      if (pattern.startsWith("AA") && (!STATES.has(number.slice(0, 2)) || /^..00?(?!\d)/.test(number))) continue;
      // one-digit districts are usual in Delhi only: elsewhere a digit was probably missed
      const changed = hit.changed + extra + (/^(?!DL)[A-Z]{2}\d[A-Z]/.test(number) ? 1 : 0);
      if (changed <= 3 && (!best || changed < best.changed)) best = { number, changed };
    }
  }
  return best;
}

export interface Grey {
  data: Uint8Array;
  width: number;
  height: number;
}
export interface PlateBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface Char extends PlateBox {
  h: number;
  /** its own pixels, row by row inside the box */
  ink: number[];
}
export interface PlateLine {
  /** the letters alone, black on white in one line, ready to be read */
  picture: Grey;
  box: PlateBox;
  letters: number;
}

const LETTER_HEIGHT = 48;

/** Shapes that can be letters (or two letters that touch): dark on a lighter ground, or light on a darker one (green plates). */
function letters({ data, width, height }: Grey, light: boolean, reach: number): Char[] {
  const sum = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) for (let x = 0, row = 0; x < width; x++) sum[(y + 1) * (width + 1) + x + 1] = sum[y * (width + 1) + x + 1] + (row += data[y * width + x]);
  const ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const [y0, y1] = [Math.max(0, y - reach), Math.min(height, y + reach + 1)];
    for (let x = 0; x < width; x++) {
      const [x0, x1] = [Math.max(0, x - reach), Math.min(width, x + reach + 1)];
      const mean = (sum[y1 * (width + 1) + x1] - sum[y0 * (width + 1) + x1] - sum[y1 * (width + 1) + x0] + sum[y0 * (width + 1) + x0]) / ((x1 - x0) * (y1 - y0));
      const diff = light ? data[y * width + x] - mean : mean - data[y * width + x];
      if (diff > Math.max(6, mean * 0.08)) ink[y * width + x] = 1;
    }
  }
  const out: Char[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (ink[start] !== 1) continue;
    const found = [start];
    ink[start] = 2;
    let [x0, y0, x1, y1] = [width, height, 0, 0];
    for (let k = 0; k < found.length; k++) {
      const i = found[k];
      const x = i % width;
      const y = (i - x) / width;
      if (x < x0) x0 = x;
      if (x >= x1) x1 = x + 1;
      if (y < y0) y0 = y;
      if (y >= y1) y1 = y + 1;
      for (const [j, inside] of [[i - 1, x > 0], [i + 1, x < width - 1], [i - width, y > 0], [i + width, y < height - 1]] as const) {
        if (inside && ink[j] === 1) {
          ink[j] = 2;
          found.push(j);
        }
      }
    }
    const [w, h] = [x1 - x0, y1 - y0];
    const full = found.length / (w * h);
    if (h >= 10 && h < height * 0.6 && w / h > 0.1 && w / h < 2.6 && full > 0.15 && (full < 0.9 || w / h < 0.5)) out.push({ x0, y0, x1, y1, h, ink: found });
  }
  return out;
}

/** Letters of one height that stand side by side. */
function rowsOf(chars: Char[]): Char[][] {
  const next = new Map<Char, Char>();
  const taken = new Map<Char, number>();
  for (const a of chars) {
    let best: Char | null = null;
    for (const b of chars) {
      const gap = b.x0 - a.x1;
      if (b === a || b.x0 <= a.x0 || gap < -a.h * 0.25 || gap > a.h * 1.4 || Math.max(a.h, b.h) > Math.min(a.h, b.h) * 1.35 || Math.abs(a.y0 + a.y1 - b.y0 - b.y1) > a.h * 0.8) continue;
      if (!best || b.x0 < best.x0) best = b;
    }
    // each letter follows one letter only: the nearest
    if (best && a.x1 > (taken.get(best) ?? -1)) {
      for (const [k, v] of next) if (v === best) next.delete(k);
      next.set(a, best);
      taken.set(best, a.x1);
    }
  }
  const follows = new Set(next.values());
  return chars.filter((c) => !follows.has(c)).map((c) => {
    const row = [c];
    for (let n = next.get(c); n; n = next.get(n)) row.push(n);
    return row;
  });
}

/** The letters of the rows drawn behind each other at one height, whatever the tilt of the plate. */
function drawLine(rows: Char[][], width: number): Grey {
  const gap = Math.round(LETTER_HEIGHT * 0.16);
  const placed: { c: Char; at: number; scale: number }[] = [];
  let x = LETTER_HEIGHT / 2;
  for (const row of rows) {
    for (const c of row) {
      const scale = LETTER_HEIGHT / c.h;
      placed.push({ c, at: Math.round(x), scale });
      x += (c.x1 - c.x0) * scale + gap;
    }
    x += gap * 2;
  }
  const picture = { width: Math.ceil(x + LETTER_HEIGHT / 2), height: LETTER_HEIGHT * 2, data: new Uint8Array(0) };
  picture.data = new Uint8Array(picture.width * picture.height).fill(255);
  for (const { c, at, scale } of placed) {
    const w = c.x1 - c.x0;
    const mask = new Uint8Array(w * c.h);
    for (const i of c.ink) mask[(Math.floor(i / width) - c.y0) * w + (i % width) - c.x0] = 1;
    const cell = (cx: number, cy: number) => (cx < 0 || cy < 0 || cx >= w || cy >= c.h ? 0 : mask[cy * w + cx]);
    for (let py = 0; py < LETTER_HEIGHT; py++) {
      for (let px = 0; px < Math.round(w * scale); px++) {
        // smooth edges: the reader is trained on printed text, not on blocks
        const [sx, sy] = [(px + 0.5) / scale - 0.5, (py + 0.5) / scale - 0.5];
        const [ix, iy] = [Math.floor(sx), Math.floor(sy)];
        const [u, v] = [sx - ix, sy - iy];
        const on = (cell(ix, iy) * (1 - u) + cell(ix + 1, iy) * u) * (1 - v) + (cell(ix, iy + 1) * (1 - u) + cell(ix + 1, iy + 1) * u) * v;
        picture.data[(py + LETTER_HEIGHT / 2) * picture.width + at + px] = 255 - Math.round(on * 255);
      }
    }
  }
  return picture;
}

/** Rows (or two rows above each other) of a photo with as many letters as a number plate, the most likely first. */
export function plateLines(photo: Grey, count: number): PlateLine[] {
  const found: { rows: Char[][]; letters: number; score: number }[] = [];
  for (const light of [false, true]) {
    for (const reach of [Math.round(photo.width / 60), Math.round(photo.width / 20)]) {
      const rows = rowsOf(letters(photo, light, reach)).filter((r) => r.length >= 2 && r.length <= 14);
      const add = (list: Char[][]) => {
        const all = list.flat();
        if (all.length < 6 || all.length > 12) return;
        const heights = all.map((c) => c.h).sort((a, b) => a - b);
        const mid = heights[heights.length >> 1];
        const uneven = all.reduce((t, c) => t + Math.abs(c.h - mid), 0) / all.length / mid;
        found.push({ rows: list, letters: all.length, score: Math.abs(all.length - 9.5) * 0.5 + uneven * 20 - Math.log2(mid) * 0.5 });
      };
      for (const row of rows) add([row]);
      for (const top of rows) {
        for (const low of rows) {
          const [a, b] = [top[top.length >> 1], low[low.length >> 1]];
          const drop = (b.y0 + b.y1 - a.y0 - a.y1) / 2;
          const across = Math.min(top[top.length - 1].x1, low[low.length - 1].x1) - Math.max(top[0].x0, low[0].x0);
          if (top !== low && drop > a.h * 0.7 && drop < a.h * 2.8 && across > 0 && Math.max(a.h, b.h) < Math.min(a.h, b.h) * 1.5) add([top, low]);
        }
      }
    }
  }
  return found
    .sort((a, b) => a.score - b.score)
    .slice(0, count)
    .map((f) => {
      const all = f.rows.flat();
      const box = { x0: Math.min(...all.map((c) => c.x0)), y0: Math.min(...all.map((c) => c.y0)), x1: Math.max(...all.map((c) => c.x1)), y1: Math.max(...all.map((c) => c.y1)) };
      return { picture: drawLine(f.rows, photo.width), box, letters: f.letters };
    });
}
