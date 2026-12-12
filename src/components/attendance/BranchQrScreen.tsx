"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/loader/GlobalLoader";
import type { BranchQr } from "@/server/modules/attendanceQr.actions";

/** Full-size rotating QR for a screen at the branch. */
export function BranchQrScreen({ load }: { load: () => Promise<BranchQr> }) {
  const [qr, setQr] = useState<BranchQr | null>(null);
  const [now, setNow] = useState(0);
  const nextAt = useRef(0);
  const [deadline, setDeadline] = useState(0);
  const busy = useRef(false);
  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const next = await load();
      setQr(next);
      nextAt.current = Date.now() + (next.ok ? (next.nextInMs ?? 30000) + 300 : 15000);
      setDeadline(nextAt.current);
    } catch {
      setQr({ ok: false, error: "Could not reach the server. Retrying…" });
      nextAt.current = Date.now() + 5000;
      setDeadline(nextAt.current);
    } finally {
      busy.current = false;
    }
  }, [load]);
  useEffect(() => {
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= nextAt.current) refresh();
    }, 1000);
    const first = setTimeout(refresh, 0);
    return () => {
      clearInterval(id);
      clearTimeout(first);
    };
  }, [refresh]);
  if (!qr)
    return (
      <div className="adv-page-loading">
        <Spinner large />
        Loading the QR code…
      </div>
    );
  if (!qr.ok) return <div className="notice notice-error">{qr.error}</div>;
  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  return (
    <div style={{ display: "grid", justifyItems: "center", gap: 12, padding: "12px 0" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qr.image} alt="Branch attendance QR code" width={360} height={360} style={{ width: "min(360px, 80vw)", height: "auto", imageRendering: "pixelated" }} />
      <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: 8, fontFamily: "var(--font-mono, monospace)" }}>{qr.code}</div>
      <div className="muted">{now ? `New code in ${left} s · ` : ""}scan in the ADV Attendance app at Punch In / Punch Out</div>
    </div>
  );
}
