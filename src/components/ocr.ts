import type { Worker } from "tesseract.js";

/** Shared by the readers of claim papers and number plates. Runs in this browser with files of this site (public/ocr). */
export async function startReader(onProgress: (part: number) => void): Promise<Worker> {
  const { createWorker } = await import("tesseract.js");
  return createWorker("eng", 1, {
    workerPath: "/ocr/worker.min.js",
    corePath: "/ocr/tesseract-core-simd-lstm.wasm.js",
    langPath: "/ocr",
    workerBlobURL: false,
    logger: (m) => m.status === "recognizing text" && onProgress(m.progress),
  });
}

export function newCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

/** The picture turned by quarter turns and scaled. */
export function turned(source: CanvasImageSource & { width: number; height: number }, turns: number, scale = 1) {
  const w = source.width * scale;
  const h = source.height * scale;
  const { canvas, ctx } = newCanvas(turns % 2 ? h : w, turns % 2 ? w : h);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turns * Math.PI) / 2);
  ctx.drawImage(source, -w / 2, -h / 2, w, h);
  return canvas;
}
