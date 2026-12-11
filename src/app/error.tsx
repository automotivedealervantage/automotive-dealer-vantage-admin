"use client";

/** Shown when a page (or its session check) cannot reach the database. */
export default function RootError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main style={{ minHeight: "70vh", display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}>
      <div>
        <h1 style={{ fontSize: 22, marginBottom: 8 }}>The system is temporarily unavailable</h1>
        <p style={{ marginBottom: 16 }}>Your data is safe. Please try again in a few minutes. If it continues, contact the administrator.</p>
        <button type="button" className="btn btn-primary" onClick={() => { reset(); window.location.reload(); }}>
          Try again
        </button>
      </div>
    </main>
  );
}
