"use server";

import type { ActionState } from "@/lib/action-state";
import { attendanceSettingsOf, HHMM_RE, parseLocation, weekdayNames, weeklyOffRuleOn, withBranchLocation } from "@/lib/attendance";
import { isValidDate, todayIST } from "@/lib/dates";
import { canSetBranchLocation } from "@/lib/permissions";
import type { BranchAttendanceSettings } from "@/lib/types";
import { assertModule } from "@/server/auth/dal";
import { audit } from "@/server/audit";
import { guarded, RuleError } from "@/server/common";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";
import { actorName } from "./attendance";

const yes = (v: FormDataEntryValue | null) => v === "on" || v === "Yes";

function numberIn(raw: FormDataEntryValue | null, min: number, max: number): number | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= min && n <= max ? n : NaN;
}

/**
 * Saves a branch's attendance settings (Super Admin, or the dealer's Admin
 * login for its own branches). Weekly-off changes are added as a new rule
 * from an effective date, so months already calculated keep their rule.
 */
export async function saveAttendanceSettingsAction(branchId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async (): Promise<ActionState> => {
    const user = await assertModule("attendanceSettings");
    const store = getStore();
    const branch = await store.get("branches", branchId);
    if (!branch || !userCanSee(user, { dealerId: branch.dealerId, branchId: branch.id })) throw new RuleError("Branch not found, or you do not have access to it.");
    const current = attendanceSettingsOf(branch);
    const fieldErrors: Record<string, string> = {};

    const days = [
      ...new Set(
        formData
          .getAll("weeklyOff")
          .map((d) => Number(d))
          .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
      ),
    ].sort((a, b) => a - b);
    if (days.length > 3) fieldErrors.weeklyOff = "Pick at most 3 weekly-off days.";
    const effectiveFrom = String(formData.get("effectiveFrom") ?? "").trim() || todayIST();
    if (!isValidDate(effectiveFrom)) fieldErrors.effectiveFrom = "Enter a valid date.";

    const geofenceEnabled = yes(formData.get("geofenceEnabled"));
    const latitude = numberIn(formData.get("latitude"), -90, 90);
    const longitude = numberIn(formData.get("longitude"), -180, 180);
    const radiusM = numberIn(formData.get("radiusM"), 20, 5000);
    const maxAccuracyM = numberIn(formData.get("maxAccuracyM"), 10, 1000);
    if (Number.isNaN(latitude)) fieldErrors.latitude = "Latitude must be between -90 and 90.";
    if (Number.isNaN(longitude)) fieldErrors.longitude = "Longitude must be between -180 and 180.";
    if (geofenceEnabled && latitude === null) fieldErrors.latitude = "Required when GPS verification is on.";
    if (geofenceEnabled && longitude === null) fieldErrors.longitude = "Required when GPS verification is on.";
    if (radiusM === null || Number.isNaN(radiusM)) fieldErrors.radiusM = "Enter a radius between 20 and 5000 metres.";
    if (maxAccuracyM === null || Number.isNaN(maxAccuracyM)) fieldErrors.maxAccuracyM = "Enter an accuracy limit between 10 and 1000 metres.";
    const outsidePolicy = formData.get("outsidePolicy") === "reject" ? "reject" : "review";
    const shiftStart = String(formData.get("shiftStart") ?? "").trim();
    const shiftEnd = String(formData.get("shiftEnd") ?? "").trim();
    const graceMin = numberIn(formData.get("graceMin") || "0", 0, 120);
    if (shiftStart && !HHMM_RE.test(shiftStart)) fieldErrors.shiftStart = "Enter a time like 09:30.";
    if (shiftEnd && !HHMM_RE.test(shiftEnd)) fieldErrors.shiftEnd = "Enter a time like 18:30.";
    if (shiftStart && shiftEnd && shiftEnd <= shiftStart) fieldErrors.shiftEnd = "Must be after the shift start.";
    if (graceMin === null || Number.isNaN(graceMin)) fieldErrors.graceMin = "Enter 0 to 120 minutes.";
    if (Object.keys(fieldErrors).length) return { error: "Please correct the highlighted fields.", fieldErrors };

    const now = new Date().toISOString();
    const by = actorName(user);
    const changes: string[] = [];
    let weeklyOff = current.weeklyOff;
    const inForce = weeklyOffRuleOn(current.weeklyOff, effectiveFrom);
    const sameDays = (inForce?.days ?? []).join(",") === days.join(",");
    if (!sameDays || (!inForce && days.length)) {
      // a rule from the same date replaces it; otherwise the new rule is added
      weeklyOff = [...current.weeklyOff.filter((r) => r.effectiveFrom !== effectiveFrom), { days, effectiveFrom, at: now, by }].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
      changes.push(`Weekly off from ${effectiveFrom}: ${weekdayNames(days)}`);
    }
    const next: BranchAttendanceSettings = {
      ...current,
      weeklyOff,
      geofenceEnabled,
      latitude,
      longitude,
      radiusM: radiusM!,
      maxAccuracyM: maxAccuracyM!,
      outsidePolicy,
      qrEnabled: yes(formData.get("qrEnabled")),
      branchCanManage: yes(formData.get("branchCanManage")),
      branchCanSeeSalary: yes(formData.get("branchCanSeeSalary")),
      shiftStart,
      shiftEnd,
      graceMin: graceMin!,
      updatedAt: now,
      updatedBy: by,
    };
    const label = (k: keyof BranchAttendanceSettings, name: string, fmt: (v: unknown) => string = (v) => (typeof v === "boolean" ? (v ? "On" : "Off") : String(v ?? "—"))) => {
      if (JSON.stringify(current[k]) !== JSON.stringify(next[k])) changes.push(`${name}: ${fmt(current[k])} → ${fmt(next[k])}`);
    };
    label("geofenceEnabled", "GPS verification");
    label("latitude", "Latitude");
    label("longitude", "Longitude");
    label("radiusM", "Radius (m)");
    label("maxAccuracyM", "Accuracy limit (m)");
    label("outsidePolicy", "Outside radius / no location", (v) => (v === "reject" ? "Reject punch" : "Manager review"));
    label("qrEnabled", "Branch QR");
    label("branchCanManage", "Branch may enter / approve manual attendance");
    label("branchCanSeeSalary", "Branch may see salary");
    label("shiftStart", "Shift start");
    label("shiftEnd", "Shift end");
    label("graceMin", "Grace (minutes)");
    if (!changes.length) return { ok: true, message: "No changes." };
    next.history = [...current.history, { at: now, by, summary: changes.join("; ") }].slice(-200);
    await store.update("branches", branch.id, { attendance: next });
    await audit(user, "update", "attendance settings", branch.id, `${branch.name}: ${changes.join("; ")}`, { dealerId: branch.dealerId, branchId: branch.id });
    return { ok: true, message: "Attendance settings saved." };
  });
}

