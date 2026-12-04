"use client";

import Link from "next/link";
import { useActionState, useState, useTransition, type FormEvent } from "react";
import { initialActionState } from "@/lib/action-state";
import { requestOtpAction, resetPasswordAction } from "@/server/auth/actions";

export function ForgotPasswordForm() {
  const [reqState, requestOtp] = useActionState(requestOtpAction, initialActionState);
  const [resetState, resetPassword] = useActionState(resetPasswordAction, initialActionState);
  const [pending, start] = useTransition();
  const [loginType, setLoginType] = useState("DEALER");

  const done = resetState.data?.step === "done";
  const verifying = !done && (reqState.data?.step === "verify" || resetState.data?.step === "verify");

  function submit(action: (fd: FormData) => void) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      start(() => action(fd));
    };
  }

  if (done) {
    return (
      <div className="stack">
        <div className="notice notice-success">{resetState.message}</div>
        <Link className="btn btn-primary btn-block" href="/login">
          Go to login
        </Link>
      </div>
    );
  }

  if (verifying) {
    return (
      <form onSubmit={submit(resetPassword)} noValidate className="stack" style={{ gap: 12 }}>
        {reqState.message && <div className="notice notice-info">{reqState.message}</div>}
        {reqState.data?.devOtp && (
          <div className="otp-box" aria-live="polite">
            Demo OTP: <b>{reqState.data.devOtp}</b>
          </div>
        )}
        {resetState.error && (
          <div className="notice notice-error" role="alert">
            {resetState.error}
          </div>
        )}
        <div className="field">
          <label htmlFor="otp">6-digit OTP</label>
          <input id="otp" name="otp" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required />
        </div>
        <div className="field">
          <label htmlFor="password">New password</label>
          <input id="password" name="password" type="password" className="input" autoComplete="new-password" maxLength={128} required />
          <span className="field-hint">At least 8 characters with letters and numbers.</span>
        </div>
        <div className="field">
          <label htmlFor="confirm">Confirm new password</label>
          <input id="confirm" name="confirm" type="password" className="input" autoComplete="new-password" maxLength={128} required />
        </div>
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={pending}>
          {pending ? "Saving…" : "Set new password"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => window.location.reload()}>
          Request a new OTP
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={submit(requestOtp)} noValidate className="stack" style={{ gap: 12 }}>
      {reqState.error && (
        <div className="notice notice-error" role="alert">
          {reqState.error}
        </div>
      )}
      {reqState.ok && reqState.message && <div className="notice notice-info">{reqState.message}</div>}
      <div className="field">
        <label htmlFor="loginType">Account type</label>
        <select id="loginType" name="loginType" className="select" value={loginType} onChange={(e) => setLoginType(e.target.value)}>
          <option value="SUPER_ADMIN">Super Admin</option>
          <option value="DEALER">Dealer</option>
          <option value="BRANCH">Branch</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="username">Login ID</label>
        <input id="username" name="username" className="input" autoCapitalize="characters" maxLength={40} required />
      </div>
      {loginType !== "SUPER_ADMIN" && (
        <div className="field">
          <label htmlFor="department">Department password to reset</label>
          <select id="department" name="department" className="select" defaultValue="SERVICE">
            <option value="SALES">Sales</option>
            <option value="SERVICE">Service</option>
            <option value="ADMIN">Admin</option>
          </select>
        </div>
      )}
      <div className="field">
        <label htmlFor="mobile">Registered mobile number</label>
        <input id="mobile" name="mobile" className="input" type="tel" inputMode="numeric" maxLength={10} required />
      </div>
      <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={pending}>
        {pending ? "Sending…" : "Send OTP"}
      </button>
    </form>
  );
}
