"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Icon } from "./Icon";

/** Month picker that keeps the other query values (dealer, branch, filters) and reloads the page. */
export function MonthSelect({ name, value, options, label = "Month" }: { name: string; value: string; options: { value: string; label: string }[]; label?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <label className="month-select">
      <Icon name="calendar" size={16} aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <select
        className="select"
        value={value}
        aria-label={label}
        onChange={(e) => {
          const next = new URLSearchParams(params.toString());
          next.set(name, e.target.value);
          router.push(`${pathname}?${next.toString()}`, { scroll: false });
        }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
