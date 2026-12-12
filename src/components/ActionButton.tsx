"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionState } from "@/lib/action-state";
import { Icon } from "./Icon";

/** A button that runs one server action (no form fields) and shows its result. */
export function ActionButton({
  action,
  label,
  icon,
  confirm,
  variant = "secondary",
  size = "sm",
}: {
  action: () => Promise<ActionState>;
  label: string;
  icon?: string;
  confirm?: string;
  variant?: "primary" | "secondary" | "danger" | "success" | "ghost";
  size?: "sm" | "lg";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<ActionState>({});
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <button data-busy={pending || undefined}
        type="button"
        className={`btn btn-${variant} btn-${size}`}
        disabled={pending}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          start(async () => {
            const res = await action();
            setState(res);
            if (res.ok) router.refresh();
          });
        }}
      >
        {icon && <Icon name={icon} size={15} />}
        {pending ? "Working…" : label}
      </button>
      {state.error && <span className="text-red" role="alert">{state.error}</span>}
      {state.ok && state.message && <span className="text-green" role="status">{state.message}</span>}
    </span>
  );
}
