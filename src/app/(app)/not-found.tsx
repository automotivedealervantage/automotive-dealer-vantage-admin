import { ButtonLink, Card } from "@/components/ui";

export default function NotFound() {
  return (
    <Card>
      <div className="empty">
        <strong>Record not found</strong>
        <p>It may have been deleted, or it belongs to a dealer or branch you cannot see.</p>
        <ButtonLink href="/dashboard" variant="primary">
          Go to dashboard
        </ButtonLink>
      </div>
    </Card>
  );
}
