"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { initialActionState, type ActionState } from "@/lib/action-state";
import { APP_ROLES } from "@/lib/app";
import { employeeLogin } from "@/lib/employeeLogin";
import { loginAction, lookupIdentity } from "@/server/auth/actions";
import { Icon } from "../Icon";

type LoginType = "SUPER_ADMIN" | "DEALER" | "BRANCH" | "EMPLOYEE";

const ALL_TYPES: { value: LoginType; label: string; icon: string; idLabel: string }[] = [
  { value: "SUPER_ADMIN", label: "Super Admin", icon: "lock", idLabel: "Super Admin ID" },
  { value: "DEALER", label: "Dealer", icon: "building", idLabel: "Dealer ID" },
  { value: "BRANCH", label: "Branch", icon: "pin", idLabel: "Branch ID" },
  { value: "EMPLOYEE", label: "Employee", icon: "user", idLabel: "Employee ID" },
];
// Only the logins this app serves (website: Dealer + Branch + Employee, admin app: Super Admin).
const TYPES = ALL_TYPES.filter((t) => (t.value === "EMPLOYEE" ? !!employeeLogin : (APP_ROLES as readonly string[]).includes(t.value)));

const noEmployeeLogin = async (): Promise<ActionState> => ({ error: "This login is not available here." });

export function LoginForm({ notice }: { notice?: { kind: "success" | "info"; text: string } }) {
  const [dmsState, formAction] = useActionState(loginAction, initialActionState);
  // employees sign in to the attendance app (Employee ID + password); it opens /staff
  const [employeeState, employeeAction] = useActionState(employeeLogin ?? noEmployeeLogin, initialActionState);
  const [pending, startTransition] = useTransition();
  const [loginType, setLoginType] = useState<LoginType>(TYPES[0].value);
  const [username, setUsername] = useState("");
  const [identity, setIdentity] = useState<string>("");
  const [showPw, setShowPw] = useState(false);
  const lookupSeq = useRef(0);

  useEffect(() => {
    const id = username.trim();
    const seq = ++lookupSeq.current;
    // no name lookup for employees: an Employee ID should not reveal who it belongs to
    if (id.length < 3 || loginType === "EMPLOYEE") {
      const t = setTimeout(() => seq === lookupSeq.current && setIdentity(""), 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(async () => {
      const res = await lookupIdentity(loginType, id);
      if (seq === lookupSeq.current) setIdentity(res.found && res.label ? res.label : "");
    }, 400);
    return () => clearTimeout(t);
  }, [username, loginType]);

  const type = TYPES.find((t) => t.value === loginType)!;
  const isEmployee = loginType === "EMPLOYEE";
  const state = isEmployee ? employeeState : dmsState;

  return (
    <form
      noValidate
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        if (isEmployee) {
          fd.set("employeeId", String(fd.get("username") ?? ""));
          startTransition(() => employeeAction(fd));
        } else startTransition(() => formAction(fd));
      }}
    >
      {notice && !state.error && <div className={`notice notice-${notice.kind}`}>{notice.text}</div>}
      {state.error && (
        <div className="notice notice-error" role="alert">
          {state.error}
        </div>
      )}

      {TYPES.length > 1 ? (
        <div className="field" style={{ marginBottom: 12 }}>
          <label htmlFor="loginType">Login as</label>
          <select
            id="loginType"
            name="loginType"
            className="select"
            value={loginType}
            onChange={(e) => {
              setLoginType(e.target.value as LoginType);
              setIdentity("");
            }}
          >
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <input type="hidden" name="loginType" value={loginType} />
      )}

      <div className="stack" style={{ gap: 12 }}>
        <div className="field">
          <label htmlFor="username">{type.idLabel}</label>
          <input
            id="username"
            name="username"
            className="input"
            autoComplete="username"
            autoCapitalize="characters"
            spellCheck={false}
            required
            maxLength={40}
            value={username}
            onChange={(e) => setUsername(e.target.value.toUpperCase())}
          />
          {identity && <span className="identity-hint">✓ {identity}</span>}
        </div>

        {loginType !== "SUPER_ADMIN" && !isEmployee && (
          <div className="field">
            <label htmlFor="department">Select role</label>
            <select id="department" name="department" className="select" defaultValue="SERVICE" required>
              <option value="SALES">Sales</option>
              <option value="SERVICE">Service</option>
              <option value="ADMIN">Admin</option>
            </select>
          </div>
        )}

        <div className="field">
          <label htmlFor="password">Password</label>
          <div style={{ position: "relative" }}>
            <input
              id="password"
              name="password"
              type={showPw ? "text" : "password"}
              className="input"
              autoComplete="current-password"
              required
              maxLength={128}
              style={{ paddingRight: 40 }}
            />
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ position: "absolute", right: 3, top: 3 }}
              onClick={() => setShowPw((v) => !v)}
              aria-label={showPw ? "Hide password" : "Show password"}
            >
              <Icon name="eye" size={16} />
            </button>
          </div>
        </div>

        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={pending}>
          {pending ? "Signing in…" : "Sign In"}
        </button>
      </div>

      <div className="login-links">
        <span className="text-mute">4 wrong attempts lock the ID for 15 minutes.</span>
        {isEmployee ? <span className="text-mute">Forgot your password? Ask your manager to reset it.</span> : <Link href="/forgot-password">Forgot Password / OTP Reset</Link>}
      </div>
    </form>
  );
}
