import type { ActionState } from "./action-state";

/**
 * Employee (attendance app) sign-in offered on the main login page as the
 * "Employee" role. Website only: the employee app does not exist in the
 * Super Admin panel, so the option is switched off here.
 */
export const employeeLogin: ((prev: ActionState, formData: FormData) => Promise<ActionState>) | null = null;
