import { isValidDate } from "./dates";

/**
 * Finds the fields of a claim form in the text of a claim paper. Works on words with their position, so it
 * reads both "Label: value" lines and tables with the value under the heading. It only suggests: a field that
 * is not clearly labelled stays empty, and the user checks every value before saving.
 */

export interface OcrWord {
  text: string;
  x0: number;
  x1: number;
}
interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * Text of a word read from a picture, without the ":" before it. The reader sometimes turns that colon into a "1"
 * (": 500.00" -> "1500.00"): a "1" that is as low as a colon, or stands where the paper is empty, is not a digit.
 */
export function wordText(symbols: { text: string; bbox: Box }[], isEmpty: (box: Box, next: Box) => boolean): string {
  let i = 0;
  while (i < symbols.length - 1) {
    const { text, bbox } = symbols[i];
    const next = symbols[i + 1].bbox;
    const low = bbox.y0 > next.y0 + (next.y1 - next.y0) * 0.2;
    if (text !== ":" && !(/^[1lI|]$/.test(text) && /\d/.test(symbols[i + 1].text) && (low || isEmpty(bbox, next)))) break;
    i++;
  }
  return (i ? ":" : "") + symbols.slice(i).map((s) => s.text).join("");
}

type PageWord = OcrWord & { y0: number; y1: number; confidence: number; top?: number; bottom?: number };
const LABEL_TOP = /^(?:claim|invoice|inv\.?|bill|lr|rso|docket|dispatch|net|grand|total|gross|parts?|labou?r|courier|transporter)$/i;
const LABEL_END = /^(?:date|dt|value|val|amount|amt|total|no|number|name|payable|charges?)[.:]*$/i;

/**
 * A narrow cell breaks its label in two ("Claim" above "value", the value beside the middle, as on the TVS claim
 * invoice): the second word is put behind the first, on the height of the value.
 */
function joinBrokenLabels(words: PageWord[]): PageWord[] {
  const out = words.map((w) => ({ ...w }));
  const mid = (w: PageWord) => (w.y0 + w.y1) / 2;
  for (const a of out) {
    if (a.top !== undefined || !LABEL_TOP.test(a.text)) continue;
    const h = a.y1 - a.y0;
    const alone = (w: PageWord) => !out.some((o) => o !== w && Math.abs(mid(o) - mid(w)) < h * 0.3 && o.x0 < w.x1 + h * 1.5 && o.x1 > w.x0 - h * 1.5);
    const b = out.find((w) => w.top === undefined && LABEL_END.test(w.text) && Math.abs(w.x0 - a.x0) < h * 0.5 && mid(w) > mid(a) + h * 0.5 && w.y0 - a.y1 < h * 0.6);
    if (!b || !alone(a) || !alone(b)) continue;
    const centre = (a.y0 + b.y1) / 2;
    const place = { top: a.y0, bottom: b.y1, y0: centre - h / 2, y1: centre + h / 2 };
    Object.assign(b, place, { x0: a.x1 + 1, x1: a.x1 + 1 + b.x1 - b.x0 });
    Object.assign(a, place);
  }
  return out;
}

/** Words of a page put into rows by their height on the paper, whatever order they came in. */
export function toLines(words: PageWord[]): (OcrLine & { y0: number; y1: number })[] {
  const rows: PageWord[][] = [];
  for (const w of joinBrokenLabels(words).sort((a, b) => a.y0 + a.y1 - (b.y0 + b.y1))) {
    const mid = (w.y0 + w.y1) / 2;
    // same row: the middle of the word lies within the row's last words
    const row = rows.find((r) => r.slice(-3).some((o) => mid > o.y0 + (o.y1 - o.y0) * 0.15 && mid < o.y1 - (o.y1 - o.y0) * 0.15));
    if (row) row.push(w);
    else rows.push([w]);
  }
  return rows.map((r) => ({
    words: r.sort((a, b) => a.x0 - b.x0),
    confidence: r.reduce((t, w) => t + w.confidence, 0) / r.length,
    y0: Math.min(...r.map((w) => w.top ?? w.y0)),
    y1: Math.max(...r.map((w) => w.bottom ?? w.y1)),
  }));
}

export interface OcrLine {
  words: OcrWord[];
  /** 0-100; 100 for the text of a digital PDF */
  confidence: number;
}
export interface OcrHit {
  value: string;
  /** index of the line the value was read from */
  line: number;
  /** where its label stands: line, and the width that belongs to it */
  label: { line: number; x0: number; x1: number };
  /** read badly, or the paper has another value for the same field */
  unsure: boolean;
  /** the paper has another value too, e.g. the invoice date beside the claim date */
  other?: string;
}
export type ClaimField = "invoiceDate" | "sapRsoNo" | "claimValue" | "courierName" | "lrNo" | "lrDate" | "partsAmount" | "labourAmount";

