"use client";

import { useEffect, useRef, useState } from "react";
import type { PSM, Worker } from "tesseract.js";
import { isRegNo, normalizeRegNo } from "@/lib/format";
import { plateLines, plateNumber, type PlateBox, type PlateHit } from "@/lib/plateOcr";
import { lookupVehicleByPlate, type PlateLookup } from "@/server/lookup.actions";
import { Icon } from "./Icon";
import { PlateCamera } from "./PlateCamera";
import { newCanvas, startReader, turned } from "./ocr";
import { Details, Notice } from "./ui";

const MAX_MB = 15;
/** long side of the picture the plate is looked for in; the smaller one for a plate that fills the photo */
const SIDES = [1600, 800];

type Found = PlateHit & { crop: string };

function greyOf(canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const px = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000;
  return { data, width, height };
}

function cropOf(photo: HTMLCanvasElement, box: PlateBox) {
  const pad = (box.y1 - box.y0) * 0.35;
  const [x0, y0] = [Math.max(0, box.x0 - pad), Math.max(0, box.y0 - pad)];
  const [w, h] = [Math.min(photo.width, box.x1 + pad) - x0, Math.min(photo.height, box.y1 + pad) - y0];
  const { canvas, ctx } = newCanvas(w, h);
  ctx.drawImage(photo, x0, y0, w, h, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

/**
 * Finds the vehicle of a job card from a photo of its number plate. The photo is read in this browser with files
 * of this site (public/ocr): it is not uploaded, saved or sent anywhere. Only the number is looked up.
 */
export function PlateScan({ branchId, onVehicle }: { branchId: string; onVehicle: (registrationNo: string, vehicle: PlateLookup) => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [camera, setCamera] = useState(false);
  const [plate, setPlate] = useState<Found | null>(null);
  const [number, setNumber] = useState("");
  const [vehicle, setVehicle] = useState<PlateLookup | null>(null);
  const worker = useRef<Promise<Worker> | null>(null);

  // reading takes seconds: what is typed or chosen meanwhile must count
  const latest = useRef({ branchId, onVehicle });
  useEffect(() => {
    latest.current = { branchId, onVehicle };
  });

  useEffect(
    () => () => {
      void worker.current?.then((w) => w.terminate()).catch(() => {});
    },
    [],
  );

  function reader() {
    worker.current ??= startReader(() => {}).then(async (w) => {
      // 7 = one line of text
      await w.setParameters({ tessedit_pageseg_mode: "7" as PSM, tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" });
      return w;
    });
    return worker.current;
  }

  async function find(input: string) {
    const registrationNo = normalizeRegNo(input);
    setVehicle(null);
    if (!isRegNo(registrationNo)) return setError("Enter the full number, e.g. DL01AB1234.");
    setError("");
    setBusy("Finding the vehicle…");
    const r = await lookupVehicleByPlate(registrationNo, latest.current.branchId).catch(() => null);
    setBusy("");
    if (!r) return setError("The vehicle could not be looked up. Check the internet connection and try again.");
    setVehicle(r);
    latest.current.onVehicle(registrationNo, r);
  }

  async function read(image: HTMLCanvasElement | ImageBitmap) {
    if (busy) return;
    setError("");
    setPlate(null);
    setVehicle(null);
    setNumber("");
    setBusy("Reading the number plate…");
    let best: Found | null = null;
    try {
      const w = await reader();
      for (const side of SIDES) {
        const photo = turned(image, 0, Math.min(3, side / Math.max(image.width, image.height)));
        for (const line of plateLines(greyOf(photo), 10)) {
          const { canvas, ctx } = newCanvas(line.picture.width, line.picture.height);
          const pixels = ctx.createImageData(canvas.width, canvas.height);
          line.picture.data.forEach((v, i) => pixels.data.set([v, v, v, 255], i * 4));
          ctx.putImageData(pixels, 0, 0);
          const hit = plateNumber((await w.recognize(canvas)).data.text);
          if (hit && (!best || hit.changed < best.changed)) best = { ...hit, crop: cropOf(photo, line.box) };
          if (best?.changed === 0) break;
        }
        if (best) break;
      }
    } catch (e) {
      console.error(e);
      // a reader that failed to start is started again next time
      worker.current = null;
      return setError("The picture could not be read in this browser. Type the number instead.");
    } finally {
      setBusy("");
    }
    if (!best) return setError("No number plate was read. Capture it again, closer and straight with the full plate in the picture, or type the number.");
    setPlate(best);
    setNumber(best.number);
    await find(best.number);
  }

  /** Only when the camera cannot be opened. */
  async function readFile(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("Choose a photo (JPG, PNG or WEBP).");
    if (file.size > MAX_MB * 1048576) return setError(`The photo is larger than ${MAX_MB} MB.`);
    const image = await createImageBitmap(file).catch(() => null);
    if (!image) return setError("This photo cannot be opened here. Save it as JPG or PNG, or take a screenshot of it.");
    await read(image);
  }

  function openCamera() {
    setError("");
    setCamera(true);
    // the reader gets ready while the camera is pointed
    reader().catch(() => {
      worker.current = null;
    });
  }

  return (
    <div className="form-section">
      <div className="form-section-title">Scan the number plate (optional)</div>
      <button type="button" className="btn btn-primary" data-busy={!!busy || undefined} disabled={!!busy} onClick={openCamera}>
        <Icon name="camera" size={18} />
        {busy || (plate || error ? "Capture again" : "Capture number plate")}
      </button>
      <p style={{ margin: "8px 0 0", fontSize: 12.5, color: "var(--ink-mute)" }}>
        The vehicle and customer details fill in from your records. The picture is read on this device only, it is not uploaded or saved.
      </p>
      {camera && (
        <PlateCamera
          onPicture={(picture) => {
            setCamera(false);
            void read(picture);
          }}
          onFile={(file) => {
            setCamera(false);
            void readFile(file);
          }}
          onCancel={() => setCamera(false)}
        />
      )}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: 12, marginTop: 12 }}>
        {plate && (
          // eslint-disable-next-line @next/next/no-img-element -- made in the browser from the picture
          <img src={plate.crop} alt="Number plate in the photo" style={{ height: 64, maxWidth: 260, objectFit: "contain", borderRadius: 6 }} />
        )}
        <div className="field" style={{ width: 200 }}>
          <label htmlFor="plate-number">
            Number on the plate
          </label>
          <input
            id="plate-number"
            className="input"
            value={number}
            maxLength={15}
            autoComplete="off"
            placeholder="DL01AB1234"
            onChange={(e) => setNumber(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (!busy) void find(number);
            }}
          />
        </div>
        <button type="button" className="btn btn-secondary" disabled={!!busy || !number.trim()} onClick={() => void find(number)}>
          Find vehicle
        </button>
      </div>
      <div aria-live="polite" style={{ marginTop: 12 }}>
        {error && <Notice kind="error">{error}</Notice>}
        {plate && !error && (
          <Notice kind="warn">
            <b>{plate.changed ? "The plate was not clear. " : ""}Compare the number with the photo.</b> If a character is wrong, correct it and press Find vehicle.
          </Notice>
        )}
        {vehicle && (
          <>
            <Notice kind={vehicle.found ? "success" : "info"}>{vehicle.message}</Notice>
            {vehicle.details.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <Details items={vehicle.details} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
