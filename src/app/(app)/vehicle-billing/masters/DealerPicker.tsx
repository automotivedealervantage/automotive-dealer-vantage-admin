import type { Dealer } from "@/lib/types";

/** Super Admin: which dealer's billing masters to open. */
export function DealerPicker({ dealers, value, path }: { dealers: Dealer[]; value: string; path: string }) {
  return (
    <form method="get" action={path} className="filters" style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 16 }}>
      <div className="field" style={{ flex: "1 1 280px" }}>
        <label htmlFor="dealer">Dealer</label>
        <select id="dealer" name="dealer" className="select" defaultValue={value}>
          <option value="">Select…</option>
          {dealers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} ({d.code})
            </option>
          ))}
        </select>
      </div>
      <button type="submit" className="btn btn-primary">
        Open
      </button>
    </form>
  );
}