/** Sets the location of a branch from the dashboard notice and turns on the 100 m check. */
export async function setBranchLocationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async (): Promise<ActionState> => {
    const user = await assertModule("dashboard");
    const at = parseLocation(formData.get("latitude"), formData.get("longitude"));
    if (!at) return { error: "Capture the branch location, or enter its latitude and longitude." };
    if ("error" in at) return at;
    const branch = await getStore().transaction(async (tx) => {
      const b = await tx.get("branches", String(formData.get("branchId") ?? ""));
      if (!b || !b.active || !userCanSee(user, { dealerId: b.dealerId, branchId: b.id })) throw new RuleError("Branch not found, or you do not have access to it.");
      const current = attendanceSettingsOf(b);
      const isSet = current.latitude !== null && current.longitude !== null;
      if (!canSetBranchLocation(user, isSet)) throw new RuleError(isSet ? "The location of this branch is already set. Ask your dealer's Admin login to change it." : "You do not have access to set the branch location.");
      return tx.update("branches", b.id, { attendance: withBranchLocation(current, at, actorName(user)) });
    });
    await audit(user, "update", "attendance settings", branch.id, `${branch.name}: location set to ${at.latitude}, ${at.longitude} (100 m check on)`, { dealerId: branch.dealerId, branchId: branch.id });
    return { ok: true, message: `Location of ${branch.name} saved. Punches within 100 m are accepted; punches from outside go to the manager for review.` };
  });
}
