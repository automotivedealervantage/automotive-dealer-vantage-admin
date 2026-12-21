/**
 * Declarative form definitions. The same definition renders the form
 * (EntityForm, client) and validates the submission (server actions), so
 * the browser and the server can never disagree on which fields exist,
 * which are required, or which options are allowed.
 */

import { isValidDate, isValidDateTime } from "./dates";
import { digits, isMobile, round2 } from "./format";

export type FieldType =
  | "text"
  | "number"
  | "money"
  | "date"
  | "datetime"
  | "time"
  | "select"
  | "textarea"
  | "mobile"
  | "email"
  | "emails"
  | "password"
  /** tick box: value "Yes" when ticked; the text next to it is the placeholder (or the label) */
  | "checkbox";

export interface Option {
  value: string;
  label: string;
  /** used with FieldDef.dependsOn: option shown only when the parent field equals this */
  group?: string;
}

export interface FieldDef {
  name: string;
  label: string;
  type?: FieldType;
  required?: boolean;
  /** static options (validated on the server) */
  options?: readonly (string | Option)[];
  /** options supplied at runtime by the page (validated by the module action) */
  dynamic?: boolean;
  /** text field that offers the page's dynamic options while typing (any value is allowed) */
  suggest?: boolean;
  /** filter options by the value of another field (option.group) */
  dependsOn?: string;
  placeholder?: string;
  hint?: string;
  wide?: boolean;
  readOnly?: boolean;
  /** only shown (and only validated) when another field has one of these values */
  showIf?: { field: string; in: string[] };
  /** required only when another field has one of these values */
  requiredIf?: { field: string; in: string[] };
  uppercase?: boolean;
  maxLength?: number;
  min?: number;
  max?: number;
  /** not allowed after today */
  notFuture?: boolean;
}

export interface FormSection {
  title?: string;
  fields: FieldDef[];
}

export type FormValues = Record<string, string>;

export function normalizeOptions(options: readonly (string | Option)[] | undefined): Option[] {
  return (options ?? []).map((o) => (typeof o === "string" ? { value: o, label: o } : o));
}

export function allFields(sections: FormSection[]): FieldDef[] {
  return sections.flatMap((s) => s.fields);
}

export function isFieldVisible(field: FieldDef, values: FormValues): boolean {
  if (!field.showIf) return true;
  return field.showIf.in.includes(values[field.showIf.field] ?? "");
}

export function isFieldRequired(field: FieldDef, values: FormValues): boolean {
  if (field.required) return true;
  if (field.requiredIf) return field.requiredIf.in.includes(values[field.requiredIf.field] ?? "");
  return false;
}

/** Number of a money/number field; empty -> 0. */
export function num(value: string | undefined): number {
  const n = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? round2(n) : 0;
}

export interface Validated {
  values: FormValues;
  fieldErrors: Record<string, string>;
}

/**
 * Generic field validation. Business rules (claim status, shares, etc.) are
 * checked by each module after this passes.
 */
export function validateForm(sections: FormSection[], formData: FormData, opts: { today?: string } = {}): Validated {
  const values: FormValues = {};
  const fieldErrors: Record<string, string> = {};
  const fields = allFields(sections);

  for (const f of fields) {
    const raw = formData.get(f.name);
    let v = typeof raw === "string" ? raw.trim() : "";
    if (f.uppercase) v = v.toUpperCase();
    if (f.type === "mobile") v = digits(v).slice(-10);
    if (f.type === "password") v = typeof raw === "string" ? raw : "";
    values[f.name] = v;
  }

  for (const f of fields) {
    if (f.readOnly) continue;
    if (!isFieldVisible(f, values)) {
      values[f.name] = "";
      continue;
    }
    const v = values[f.name];
    if (!v) {
      if (isFieldRequired(f, values)) fieldErrors[f.name] = `${f.label} is required.`;
      continue;
    }
    const max = f.maxLength ?? (f.type === "textarea" ? 2000 : 200);
    if (v.length > max) {
      fieldErrors[f.name] = `${f.label} must be at most ${max} characters.`;
      continue;
    }
    switch (f.type) {
      case "number":
      case "money": {
        const n = Number(v.replace(/,/g, ""));
        if (!Number.isFinite(n)) fieldErrors[f.name] = `${f.label} must be a number.`;
        else if (n < (f.min ?? 0)) fieldErrors[f.name] = `${f.label} cannot be less than ${f.min ?? 0}.`;
        else if (f.max !== undefined && n > f.max) fieldErrors[f.name] = `${f.label} cannot be more than ${f.max}.`;
        else values[f.name] = String(round2(n));
        break;
      }
      case "date":
        if (!isValidDate(v)) fieldErrors[f.name] = `${f.label} must be a valid date.`;
        else if (f.notFuture && opts.today && v > opts.today) fieldErrors[f.name] = `${f.label} cannot be in the future.`;
        break;
      case "datetime":
        if (!isValidDateTime(v.slice(0, 16))) fieldErrors[f.name] = `${f.label} must be a valid date and time.`;
        else values[f.name] = v.slice(0, 16);
        break;
      case "time":
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) fieldErrors[f.name] = `${f.label} must be a valid time.`;
        break;
      case "mobile":
        if (!isMobile(v)) fieldErrors[f.name] = `${f.label} must be a valid 10-digit mobile number.`;
        break;
      case "email":
        if (!EMAIL_RE.test(v)) fieldErrors[f.name] = `${f.label} must be a valid email address.`;
        break;
      case "emails": {
        const list = splitEmails(v);
        const bad = list.find((e) => !EMAIL_RE.test(e));
        if (bad) fieldErrors[f.name] = `${bad} is not a valid email address.`;
        else values[f.name] = list.join(", ");
        break;
      }
      case "checkbox":
        if (v !== "Yes") fieldErrors[f.name] = `${f.label}: tick the box or leave it empty.`;
        break;
      case "select":
        if (!f.dynamic && !normalizeOptions(f.options).some((o) => o.value === v)) fieldErrors[f.name] = `Select a valid ${f.label}.`;
        break;
      default:
        break;
    }
  }
  return { values, fieldErrors };
}

export const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export function splitEmails(value: string): string[] {
  return value
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** Default values for a form from an existing record. */
export function valuesFrom(sections: FormSection[], record: object | null | undefined): FormValues {
  const out: FormValues = {};
  const r = (record ?? {}) as Record<string, unknown>;
  for (const f of allFields(sections)) {
    const v = r[f.name];
    out[f.name] = v === null || v === undefined ? "" : String(v);
  }
  return out;
}
