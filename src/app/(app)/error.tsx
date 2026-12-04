"use client";

import { Card } from "@/components/ui";

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Card>
      <div className="empty">
        <strong>Something went wrong</strong>
        <p>The page could not be loaded. Please try again.</p>
        <button type="button" className="btn btn-primary" onClick={reset}>
          Try again
        </button>
      </div>
    </Card>
  );
}
