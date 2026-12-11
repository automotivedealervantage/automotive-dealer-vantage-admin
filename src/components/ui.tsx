import Link from "@/components/AppLink";
import type { ReactNode } from "react";
import { formatDate, formatDateTime, formatTimestamp } from "@/lib/dates";
import { count, money } from "@/lib/format";
import { toneFor, type Stat, type Tone } from "@/lib/table";
import { Icon } from "./Icon";

export function PageHeader({
  title,
  description,
  back,
  actions,
}: {
  title: string;
  description?: ReactNode;
  back?: { href: string; label: string };
  actions?: ReactNode;
}) {
  return (
    <div className="page-header">
      <div>
        {back && (
          <div className="breadcrumb">
            <Link href={back.href}>
              <Icon name="arrowLeft" size={14} style={{ verticalAlign: -2 }} /> {back.label}
            </Link>
          </div>
        )}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Badge({ value, tone }: { value: string | null | undefined; tone?: Tone }) {
  if (!value) return <span className="text-mute">—</span>;
  return <span className={`badge tone-${tone ?? toneFor(value)}`}>{value}</span>;
}

export function Stats({ items }: { items: Stat[] }) {
  if (!items.length) return null;
  return (
    <div className="stats">
      {items.map((s) => {
        const body = (
          <>
            <span className="stat-label">{s.label}</span>
            <span className="stat-value">{s.value}</span>
            {s.sub && <span className="stat-sub">{s.sub}</span>}
          </>
        );
        return s.href ? (
          <Link key={s.label} href={s.href} className={`stat tone-${s.tone ?? "blue"}`}>
            {body}
          </Link>
        ) : (
          <div key={s.label} className={`stat tone-${s.tone ?? "blue"}`}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

export function Notice({ kind = "info", children }: { kind?: "info" | "success" | "error" | "warn"; children: ReactNode }) {
  return (
    <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : "status"}>
      <Icon name={kind === "success" ? "check" : kind === "info" ? "info" : "alert"} size={17} style={{ flexShrink: 0, marginTop: 1 }} />
      <div>{children}</div>
    </div>
  );
}

export function Card({ title, description, actions, children, flush }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className="card">
      {(title || actions) && (
        <div className="card-header">
          <div>
            {title && <h2>{title}</h2>}
            {description && <p>{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {flush ? children : <div className="card-body">{children}</div>}
    </section>
  );
}

export type DetailValue = { label: string; value: ReactNode; type?: "money" | "date" | "datetime" | "timestamp" | "badge" | "number" };

function renderDetail(d: DetailValue): ReactNode {
  const v = d.value;
  if (v === null || v === undefined || v === "") return <span className="text-mute">—</span>;
  switch (d.type) {
    case "money":
      return money(Number(v));
    case "number":
      return count(Number(v));
    case "date":
      return formatDate(String(v));
    case "datetime":
      return formatDateTime(String(v));
    case "timestamp":
      return formatTimestamp(String(v));
    case "badge":
      return <Badge value={String(v)} />;
    default:
      return v;
  }
}

export function Details({ items }: { items: DetailValue[] }) {
  return (
    <div className="details">
      {items.map((d) => (
        <div key={d.label}>
          <small>{d.label}</small>
          <span>{renderDetail(d)}</span>
        </div>
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

/** Simple horizontal bar list (CSS chart). */
export function BarList({ items, format = "count" }: { items: { label: string; value: number; tone?: Tone }[]; format?: "count" | "money" }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <Empty title="No data yet" />;
  return (
    <div className="bar-list">
      {items.map((i) => (
        <div className={`bar-row tone-${i.tone ?? "blue"}`} key={i.label}>
          <span title={i.label} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {i.label}
          </span>
          <div className="bar-track">
            <div className="bar-fill" style={{ width: `${Math.max(2, (i.value / max) * 100)}%` }} />
          </div>
          <b style={{ textAlign: "right" }}>{format === "money" ? money(i.value).replace(".00", "") : count(i.value)}</b>
        </div>
      ))}
    </div>
  );
}

export function ButtonLink({ href, icon, children, variant = "secondary", size }: { href: string; icon?: string; children: ReactNode; variant?: "primary" | "secondary" | "ghost" | "danger" | "success"; size?: "sm" | "lg" }) {
  return (
    <Link href={href} className={`btn btn-${variant}${size ? ` btn-${size}` : ""}`}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </Link>
  );
}

export function Tabs({ items, active }: { items: { href: string; label: string; key: string }[]; active: string }) {
  return (
    <nav className="tabs" aria-label="Sections">
      {items.map((t) => (
        <Link key={t.key} href={t.href} className={`tab${t.key === active ? " is-active" : ""}`} aria-current={t.key === active ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Confirmation after a redirect (?saved=1 / ?deleted=1). */
export function SavedNotice({ sp, text = "Saved successfully." }: { sp: Record<string, string | undefined>; text?: string }) {
  if (sp.saved) return <Notice kind="success">{text}</Notice>;
  if (sp.deleted) return <Notice kind="success">Deleted successfully.</Notice>;
  return null;
}

/** Grouped column chart (e.g. claim value vs credit per month). */
export function GroupedColumns({
  groups,
  series,
}: {
  groups: { label: string; values: number[] }[];
  series: { label: string; tone: Tone }[];
}) {
  const max = Math.max(1, ...groups.flatMap((g) => g.values));
  return (
    <div>
      <div className="columns-chart" role="img" aria-label={series.map((s) => s.label).join(" vs ")}>
        {groups.map((g) => (
          <div className="col" key={g.label}>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: "100%", width: "100%", justifyContent: "center" }}>
              {g.values.map((v, i) => (
                <div
                  key={series[i]?.label ?? i}
                  className={`tone-${series[i]?.tone ?? "blue"}`}
                  title={`${series[i]?.label}: ${money(v)}`}
                  style={{ width: "100%", maxWidth: 22, height: `${Math.max(1, (v / max) * 100)}%`, background: "var(--tone)", borderRadius: "5px 5px 0 0" }}
                />
              ))}
            </div>
            <span>{g.label}</span>
          </div>
        ))}
      </div>
      <div className="legend" style={{ marginTop: 10 }}>
        {series.map((s) => (
          <span key={s.label} className={`tone-${s.tone}`}>
            <i />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}
