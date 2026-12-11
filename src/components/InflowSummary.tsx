import Link from "@/components/AppLink";
import { formatDate } from "@/lib/dates";
import { INFLOW_TYPES, type InflowCounts, type InflowMetric, type InflowSummaryRow, type InflowType } from "@/lib/serviceInflow";

const HEAD: { key: InflowMetric | "sameDayPct"; label: string; sub?: string }[] = [
  { key: "opening", label: "Vehicles available in workshop at start of day", sub: "(Opening pending)" },
  { key: "new", label: "New vehicles reported for service today" },
  { key: "delivered", label: "Vehicles delivered today", sub: "(Closed)" },
  { key: "pending", label: "Pending vehicles at end of day", sub: "(Opening + New − Delivered)" },
  { key: "over2", label: "Vehicles pending for more than 2 days" },
  { key: "sameDay", label: "Same day vehicle in & out", sub: "(Reported & delivered today)" },
  { key: "sameDayPct", label: "Same day delivery %" },
];

const pct = (v: number) => `${v.toFixed(2)}%`;

/**
 * Summary of the Service Inflow vs Delivered report: one row per date and
 * service type plus the total. With `href`, every figure opens its vehicle
 * list (the screen); without it the table is plain (PDF).
 */
export function InflowSummary({
  rows,
  total,
  href,
  picked,
}: {
  rows: InflowSummaryRow[];
  total: InflowCounts;
  href?: (metric: InflowMetric, date?: string, type?: InflowType) => string;
  picked?: { metric?: InflowMetric; date?: string; type?: InflowType };
}) {
  const dates = [...new Set(rows.map((r) => r.date))];
  const cell = (r: InflowCounts, key: InflowMetric | "sameDayPct", date?: string, type?: InflowType) => {
    if (key === "sameDayPct") return pct(r.sameDayPct);
    const value = r[key];
    if (!href) return value.toLocaleString("en-IN");
    const active = picked?.metric === key && picked.date === date && picked.type === type;
    return (
      <Link href={href(key, date, type)} className={`inflow-num${active ? " is-active" : ""}`} title="Show these vehicles">
        {value.toLocaleString("en-IN")}
      </Link>
    );
  };
  return (
    <div className="table-wrap">
      <table className="table inflow-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Service type</th>
            {HEAD.map((h) => (
              <th key={h.key} className="num">
                {h.label}
                {h.sub && <small>{h.sub}</small>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {dates.map((date) =>
            INFLOW_TYPES.map((type, i) => {
              const r = rows.find((x) => x.date === date && x.type === type)!;
              return (
                <tr key={`${date}|${type}`} className={i === 0 ? "inflow-first" : undefined}>
                  {i === 0 && (
                    <th scope="rowgroup" rowSpan={INFLOW_TYPES.length} className="inflow-date">
                      {formatDate(date)}
                    </th>
                  )}
                  <td>{type}</td>
                  {HEAD.map((h) => (
                    <td key={h.key} className="num">
                      {cell(r, h.key, date, type)}
                    </td>
                  ))}
                </tr>
              );
            }),
          )}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>Total</td>
            {HEAD.map((h) => (
              <td key={h.key} className="num">
                {cell(total, h.key)}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
