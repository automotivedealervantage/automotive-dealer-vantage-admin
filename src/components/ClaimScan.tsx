"use client";

import { useEffect, useRef, useState } from "react";
import type { PSM, Worker } from "tesseract.js";
import { amountsOf, readClaim, toLines, wordText, type ClaimField, type OcrHit } from "@/lib/claimOcr";
import { formatDate, todayIST } from "@/lib/dates";
import type { FieldDef, FormValues } from "@/lib/forms";
import { money } from "@/lib/format";
import { Icon } from "./Icon";
import { Notice } from "./ui";
import { useFileDrop } from "./useFileDrop";

const MAX_MB = 15;
const MAX_PAGES = 5;
/** long side of the picture that is read: about 200 dpi of an A4 page */
const SIDE = 2400;

type Line = ReturnType<typeof toLines>[number] & { page: number };
interface Result {
  name: string;
  hits: Partial<Record<ClaimField, OcrHit & { crop: string }>>;
  text: string;
  /** to choose the claim value from when it was not recognised */
  amounts: string[];
  /** a photo or scan (can be turned); false = the text of a digital PDF */
  scanned: boolean;
  morePages: boolean;
}

function newCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

function turned(source: CanvasImageSource & { width: number; height: number }, turns: number, scale = 1) {
  const w = source.width * scale;
  const h = source.height * scale;
  const { canvas, ctx } = newCanvas(turns % 2 ? h : w, turns % 2 ? w : h);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turns * Math.PI) / 2);
  ctx.drawImage(source, -w / 2, -h / 2, w, h);
  return canvas;
}

