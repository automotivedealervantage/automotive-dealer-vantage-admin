"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionState } from "@/lib/action-state";
import Link from "@/components/AppLink";

/** Send a saved email again (asks first when it was already sent). */
export function ResendEmail({ action, status }: { action: (requestId: string, confirmSent: boolean) => Promise<ActionState>; status: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<ActionState>({});
  const [requestId] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}x${Math.random().toString(36).slice(2)}`));
  const label = status === "Queued" ? "Send now" : status === "Failed" ? "Send again" : "Re-send";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <button
        type="button"
        className={`btn btn-sm ${status === "Sent" ? "btn-secondary" : "btn-primary"}`}
        data-busy={pending || undefined}
        disabled={pending || !!state.data?.logId}
        onClick={() => {
          if (status === "Sent" && !window.confirm("This email was already sent. Send it again to the same recipients?")) return;
          start(async () => {
            const res = await action(requestId, status === "Sent");
            setState(res);
            router.refresh();
          });
        }}
      >
        {pending ? "Sending…" : label}
      </button>
      {state.error && <span className="text-red" role="alert">{state.error}</span>}
      {state.ok && state.message && <span className="text-green" role="status">{state.message}</span>}
      {state.data?.logId && <Link href={`/email-followups/history/${state.data.logId}`}>Open the new entry</Link>}
    </span>
  );
}
