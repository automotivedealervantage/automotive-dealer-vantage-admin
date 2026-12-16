"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { ATTACHMENT_ACCEPT, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, type AttachmentEntity } from "@/lib/attachments";
import type { Attachment } from "@/lib/types";
import { removeAttachment, saveAttachment, startAttachmentUpload } from "@/server/attachments.actions";
import { Icon } from "./Icon";

function size(bytes: number) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Upload with progress straight to Cloudinary (the file never passes through our server). */
function send(url: string, body: FormData, onProgress: (p: number) => void): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) resolve(json);
        else reject(new Error(json?.error?.message ?? "Upload failed"));
      } catch {
        reject(new Error("Upload failed"));
      }
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(body);
  });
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

  if (!enabled) {
    return <p className="field-hint">File attachments are not configured yet (Cloudinary keys are missing).</p>;
  }

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setError("");
    const chosen = Array.from(list).slice(0, Math.max(0, MAX_ATTACHMENTS - files.length));
    for (const file of chosen) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setError(`${file.name} is larger than 10 MB.`);
        continue;
      }
      setProgress({ name: file.name, pct: 0 });
      const started = await startAttachmentUpload(entity, recordId);
      if (!started.ticket) {
        setError(started.error ?? "Upload not allowed.");
        break;
      }
      const body = new FormData();
      for (const [k, v] of Object.entries(started.ticket.fields)) body.set(k, v);
      body.set("file", file);
      try {
        const result = await send(started.ticket.url, body, (pct) => setProgress({ name: file.name, pct }));
        const saved = await saveAttachment(entity, recordId, result as never, file.name);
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
        <label className={`dropzone dropzone-sm ${progress ? "is-busy" : ""}`}>
          <input ref={input} type="file" multiple accept={ATTACHMENT_ACCEPT} disabled={!!progress} onChange={(e) => upload(e.target.files)} />
          <Icon name="paperclip" size={18} />
          <span>
            <strong>{progress ? `Uploading ${progress.name}… ${progress.pct}%` : "Attach photos or PDF"}</strong>
            <small>JPG, PNG, WEBP, HEIC or PDF, up to 10 MB each · {MAX_ATTACHMENTS - files.length} more allowed</small>
          </span>
          {progress && <i className="attach-progress" style={{ width: `${progress.pct}%` }} />}
        </label>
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
