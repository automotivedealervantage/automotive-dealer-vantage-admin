"use client";

import { useEffect, useRef, useState } from "react";
import "./loader.css";

/** Files served by these routes are downloaded with a busy state on the link. */
const DOWNLOAD = /^\/api\/(export|wpr-template|upload-template)\/|^\/api\/attachments\/.+[?&]download=1/;

function fileName(res: Response, fallback: string): string {
  const cd = res.headers.get("content-disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  if (star) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(cd);
  return plain ? plain[1] : fallback;
}

/**
 * One loader for the whole app, mounted once in the root layouts:
 *  - a thin progress bar at the top while a page opens (links, filters, back / forward)
 *  - the same bar while any button or link is busy (data-busy: saving, uploading, importing…)
 *  - Excel / template downloads: the link shows a spinner until the file arrives
 */
export function GlobalLoader() {
  const [navigating, setNavigating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const from = useRef("");

  // ---- page navigation ----
  useEffect(() => {
    const here = () => location.pathname + location.search;
    const start = () => {
      from.current = here();
      setNavigating(true);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      const path = url.pathname + url.search;
      if (DOWNLOAD.test(path)) {
        // handled here (capture phase), before the Link component would open it as a page
        e.preventDefault();
        e.stopPropagation();
        void download(a, url.href);
        return;
      }
      if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;
      if (path === here()) return; // same page (or only a #hash)
      start();
    };
    // filters (GET forms) and forms marked data-loader="submit" (logout): the pressed button spins until the page changes
    let pressed: HTMLElement | null = null;
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target as HTMLFormElement;
      const get = (form.getAttribute("method") ?? "").toLowerCase() === "get";
      if (!get && form.dataset.loader !== "submit") return;
      start();
      const btn = e.submitter as HTMLElement | null;
      if (btn && !btn.hasAttribute("data-busy")) {
        btn.setAttribute("data-busy", "");
        pressed = btn;
      }
    };
    const onPop = () => start();
    const release = () => {
      pressed?.removeAttribute("data-busy");
      pressed = null;
    };
    window.addEventListener("adv:navigated", release);
    // capture phase: Next.js links cancel the click before it would bubble up to the document
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit);
    window.addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit);
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("adv:navigated", release);
    };
  }, []);

  // the new page is in: stop (checked often; a safety stop after 20 s)
  useEffect(() => {
    if (!navigating) return;
    const began = Date.now();
    const t = setInterval(() => {
      const changed = location.pathname + location.search !== from.current;
      if ((changed && document.readyState === "complete") || Date.now() - began > 20000) {
        setNavigating(false);
        window.dispatchEvent(new Event("adv:navigated"));
      }
    }, 120);
    return () => clearInterval(t);
  }, [navigating]);

  // ---- anything marked data-busy (buttons while saving / uploading) ----
  useEffect(() => {
    const check = () => setBusy(!!document.querySelector("[data-busy]"));
    const mo = new MutationObserver(check);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-busy"] });
    check();
    return () => mo.disconnect();
  }, []);

  // show only when it takes more than a moment, so quick clicks do not flash
  const active = navigating || busy;
  useEffect(() => {
    document.documentElement.classList.toggle("adv-busy", active);
    const t = setTimeout(() => setVisible(active), active ? 120 : 0);
    return () => clearTimeout(t);
  }, [active]);

  return <div className={`adv-progress${active && visible ? " on" : ""}`} role="progressbar" aria-hidden={!(active && visible)} aria-label="Loading" />;
}

async function download(a: HTMLAnchorElement, href: string) {
  if (a.hasAttribute("data-busy")) return;
  a.setAttribute("data-busy", "");
  a.setAttribute("aria-busy", "true");
  try {
    const res = await fetch(href, { credentials: "same-origin" });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || type.includes("text/html")) {
      // an error page or a sign-in redirect: open it normally so the message is shown
      location.href = href;
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName(res, "download");
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch {
    location.href = href;
  } finally {
    a.removeAttribute("data-busy");
    a.removeAttribute("aria-busy");
  }
}

/** Spinner for places that are waiting on data (not a button). */
export function Spinner({ large, label }: { large?: boolean; label?: string }) {
  return <span className={`adv-spinner${large ? " lg" : ""}`} role="status" aria-label={label ?? "Loading"} />;
}
