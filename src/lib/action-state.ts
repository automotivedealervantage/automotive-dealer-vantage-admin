export interface ActionState {
  ok?: boolean;
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  /** Extra data for the client (e.g. a demo OTP, a generated number). */
  data?: Record<string, string>;
  /** shown as a pop-up over the form (e.g. the vehicle is already in another dealer's DMS) */
  popup?: Popup;
}

/** Pop-up message with a few details and an optional link. */
export interface Popup {
  title: string;
  message: string;
  rows: { label: string; value: string }[];
  href?: string;
  hrefLabel?: string;
}

/** Result of a live check while a form is filled (see EntityForm `check`). */
export interface FormCheck {
  /** select options to hide, per field */
  hide?: Record<string, string[]>;
  popup?: Popup;
}

export const initialActionState: ActionState = {};
