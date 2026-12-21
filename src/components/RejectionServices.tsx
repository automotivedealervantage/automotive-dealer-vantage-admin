import { formatDate } from "@/lib/dates";
import type { RejectionService } from "@/lib/types";
import { Badge } from "./ui";

const TONE = { Completed: "green", Overdue: "red", Due: "orange", Upcoming: "gray", "Record Not Available": "gray" } as const;
const km = (n: number) => (n ? n.toLocaleString("en-IN") : "—");

/** Every scheduled service of a vehicle with its own follow-up count. */
export function RejectionServices({ services }: { services: RejectionService[] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Service</th>
            <th>Scheduled due date</th>
            <th className="num">Due KM</th>
            <th>Actual service date</th>
            <th className="num">Actual KM</th>
            <th className="num">Delay days</th>
            <th>Status</th>
            <th className="num">Follow-up count</th>
          </tr>
        </thead>
        <tbody>
          {services.map((s) => (
            <tr key={s.serviceId}>
              <td className="fw-bold">{s.service}</td>
              <td>{s.dueDate ? formatDate(s.dueDate) : "Record Not Available"}</td>
              <td className="num">{km(s.dueKm)}</td>
              <td>{s.actualDate ? formatDate(s.actualDate) : s.status === "Overdue" ? "Not availed" : "—"}</td>
              <td className="num">{km(s.actualKm)}</td>
              <td className="num">{s.delayDays || "—"}</td>
              <td>
                <Badge value={s.status} tone={TONE[s.status]} />
              </td>
              <td className="num">{String(s.followUps).padStart(2, "0")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
