import Link from "@/components/AppLink";

export default function NotFound() {
  return (
    <main className="login-panel" style={{ minHeight: "100vh" }}>
      <div className="login-card" style={{ textAlign: "center" }}>
        <h2>Page not found</h2>
        <p className="sub">The page you are looking for does not exist.</p>
        <Link className="btn btn-primary" href="/dashboard">
          Go to dashboard
        </Link>
      </div>
    </main>
  );
}
