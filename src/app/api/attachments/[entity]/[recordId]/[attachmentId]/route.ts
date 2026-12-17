import { NextResponse, type NextRequest } from "next/server";
import { ATTACHMENT_ENTITIES, isAttachmentEntity } from "@/lib/attachments";
import { canAccess } from "@/lib/permissions";
import type { Attachment } from "@/lib/types";
import { getSessionUser } from "@/server/auth/dal";
import { cloudinaryReady, privateUrl } from "@/server/cloudinary";
import { userCanSee } from "@/server/scope";
import { getStore } from "@/server/store";

export const dynamic = "force-dynamic";

/**
 * Opens an attachment: checks the session and access to the record every
 * time, then redirects to a Cloudinary link that expires in 5 minutes.
 * The file's real address is never stored in a page.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ entity: string; recordId: string; attachmentId: string }> }) {
  const { entity, recordId, attachmentId } = await params;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  if (!isAttachmentEntity(entity) || !cloudinaryReady()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canAccess(user, ATTACHMENT_ENTITIES[entity].module)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const record = (await getStore().get(entity, recordId)) as { dealerId: string; branchId: string; attachments?: Attachment[] } | null;
  if (!record || !userCanSee(user, record) || ATTACHMENT_ENTITIES[entity].visible?.(user, record) === false) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const file = record.attachments?.find((a) => a.id === attachmentId);
  if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const url = privateUrl(file, { download: request.nextUrl.searchParams.get("download") === "1" });
  return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "private, no-store" } });
}
