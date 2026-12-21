import type { FieldDef } from "./forms";

/** Courier fields shared by the claim forms and the central docket screen. */
export const DESTINATION_FIELD: FieldDef = { name: "destination", label: "Destination", maxLength: 120, hint: "Vendor, company or location the papers were sent to." };
export const COURIER_REMARKS_FIELD: FieldDef = { name: "courierRemarks", label: "Courier remarks", maxLength: 300 };
export const REASON_FIELD: FieldDef = { name: "deliveryReason", label: "Reason for changing the delivery date", maxLength: 200, wide: true, hint: "Needed only when the saved delivery date is changed or removed." };

/** Asked before a delivery date is saved. */
export const DELIVERY_CONFIRM = { field: "deliveryDate", message: "Save this delivery date? The docket becomes Delivered and moves to Delivered History. The claim status does not change." };