const LR = String.raw`(?:l\.?\s?r\.?|docket|awb|consignment|c\/n|g\.?r\.?)`;
const NO = String.raw`\s*(?:no|num|number|#)\b\.?`;
const AMT = String.raw`(?:value|amount|amt|total)`;
/** "incl. GST" / "after tax" belongs to the label, "in words" is not an amount */
const TOTAL_END = String.raw`(?:\s*\(?(?:incl?(?:uding|usive)?\b\.?|after|with)\s*(?:of\s*)?(?:all\s*)?(?:gst|tax(?:es)?)\b\)?)?(?![^\d]*\bwords)`;
const re = (s: string) => new RegExp(String.raw`(?<![a-z0-9])(?:${s})`, "gi");

/** row under a table: a total for each column, so not surely the claim value */
const TOTAL_ROW = re(String.raw`(?<!sub[\s-]*)total\b(?!\s*(?:tax|gst|cgst|sgst|igst|qty|quantity|nos?\b|items?|pcs|pieces|parts?|labou?r|discount|disc|before|value|amount|amt|job|hours?|hrs|weight|vehicles?|services?))${TOTAL_END}`);
/** Labels of each field, best first. `null` = a label of something else: it only ends the value before it. */
const LABELS: [ClaimField | null, RegExp][] = [
  ["lrDate", re(String.raw`${LR}\s*(?:date|dt)\b|dispatch(?:ed)?\s*(?:date|dt|on)\b`)],
  ["lrNo", re(`${LR}${NO}`)],
  [null, re(String.raw`(?:p\.?\s?o\.?|credit|delivery|sale|due|print(?:ed)?|registration|job\s*card|from|to)\s*(?:date|dt)\b`)],
  ["sapRsoNo", re(String.raw`(?:sap\s*)?r\s?[s5]\s?[o0]${NO}|sap\s*(?:rso|order|ref(?:erence)?|doc(?:ument)?)${NO}|sap${NO}|(?:sap\s*)?r[s5][o0](?=\s*[:\-])`)],
  ["invoiceDate", re(String.raw`claim\s*(?:date|dt)\b`)],
  ["invoiceDate", re(String.raw`(?:invoice|inv\.?|bill|r[s5][o0])\s*(?:date|dt)\b`)],
  ["claimValue", re(String.raw`(?:(?:total|net|gross|final)\s*)?claim(?:ed)?\s*(?:${AMT}|val\b\.?|cost)${TOTAL_END}|(?:total|net|gross)\s*claim\b(?!\s*(?:no|date|qty|count))${TOTAL_END}`)],
  ["partsAmount", re(String.raw`(?:total\s*)?(?:non[\s-]*profit\s*)?parts?\s*${AMT}`)],
  ["labourAmount", re(String.raw`(?:total\s*)?labou?r\s*(?:${AMT}|charges?)`)],
  ["claimValue", re(String.raw`(?:grand\s*total|(?:net|total)\s*payable(?:\s*${AMT})?|payable\s*${AMT}|${AMT}\s*payable|(?:total\s*)?invoice\s*${AMT}|(?:net|final|gross)\s*${AMT}|(?<!sub[\s-]*)total\s*(?:value|amount|amt|cost))(?!\s*before)${TOTAL_END}`)],
  ["claimValue", TOTAL_ROW],
  ["invoiceDate", re(String.raw`dated?\b`)],
  ["courierName", re(String.raw`(?:courier|transporter?|carrier)(?:\s*(?:company|name|partner|by))?(?=\s*[:\-])|(?:courier|transporter)\s*(?:company|name)|transporter(?=\s+(?!no|id|code|gst|copy|date|details?)[a-z]{2})|(?:sent|dispatched)\s*(?:by|through|via)`)],
  [null, re(String.raw`(?:invoice|claim|bill|po|gstin?|job\s*card|dealer|branch|phone|mobile|pin|hsn|remarks?|state|code)(?:\s*(?:no|code|name)\b\.?)?(?=\s*[:\-])|(?:invoice|claim|bill|job\s*card|dealer|gst)\s*(?:no|code|name)\b|qty|quantity|rate|c?gst|sgst|igst|tax(?:able)?\s*(?:value|amount)?`)],
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** letters OCR often gives for digits; only used next to real digits */
const digitsOnly = (s: string) => s.replace(/(?<=[\d.,/-])[oO]|[oO](?=[\d.,/-])/g, "0").replace(/(?<=[\d.,/-])[lI|]|[lI|](?=[\d.,/-])/g, "1");

/** First date of a text as YYYY-MM-DD, day before month as on Indian papers. "" = none. */
export function readDate(text: string): string {
  const t = digitsOnly(text);
  const make = (y: string, m: number, d: string) => {
    const v = `${y.length === 2 ? `20${y}` : y}-${String(m).padStart(2, "0")}-${d.padStart(2, "0")}`;
    return isValidDate(v) ? v : "";
  };
  const iso = /(?<!\d)(20\d{2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{1,2})(?!\d)/.exec(t);
  if (iso) return make(iso[1], Number(iso[2]), iso[3]);
  const named = /(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\-/.,']*(20\d{2}|\d{2})(?!\d)/i.exec(text);
  if (named) return make(named[3], MONTHS.indexOf(named[2].toLowerCase()) + 1, named[1]);
  const plain = /(?<!\d)(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(20\d{2}|\d{2})(?!\d)/.exec(t);
  return plain ? make(plain[3], Number(plain[2]), plain[1]) : "";
}

function moneyIn(text: string): number[] {
  // dates and percentages are not amounts; "500/-" is
  const t = digitsOnly(text.replace(/(?<![a-z])(?:rs|inr)(?![a-z])\.?/gi, " ")).replace(/\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/g, " ").replace(/\d+(?:\.\d+)?\s*%/g, " ").replace(/\/\s?-/g, " ")
    // "3, 540 .00": spaces the reader put inside a number
    .replace(/(?<=\d),\s+(?=\d{3}(?!\d))/g, ",").replace(/(?<=\d)\s*\.\s*(?=\d{2}(?!\d))/g, ".");
  return [...t.matchAll(/(?<![\d.,A-Za-z/-])\d+(?:,\d{2,3})*(?:\.\d{1,2})?(?![\d/A-Za-z-])(?!,\d)/g)].map((m) => Number(m[0].replace(/,/g, ""))).filter((n) => n > 0 && n < 1e9);
}

/** Last amount of a text ("₹ 1,23,456.50" -> "123456.5"); a total stands at the end of its row. */
export function readMoney(text: string): string {
  return String(moneyIn(text).pop() ?? "");
}

/** Amounts printed with paise, biggest first: offered when no total was recognised. */
export function amountsOf(lines: OcrLine[]): string[] {
  const all = lines.flatMap((l) => layout(l).text.replace(/\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/g, " ").match(/(?<![\d.,])\d+(?:,\d{2,3})*\.\d{2}(?![\d.%])/g) ?? []).map((a) => Number(a.replace(/,/g, "")));
  return [...new Set(all)].filter((n) => n > 0).sort((a, b) => b - a).slice(0, 6).map(String);
}

/** A reference number: letters / digits with at least three digits. */
function readRef(text: string): string {
  const m = /(?<![A-Za-z0-9])[A-Za-z0-9][A-Za-z0-9/-]{3,38}[A-Za-z0-9](?![A-Za-z0-9])/g;
  for (const [v] of text.matchAll(m)) if ((v.match(/\d/g) ?? []).length >= 3 && !readDate(v)) return v.toUpperCase();
  return "";
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function readCourier(text: string, couriers: string[]): string {
  const known = couriers.filter((c) => plain(c).length > 2 && plain(text).includes(plain(c))).sort((a, b) => b.length - a.length)[0];
  if (known) return known;
  const v = text.replace(/^[\s:.\-]+/, "").replace(/\s{2,}.*$/, "").trim();
  return /[A-Za-z]{3}/.test(v) ? v.slice(0, 80) : "";
}

const READ: Record<ClaimField, (text: string, couriers: string[]) => string> = {
  invoiceDate: readDate,
  lrDate: readDate,
  claimValue: readMoney,
  partsAmount: readMoney,
  labourAmount: readMoney,
  sapRsoNo: readRef,
  lrNo: readRef,
  courierName: readCourier,
};

interface Label {
  field: ClaimField | null;
  rank: number;
  start: number;
  end: number;
}

/** Text of a line, and the word that stands at each character. */
function layout(line: OcrLine) {
  let text = "";
  const at: number[] = [];
  line.words.forEach((w, i) => {
    if (i) {
      text += " ";
      at.push(i);
    }
    for (let k = 0; k < w.text.length; k++) at.push(i);
    text += w.text;
  });
  return { text, at };
}

function labelsOf(text: string): Label[] {
  const out: Label[] = [];
  LABELS.forEach(([field, pattern], rank) => {
    for (const m of text.matchAll(pattern)) {
      const start = m.index;
      const end = start + m[0].length;
      // an earlier (more exact) label already covers this place
      if (m[0] && !out.some((l) => start < l.end && end > l.start)) out.push({ field, rank, start, end });
    }
  });
  return out.sort((a, b) => a.start - b.start);
}

export function readClaim(lines: OcrLine[], opts: { today: string; couriers?: string[] }): Partial<Record<ClaimField, OcrHit>> {
  const couriers = opts.couriers ?? [];
  const found: Partial<Record<ClaimField, (OcrHit & { rank: number })[]>> = {};
  const rows = lines.map((l) => {
    const { text, at } = layout(l);
    return { ...l, text, at, labels: labelsOf(text) };
  });
  const add = (label: Label, value: string, line: number, place: OcrHit["label"], rank = label.rank, doubt = false) => {
    const field = label.field!;
    if (!value) return false;
    if ((field === "invoiceDate" || field === "lrDate") && value > opts.today) return false;
    (found[field] ??= []).push({ value, line, label: place, rank, unsure: doubt || rows[line].confidence < 75 });
    return true;
  };

  rows.forEach((row, i) => {
    row.labels.forEach((label, n) => {
      if (!label.field) return;
      const next = row.labels[n + 1];
      // heading of a table: the value stands under it, between the headings beside it
      const x0 = row.words[row.at[label.start]].x0;
      const x1 = row.words[row.at[label.end - 1]].x1;
      const own = row.text.slice(label.end, next?.start);
      const lineEnd = row.words[next ? Math.max(row.at[next.start] - 1, row.at[label.start]) : row.words.length - 1].x1;
      // the taxable value, tax and amount columns: the biggest, to be checked
      const totals = LABELS[label.rank][1] === TOTAL_ROW ? moneyIn(own) : [];
      if (add(label, totals.length > 1 ? String(Math.max(...totals)) : READ[label.field](own, couriers), i, { line: i, x0, x1: lineEnd }, label.rank, totals.filter((n) => n % 1).length > 1)) return;
      const before = row.labels[n - 1];
      const left = before ? (row.words[row.at[before.end - 1]].x1 + x0) / 2 : x0 - (x1 - x0);
      const right = next ? (x1 + row.words[row.at[next.start]].x0) / 2 : x1 + (x1 - x0);
      // an amount under a heading may be one row of many, so a total with its own label goes first
      for (const j of [i + 1, i + 2]) {
        const below = rows[j];
        if (!below || (below.labels.length > 1 && j === i + 1)) break;
        const text = below.words
          .filter((w) => {
            const mid = (w.x0 + w.x1) / 2;
            return mid > left && mid < right;
          })
          .map((w) => w.text)
          .join(" ");
        // a date can break too: "21-Dec-" above "2026"
        const value = READ[label.field](text, couriers) || (READ[label.field] === readDate ? readDate(`${own} ${text}`) : "");
        if (add(label, value, j, { line: i, x0: Math.max(left, 0), x1: right }, READ[label.field] === readMoney ? label.rank + LABELS.length : label.rank)) return;
      }
    });
  });

  // a courier of the dealer's own list, named anywhere on the paper
  if (!found.courierName) {
    rows.forEach((row, line) => {
      const known = couriers.filter((c) => plain(c).length > 3 && plain(row.text).includes(plain(c)))[0];
      if (known) (found.courierName ??= []).push({ value: known, line, label: { line, x0: row.words[0].x0, x1: row.words[row.words.length - 1].x1 }, rank: 99, unsure: row.confidence < 75 });
    });
  }

  const out: Partial<Record<ClaimField, OcrHit>> = {};
  for (const [field, hits] of Object.entries(found) as [ClaimField, (OcrHit & { rank: number })[]][]) {
    // the most exact label wins; of several amounts the last one, as totals come after their parts
    const best = Math.min(...hits.map((h) => h.rank));
    const top = hits.filter((h) => h.rank === best);
    const pick = READ[field] === readMoney ? top[top.length - 1] : top[0];
    // claim date and invoice date can differ: both are shown
    const other = field === "invoiceDate" ? hits.find((h) => h.value !== pick.value)?.value : undefined;
    out[field] = { other, value: pick.value, line: pick.line, label: pick.label, unsure: pick.unsure || !!other || top.some((h) => h.value !== pick.value) || (field === "claimValue" && hits.some((h) => Number(h.value) > Number(pick.value))) };
  }
  return out;
}
