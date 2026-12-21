"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { ATTACHMENT_ENTITIES, isAttachmentEntity, MAX_ATTACHMENTS, type AttachmentEntity } from "@/lib/attachments";
import { canAccess, type SessionUser } from "@/lib/permissions";
import type { Attachment } from "@/lib/types";
import { audit } from "@/server/audit";
import { AccessError, getSessionUser } from "@/server/auth/dal";
import { confirmUpload, destroyFile, storageReady, uploadTicket, type UploadTicket } from "@/server/storage";
import { getStore } from "@/server/store";
import { newKey } from "@/server/store/paths";
import { userCanSee } from "@/server/scope";

const WRONG_FILE = "Only photos (JPG, PNG, WEBP, HEIC) and PDF files up to 10 MB can be attached.";

type Rec = { id: string; dealerId: string; branchId: string; status?: string; attachments?: Attachment[] };

async function access(entity: string, recordId: string): Promise<{ user: SessionUser; entity: AttachmentEntity; record: Rec }> {
  if (!isAttachmentEntity(entity)) throw new AccessError("Unknown record type.");
  const user = await getSessionUser();
  if (!user) throw new AccessError("Your session has expired. Please log in again.");
  if (!canAccess(user, ATTACHMENT_ENTITIES[entity].module)) throw new AccessError("You do not have access to this module.");
  if (!storageReady()) throw new AccessError("File attachments are not configured yet.");
  const record = typeof recordId === "string" && recordId ? ((await getStore().get(entity, recordId)) as Rec | null) : null;
  if (!record || !userCanSee(user, record) || ATTACHMENT_ENTITIES[entity].visible?.(user, record) === false) throw new AccessError("Record not found, or you do not have access to it.");
  const locked = ATTACHMENT_ENTITIES[entity].locked?.(record);
  if (locked) throw new AccessError(locked);
  return { user, entity, record };
}

/** Storage folder of a record: adv/<dealer>/<branch>/<module>/<record>. */
function folderOf(entity: AttachmentEntity, r: Rec): string {
  return ["adv", r.dealerId || "none", r.branchId || "none", ATTACHMENT_ENTITIES[entity].folder, r.id].join("/");
}

function message(e: unknown): string {
  unstable_rethrow(e);
  if (e instanceof AccessError) return e.message;
  console.error(e);
  return "The file could not be saved. Please try again.";
}

/** Step 1: a one-time address that lets the browser upload one file into this record's folder only. */
export async function startAttachmentUpload(entity: string, recordId: string, name: string, bytes: number): Promise<{ ticket?: UploadTicket; error?: string }> {
  try {
    const { entity: e, record } = await access(entity, recordId);
    if ((record.attachments?.length ?? 0) >= MAX_ATTACHMENTS) return { error: `A record can have at most ${MAX_ATTACHMENTS} files.` };
    const ticket = await uploadTicket(folderOf(e, record), String(name), Number(bytes));
    return ticket ? { ticket } : { error: WRONG_FILE };
  } catch (err) {
    return { error: message(err) };
  }
}

/** Step 2: record the uploaded file after checking that it is in this record's folder and is a photo or PDF. */
export async function saveAttachment(entity: string, recordId: string, path: string, fileName: string): Promise<ActionState> {
  try {
    const { user, entity: e, record } = await access(entity, recordId);
    const stored = await confirmUpload(folderOf(e, record), String(path));
    if (!stored) return { error: WRONG_FILE };
    const attachment: Attachment = {
      id: newKey(),
      ...stored,
      name: String(fileName || "file").replace(/[\\/]/g, "_").slice(0, 120),
      uploadedBy: user.username,
      uploadedAt: new Date().toISOString(),
    };
    const saved = await getStore().transaction(async (tx) => {
      const current = (await tx.get(e, record.id)) as Rec | null;
      if (!current || ATTACHMENT_ENTITIES[e].locked?.(current)) return false;
      const list = current.attachments ?? [];
      if (list.length >= MAX_ATTACHMENTS) return false;
      if (list.some((a) => a.publicId === stored.publicId)) return true;
      await tx.update(e, record.id, { attachments: [...list, attachment] } as never);
      await audit(user, "update", ATTACHMENT_ENTITIES[e].label, record.id, `Attached ${attachment.name}`, { dealerId: record.dealerId, branchId: record.branchId }, tx);
      return true;
    });
    if (!saved) {
      await destroyFile(attachment);
      return { error: `A record can have at most ${MAX_ATTACHMENTS} files.` };
    }
    revalidatePath(ATTACHMENT_ENTITIES[e].href(record.id));
    return { ok: true, message: `${attachment.name} attached.` };
  } catch (err) {
    return { error: message(err) };
  }
}

/** Removes a file: Super Admin, or the user who attached it. */
export async function removeAttachment(entity: string, recordId: string, attachmentId: string): Promise<ActionState> {
  try {
    const { user, entity: e, record } = await access(entity, recordId);
    const target = (record.attachments ?? []).find((a) => a.id === attachmentId);
    if (!target) return { error: "File not found." };
    if (user.role !== "SUPER_ADMIN" && target.uploadedBy !== user.username) return { error: "Only Super Admin or the person who attached a file can remove it." };
    await getStore().transaction(async (tx) => {
      const current = (await tx.get(e, record.id)) as Rec | null;
      if (!current) return;
      const locked = ATTACHMENT_ENTITIES[e].locked?.(current);
      if (locked) throw new AccessError(locked);
      await tx.update(e, record.id, { attachments: (current.attachments ?? []).filter((a) => a.id !== attachmentId) } as never);
      await audit(user, "update", ATTACHMENT_ENTITIES[e].label, record.id, `Removed attachment ${target.name}`, { dealerId: record.dealerId, branchId: record.branchId }, tx);
    });
    await destroyFile(target);
    revalidatePath(ATTACHMENT_ENTITIES[e].href(record.id));
    return { ok: true, message: `${target.name} removed.` };
  } catch (err) {
    return { error: message(err) };
  }
}
