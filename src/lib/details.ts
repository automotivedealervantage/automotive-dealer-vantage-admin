/**
 * Read-only view of a record, grouped the same way as its form: one group per
 * form section, so the View page and the Modify form use the same categories.
 */
import { isFieldVisible, valuesFrom, type FieldDef, type FormSection } from "./forms";

export interface DetailItem {
  label: string;
  value: string | number;
  type?: "money" | "date" | "datetime" | "number";
}

export interface DetailGroup {
  key: string;
  title: string;
  items: DetailItem[];
}

function typeOf(f: FieldDef): DetailItem["type"] {
  if (f.type === "money") return "money";
  if (f.type === "date") return "date";
  if (f.type === "datetime") return "datetime";
  if (f.type === "number") return "number";
  return undefined;
}

/**
 * @param shown  value to show instead of the stored one (e.g. a name for an employee id)
 * @param skip   fields not to show (passwords, internal ids)
 */
export function detailGroups(sections: FormSection[], record: object, { shown = {}, skip = [] }: { shown?: Record<string, string | number>; skip?: string[] } = {}): DetailGroup[] {
  const values = valuesFrom(sections, record);
  const raw = record as Record<string, unknown>;
  return sections
    .map((s, i) => ({
      key: `g${i}`,
      title: s.title ?? `Part ${i + 1}`,
      items: s.fields
        .filter((f) => !skip.includes(f.name) && f.type !== "password" && isFieldVisible(f, values))
        .map((f) => {
          const v = f.name in shown ? shown[f.name] : raw[f.name];
          return {
            label: f.label,
            value: v === null || v === undefined ? "" : typeof v === "number" ? v : String(v),
            type: typeOf(f),
          };
        }),
    }))
    .filter((g) => g.items.length > 0);
}
