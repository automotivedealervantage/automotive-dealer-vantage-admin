"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { ATTACHMENT_ACCEPT, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, type AttachmentEntity } from "@/lib/attachments";
import type { Attachment } from "@/lib/types";
import { sendFile, shrinkImage } from "@/lib/uploadFile";
import { removeAttachment, saveAttachment, startAttachmentUpload } from "@/server/attachments.actions";
import { Icon } from "./Icon";
import { useFileDrop } from "./useFileDrop";

function size(bytes: number) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function Attachments({
  entity,
  recordId,
  files,
  enabled,
  canUpload = true,
  currentUser,
  isSuper,
}: {
  entity: AttachmentEntity;
  recordId: string;
  files: Attachment[];
  enabled: boolean;
  canUpload?: boolean;
  currentUser: string;
  isSuper: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ name: string; pct: number } | null>(null);
  const [error, setError] = useState("");
  const [, start] = useTransition();
  const [removing, setRemoving] = useState("");

  const drop = useFileDrop(upload, !enabled || !canUpload || !!progress || files.length >= MAX_ATTACHMENTS);

  if (!enabled) {
    return <p className="field-hint">File attachments are not configured yet (Firebase keys are missing).</p>;
  }

  async function upload(list: File[]) {
    if (!list.length) return;
    setError("");
    const chosen = list.slice(0, Math.max(0, MAX_ATTACHMENTS - files.length));
    for (const original of chosen) {
      setProgress({ name: original.name, pct: 0 });
      const file = await shrinkImage(original);
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setError(`${file.name} is larger than 10 MB.`);
        continue;
      }
      setProgress({ name: file.name, pct: 0 });
      const started = await startAttachmentUpload(entity, recordId, file.name, file.size);
      if (!started.ticket) {
        setError(started.error ?? "Upload not allowed.");
        break;
      }
      try {
        await sendFile(started.ticket, file, (pct) => setProgress({ name: file.name, pct }));
        const saved = await saveAttachment(entity, recordId, started.ticket.path, file.name);
        if (saved.error) setError(saved.error);
      } catch (e) {
        setError(`${file.name}: ${(e as Error).message}`);
      }
    }
    setProgress(null);
    if (input.current) input.current.value = "";
    start(() => router.refresh());
  }

  async function remove(a: Attachment) {
    if (!window.confirm(`Remove ${a.name}? The file is deleted.`)) return;
    setRemoving(a.id);
    const r = await removeAttachment(entity, recordId, a.id);
    setRemoving("");
    if (r.error) setError(r.error);
    start(() => router.refresh());
  }

  const base = `/api/attachments/${entity}/${recordId}`;
  return (
    <div className="attachments">
      {files.length > 0 ? (
        <ul className="attach-list">
          {files.map((a) => (
            <li key={a.id}>
              <a className="attach-thumb" href={`${base}/${a.id}`} target="_blank" rel="noopener noreferrer" title={`Open ${a.name}`}>
                {a.format === "pdf" ? (
                  <span className="attach-pdf">PDF</span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- private, short-lived signed URL
                  <img src={`${base}/${a.id}`} alt="" loading="lazy" />
                )}
              </a>
              <div className="attach-meta">
                <a href={`${base}/${a.id}`} target="_blank" rel="noopener noreferrer">
                  {a.name}
                </a>
                <small>
                  {size(a.bytes)} · {a.uploadedBy}
                </small>
              </div>
              <div className="attach-actions">
                <a className="btn btn-ghost btn-sm btn-icon" href={`${base}/${a.id}?download=1`} aria-label={`Download ${a.name}`} title="Download">
                  <Icon name="download" size={15} />
                </a>
                {canUpload && (isSuper || a.uploadedBy === currentUser) && (
                  <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => remove(a)} disabled={removing === a.id} aria-label={`Remove ${a.name}`} title="Remove">
                    <Icon name="trash" size={15} />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="field-hint">No files attached yet.</p>
      )}
      {canUpload && files.length < MAX_ATTACHMENTS && (
        <>
          <label {...drop.area} className={`dropzone dropzone-sm ${progress ? "is-busy" : ""} ${drop.over ? "is-over" : ""}`}>
            <input ref={input} type="file" multiple accept={ATTACHMENT_ACCEPT} disabled={!!progress} onChange={(e) => upload(Array.from(e.target.files ?? []))} />
            <Icon name="paperclip" size={18} />
            <span>
              <strong>{progress ? `Uploading ${progress.name}… ${progress.pct}%` : "Choose photos or PDF, drag them here, or paste (Ctrl + V)"}</strong>
              <small>JPG, PNG, WEBP, HEIC or PDF, up to 10 MB each · {MAX_ATTACHMENTS - files.length} more allowed</small>
            </span>
            {progress && <i className="attach-progress" style={{ width: `${progress.pct}%` }} />}
          </label>
          <div>
            <button type="button" className="btn btn-secondary btn-sm" disabled={!!progress} onClick={async () => setError(await drop.pasteNow())}>
              Paste image from clipboard
            </button>
          </div>
        </>
      )}
      {error && (
        <div className="notice notice-error" role="alert">
          <Icon name="alert" size={17} />
          <div>{error}</div>
        </div>
      )}
    </div>
  );
}
