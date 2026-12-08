/** Shown instantly while a page's data loads (streamed by the App Router). */
export default function Loading() {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Loading">
      <div style={{ display: "grid", gap: 8 }}>
        <div className="sk" style={{ height: 26, width: 260 }} />
        <div className="sk" style={{ height: 14, width: "min(560px, 80%)" }} />
      </div>
      <div className="sk" style={{ height: 82 }} />
      <div className="sk" style={{ height: 58 }} />
      <div className="sk" style={{ height: 360 }} />
    </div>
  );
}
