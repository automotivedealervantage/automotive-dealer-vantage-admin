"use client";

import Link from "@/components/AppLink";
import { useEffect } from "react";

/** Opens the browser's print dialog once (Save as PDF) unless `auto` is false. Hidden when printing. */
export function PrintToolbar({ backHref, backLabel = "Back to report", paper = "Paper A4, landscape.", auto = true }: { backHref: string; backLabel?: string; paper?: string; auto?: boolean }) {
  useEffect(() => {
    if (!auto) return;
    const t = window.setTimeout(() => window.print(), 600);
    return () => window.clearTimeout(t);
  }, [auto]);
  return (
    <div className="print-toolbar">
      <Link href={backHref} className="btn btn-ghost">
        ← {backLabel}
      </Link>
      <span>In the print dialog choose “Save as PDF”. {paper}</span>
      <button type="button" className="btn btn-primary" onClick={() => window.print()}>
        Print / Save as PDF
      </button>
    </div>
  );
}
