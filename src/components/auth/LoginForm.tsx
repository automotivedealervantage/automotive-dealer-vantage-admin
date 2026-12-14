"use client";

import Link from "@/components/AppLink";
import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { initialActionState, type ActionState } from "@/lib/action-state";
import { APP_ROLES } from "@/lib/app";
import { employeeLogin } from "@/lib/employeeLogin";
import { loginAction, loginBranches, lookupIdentity } from "@/server/auth/actions";
import { Icon } from "../Icon";
import { InfoPopup } from "../InfoPopup";

type LoginType = "SUPER_ADMIN" | "DEALER" | "BRANCH";

const ALL_TYPES: { value: LoginType; label: string; icon: string; idLabel: string }[] = [
  { value: "SUPER_ADMIN", label: "Super Admin", icon: "lock", idLabel: "Super Admin ID" },
  { value: "DEALER", label: "Dealer", icon: "building", idLabel: "Dealer ID" },
  { value: "BRANCH", label: "Branch", icon: "pin", idLabel: "Branch ID" },
];
// Only the logins this app serves (website: Dealer + Branch, admin app: Super Admin).
const TYPES = ALL_TYPES.filter((t) => APP_ROLES.includes(t.value));

/**
 * Roles of a dealer / branch login. SALES, SERVICE and ADMIN are the existing
 * department logins (Dealer / Branch ID + department password). The two
 * employee roles sign in with a person's own Employee ID inside the chosen
 * dealer + branch: EMPLOYEE MANAGEMENT opens the employee's self-service app,
 * EMPLOYEE MANAGER the team attendance & payroll screens.
 */
type RoleValue = "SALES" | "SERVICE" | "ADMIN" | "EMPLOYEE" | "EMPLOYEE_MANAGER";
const ROLES: { value: RoleValue; label: string }[] = [
  { value: "SALES", label: "Sales" },
  { value: "SERVICE", label: "Service" },
  { value: "ADMIN", label: "Admin" },
  ...(employeeLogin ? [{ value: "EMPLOYEE" as const, label: "Employee Management" }] : []),
  { value: "EMPLOYEE_MANAGER", label: "Employee Manager" },
];
const isEmployeeRole = (r: RoleValue) => r === "EMPLOYEE" || r === "EMPLOYEE_MANAGER";

const noEmployeeLogin = async (): Promise<ActionState> => ({ error: "This login is not available here." });

export function LoginForm({ notice, initialRole }: { notice?: { kind: "success" | "info"; text: string }; initialRole?: string }) {
  const [dmsState, formAction] = useActionState(loginAction, initialActionState);
  // EMPLOYEE MANAGEMENT signs in to the employee app (its own session), which opens /staff
  const [employeeState, employeeAction] = useActionState(employeeLogin ?? noEmployeeLogin, initialActionState);
  const [pending, startTransition] = useTransition();
  const [loginType, setLoginType] = useState<LoginType>(TYPES[0].value);
  const [username, setUsername] = useState("");
  const [identity, setIdentity] = useState<string>("");
  const [role, setRole] = useState<RoleValue>(ROLES.some((r) => r.value === initialRole) ? (initialRole as RoleValue) : "SERVICE");
  const [branches, setBranches] = useState<{ id: string; label: string }[]>([]);
  const [branchId, setBranchId] = useState("");
  const [showPw, setShowPw] = useState(false);
  const lookupSeq = useRef(0);

  const employeeRole = loginType !== "SUPER_ADMIN" && isEmployeeRole(role);

  useEffect(() => {
    const id = username.trim();
    const seq = ++lookupSeq.current;
    if (id.length < 3) {
      const t = setTimeout(() => {
        if (seq !== lookupSeq.current) return;
        setIdentity("");
        setBranches([]);
        setBranchId("");
      }, 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(async () => {
      const res = await lookupIdentity(loginType, id);
      if (seq !== lookupSeq.current) return;
      setIdentity(res.found && res.label ? res.label : "");
      // branches of the dealer: one active branch is selected automatically, several must be chosen
      const list = res.found && loginType !== "SUPER_ADMIN" ? await loginBranches(loginType, id) : [];
      if (seq !== lookupSeq.current) return;
      setBranches(list);
      setBranchId((current) => (list.length === 1 ? list[0].id : list.some((b) => b.id === current) ? current : ""));
    }, 400);
    return () => clearTimeout(t);
  }, [username, loginType]);

  const type = TYPES.find((t) => t.value === loginType)!;
  const state = employeeRole && role === "EMPLOYEE" ? employeeState : dmsState;
  // pop-up (e.g. inactive dealer) shown once per answer of the server
  const [closedPopup, setClosedPopup] = useState<ActionState | null>(null);
  const loginIdLabel = role === "EMPLOYEE" ? "Employee Code / Employee ID" : "Manager User ID (your Employee ID)";

  return (
    <form
      noValidate
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        if (employeeRole && role === "EMPLOYEE") {
          fd.set("employeeId", String(fd.get("loginId") ?? ""));
          fd.delete("department");
          startTransition(() => employeeAction(fd));
        } else startTransition(() => formAction(fd));
      }}
    >
      {state.popup && closedPopup !== state && <InfoPopup popup={state.popup} onClose={() => setClosedPopup(state)} />}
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
              setBranches([]);
              setBranchId("");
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
            autoComplete={employeeRole ? "organization" : "username"}
            autoCapitalize="characters"
            spellCheck={false}
            required
            maxLength={40}
            value={username}
            onChange={(e) => setUsername(e.target.value.toUpperCase())}
          />
          {identity && <span className="identity-hint">✓ {identity}</span>}
        </div>

        {loginType !== "SUPER_ADMIN" && (
          <div className="field">
            <label htmlFor="department">Select role</label>
            <select id="department" name="department" className="select" value={role} onChange={(e) => setRole(e.target.value as RoleValue)} required>
              {ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {employeeRole && loginType === "DEALER" && (
          <div className="field">
            <label htmlFor="branchId">Select branch</label>
            <select id="branchId" name="branchId" className="select" value={branchId} onChange={(e) => setBranchId(e.target.value)} required disabled={!branches.length}>
              {branches.length !== 1 && <option value="">{branches.length ? "Select branch…" : identity ? "No active branch" : "Enter the Dealer ID first…"}</option>}
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {employeeRole && (
          <div className="field">
            <label htmlFor="loginId">{loginIdLabel}</label>
            <input id="loginId" name="loginId" className="input" autoComplete="username" autoCapitalize="characters" spellCheck={false} required maxLength={40} placeholder="e.g. DHAR01" />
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

        <button data-busy={pending || undefined} className="btn btn-primary btn-lg btn-block" type="submit" disabled={pending}>
          {pending ? "Signing in…" : "Sign In"}
        </button>
      </div>

      <div className="login-links">
        <span className="text-mute">4 wrong attempts lock the ID for 15 minutes.</span>
        {employeeRole ? <span className="text-mute">Forgot your password? Ask your dealer admin or manager to reset it.</span> : <Link href="/forgot-password">Forgot Password / OTP Reset</Link>}
      </div>
    </form>
  );
}
