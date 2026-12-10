"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "./Icon";

/** The less used filters, folded behind one button; open when one of them is in use. */
export function FilterMore({ count, children }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(count > 0);
  return (
    <>
      <button type="button" className="btn btn-secondary filter-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Icon name="filter" size={15} /> Filters{count > 0 ? ` (${count})` : ""}
      </button>
      <div className="filter-more" hidden={!open}>
        {children}
      </div>
    </>
  );
}
