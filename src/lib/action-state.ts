export interface ActionState {
  ok?: boolean;
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  /** Extra data for the client (e.g. a demo OTP, a generated number). */
  data?: Record<string, string>;
}

export const initialActionState: ActionState = {};
