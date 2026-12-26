"use client";

import Image from "next/image";
import Link from "@/components/AppLink";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { navKey, type NavGroup } from "@/lib/permissions";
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
    setPeek(false);
    localStorage.setItem("adv-sidebar", next ? "collapsed" : "open");
  }

  // Collapsed rail (desktop, mouse): resting the cursor on it slides the full
  // menu out over the page; moving back to the page or clicking outside closes it.
  const [peek, setPeek] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canPeek = () => collapsed && window.matchMedia("(min-width: 961px) and (hover: hover)").matches;
  const schedulePeek = (value: boolean, delay: number) => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = setTimeout(() => setPeek(value), delay);
  };
  useEffect(() => {
    if (!peek) return;
    const onDown = (e: PointerEvent) => {
      if (sidebarRef.current && !sidebarRef.current.contains(e.target as Node)) setPeek(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPeek(false);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [peek]);
  useEffect(() => () => void (peekTimer.current && clearTimeout(peekTimer.current)), []);
  // compact = icon-only content (collapsed and not slid out)
  const compact = collapsed && !peek;
  // Super Admin can switch modules on or off while a page is open. Next.js keeps the menu between pages,
  // so on every page change, and on coming back to this tab, ask whether it is still right.
  const router = useRouter();
  const shown = navKey(nav);
  useEffect(() => {
    if (user.isSuper) return;
    const check = async () => {
      const res = await fetch("/api/menu", { cache: "no-store" }).catch(() => null);
      if (res?.ok && (await res.text()) !== shown) router.refresh();
    };
    void check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [pathname, shown, user.isSuper, router]);
  const closeMenu = useCallback(() => setMenu(false), []);
  const closeNav = () => {
    setOpen(false);
    setPeek(false);
  };
  const hrefs = nav.flatMap((g) => g.items.map((i) => i.href));
  const current = nav.flatMap((g) => g.items).find((i) => isActive(pathname, i.href, hrefs));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className={`shell${open ? " nav-open" : ""}${collapsed ? " is-rail" : ""}${compact ? " is-collapsed" : ""}${collapsed && peek ? " is-peek" : ""}`}>
      <aside
        ref={sidebarRef}
        className="sidebar"
        aria-label="Main navigation"
        onMouseEnter={() => canPeek() && schedulePeek(true, 120)}
        onMouseLeave={() => canPeek() && schedulePeek(false, 220)}
        onFocus={() => canPeek() && schedulePeek(true, 0)}
        onBlur={(e) => {
          if (canPeek() && !e.currentTarget.contains(e.relatedTarget as Node | null)) schedulePeek(false, 0);
        }}
      >
        <div className="sidebar-brand">
          <Link href="/dashboard" onClick={closeNav}>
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
            title={compact ? "Menu" : undefined}
            onClick={() => {
              setOpen(false);
              setPeek(false);
              setMenu(true);
            }}
          >
            <span className="nav-ico">
              <Icon name="grid" size={compact ? 19 : 17} />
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
                    <Link key={i.href} href={i.href} className={`nav-link${active ? " is-active" : ""}`} aria-current={active ? "page" : undefined} title={compact ? i.label : undefined} onClick={closeNav}>
                      <span className="nav-ico">
                        <Icon name={i.icon} size={compact ? 19 : 16} />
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
            <form action={logout} data-loader="submit">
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
