import "server-only";
import { randomUUID } from "node:crypto";
import type { AlertGate } from "@/lib/action-state";
import { todayIST } from "@/lib/dates";
import { normalizeFrame, normalizeRegNo } from "@/lib/format";
import { featureOn, roleLabel, type SessionUser } from "@/lib/permissions";
import type { VehicleAlert } from "@/lib/types";
import { dueState, GATE_FIELDS, MAX_REASON } from "@/lib/vehicleAlerts";
import { RuleError } from "@/server/common";
import { currentRegNos } from "@/server/modules/vehicleAlerts";
import { getStore } from "@/server/store";
import { branchRecordId } from "@/server/store/paths";

/**
 * The one alert check used by every module that saves something for a vehicle.
 *
 *   const gate = await alertGate(user, formData, { dealerId, refs: [{ frameNo, registrationNo }], module: "Job Card", action: "Edit" });
 *   if (gate.block) return { alertGate: gate.block };
 *   const saved = await gate.commit(() => store.update(...), (r) => ({ id: r.id, href: `/job-cards/${r.id}` }));
 *
 * A vehicle with Active alerts (any branch of the same dealer) is not saved
 * until a reason comes with the form. commit() stores one history entry per
 * alert, saves, and then links the entry to the saved record, or marks it
 * "Not completed". Another dealer's alerts are never looked up or shown.
 */

export interface VehicleRef {
  frameNo?: string;
  /** used only when there is no frame number */
  registrationNo?: string;
}

/** The saved record of a vehicle, or null when nothing was saved for it. */
type SavedRecord = { id: string; href?: string } | null;

export interface Gate {
  /** show this pop-up; nothing may be saved */
  block?: AlertGate;
  commit<T>(save: () => Promise<T>, saved: (result: T, frameNo: string) => SavedRecord): Promise<T>;
}

/** More vehicles than this (bulk uploads): the dealer's active alerts are read once instead of vehicle by vehicle. */
const FEW = 4;

/** Active alerts of these vehicles. A registration number counts only when it belongs to a saved vehicle. */
async function activeAlerts(dealerId: string, refs: VehicleRef[]): Promise<VehicleAlert[]> {
  const store = getStore();
  const frames = new Set(refs.map((r) => normalizeFrame(r.frameNo)).filter(Boolean));
  const regNos = new Set(refs.filter((r) => !normalizeFrame(r.frameNo)).map((r) => normalizeRegNo(r.registrationNo)).filter(Boolean));
  if (!dealerId || (!frames.size && !regNos.size)) return [];
  if (frames.size + regNos.size <= FEW) {
    for (const registrationNo of regNos) {
      const [master, tracker] = await Promise.all([store.list("vehicles", { dealerId, registrationNo }), store.list("serviceVehicles", { dealerId, registrationNo })]);
      for (const f of [...master.map((v) => v.chassisNo), ...tracker.map((v) => v.frameNo)]) frames.add(normalizeFrame(f));
    }
    return (await Promise.all([...frames].map((frameNo) => store.list("vehicleAlerts", { dealerId, status: "Active", frameNo })))).flat();
  }
  const all = await store.list("vehicleAlerts", { dealerId, status: "Active" });
  const reg = regNos.size ? await currentRegNos(all) : new Map<string, string>();
  return all.filter((a) => frames.has(a.frameNo) || regNos.has(reg.get(a.id) ?? ""));
}

export async function alertGate(user: SessionUser, formData: FormData, t: { dealerId: string; refs: VehicleRef[]; module: string; action: "New Entry" | "Edit" }): Promise<Gate> {
  const alerts = featureOn(user.off, "vehicleAlerts") ? await activeAlerts(t.dealerId, t.refs) : [];
  if (!alerts.length) return { commit: (save) => save() };

  const reg = await currentRegNos(alerts);
  const text = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  const reason = text(GATE_FIELDS.reason).slice(0, MAX_REASON);
  const submitId = text(GATE_FIELDS.submitId);
  const shown = new Set(text(GATE_FIELDS.shown).split(","));
  const answered = /^[A-Za-z0-9-]{20,60}$/.test(submitId);
  const isNew = answered && alerts.some((a) => !shown.has(a.id));

  if (!answered || !reason || isNew) {
    const today = todayIST();
    const byFrame = new Map<string, VehicleAlert[]>();
    for (const a of alerts) byFrame.set(a.frameNo, [...(byFrame.get(a.frameNo) ?? []), a]);
    const block: AlertGate = {
      submitId: randomUUID(),
      ...(isNew ? { error: "A new alert was added for this vehicle. Read it and enter the reason again." } : answered ? { error: "Enter the reason to continue." } : {}),
      vehicles: [...byFrame].map(([frameNo, list]) => {
        const latest = list.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        return {
          frameNo,
          registrationNo: reg.get(latest.id) ?? "",
          customerId: latest.customerId,
          customerName: latest.customerName,
          model: latest.model,
          engineNo: latest.engineNo,
          alerts: list.map((a) => ({
            id: a.id,
            alertNo: a.alertNo,
            issue: a.issue,
            department: a.department,
            employee: a.employeeName,
            targetDate: a.targetDate,
            overdue: dueState(a, today) === "Overdue",
            createdAt: a.createdAt,
          })),
        };
      }),
    };
    return {
      block,
      commit: () => {
        throw new Error("alertGate: the pop-up must be shown before saving");
      },
    };
  }

  const store = getStore();
  const entryId = (a: VehicleAlert) => branchRecordId(a.branchId, "alpop", `${submitId}|${a.id}`);

  async function finish(outcomeOf: (a: VehicleAlert) => SavedRecord) {
    const done = await Promise.allSettled(
      alerts.map((a) => {
        const rec = outcomeOf(a);
        return store.update("vehicleAlertEvents", entryId(a), rec ? { outcome: "Saved", recordId: rec.id, recordHref: rec.href ?? "" } : { outcome: "Not completed" });
      }),
    );
    // the record itself is already saved (or refused): a missing link must not turn that into an error
    for (const d of done) if (d.status === "rejected") console.error("Alert history outcome not saved", d.reason);
  }

  return {
    async commit(save, saved) {
      for (let i = 0; i < alerts.length; i += 200) {
        const part = alerts.slice(i, i + 200);
        await store.transaction(async (tx) => {
          // the same pop-up answered twice (double click, resent request)
          const earlier = await tx.getMany("vehicleAlertEvents", part.map(entryId));
          if (earlier.size) throw new RuleError("This entry was already sent. Refresh the page to check whether it is saved.");
          for (const a of part) {
            await tx.create("vehicleAlertEvents", {
              id: entryId(a),
              dealerId: a.dealerId,
              branchId: a.branchId,
              alertId: a.id,
              alertNo: a.alertNo,
              customerId: a.customerId,
              frameNo: a.frameNo,
              registrationNo: reg.get(a.id) ?? "",
              type: "Popup reason",
              by: user.username,
              byRole: roleLabel(user),
              text: reason,
              module: t.module,
              action: t.action,
              outcome: "Started",
              recordId: "",
              recordHref: "",
            });
          }
        });
      }
      let result;
      try {
        result = await save();
      } catch (e) {
        await finish(() => null);
        throw e;
      }
      await finish((a) => saved(result, a.frameNo));
      return result;
    },
  };
}
