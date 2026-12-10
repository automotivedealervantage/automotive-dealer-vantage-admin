"use client";

import { useState, type ReactNode } from "react";

export interface SectionTab {
  key: string;
  label: string;
  /** small number after the label, e.g. how many files */
  count?: number;
  content: ReactNode;
}

/**
 * One category of a record at a time: the tabs sit on top, so the user picks
 * what to see instead of scrolling through every card. All panels stay
 * mounted, so a half-filled form keeps its values when switching tabs.
 */
export function SectionTabs({ tabs, initial }: { tabs: (SectionTab | false | null | undefined)[]; initial?: string }) {
  const list = tabs.filter((t): t is SectionTab => !!t);
  const start = Math.max(
    0,
    list.findIndex((t) => t.key === initial),
  );
  const [active, setActive] = useState(start);
  if (list.length === 1) return <>{list[0].content}</>;
  return (
    <div>
      <div className="section-tabs" role="tablist" aria-label="Record sections">
        {list.map((t, i) => (
          <button key={t.key} type="button" role="tab" id={`rtab-${t.key}`} aria-selected={i === active} aria-controls={`rpanel-${t.key}`} className="section-tab" onClick={() => setActive(i)}>
            {t.label}
            {t.count !== undefined && <span className="tab-count">({t.count})</span>}
          </button>
        ))}
      </div>
      {list.map((t, i) => (
        <div key={t.key} id={`rpanel-${t.key}`} role="tabpanel" aria-labelledby={`rtab-${t.key}`} hidden={i !== active} className="stack">
          {t.content}
        </div>
      ))}
    </div>
  );
}
