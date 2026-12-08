"use client";

import Link from "next/link";
import { useEffect } from "react";

/** Opens the browser's print dialog once (Save as PDF). Hidden when printing. */
export function PrintToolbar({ backHref }: { backHref: string }) {
  useEffect(() => {
    const t = window.setTimeout(() => window.print(), 600);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div className="print-toolbar">
      <Link href={backHref} className="btn btn-ghost">
        ← Back to report
      </Link>
      <span>In the print dialog choose “Save as PDF”. Paper A4, landscape.</span>
      <button type="button" className="btn btn-primary" onClick={() => window.print()}>
        Print / Save as PDF
      </button>
    </div>
  );
}
