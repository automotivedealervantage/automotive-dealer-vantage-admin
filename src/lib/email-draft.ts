/** Email follow-up drafts shared by the server and the composer (no server code here). */

export interface DraftEdit {
  key: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  intro: string;
  closing: string;
  /** courier dockets: kept with the email, not part of it */
  nextFollowUpDate: string;
  followUpNote: string;
}

export interface EmailDraft extends DraftEdit {
  modules: { key: string; label: string; count: number }[];
  records: number;
  /** To came from the dealer's configured module recipients */
  configured: boolean;
  /** the email exactly as it will be sent */
  html: string;
}

export interface ComposeInput {
  dealerId: string;
  branch: string;
  keys: string[];
  edits: DraftEdit[] | null;
}

export interface SendOutcome {
  key: string;
  to: string;
  subject: string;
  status: "Sent" | "Failed";
  error: string;
  logId: string;
}

export type ComposeResult = { ok: true; drafts: EmailDraft[]; sender: string } | { ok: false; error: string };
export type SendResult = { ok: true; results: SendOutcome[]; repeated: boolean } | { ok: false; error: string };
