import type { Metadata } from "next";
import Image from "next/image";
import { LoginForm } from "@/components/auth/LoginForm";
import { LoginHero } from "@/components/auth/LoginHero";
import { APP_KIND } from "@/lib/app";

export const metadata: Metadata = { title: "Login" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const notice = sp.loggedOut
    ? ({ kind: "success", text: "You have been logged out successfully." } as const)
    : sp.expired
      ? ({ kind: "info", text: "Your session has ended. Please log in again." } as const)
      : undefined;
  const isAdmin = APP_KIND === "admin";
  // Website: its own home page. Admin panel: the website URL, if configured.
  const website = process.env.NEXT_PUBLIC_WEBSITE_URL || (isAdmin ? "" : "/");

  return (
    <main className="login">
      <LoginHero />
      <section className="login-panel">
        <div className="login-card">
          <Image className="logo" src="/brand/adv-logo.webp" alt="Automotive Dealer Vantage Management" width={640} height={235} priority />
          <p className="kicker">{isAdmin ? "Super Admin panel" : "Secure portal"}</p>
          <h2>Welcome Back</h2>
          <p className="sub">{isAdmin ? "Manage all dealers, branches and their logins" : "Sign in to your dealership workspace"}</p>
          <LoginForm notice={notice} initialRole={sp.role} />
          {website && (
            <p style={{ textAlign: "center", marginTop: 16, fontSize: 12.5 }}>
              <a href={website}>← Back to website</a>
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