/** Small picture of the label and value on the paper, so the user can compare without opening it. */
function cropOf(page: HTMLCanvasElement, hit: OcrHit, lines: Line[]) {
  const line = lines[hit.line];
  // a heading can be the last row of the page before
  const top = lines[hit.label.line].page === line.page ? lines[hit.label.line] : line;
  const pad = (line.y1 - line.y0) * 0.15;
  const x0 = Math.max(0, hit.label.x0 - pad);
  const x1 = Math.min(page.width, hit.label.x1 + pad);
  const y0 = Math.max(0, top.y0 - pad);
  const height = Math.min(page.height, line.y1 + pad) - y0;
  const { canvas, ctx } = newCanvas(x1 - x0, height);
  ctx.drawImage(page, x0, y0, x1 - x0, height, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

/**
 * Fills the claim form from a photo or PDF of the claim paper. Everything runs in this browser with files of
 * this site (public/ocr): the paper is not uploaded, saved or sent anywhere.
 */
export function ClaimScan({ fields, values, couriers, onRead, onUse }: { fields: FieldDef[]; values: FormValues; couriers: string[]; onRead: (values: FormValues) => void; onUse: (field: string, value: string) => void }) {
  // the FSC tax invoice (the form with parts / labour) never carries courier or LR details
  const isFsc = fields.some((f) => f.name === "partsAmount");
  const wanted = fields.filter((f) => ["invoiceDate", "sapRsoNo", "claimValue", "partsAmount", "labourAmount", ...(isFsc ? [] : ["courierName", "lrNo", "lrDate"])].includes(f.name));
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const last = useRef<{ file: File; turns: number } | null>(null);
  const worker = useRef<Promise<Worker> | null>(null);
  const page = useRef("");

  // reading takes seconds: what is typed meanwhile must count as typed
  const latest = useRef(onRead);
  useEffect(() => {
    latest.current = onRead;
  });

  useEffect(
    () => () => {
      void worker.current?.then((w) => w.terminate()).catch(() => {});
    },
    [],
  );

  function reader() {
    worker.current ??= import("tesseract.js").then(async ({ createWorker }) => {
      const w = await createWorker("eng", 1, {
        workerPath: "/ocr/worker.min.js",
        corePath: "/ocr/tesseract-core-simd-lstm.wasm.js",
        langPath: "/ocr",
        workerBlobURL: false,
        logger: (m) => m.status === "recognizing text" && setProgress(`Reading ${page.current}: ${Math.round(m.progress * 100)}%`),
      });
      // 11 = separate pieces of text: labels broken over two lines stay readable, toLines() builds the rows
      await w.setParameters({ tessedit_pageseg_mode: "11" as PSM });
      return w;
    });
    return worker.current;
  }

  /** Words of a picture, and the picture straightened by the reader (the places of the words belong to it). */
  async function recognise(canvas: HTMLCanvasElement) {
    const { data } = await (await reader()).recognize(canvas, { rotateAuto: true }, { blocks: true, imageColor: true });
    if (!data.imageColor) throw new Error("The reader returned no picture");
    const image = new Image();
    image.src = data.imageColor;
    await image.decode();
    const straight = turned(image, 0);
    const ctx = straight.getContext("2d", { willReadFrequently: true })!;
    const shades = (x: number, y: number, w: number, h: number) => {
      const px = ctx.getImageData(x, y, Math.max(1, w), Math.max(1, h)).data;
      const out: number[] = [];
      for (let i = 0; i < px.length; i += 4) out.push(px[i] + px[i + 1] + px[i + 2]);
      return out;
    };
    const words = (data.blocks ?? [])
      .flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)))
      .filter((w) => /[A-Za-z0-9:]/.test(w.text))
      .map((w) => ({
        text: wordText(w.symbols, (box, next) => {
          const ink = shades(next.x0, next.y0, next.x1 - next.x0, next.y1 - next.y0);
          return Math.min(...shades(box.x0 + 2, box.y0, box.x1 - box.x0 - 4, box.y1 - box.y0)) > (Math.min(...ink) + Math.max(...ink)) / 2;
        }),
        ...w.bbox,
        confidence: w.confidence,
      }));
    return { words, canvas: straight };
  }

  async function read(file: File | undefined, turns: number) {
    if (!file || progress) return;
    setError("");
    setResult(null);
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (!isPdf && !file.type.startsWith("image/")) return setError("Choose a photo (JPG, PNG, WEBP) or a PDF.");
    if (file.size > MAX_MB * 1048576) return setError(`The file is larger than ${MAX_MB} MB.`);
    last.current = { file, turns };
    page.current = "the paper";
    setProgress("Opening the paper…");
    try {
      const pages: HTMLCanvasElement[] = [];
      const lines: Line[] = [];
      let scanned = !isPdf;
      let morePages = false;
      let digital = false;
      if (isPdf) {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/ocr/pdf.worker.min.mjs";
        const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: "/ocr/wasm/", standardFontDataUrl: "/ocr/fonts/" });
        try {
          const pdf = await task.promise;
          morePages = pdf.numPages > MAX_PAGES;
          for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
            page.current = `page ${n} of ${Math.min(pdf.numPages, MAX_PAGES)}`;
            const p = await pdf.getPage(n);
            const size = p.getViewport({ scale: 1 });
            const viewport = p.getViewport({ scale: SIDE / Math.max(size.width, size.height) });
            const { canvas } = newCanvas(viewport.width, viewport.height);
            await p.render({ canvas, viewport }).promise;
            const items = (await p.getTextContent()).items.flatMap((i) => ("str" in i && i.str.trim() ? [i] : []));
            if (items.reduce((t, i) => t + i.str.length, 0) > 40 || digital) {
              // digital PDF: its own text, exact. Its last page is often empty or only signed, not a scan.
              digital = true;
              const words = items.flatMap((i) => {
                const [x, y] = viewport.convertToViewportPoint(i.transform[4], i.transform[5]);
                const height = Math.hypot(i.transform[2], i.transform[3]) * viewport.scale;
                const perChar = (i.width * viewport.scale) / i.str.length;
                return [...i.str.matchAll(/\S+/g)].map((m) => ({ text: m[0], x0: x + m.index * perChar, x1: x + (m.index + m[0].length) * perChar, y0: y - height, y1: y, confidence: 100 }));
              });
              lines.push(...toLines(words).map((l) => ({ ...l, page: pages.length })));
              pages.push(canvas);
            } else {
              scanned = true;
              const r = await recognise(turned(canvas, turns));
              lines.push(...toLines(r.words).map((l) => ({ ...l, page: pages.length })));
              pages.push(r.canvas);
            }
          }
        } finally {
          void task.destroy();
        }
      } else {
        const image = await createImageBitmap(file).catch(() => null);
        if (!image) return setError("This picture cannot be opened here. Save it as JPG or PNG, or take a screenshot of it.");
        const r = await recognise(turned(image, turns, Math.min(2, SIDE / Math.max(image.width, image.height))));
        lines.push(...toLines(r.words).map((l) => ({ ...l, page: 0 })));
        pages.push(r.canvas);
      }
      const names = new Set(wanted.map((f) => f.name));
      const hits = Object.fromEntries(
        Object.entries(readClaim(lines, { today: todayIST(), couriers }))
          .filter(([field]) => names.has(field))
          .map(([field, hit]) => [field, { ...hit, crop: cropOf(pages[lines[hit.line].page], hit, lines) }]),
      );
      setResult({ name: file.name, hits, amounts: hits.claimValue && !hits.claimValue.unsure ? [] : amountsOf(lines), text: lines.map((l) => l.words.map((w) => w.text).join(" ")).join("\n"), scanned, morePages });
      latest.current(Object.fromEntries(Object.entries(hits).map(([field, hit]) => [field, hit.value])));
    } catch (e) {
      console.error(e);
      // a reader that failed to start is started again next time
      worker.current = null;
      setError(e instanceof Error && e.name === "PasswordException" ? "This PDF has a password. Save a copy without the password." : "The paper could not be read in this browser. Try again, or fill the form by hand.");
    } finally {
      setProgress("");
    }
  }

  const drop = useFileDrop((files) => void read(files[0], 0), !!progress);
  const show = (f: FieldDef, v: string) => (f.type === "date" ? formatDate(v) : f.type === "money" ? money(Number(v)) : v);
  const missing = result ? wanted.filter((f) => !result.hits[f.name as ClaimField]) : [];

  return (
    <div className="form-section">
      <div className="form-section-title">Fill from the claim paper (optional)</div>
      <div className={`dropzone${drop.over ? " is-over" : ""}`} {...drop.area}>
        <Icon name="upload" size={22} style={{ flexShrink: 0 }} />
        <span>
          <strong>{progress || "Choose, drop or paste a photo or PDF of the claim paper"}</strong>
          <small>Read on this device only: the paper is not uploaded or saved. Printed text works; handwriting mostly does not.</small>
        </span>
        <input
          type="file"
          accept="image/*,application/pdf"
          aria-label="Photo or PDF of the claim paper"
          disabled={!!progress}
          onChange={(e) => {
            void read(e.target.files?.[0], 0);
            e.target.value = "";
          }}
        />
      </div>
      <div aria-live="polite" style={{ marginTop: 12 }}>
        {error && <Notice kind="error">{error}</Notice>}
        {result && (
          <>
            <Notice kind="warn">
              {Object.keys(result.hits).length ? <b>Compare every value with the paper before saving. </b> : <b>No claim details were recognised in {result.name}. </b>}
              {missing.length > 0 && <>Not found, enter by hand: {missing.map((f) => f.label).join(", ")}. </>}
              {result.morePages && <>Only the first {MAX_PAGES} pages were read. </>}
              {result.scanned && (
                <button type="button" className="btn btn-ghost btn-sm" disabled={!!progress} onClick={() => last.current && void read(last.current.file, (last.current.turns + 1) % 4)}>
                  Paper is sideways? Turn and read again
                </button>
              )}
            </Notice>
            {Object.keys(result.hits).length > 0 && (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">Field</th>
                      <th scope="col">Read</th>
                      <th scope="col">On the paper</th>
                      <th scope="col">Form</th>
                    </tr>
                  </thead>
                  <tbody>
                    {wanted.map((f) => {
                      const hit = result.hits[f.name as ClaimField];
                      if (!hit) return null;
                      return (
                        <tr key={f.name}>
                          <th scope="row" style={{ textAlign: "left" }}>
                            {f.label}
                          </th>
                          <td>
                            <b>{show(f, hit.value)}</b>
                            {hit.unsure && <small className="text-red" style={{ display: "block" }}>{hit.other ? "The paper has another date too" : "Not clear, check carefully"}</small>}
                            {hit.other && (
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onUse(f.name, hit.other!)}>
                                Use {show(f, hit.other)}
                              </button>
                            )}
                          </td>
                          <td>
                            {/* eslint-disable-next-line @next/next/no-img-element -- made in the browser from the chosen file */}
                            <img src={hit.crop} alt={`Row of the paper with ${f.label}`} style={{ minWidth: 180, maxWidth: 420, width: "100%", maxHeight: 70, objectFit: "contain", objectPosition: "left" }} />
                          </td>
                          <td>
                            {values[f.name] === hit.value ? (
                              "Filled"
                            ) : (
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onUse(f.name, hit.value)}>
                                {values[f.name] ? "Replace mine" : "Use this"}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {result.amounts.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 10 }}>
                <span>Which one is the claim value?</span>
                {result.amounts.map((a) => (
                  <button key={a} type="button" className={`btn btn-sm ${values.claimValue === a ? "btn-primary" : "btn-secondary"}`} aria-pressed={values.claimValue === a} onClick={() => onUse("claimValue", a)}>
                    {money(Number(a))}
                  </button>
                ))}
              </div>
            )}
            {result.text && (
              <details style={{ marginTop: 10 }}>
                <summary style={{ cursor: "pointer" }}>All text read (to copy from)</summary>
                <pre style={{ whiteSpace: "pre-wrap", maxHeight: 240, overflow: "auto", fontSize: 12.5 }}>{result.text}</pre>
              </details>
            )}
          </>
        )}
      </div>
    </div>
  );
}
