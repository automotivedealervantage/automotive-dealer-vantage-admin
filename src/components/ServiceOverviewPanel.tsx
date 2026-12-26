import Link from "@/components/AppLink";
import { todayIST } from "@/lib/dates";
import { monthLabel } from "@/lib/wpr";
import type { ServiceOverview } from "@/server/modules/service";
import { Icon } from "./Icon";
import { MonthSelect } from "./MonthSelect";

/** Month options: 12 months back to 3 ahead of the current month. */
function monthOptions(current: string) {
  const [y, m] = current.split("-").map(Number);
  const out: { value: string; label: string }[] = [];
  for (let i = 3; i >= -12; i--) {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    const v = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push({ value: v, label: monthLabel(v, true) });
  }
  return out;
}

function Donut({ completed, due }: { completed: number; due: number }) {
  const total = completed + due;
  const r = 52;
  const c = 2 * Math.PI * r;
  const gap = total > 0 && completed > 0 && due > 0 ? 2 : 0;
  const doneLen = total ? (completed / total) * c : 0;
  const dueLen = total ? (due / total) * c : 0;
  return (
    <svg viewBox="0 0 140 140" width="140" height="140" role="img" aria-label={`${completed} completed and ${due} due services`}>
      <circle cx="70" cy="70" r={r} fill="none" stroke="var(--line)" strokeWidth="20" />
      {completed > 0 && (
        <circle cx="70" cy="70" r={r} fill="none" stroke="var(--green-600)" strokeWidth="20" strokeDasharray={`${Math.max(doneLen - gap, 0)} ${c}`} transform="rotate(-90 70 70)">
          <title>{`Completed: ${completed}`}</title>
        </circle>
      )}
      {due > 0 && (
        <circle cx="70" cy="70" r={r} fill="none" stroke="var(--red-600)" strokeWidth="20" strokeDasharray={`${Math.max(dueLen - gap, 0)} ${c}`} strokeDashoffset={-doneLen} transform="rotate(-90 70 70)">
          <title>{`Due: ${due}`}</title>
        </circle>
      )}
      <text x="70" y="70" textAnchor="middle" className="donut-value">
        {total}
      </text>
      <text x="70" y="88" textAnchor="middle" className="donut-label">
        Total
      </text>
    </svg>
  );
}

/**
 * Service Tracker at a glance for one month: KPI tiles, vehicles due per
 * service and completed vs due. Shown on the Service Tracker page and the
 * Dashboard. `scope` keeps the chosen dealer / branch in the links.
 */
export function ServiceOverviewPanel({ data, monthParam, alerts, scope }: { data: ServiceOverview; monthParam: string; /** the login has Follow-up & Alerts */ alerts: boolean; scope: { dealer?: string; branch?: string } }) {
  const link = (q: Record<string, string>, path = "/service-tracker") => {
    const p = new URLSearchParams();
    if (scope.dealer) p.set("dealer", scope.dealer);
    if (scope.branch) p.set("branch", scope.branch);
    for (const [k, v] of Object.entries(q)) p.set(k, v);
    const s = p.toString();
    return s ? `${path}?${s}` : path;
  };
  // the due list for a past / future month: services whose window starts in that month
  const [y, m] = data.month.split("-").map(Number);
  const monthEnd = `${data.month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  const monthRange: Record<string, string> = data.isCurrentMonth ? {} : { from: `${data.month}-01`, to: monthEnd };
  const name = monthLabel(data.month, true);

  const tiles: { label: string; value: number; icon: string; tone: string; href?: string; title?: string }[] = [
    { label: "Total vehicles", value: data.totalVehicles, icon: "car", tone: "blue", href: link({ view: "vehicles" }) },
    {
      label: "Due services",
      value: data.dueServices,
      icon: "alert",
      tone: "red",
      href: link(monthRange),
      title: data.carriedOver ? `Includes ${data.carriedOver} still pending from earlier months` : `Not completed, due in ${name}`,
    },
    { label: "Today's appointments", value: data.todaysAppointments, icon: "calendar", tone: "green", href: link({ status: "Appointment Booked" }) },
    { label: "Appointment missed", value: data.appointmentsMissed, icon: "calendar", tone: "red", href: link({ status: "Appointment Missed / Service Not Done" }), title: `Appointment date in ${name}, service not done` },
    { label: "Follow-ups due today", value: data.followUpsDueToday, icon: "phone", tone: "orange", href: alerts ? link({ module: "Follow-up call" }, "/alerts") : undefined },
    { label: "Today's calls", value: data.todaysCalls, icon: "chat", tone: "purple", href: link({ view: "calls" }), title: "Follow-up calls logged today" },
    { label: "Free services due", value: data.freeDue, icon: "tag", tone: "green", title: "1st to 3rd service" },
    { label: "Paid services due", value: data.paidDue, icon: "rupee", tone: "blue", title: "4th service onwards" },
  ];
  const total = data.completed + data.dueServices;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);

  return (
    <section className="card svc-panel" aria-label="Service Tracker overview">
      <div className="svc-head">
        <span className="svc-icon tone-blue">
          <Icon name="wrench" size={22} />
        </span>
        <div>
          <h2>Service Tracker</h2>
          <p>Vehicle service overview and due status{data.carriedOver ? ` · ${data.carriedOver} carried over from earlier months` : ""}</p>
        </div>
        <div className="svc-head-actions">
          <MonthSelect name={monthParam} value={data.month} options={monthOptions(todayIST().slice(0, 7))} label="Service month" />
          <Link href={link({})} className="btn btn-ghost btn-sm">
            View all
          </Link>
        </div>
      </div>

      <div className="svc-tiles">
        {tiles.map((t) => {
          const body = (
            <>
              <span className="svc-tile-icon">
                <Icon name={t.icon} size={19} />
              </span>
              <span>
                <b>{t.value}</b>
                <small>{t.label}</small>
              </span>
            </>
          );
          return t.href ? (
            <Link key={t.label} href={t.href} className={`svc-tile tone-${t.tone}`} title={t.title}>
              {body}
            </Link>
          ) : (
            <div key={t.label} className={`svc-tile tone-${t.tone}`} title={t.title}>
              {body}
            </div>
          );
        })}
      </div>

      <div className="svc-bottom">
        <div className="svc-box">
          <div className="svc-box-head">
            <span className="svc-icon svc-icon-sm tone-purple">
              <Icon name="chart" size={17} />
            </span>
            <div>
              <h3>Service-wise due vehicles</h3>
              <p>Vehicles due for each service, {name}</p>
            </div>
          </div>
          <div className="svc-buckets">
            {data.byService.map((b) => (
              <Link key={b.key} href={link({ service: b.key, ...monthRange })} className={`svc-bucket tone-${b.tone}`}>
                <small>{b.label}</small>
                <b>{b.value}</b>
              </Link>
            ))}
          </div>
        </div>
        <div className="svc-box">
          <div className="svc-box-head">
            <span className="svc-icon svc-icon-sm tone-blue">
              <Icon name="clock" size={17} />
            </span>
            <div>
              <h3>Service status</h3>
              <p>Due vs completed services, {name}</p>
            </div>
          </div>
          <div className="svc-status">
            <Donut completed={data.completed} due={data.dueServices} />
            <ul className="svc-legend">
              <li>
                <i style={{ background: "var(--green-600)" }} />
                Completed services
                <b>
                  {data.completed} ({pct(data.completed)}%)
                </b>
              </li>
              <li>
                <i style={{ background: "var(--red-600)" }} />
                Due services
                <b>
                  {data.dueServices} ({total ? pct(data.dueServices) : 0}%)
                </b>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
