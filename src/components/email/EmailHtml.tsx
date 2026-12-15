"use client";

import { useEffect, useRef } from "react";
import { EMAIL_CSS } from "@/lib/email-style";

/**
 * Shows an email's HTML exactly as it is sent, in a shadow root so the app's own
 * styles do not change it. The HTML is built on the server with every value escaped.
 */
export function EmailHtml({ html, tall }: { html: string; tall?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>:host{all:initial;display:block}${EMAIL_CSS}</style><div style="padding:12px;background:#fff">${html}</div>`;
  }, [html]);
  return <div ref={ref} className={`email-frame${tall ? " email-frame-tall" : ""}`} role="document" aria-label="Email preview" />;
}
