"use client";

import { Fragment, useActionState, useState, type ReactNode } from "react";
import { initialActionState, type ActionState } from "@/lib/action-state";
import { ALL_FEATURES, FEATURES, featureOn, type Feature, type ModuleKey } from "@/lib/permissions";
import { Card } from "./ui";

/** Super Admin: on / off switches of one dealer. A switch keeps its own setting while the one above it is off. */
export function ModuleAccessForm({ action, saved }: { action: (prev: ActionState, formData: FormData) => Promise<ActionState>; saved: ModuleKey[] }) {
  const [state, formAction, pending] = useActionState(action, initialActionState);
  const [off, setOff] = useState<ModuleKey[]>(saved);
  const set = (keys: ModuleKey[], on: boolean) => setOff((now) => [...now.filter((k) => !keys.includes(k)), ...(on ? [] : keys)]);
  const changed = off.length !== saved.length || off.some((k) => !saved.includes(k));
  const onCount = ALL_FEATURES.filter(({ feature }) => featureOn(off, feature.key)).length;

  const row = (f: Feature, level: number, above: boolean): ReactNode => {
    const on = !off.includes(f.key);
    return (
      <Fragment key={f.key}>
        <div className="access-row" data-level={level}>
          <span id={`access-${f.key}`}>
            <b>{f.label}</b>
            {f.hint && <small>{f.hint}</small>}
          </span>
          <button type="button" role="switch" className="switch" aria-checked={on && above} aria-labelledby={`access-${f.key}`} disabled={!above || pending} onClick={() => set([f.key], !on)} />
        </div>
        {f.parts?.map((p) => row(p, level + 1, above && on))}
      </Fragment>
    );
  };

  return (
    <form action={formAction}>
      {off.map((k) => (
        <input key={k} type="hidden" name="off" value={k} />
      ))}
      <div className="grid-2">
        {FEATURES.map((g) => {
          const keys = ALL_FEATURES.filter(({ feature, above }) => g.items.some((i) => i.key === feature.key || above.includes(i.key))).map((x) => x.feature.key);
          const allOn = keys.every((k) => !off.includes(k));
          return (
            <Card
              key={g.title}
              title={g.title}
              flush
              actions={
                <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => set(keys, !allOn)}>
                  {allOn ? "Turn all off" : "Turn all on"}
                </button>
              }
            >
              {g.items.map((f) => row(f, 0, true))}
            </Card>
          );
        })}
      </div>
      <div className="access-save">
        <span aria-live="polite">
          {state.error ? (
            <b style={{ color: "var(--red-600)" }}>{state.error}</b>
          ) : changed ? (
            <b>Changes are not saved yet.</b>
          ) : state.ok ? (
            state.message
          ) : (
            `${onCount} of ${ALL_FEATURES.length} on.`
          )}
        </span>
        <span style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn btn-secondary" disabled={!changed || pending} onClick={() => setOff(saved)}>
            Undo
          </button>
          <button type="submit" className="btn btn-primary" data-busy={pending || undefined} disabled={!changed || pending}>
            {pending ? "Saving…" : "Save access"}
          </button>
        </span>
      </div>
    </form>
  );
}
