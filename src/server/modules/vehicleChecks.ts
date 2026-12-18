import "server-only";
import type { Popup } from "@/lib/action-state";
import { formatDate } from "@/lib/dates";
import { normalizeFrame, normalizeRegNo } from "@/lib/format";
import type { SessionUser } from "@/lib/permissions";
import { serviceLabel } from "@/lib/rules";
import type { JobCard, ServiceEntry, Vehicle } from "@/lib/types";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";

/**
 * Checks across every dealer and branch in the DMS (one vehicle is in one
 * dealer's DMS at a time, and has one open job card at a time).
 *
 * Firestore keeps records per branch, so each check asks every branch for the
 * one frame / registration number (indexed equality lookups that read only the
 * matching records). Another dealer's customer name and mobile are never shown.
 */

export async function allBranchIds(): Promise<string[]> {
  return (await getStore().list("branches")).map((b) => b.id);
}

async function names() {
  const store = getStore();
  const [dealers, branches] = await Promise.all([store.list("dealers"), store.list("branches")]);
  return {
    dealer: new Map(dealers.map((d) => [d.id, d])),
    branch: new Map(branches.map((b) => [b.id, b])),
  };
}

function dealerLabel(n: Awaited<ReturnType<typeof names>>, dealerId: string): string {
  const d = n.dealer.get(dealerId);
  if (!d) return "—";
  return `${d.name} (${d.code})${d.city ? `, ${d.city}` : ""}`;
}

function branchLabel(n: Awaited<ReturnType<typeof names>>, branchId: string): string {
  const b = n.branch.get(branchId);
  return b ? `${b.name} (${b.code})` : "—";
}

/** Every vehicle in the DMS with this chassis number or engine number. */
export async function vehiclesAnywhere(chassisInput: string, engineInput = ""): Promise<Vehicle[]> {
  const chassisNo = normalizeFrame(chassisInput);
  const engineNo = normalizeFrame(engineInput);
  if (!chassisNo && !engineNo) return [];
  const store = getStore();
  const branchIds = await allBranchIds();
  const lists = await Promise.all(
    branchIds.flatMap((branchId) => [chassisNo ? store.list("vehicles", { branchId, chassisNo }) : Promise.resolve([]), engineNo ? store.list("vehicles", { branchId, engineNo }) : Promise.resolve([])]),
  );
  const byId = new Map<string, Vehicle>();
  for (const v of lists.flat()) byId.set(v.id, v);
  return [...byId.values()];
}

/**
 * The one Vehicle Master record behind a frame number, across every dealer
 * (Global Vehicle Lookup). The user's own dealer comes first (its branch
 * first); otherwise the only record, or the only SOLD one. Two or more
 * records of other dealers that cannot be told apart are a conflict: none is
 * chosen, Super Admin resolves it.
 */
export async function sourceVehicle(frameInput: string, ownDealerId: string, preferBranchId = ""): Promise<{ vehicle: Vehicle | null; own: boolean; conflict: Vehicle[] }> {
  const frame = normalizeFrame(frameInput);
  if (!frame) return { vehicle: null, own: false, conflict: [] };
  const all = (await vehiclesAnywhere(frame)).filter((v) => normalizeFrame(v.chassisNo) === frame);
  const own = all.filter((v) => v.dealerId === ownDealerId);
  if (own.length) return { vehicle: own.find((v) => v.branchId === preferBranchId) ?? own.find((v) => v.status === "SOLD") ?? own[0], own: true, conflict: [] };
  if (all.length === 1) return { vehicle: all[0], own: false, conflict: [] };
  const sold = all.filter((v) => v.status === "SOLD");
  if (sold.length === 1) return { vehicle: sold[0], own: false, conflict: [] };
  return { vehicle: null, own: false, conflict: all };
}

/** Source Vehicle Master id to keep on a job card / accident / motor & chassis / TAT record ("" when none or unclear). */
export async function masterVehicleId(frameInput: string, dealerId: string, branchId = ""): Promise<string> {
  if (!normalizeFrame(frameInput)) return "";
  return (await sourceVehicle(frameInput, dealerId, branchId)).vehicle?.id ?? "";
}

/**
 * Pop-up when the vehicle is already in the DMS of another dealer (PDI, stock,
 * sold or sold to another dealer): a vehicle can be taken in PDI by one dealer only.
 * Vehicles of the user's own dealer are left to the normal duplicate check.
 */
export async function otherDealerVehiclePopup(dealerId: string, chassisNo: string, engineNo = "", exceptId?: string): Promise<Popup | null> {
  const found = (await vehiclesAnywhere(chassisNo, engineNo)).filter((v) => v.id !== exceptId && v.dealerId !== dealerId);
  const v = found[0];
  if (!v) return null;
  const n = await names();
  const sameChassis = normalizeFrame(v.chassisNo) === normalizeFrame(chassisNo);
  const status = v.status === "STOCK" ? "PDI done, in stock" : v.status === "SOLD" ? "Sold (retail)" : "Sold to another dealer";
  return {
    title: "Vehicle already in another dealer's DMS",
    message: `This ${sameChassis ? "chassis" : "engine"} number is already entered (PDI) in the DMS of another dealer, so it cannot be taken in PDI here. Ask that dealer or Super Admin if this is a mistake.`,
    rows: [
      { label: "Dealer", value: dealerLabel(n, v.dealerId) },
      { label: "Branch", value: branchLabel(n, v.branchId) },
      { label: "Chassis no.", value: v.chassisNo },
      { label: "Engine no.", value: v.engineNo },
      { label: "Model", value: v.modelDescription || "—" },
      { label: "Status", value: status },
      { label: "PDI entered on", value: formatDate(v.createdAt.slice(0, 10)) },
    ],
  };
}

