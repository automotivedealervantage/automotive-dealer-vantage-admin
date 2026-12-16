export interface ActionState {
  ok?: boolean;
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  /** Extra data for the client (e.g. a demo OTP, a generated number). */
  data?: Record<string, string>;
  /** shown as a pop-up over the form (e.g. the vehicle is already in another dealer's DMS) */
  popup?: Popup;
  /** the vehicle has active alerts: nothing was saved, a reason is needed first */
  alertGate?: AlertGate;
}

/** Active customer / vehicle alerts shown before an entry or edit of that vehicle is saved. */
export interface AlertGate {
  /** identifies this one pop-up, so a double click cannot save the reason twice */
  submitId: string;
  error?: string;
  vehicles: {
    frameNo: string;
    registrationNo: string;
    customerId: string;
    customerName: string;
    model: string;
    engineNo: string;
    alerts: { id: string; alertNo: string; issue: string; department: string; employee: string; targetDate: string; overdue: boolean; createdAt: string }[];
  }[];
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
