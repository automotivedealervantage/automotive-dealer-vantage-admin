"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionState } from "@/lib/action-state";
import { withAlertReason } from "@/lib/vehicleAlerts";
import { AlertGatePopup } from "./AlertGatePopup";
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
  /** receives an empty form, or the reason of the alert pop-up (vehicle with active alerts) */
  action: (form: FormData) => Promise<ActionState>;
  label: string;
  icon?: string;
  confirm?: string;
  variant?: "primary" | "secondary" | "danger" | "success" | "ghost";
  size?: "sm" | "lg";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<ActionState>({});
  function run(form: FormData) {
    start(async () => {
      const res = await action(form);
      setState(res);
      if (res.ok) router.refresh();
    });
  }
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <button data-busy={pending || undefined}
        type="button"
        className={`btn btn-${variant} btn-${size}`}
        disabled={pending}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          run(new FormData());
        }}
      >
        {icon && <Icon name={icon} size={15} />}
        {pending ? "Working…" : label}
      </button>
      {state.alertGate && <AlertGatePopup key={state.alertGate.submitId} gate={state.alertGate} pending={pending} onCancel={() => setState({})} onContinue={(reason) => run(withAlertReason(new FormData(), state.alertGate!, reason))} />}
      {state.error && <span className="text-red" role="alert">{state.error}</span>}
      {state.ok && state.message && <span className="text-green" role="status">{state.message}</span>}
    </span>
  );
}
