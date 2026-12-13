import { Tabs } from "@/components/ui";

export function EmailTabs({ active, query = "", sender = false }: { active: "compose" | "history" | "settings" | "sender"; query?: string; sender?: boolean }) {
  return (
    <Tabs
      active={active}
      items={[
        { key: "compose", href: `/email-followups${query}`, label: "Prepare follow-up" },
        { key: "history", href: `/email-followups/history${query}`, label: "Sending history" },
        { key: "settings", href: `/email-followups/settings${query}`, label: "Recipients" },
        ...(sender ? [{ key: "sender", href: `/email-followups/sender${query}`, label: "Sender account" }] : []),
      ]}
    />
  );
}
