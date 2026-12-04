import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { canDelete, canRaiseTicket } from "@/lib/permissions";
import { TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { listTickets, ticketColumns } from "@/server/modules/support";
import { deleteTicketsAction } from "@/server/modules/support.actions";

export const metadata: Metadata = { title: "Support" };

export default async function SupportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("support");
  const sp = await readSP(searchParams);
  const [{ rows, stats }, scope] = await Promise.all([listTickets(user, sp), formScope(user)]);
  const raise = canRaiseTicket(user);
  return (
    <ListLayout
      title="Support"
      description={raise ? "Raise a ticket for any software, data or access problem. Super Admin responds here and you can follow up on the ticket." : "Tickets raised by dealers and branches. Respond, change status and record the resolution."}
      path="/support"
      sp={sp}
      exportKey="support"
      newHref={raise ? "/support/new" : undefined}
      newLabel="Raise ticket"
      stats={stats}
      scopeMode={scope.mode}
      scope={scope.options}
      search="Ticket no., subject, raised by"
      date="Raised on"
      selects={[
        { name: "status", label: "Status", options: TICKET_STATUSES },
        { name: "priority", label: "Priority", options: TICKET_PRIORITIES },
        { name: "category", label: "Category", options: TICKET_CATEGORIES },
      ]}
      columns={ticketColumns}
      rows={rows}
      deleteAction={canDelete(user) ? deleteTicketsAction : undefined}
      deleteLabel="tickets"
    />
  );
}
