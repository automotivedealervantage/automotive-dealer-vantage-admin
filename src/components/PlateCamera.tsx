"use client";

import { useEffect, useRef, useState } from "react";

/** Live back camera for a number plate: one tap takes the picture. A photo can be chosen only when the camera does not open. */
export function PlateCamera({ onPicture, onFile, onCancel }: { onPicture: (picture: HTMLCanvasElement) => void; onFile: (file: File | undefined) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [round, setRound] = useState(0);
  const [live, setLive] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    const run = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera");
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      if (stopped || !video.current) return s.getTracks().forEach((t) => t.stop());
      stream = s;
      video.current.srcObject = s;
      await video.current.play().catch(() => {});
    };
    run().catch((e: unknown) => {
      if (stopped) return;
      const name = e instanceof DOMException ? e.name : "";
      setProblem(
        name === "NotAllowedError"
          ? "The camera is blocked. Open your browser's site settings (the icon beside the address), set Camera to Allow, then try again."
          : name === "NotReadableError"
            ? "Another app is using the camera. Close it, then try again."
            : "No camera could be opened on this device.",
      );
    });
    return () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [round]);

  const close = useRef(onCancel);
  useEffect(() => {
    close.current = onCancel;
  });
  useEffect(() => {
    cancel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function take() {
    const v = video.current;
    if (!v?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    onPicture(canvas);
  }

  return (
    <div className="modal-backdrop" style={{ padding: 12 }}>
      <div className="modal plate-camera" role="dialog" aria-modal="true" aria-labelledby="plate-camera-title">
        <h2 id="plate-camera-title">Capture the number plate</h2>
        {problem ? (
          <p role="alert">{problem}</p>
        ) : (
          <>
            <video ref={video} playsInline muted autoPlay onLoadedData={() => setLive(true)} />
            <p>Hold the phone close and straight, with the full plate in the picture.</p>
          </>
        )}
        <div className="plate-camera-actions">
          <button ref={cancel} type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          {problem && (
            <label className="btn btn-secondary">
              Choose a photo
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!problem && !live}
            onClick={
              problem
                ? () => {
                    setProblem("");
                    setLive(false);
                    setRound((n) => n + 1);
                  }
                : take
            }
          >
            {problem ? "Try again" : live ? "Capture" : "Opening camera…"}
          </button>
        </div>
      </div>
    </div>
  );
}