/** Every job card in the DMS for this frame number or registration number. */
export async function jobCardsAnywhere(frameInput: string, regInput: string): Promise<JobCard[]> {
  const frameNo = normalizeFrame(frameInput);
  const registrationNo = normalizeRegNo(regInput);
  if (!frameNo && !registrationNo) return [];
  const store = getStore();
  const branchIds = await allBranchIds();
  const lists = await Promise.all(
    branchIds.flatMap((branchId) => [
      frameNo ? store.list("jobCards", { branchId, frameNo }) : Promise.resolve([]),
      registrationNo ? store.list("jobCards", { branchId, registrationNo }) : Promise.resolve([]),
    ]),
  );
  const byId = new Map<string, JobCard>();
  for (const j of lists.flat()) byId.set(j.id, j);
  return [...byId.values()];
}

/** Open = not Closed and not Cancelled. */
export const isOpenJobCard = (j: { status: string }) => j.status !== "Closed" && j.status !== "Cancelled";

/** Pop-up for an open job card of the same vehicle (any dealer), else null. */
export async function openJobCardPopup(user: SessionUser, cards: JobCard[], exceptId?: string): Promise<Popup | null> {
  const open = cards.filter((j) => j.id !== exceptId && isOpenJobCard(j)).sort((a, b) => b.jobCardDate.localeCompare(a.jobCardDate));
  const j = open[0];
  if (!j) return null;
  const n = await names();
  const own = userCanSee(user, j);
  return {
    title: "Job card already open for this vehicle",
    message: `Job card ${j.jobCardNo} of this vehicle is still ${j.status} (not Closed). A new job card can be opened only after it is Closed or Cancelled.`,
    rows: [
      { label: "Dealer", value: dealerLabel(n, j.dealerId) },
      { label: "Branch", value: branchLabel(n, j.branchId) },
      { label: "Job card no.", value: j.jobCardNo },
      { label: "Job card date", value: formatDate(j.jobCardDate) },
      { label: "Job type", value: j.jobType },
      { label: "Status", value: j.status },
      { label: "Registration no.", value: j.registrationNo || "—" },
      { label: "Frame no.", value: j.frameNo || "—" },
      ...(own ? [{ label: "Service advisor", value: j.serviceAdvisor || "—" }] : []),
    ],
    ...(own ? { href: `/job-cards/${j.id}`, hrefLabel: "Open that job card" } : {}),
  };
}

/** Numbered service of a job type: "2nd Free Service" -> 2, "5th Paid Service" -> 5; others 0. */
export function numberedServiceNo(jobType: string): number {
  const m = /^(\d+)(st|nd|rd|th) (Free|Paid) Service$/.exec(jobType.trim());
  return m ? Number(m[1]) : 0;
}

export interface ServicesDone {
  /** highest numbered service done (0 = none) */
  max: number;
  /** e.g. "4th Paid Service (job card JC/12, 05 Dec 2026)" */
  what: string;
}

/**
 * Numbered services already done for the vehicle: job cards (not Cancelled) of any
 * dealer, and services completed in its Service Tracker (import / bulk update too).
 * A skipped service counts as passed: after the 4th, the 1st to 3rd are gone.
 */
export async function servicesDone(cards: JobCard[], frameInput: string, exceptId?: string): Promise<ServicesDone> {
  let done: ServicesDone = { max: 0, what: "" };
  for (const j of cards) {
    const no = j.id === exceptId || j.status === "Cancelled" ? 0 : numberedServiceNo(j.jobType);
    if (no > done.max) done = { max: no, what: `${j.jobType} (job card ${j.jobCardNo}, ${formatDate(j.jobCardDate)})` };
  }
  for (const e of await completedTrackerServices(frameInput)) {
    if ( (exceptId && e.completedByJobCardId === exceptId)) continue;
    if (e.serviceNo > done.max) done = { max: e.serviceNo, what: `${serviceLabel(e.serviceNo)} (Service Tracker, completed ${formatDate(e.completedDate)})` };
  }
  return done;
}

/** Services completed in the Service Tracker(s) of this frame number, at any dealer (job card, manual, import / bulk update). */
export async function completedTrackerServices(frameInput: string): Promise<ServiceEntry[]> {
  const frameNo = normalizeFrame(frameInput);
  if (!frameNo) return [];
  const store = getStore();
  const trackers = (await Promise.all((await allBranchIds()).map((branchId) => store.list("serviceVehicles", { branchId, frameNo })))).flat();
  const entries = (await Promise.all(trackers.map((v) => store.list("serviceEntries", { vehicleId: v.id })))).flat();
  return entries.filter((e) => !!e.completedDate);
}

/** Numbered job types that can no longer be chosen (the done one and every earlier one). */
export function hiddenServices(jobTypes: string[], max: number): string[] {
  return jobTypes.filter((t) => {
    const no = numberedServiceNo(t);
    return no > 0 && no <= max;
  });
}

/** Error for a numbered service already done or passed, else null. */
export function serviceDoneError(jobType: string, done: ServicesDone): string | null {
  const no = numberedServiceNo(jobType);
  if (!no || no > done.max) return null;
  return `${done.what} is already done for this vehicle. ${no === done.max ? "The same service cannot be done again." : "An earlier service cannot be done after it."}`;
}
