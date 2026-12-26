import type { NextRequest } from "next/server";
import { canAccess } from "@/lib/permissions";
import { rejectionFileName, rejectionFileNames } from "@/lib/warrantyRejection";
import { todayIST } from "@/lib/dates";
import { audit } from "@/server/audit";
import { getSessionUser } from "@/server/auth/dal";
import { RuleError } from "@/server/common";
import { idList, noticeDraft, visibleNotices } from "@/server/modules/warrantyRejections";
import { rejectionPdf } from "@/server/rejectionPdf";
import { zipStream } from "@/server/zip";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const headers = (type: string, name: string, download: boolean) => ({
  "Content-Type": type,
  "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
  "Cache-Control": "private, no-store",
});
const refuse = (status: number, text: string) => new Response(text, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * Notices as files: preview (a vehicle, not issued yet), pdf (one), print (one PDF, every notice on
 * its own page) and zip (a separate PDF per customer). Made from the saved snapshot; never stored.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const user = await getSessionUser();
  if (!user) return refuse(401, "Not logged in");
  if (!canAccess(user, "warrantyRejections")) return refuse(403, "You do not have access to this module.");
  const q = request.nextUrl.searchParams;
  const ids = idList(q.get("ids"));

  if (kind === "preview") {
    try {
      const { view } = await noticeDraft(user, ids[0] ?? "");
      return new Response(new Uint8Array(await rejectionPdf([view])), { headers: headers("application/pdf", `PREVIEW_${rejectionFileName(view)}`, false) });
    } catch (e) {
      if (e instanceof RuleError) return refuse(404, e.message);
      throw e;
    }
  }
  if (kind !== "pdf" && kind !== "print" && kind !== "zip") return refuse(404, "Not found");
  const letters = await visibleNotices(user, ids);
  if (!letters.length || letters.length !== ids.length) return refuse(404, "Notice not found, or you do not have access to it.");
  const download = kind === "zip" || q.get("download") === "1";
  const what = kind === "print" ? "printed" : download ? `downloaded (${kind.toUpperCase()})` : "opened";
  await Promise.all(letters.map((l) => audit(user, "export", "warranty rejection notice", l.id, `${l.letterNo} ${what}`, { dealerId: l.dealerId, branchId: l.branchId })));

  if (kind === "zip") {
    const names = rejectionFileNames(letters);
    async function* files() {
      for (const [i, l] of letters.entries()) yield { name: names[i], data: await rejectionPdf([l]) };
    }
    const parts = zipStream(files());
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        const { value, done } = await parts.next();
        if (done) c.close();
        else c.enqueue(value);
      },
    });
    return new Response(body, { headers: headers("application/zip", `VehicleWarrantyRejection_${todayIST()}.zip`, true) });
  }
  const bytes = await rejectionPdf(kind === "pdf" ? letters.slice(0, 1) : letters, { print: kind === "print" });
  return new Response(new Uint8Array(bytes), { headers: headers("application/pdf", kind === "pdf" ? rejectionFileName(letters[0]) : "VehicleWarrantyRejection_print.pdf", download) });
}
