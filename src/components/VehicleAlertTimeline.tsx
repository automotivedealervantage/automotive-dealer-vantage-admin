import { formatDate, formatTimestamp } from "@/lib/dates";
import type { VehicleAlertEvent } from "@/lib/types";
import { Badge } from "./ui";

const OUTCOME: Record<string, { text: string; tone: "green" | "red" | "gray" }> = {
  Saved: { text: "Saved", tone: "green" },
  "Not completed": { text: "Transaction not completed", tone: "red" },
  Started: { text: "Outcome not recorded", tone: "gray" },
};

function Body({ e }: { e: VehicleAlertEvent }) {
  const change = (v: string | undefined) => (e.type === "Target date changed" ? (v ? formatDate(v) : "not set") : v || "—");
  switch (e.type) {
    case "Popup reason": {
      const o = OUTCOME[e.outcome ?? "Started"];
      return (
        <>
          <div>Reason: {e.text}</div>
          <div>
            {e.module} · {e.action} · <Badge value={o.text} tone={o.tone} /> {e.recordHref ? <a href={e.recordHref}>Open record</a> : e.outcome === "Saved" ? e.recordId : null}
          </div>
        </>
      );
    }
    case "Assignment changed":
    case "Target date changed":
      return (
        <div>
          {change(e.before)} → {change(e.after)}
        </div>
      );
    case "Reminder":
    case "Escalation":
      return (
        <div>
          {e.text}. To: {e.recipient} ({e.delivery})
        </div>
      );
    case "Created":
      return (
        <div>
          {e.text}
          {e.after ? `\n${e.after}` : ""}
        </div>
      );
    default:
      return (
        <>
          {e.text && <div>{e.text}</div>}
          {!!e.proof?.length && (
            <div>
              Proof:{" "}
              {e.proof.map((p, i) => (
                <span key={p.id}>
                  {i > 0 && ", "}
                  <a href={`/api/attachments/vehicleAlerts/${e.alertId}/${p.id}`} target="_blank" rel="noopener noreferrer">
                    {p.name}
                  </a>
                </span>
              ))}
            </div>
          )}
        </>
      );
  }
}

/** Everything that happened to an alert, oldest first. */
export function VehicleAlertTimeline({ events }: { events: VehicleAlertEvent[] }) {
  return (
    <ul className="timeline alert-timeline">
      {events.map((e) => (
        <li key={e.id}>
          <b>{e.type}</b>
          <Body e={e} />
          <small>
            {e.by} ({e.byRole}) · {formatTimestamp(e.createdAt)}
            {e.registrationNo ? ` · Reg. ${e.registrationNo}` : ""}
          </small>
        </li>
      ))}
    </ul>
  );
}
