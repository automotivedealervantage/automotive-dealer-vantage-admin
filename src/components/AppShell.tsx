"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { NavGroup } from "@/lib/permissions";
import { Icon } from "./Icon";
import { QuickMenu } from "./QuickMenu";

export interface ShellUser {
  displayName: string;
  roleLabel: string;
  isSuper: boolean;
  scopeLabel: string;
}

function isActive(pathname: string, href: string, all: string[]): boolean {
  if (pathname === href) return true;
  if (!pathname.startsWith(`${href}/`)) return false;
  // a more specific nav entry wins (e.g. /vehicles/sold over /vehicles)
  return !all.some((h) => h !== href && h.startsWith(`${href}/`) && (pathname === h || pathname.startsWith(`${h}/`)));
}

export function AppShell({ nav, user, logout, children }: { nav: NavGroup[]; user: ShellUser; logout: () => Promise<void>; children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // TVS-style tile menu
  const [menu, setMenu] = useState(false);
  // desktop: icon-only rail, remembered in this browser
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setCollapsed(localStorage.getItem("adv-sidebar") === "collapsed"), 0);
    return () => clearTimeout(t);
  }, []);
  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem("adv-sidebar", next ? "collapsed" : "open");
  }
  const closeMenu = useCallback(() => setMenu(false), []);
  const hrefs = nav.flatMap((g) => g.items.map((i) => i.href));
  const current = nav.flatMap((g) => g.items).find((i) => isActive(pathname, i.href, hrefs));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className={`shell${open ? " nav-open" : ""}${collapsed ? " is-collapsed" : ""}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="sidebar-brand">
          <Link href="/dashboard" onClick={() => setOpen(false)}>
            <Image src="/brand/adv-logo.webp" alt="Automotive Dealer Vantage" width={640} height={235} priority />
          </Link>
          <small>Dealer Management System</small>
        </div>
        <nav className="sidebar-nav">
          <button
            type="button"
            className={`nav-link qm-trigger${menu ? " is-open" : ""}`}
            aria-haspopup="dialog"
            aria-expanded={menu}
            title={collapsed ? "Menu" : undefined}
            onClick={() => {
              setOpen(false);
              setMenu(true);
            }}
          >
            <span className="nav-ico">
              <Icon name="grid" size={collapsed ? 19 : 17} />
            </span>
            <span className="nav-label">Menu</span>
          </button>
          {nav.map((g) => (
            <div className={`nav-group cat-${g.tone}`} key={g.title}>
              <div className="nav-group-title">
                <span>{g.title}</span>
              </div>
              <div className="nav-tiles">
                {g.items.map((i) => {
                  const active = isActive(pathname, i.href, hrefs);
                  return (
                    <Link key={i.href} href={i.href} className={`nav-link${active ? " is-active" : ""}`} aria-current={active ? "page" : undefined} title={collapsed ? i.label : undefined} onClick={() => setOpen(false)}>
                      <span className="nav-ico">
                        <Icon name={i.icon} size={collapsed ? 19 : 16} />
                      </span>
                      <span className="nav-label">{i.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
        <div className="sidebar-profile">
          <strong>{user.displayName}</strong>
          <span>{user.scopeLabel}</span>
        </div>
      </aside>

      {menu && <QuickMenu nav={nav} activeHref={current?.href} onClose={closeMenu} />}

      {open && <div className="modal-backdrop" style={{ zIndex: 40, background: "rgba(7,26,51,.35)" }} onClick={() => setOpen(false)} aria-hidden="true" />}

      <div className="main">
        <header className="topbar">
          <button type="button" className="btn btn-ghost btn-icon menu-btn" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <Icon name={open ? "close" : "menu"} size={20} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon collapse-btn"
            aria-label={collapsed ? "Expand menu" : "Collapse menu"}
            title={collapsed ? "Expand menu" : "Collapse menu"}
            aria-pressed={collapsed}
            onClick={toggleCollapsed}
          >
            <Icon name="menu" size={20} />
          </button>
          <div className="topbar-title">
            <small>Automotive Dealer Vantage</small>
            <strong>{current?.label ?? "DMS"}</strong>
          </div>
          <div className="topbar-right">
            <span className={`role-chip${user.isSuper ? " super" : ""}`}>
              <Icon name={user.isSuper ? "crown" : "user"} size={14} />
              {user.roleLabel}
            </span>
            <Link href="/account" className="btn btn-ghost btn-sm hide-sm">
              <Icon name="lock" size={15} /> Account
            </Link>
            <form action={logout}>
              <button type="submit" className="btn btn-secondary btn-sm">
                <Icon name="logout" size={15} />
                <span className="hide-sm">Logout</span>
              </button>
            </form>
          </div>
        </header>
        <main className="content" id="main">
          {children}
        </main>
      </div>
    </div>
  );
}
