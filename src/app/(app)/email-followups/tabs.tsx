import { Tabs } from "@/components/ui";

export function EmailTabs({ active, query = "" }: { active: "compose" | "history" | "settings"; query?: string }) {
  return (
    <Tabs
      active={active}
      items={[
        { key: "compose", href: `/email-followups${query}`, label: "Prepare follow-up" },
        { key: "history", href: `/email-followups/history${query}`, label: "History" },
        { key: "settings", href: `/email-followups/settings${query}`, label: "Email settings" },
      ]}
    />
  );
}
