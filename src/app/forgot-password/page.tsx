import type { Metadata } from "next";
import Image from "next/image";
import Link from "@/components/AppLink";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { LoginHero } from "@/components/auth/LoginHero";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <main className="login">
      <LoginHero />
      <section className="login-panel">
        <div className="login-card">
          <Image className="logo" src="/brand/adv-logo.webp" alt="Automotive Dealer Vantage Management" width={640} height={235} priority />
          <p className="kicker">Password reset</p>
          <h2>Reset with OTP</h2>
          <p className="sub">An OTP is sent to the mobile number registered for your login ID.</p>
          <ForgotPasswordForm />
          <p style={{ textAlign: "center", marginTop: 16, fontSize: 12.5 }}>
            <Link href="/login">← Back to login</Link>
          </p>
        </div>
      </section>
    </main>
  );
}
