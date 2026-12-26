import type { Metadata } from "next";
import { ButtonLink, Card } from "@/components/ui";
import { roleLabel } from "@/lib/permissions";
import { requireUser } from "@/server/auth/dal";

export const metadata: Metadata = { title: "No access" };

export default async function ForbiddenPage() {
  const user = await requireUser();
  return (
    <Card>
      <div className="empty">
        <strong>You do not have access to that page</strong>
        <p>
          Your login ({roleLabel(user)}) cannot open this module. If you need it, log in with the right department, or ask Super Admin to switch it on for your dealership or branch.
        </p>
        <ButtonLink href="/dashboard" variant="primary">
          Go to dashboard
        </ButtonLink>
      </div>
    </Card>
  );
}
