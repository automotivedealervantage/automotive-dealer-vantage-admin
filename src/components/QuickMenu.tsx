"use client";

import Link from "@/components/AppLink";
import { useEffect, useRef, useState } from "react";
import type { NavGroup } from "@/lib/permissions";
import { Icon } from "./Icon";

/**
 * TVS-portal style menu: colour category tiles on top, the chosen
 * category's pages as icon tiles below, and a search across every page.
 */
export function QuickMenu({ nav, activeHref, onClose }: { nav: NavGroup[]; activeHref?: string; onClose: () => void }) {
  const start = Math.max(
    0,
    nav.findIndex((g) => g.items.some((i) => i.href === activeHref)),
  );
  const [cat, setCat] = useState(start);
  const [q, setQ] = useState("");
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    search.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const term = q.trim().toLowerCase();
  const groups = term
    ? nav.map((g) => ({ ...g, items: g.items.filter((i) => i.label.toLowerCase().includes(term) || g.title.toLowerCase().includes(term)) })).filter((g) => g.items.length)
    : nav[cat]
      ? [nav[cat]]
      : [];

  return (
    <>
      <div className="qm-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="qm-panel" role="dialog" aria-modal="true" aria-label="Menu">
        <div className="qm-head">
          <h2>Menu</h2>
          <label className="qm-search">
            <Icon name="search" size={16} aria-hidden="true" />
            <span className="sr-only">Search pages</span>
            <input ref={search} type="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <button type="button" className="qm-close" aria-label="Close menu" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>

        <div className="qm-cats" role="tablist" aria-label="Menu categories">
          {nav.map((g, i) => (
            <button
              key={g.title}
              type="button"
              role="tab"
              aria-selected={!term && i === cat}
              className={`qm-cat cat-${g.tone}`}
              title={g.title}
              onClick={() => {
                setCat(i);
                setQ("");
              }}
            >
              <Icon name={g.icon} size={26} />
              <span>{g.short}</span>
            </button>
          ))}
        </div>

        <div className="qm-items">
          {groups.length === 0 && <p className="qm-empty">No page matches “{q}”.</p>}
          {groups.map((g) => (
            <section key={g.title} className={`cat-${g.tone}`}>
              <h3>{g.title}</h3>
              <div className="qm-grid">
                {g.items.map((i) => (
                  <Link key={i.href} href={i.href} className={`qm-item${i.href === activeHref ? " is-active" : ""}`} aria-current={i.href === activeHref ? "page" : undefined} onClick={onClose}>
                    <Icon name={i.icon} size={24} />
                    <span>{i.label}</span>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
