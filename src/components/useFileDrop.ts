"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/** Screenshots all arrive as "image.png": give each its own name. */
function named(file: File): File {
  if (!/^image\.\w+$/i.test(file.name)) return file;
  const at = new Date().toTimeString().slice(0, 8).replace(/:/g, "-");
  return new File([file], `pasted-${at}.${EXT[file.type] ?? "png"}`, { type: file.type });
}

/** Files dropped on an area, or pasted anywhere on the page (Ctrl+V) while the area is shown. */
export function useFileDrop(add: (files: File[]) => void, disabled: boolean) {
  const [over, setOver] = useState(false);
  const latest = useRef({ add, disabled });
  useEffect(() => {
    latest.current = { add, disabled };
  });
  const area = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (!files.length || latest.current.disabled || !area.current?.getClientRects().length) return;
      // text copied from Excel / Word also carries a picture: in a text box the text is what is wanted
      const typing = e.target instanceof HTMLElement && e.target.closest("input, textarea");
      if (typing && e.clipboardData?.getData("text/plain")) return;
      e.preventDefault();
      latest.current.add(files.map(named));
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, []);

  /** Same as Ctrl+V, for a button. Returns what went wrong, or "". */
  async function pasteNow(): Promise<string> {
    try {
      const files: File[] = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t in EXT);
        if (type) files.push(named(new File([await item.getType(type)], `image.${EXT[type]}`, { type })));
      }
      if (!files.length) return "There is no image in the clipboard. Copy an image or take a screenshot first.";
      add(files);
      return "";
    } catch {
      return "The browser did not allow reading the clipboard. Press Ctrl + V instead.";
    }
  }

  return {
    over,
    pasteNow,
    area: {
      ref: (el: HTMLElement | null) => {
        area.current = el;
      },
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length && !disabled) add(files);
      },
    },
  };
}
