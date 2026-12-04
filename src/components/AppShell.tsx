"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { NavGroup } from "@/lib/permissions";
import { Icon } from "./Icon";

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

export function AppShell({
  nav,
  user,
  logout,
  demo,
  children,
}: {
  nav: NavGroup[];
  user: ShellUser;
  logout: () => Promise<void>;
  demo: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const hrefs = nav.flatMap((g) => g.items.map((i) => i.href));
  const current = nav.flatMap((g) => g.items).find((i) => isActive(pathname, i.href, hrefs));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className={`shell${open ? " nav-open" : ""}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="sidebar-brand">
          <Link href="/dashboard" onClick={() => setOpen(false)}>
            <Image src="/brand/adv-logo.webp" alt="Automotive Dealer Vantage" width={640} height={235} priority />
          </Link>
          <small>Dealer Management System</small>
        </div>
        <nav className="sidebar-nav">
          {nav.map((g) => (
            <div className="nav-group" key={g.title}>
              <div className="nav-group-title">{g.title}</div>
              {g.items.map((i) => {
                const active = isActive(pathname, i.href, hrefs);
                return (
                  <Link
                    key={i.href}
                    href={i.href}
                    className={`nav-link${active ? " is-active" : ""}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpen(false)}
                  >
                    <Icon name={i.icon} size={17} />
                    {i.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-profile">
          <strong>{user.displayName}</strong>
          <span>{user.scopeLabel}</span>
        </div>
      </aside>

      {open && <div className="modal-backdrop" style={{ zIndex: 40, background: "rgba(7,26,51,.35)" }} onClick={() => setOpen(false)} aria-hidden="true" />}

      <div className="main">
        {demo && (
          <div className="demo-banner">
            Demo data mode: all records shown are sample data. Firebase is not connected yet, so changes are saved locally only.
          </div>
        )}
        <header className="topbar">
          <button type="button" className="btn btn-ghost btn-icon menu-btn" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <Icon name={open ? "close" : "menu"} size={20} />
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
