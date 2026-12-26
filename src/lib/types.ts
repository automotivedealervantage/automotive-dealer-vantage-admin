/**
 * Data model for the DMS. Field names follow the client's original database
 * (see given-by-client app/db.py) converted to camelCase. Every operational
 * record carries dealerId + branchId so dealer/branch scoping is enforced on
 * every read and write.
 */

export type Role = "SUPER_ADMIN" | "DEALER" | "BRANCH";
export type Department = "SALES" | "SERVICE" | "ADMIN" | "EMPLOYEE_MANAGER";

/** An uploaded photo or document (private); only its details are in Firestore. */
export interface Attachment {
  id: string;
  /** address of the file in the storage */
  publicId: string;
  /** Firebase Storage; absent on files uploaded before it was used, which are still in Cloudinary */
  store?: "firebase";
  resourceType: "image" | "raw" | "video";
  format: string;
  version: number;
  bytes: number;
  name: string;
  uploadedBy: string;
  uploadedAt: string;
}

export interface BaseRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScopedRecord extends BaseRecord {
  dealerId: string;
  branchId: string;
}

export interface DepartmentPasswords {
  sales?: string | null;
  service?: string | null;
  admin?: string | null;
}

/** Dealer profile. Its login passwords live in `credentials/{code}`. */
export interface Dealer extends BaseRecord {
  code: string;
  name: string;
  /** city of the dealership (shown when its code is used as purchase / receiving dealer) */
  city?: string;
  mobile: string;
  active: boolean;
  /** why Super Admin switched it off (shown on the login pop-up) */
  inactiveReason?: string;
  /**
   * Central Sales model (multi-branch dealer): only this branch has Sales / PDI / RTO /
   * Vehicle Master; every other branch login is Service-only. Empty = not used.
   */
  centralSalesBranchId?: string;
  salesModelActive?: boolean;
  salesModelChangedBy?: string;
  salesModelChangedAt?: string;
  /** modules / features switched off by Super Admin (keys of FEATURES in lib/permissions); missing = everything on */
  modulesOff?: string[];
}

/** Branch profile (stored under its dealer). Its login passwords live in `credentials/{code}`. */
export interface Branch extends BaseRecord {
  dealerId: string;
  code: string;
  name: string;
  mobile: string;
  active: boolean;
  /** why Super Admin switched it off (shown on the login pop-up) */
  inactiveReason?: string;
  /** false = no workshop here: its Service login cannot sign in (default: enabled) */
  serviceEnabled?: boolean;
  /** switched off for this branch only, on top of its dealer's `modulesOff` */
  modulesOff?: string[];
  /** weekly off, GPS / QR verification and branch permissions for employee attendance */
  attendance?: BranchAttendanceSettings;
  /**
   * DEALER_ID / BRANCH_ID used for this branch in the manufacturer DMS
   * export (Direct / Counter Invoice file). Rows are mapped to the branch by
   * this pair; rows with an unmapped pair are rejected, never defaulted.
   */
  sourceDealerId?: string;
  sourceBranchId?: string;
}

/** Super Admin profile. Its password lives in `credentials/{username}`. */
export interface SuperAdminUser extends BaseRecord {
  username: string;
  mobile: string;
  active: boolean;
}

/**
 * One login ID (document id = the normalized login ID, e.g. "SUPERADMIN",
 * "DLR01", "DLR01-HQ"). Holds the role, the account it opens and the bcrypt
 * password hashes: one per department for dealers and branches, one for the
 * Super Admin. Login IDs are unique across all roles.
 */
export interface LoginCredential extends BaseRecord {
  role: Role;
  /** superAdmins / dealers / branches document id */
  accountId: string;
  dealerId: string;
  branchId: string;
  /** Dealer and branch logins */
  passwords: DepartmentPasswords;
  /** Super Admin login */
  passwordHash: string | null;
}

/** Failed-login tracking, keyed by login identity (e.g. "BRANCH:BR01:SALES"). */
export interface LoginGuard extends BaseRecord {
  failedAttempts: number;
  lockedUntil: string | null;
}

export interface PasswordReset extends BaseRecord {
  identity: string;
  otpHash: string;
  expiresAt: string;
  attempts: number;
  used: boolean;
}

export interface CustomerType extends ScopedRecord {
  name: string;
  active: boolean;
}

export type VehicleStatus = "STOCK" | "SOLD" | "OTHER DEALER SOLD";
export type PurchaseType = "TVSM" | "DEALER";

export interface InsuranceHistoryEntry {
  company: string;
  policyNo?: string;
  expiryDate: string;
  savedAt: string;
  savedBy: string;
}

export interface Vehicle extends ScopedRecord {
  chassisNo: string;
  engineNo: string;
  batterySlNo: string;
  tvsmInvoiceNo: string;
  billingDate: string;
  modelDescription: string;
  stockLocation: string;
  purchaseType: PurchaseType;
  purchaseDealerName: string;
  /** Purchase type DEALER: the selling dealer's code and city */
  purchaseDealerCode?: string;
  purchaseDealerCity?: string;
  status: VehicleStatus;
  remark: string;
  // Retail sale / RTO
  customerName: string;
  mobileNo: string;
  registrationDate: string;
  /** vehicle registration number from the RTO (e.g. MH12AB1234) */
  registrationNo?: string;
  salesBranchName: string;
  /** branch whose Service Tracker has the vehicle (absent = the vehicle's own branch) */
  serviceBranchId?: string;
  customerType: string;
  insuranceCompany: string;
  insurancePolicyNo?: string;
  insuranceExpiryDate: string;
  insuranceHistory: InsuranceHistoryEntry[];
  // Other dealer sale / transfer
  receivingDealerCode?: string;
  receivingDealerName: string;
  receivingDealerLocation: string;
  dealerSaleDate: string;
}

export type ClaimType = "Warranty" | "FSC";
export type ClaimStatus = "Pending" | "Partially Credited" | "Credited" | "Rejected" | "Hold";
export type DeliveryStatus = "On The Way" | "Delivered";

/** What the user enters for a courier dispatch (names as on the claim). */
export interface DocketFields {
  courierName: string;
  lrNo: string;
  /** dispatch date */
  lrDate: string;
  destination: string;
  courierRemarks: string;
  deliveryDate: string;
}

export interface CourierDocket extends DocketFields {
  key: string;
  deliveredBy: string;
  deliveredAt: string;
}

/** Courier details of a claim beyond its own courier name, LR no. / date and delivery date. */
export interface ClaimCourier {
  destination?: string;
  courierRemarks?: string;
  deliveredBy?: string;
  deliveredAt?: string;
  /** further separate dispatches of the same claim */
  extraDockets?: CourierDocket[];
}

/** Courier company of a dealer (branchId ""), with the email used for delivery follow-ups. */
export interface Courier extends ScopedRecord {
  name: string;
  email: string;
  active: boolean;
}

export interface Claim extends ScopedRecord, ClaimCourier {
  claimType: ClaimType;
  invoiceNo: string;
  invoiceDate: string;
  sapRsoNo: string;
  lrNo: string;
  lrDate: string;
  courierName: string;
  claimValue: number;
  deliveryStatus: DeliveryStatus;
  deliveryDate: string;
  creditDate: string;
  creditValue: number;
  rejectionValue: number;
  status: ClaimStatus;
  holdReason: string;
  remarks: string;
  /**
   * FSC only (Workshop Performance Report). Parts Amount = Non-Profit Parts
   * (free services); Labour Amount = Free Service & PDI labour. null = not
   * entered yet (shown as Pending in the report, never as zero).
   */
  partsAmount?: number | null;
  labourAmount?: number | null;
}

export type ClaimDepartment = "Sales" | "Service";

export interface OtherClaim extends ScopedRecord, ClaimCourier {
  claimDate: string;
  documentsNo: string;
  claimType: string;
  claimDescription: string;
  claimDepartment: ClaimDepartment;
  activityClaim: "Yes" | "No";
  claimSent: "Yes" | "No";
  claimSentDate: string;
  /** claim type typed by the user when the type is "Other" */
  claimTypeOther?: string;
  /** dispatch of the claim papers (when sent to the company) */
  courierName?: string;
  lrNo?: string;
  lrDate?: string;
  deliveryDate?: string;
  claimValue: number;
  creditValue: number;
  creditDate: string;
  rejectionValue: number;
  remarks: string;
}

export interface AccidentClaim extends ScopedRecord {
  /** photos / documents */
  attachments?: Attachment[];
  claimNo: string;
  registrationNo: string;
  frameNo: string;
  jobCardNo: string;
  /** job card this claim was created from (job type Accident) */
  jobCardId?: string;
  customerName: string;
  customerMobile: string;
  customerType: string;
  vehicleInDate: string;
  insuranceCompany: string;
  policyNo: string;
  insuranceClaimNo: string;
  intimationDate: string;
  surveyorName: string;
  surveyorMobile: string;
  surveyDate: string;
  status: string;
  estimateAmount: number;
  finalBillNo: string;
  finalBillDate: string;
  finalBillAmount: number;
  gstAmount: number;
  insuranceShareAmount: number;
  customerShareAmount: number;
  insurancePayAmount: number;
  customerPayAmount: number;
  deliveryDate: string;
  remarks: string;
  /** source Vehicle Master record (any dealer) found by the frame number */
  masterVehicleId?: string;
}

export type TatStatus = "Pending" | "Parts On The Way" | "Resolved" | "Closed";

export interface TatRecord extends ScopedRecord {
  registrationNo: string;
  frameNo: string;
  jobCardNo: string;
  customerName: string;
  customerNumber: string;
  customerType: string;
  vehicleInDatetime: string;
  startDatetime: string;
  tatLimitHours: number;
  delayReason: string;
  remark: string;
  status: TatStatus;
  resolvedDatetime: string;
  deliveryDatetime: string;
  /** work stopped: TAT is measured from work start to work stop */
  stopDatetime?: string;
  /** typed reason when the delay reason is "Other" */
  delayReasonOther?: string;
  /** job card this entry was sent from */
  jobCardId?: string;
  /** source Vehicle Master record (any dealer) found by the frame number */
  masterVehicleId?: string;
}

export interface ServiceVehicle extends ScopedRecord {
  tvsmBillingDate: string;
  tvsmInvoiceNo: string;
  partDesc: string;
  saleDate: string;
  customerName: string;
  mobileNumber: string;
  frameNo: string;
  engNo: string;
  customerType: string;
  purchaseType: string;
  purchaseDealerName: string;
  registrationNo?: string;
  /** CRE name (shown in lists); assignedCreId is the Employee it came from */
  assignedCre: string;
  assignedCreId?: string;
  sourceVehicleId: string;
}

export interface ServiceEntry extends ScopedRecord {
  vehicleId: string;
  serviceNo: number;
  dueStartDate: string;
  dueEndDate: string;
  serviceType: "Free" | "Paid";
  appointmentDate: string;
  completedDate: string;
  billAmount: number;
  paymentStatus: string;
  serviceInvoiceNo: string;
  serviceCenter: string;
  advisorName: string;
  remarks: string;
  /** odometer reading at the service (entered by hand; job cards do not have it) */
  serviceKm?: number;
  /** job card that completed this service automatically (idempotency key) */
  completedByJobCardId?: string;
  /** how the completion was recorded */
  updateSource?: "Job Card - Auto Update" | "Manual Update" | "Data Import / Migration";
}

export interface ServiceCall extends ScopedRecord {
  serviceId: string;
  vehicleId: string;
  callDate: string;
  callStatus: string;
  customerResponse: string;
  nextFollowUpDate: string;
  /** appointment given on this call (also saved on the service entry) */
  appointmentDate?: string;
  callRemarks: string;
  /** follow-up register (absent on calls saved before this register) */
  callTime?: string;
  mode?: string;
  contactPerson?: string;
  contactMobile?: string;
  /** CRE of this call (name); assignedCreId is the Employee */
  assignedCre: string;
  assignedCreId?: string;
  calledBy: string;
}

export interface CreditPayment {
  id: string;
  date: string;
  amount: number;
  mode: "Cash" | "UPI";
  /** UPI only (older UPI payments have none) */
  bankName?: string;
  reference?: string;
  recordedBy: string;
  recordedAt: string;
}

export interface CreditBill extends ScopedRecord {
  invoiceDate: string;
  invoiceNo: string;
  customerName: string;
  customerType: string;
  billType: string;
  billAmount: number;
  payments: CreditPayment[];
  remarks: string;
}

export type ReplacementType = "Motor" | "Chassis";

export interface MotorChassisCase extends ScopedRecord {
  /** photos / documents */
  attachments?: Attachment[];
  replacementType: ReplacementType;
  customerName: string;
  mobileNumber: string;
  customerType: string;
  vehicleRegistrationNo: string;
  frameNo: string;
  motorNo: string;
  chassisNo: string;
  complaintDate: string;
  complaintReason: string;
  companyMailDate: string;
  companyMailReference: string;
  status: string;
  temporaryMotor: "Yes" | "No";
  temporaryMotorNo: string;
  temporaryMotorSourceVehicleFrame: string;
  temporaryMotorFittedDate: string;
  partReceivedDate: string;
  replacementCompletedDate: string;
  vehicleDeliveryDate: string;
  remarks: string;
  /** source Vehicle Master record (any dealer) found by the frame number */
  masterVehicleId?: string;
}

export type TicketStatus = "Open" | "In Progress" | "Resolved" | "Closed";

export interface SupportTicket extends ScopedRecord {
  /** photos / documents */
  attachments?: Attachment[];
  ticketNo: string;
  raisedBy: string;
  raisedByRole: string;
  department: string;
  issueCategory: string;
  subject: string;
  description: string;
  priority: string;
  ccEmails: string;
  contactPersonName: string;
  contactMobile: string;
  status: TicketStatus;
  superAdminResponse: string;
  resolutionDetails: string;
  resolvedAt: string;
  emailStatus: string;
  /** when the dealer / branch closed it (cleared on reopen) */
  closedAt?: string;
}

export interface TicketActivity extends BaseRecord {
  ticketId: string;
  dealerId: string;
  branchId: string;
  actionType: string;
  message: string;
  oldValue: string;
  newValue: string;
  actorUsername: string;
  actorRole: string;
}

export interface EmailSettings extends BaseRecord {
  dealerId: string;
  /** recipients of Warranty / FSC / Other claim follow-ups */
  toEmails: string;
  ccEmails: string;
  /** recipients configured per module (key = email module key, e.g. "accident") */
  modules?: Record<string, { to: string; cc: string }>;
  /** a docket On The Way for this many days is shown as a reminder (0 / empty = off) */
  courierReminderDays?: number;
}

/** Dealer's own sending mailbox (SMTP). One per dealer; set by Super Admin only. */
export interface MailSender extends BaseRecord {
  dealerId: string;
  senderName: string;
  senderEmail: string;
  host: string;
  port: number;
  username: string;
  /** AES-256-GCM, never sent to the browser */
  passwordEnc: string;
  encryption: "SSL/TLS" | "STARTTLS";
  defaultCc: string;
  defaultBcc: string;
  enabled: boolean;
  status: "Configured" | "Test Failed" | "Active" | "Inactive";
  testedAt: string;
  testResult: string;
  updatedBy: string;
}

/** One module's table in a follow-up email, kept with the email exactly as it was sent. */
export interface EmailSection {
  module: string;
  title: string;
  /** one line under the heading (module-specific) */
  lead: string;
  columns: { label: string; num?: boolean }[];
  rows: { cells: string[]; highlight?: boolean }[];
  /** optional total row (same number of cells as columns) */
  total?: string[];
}

export interface EmailLogClaim {
  module: "Warranty" | "FSC" | "Other";
  id: string;
  number: string;
  claimValue: number;
  creditValue: number;
  rejectionValue: number;
  pendingValue: number;
  // full details shown in the email (older logs may not have them)
  date?: string;
  branch?: string;
  claimType?: string;
  sapRsoNo?: string;
  lrNo?: string;
  lrDate?: string;
  courierName?: string;
  deliveryStatus?: string;
  status?: string;
  /** claim still on the way: its pending value is requested as pre-settlement */
  preSettlement?: boolean;
  remark?: string;
}

export interface EmailLog extends BaseRecord {
  dealerId: string;
  branchId: string;
  sentBy: string;
  sentByRole: string;
  toEmails: string;
  ccEmails: string;
  subject: string;
  note: string;
  claims: EmailLogClaim[];
  totalPending: number;
  /** sum of claim values */
  totalValue?: number;
  /** pending value of claims still on the way (requested as pre-settlement) */
  preSettlementValue?: number;
  /** Queued = older prepared emails (before sending was connected); Pending = being sent now */
  status: "Queued" | "Pending" | "Sent" | "Failed";
  error: string;
  // ---- central email follow-up (multi-module) ----
  /** email module keys included (older claim emails: only claims) */
  modules?: string[];
  /** every source record in the email */
  records?: { module: string; id: string; reference: string; branchId: string }[];
  sections?: EmailSection[];
  intro?: string;
  closing?: string;
  bccEmails?: string;
  senderName?: string;
  senderEmail?: string;
  messageId?: string;
  sentAt?: string;
  /** one send request (prevents double sending on a repeated click) */
  requestId?: string;
  groupKey?: string;
  /** id of the email this one re-sends */
  resentFrom?: string;
  /** holds courier dockets (to find them without reading every email) */
  hasDockets?: boolean;
  nextFollowUpDate?: string;
  followUpNote?: string;
  followUpResponse?: string;
}

/**
 * PSF: Post Service Follow-up of a finally Closed Free / Paid Service job card.
 * One per job card (its id is made from the job card id). The job card details
 * are a snapshot for display; the job card itself is never changed.
 */
export interface PsfRecord extends ScopedRecord {
  psfNo: string;
  jobCardId: string;
  jobCardNo: string;
  jobCardDate: string;
  /** job card Closed date (YYYY-MM-DD): decides the PSF month */
  closedDate: string;
  closedMonth: string;
  customerName: string;
  customerMobile: string;
  registrationNo: string;
  frameNo: string;
  model: string;
  jobType: string;
  technician: string;
  serviceAdvisor: string;
  /** 0-10; null = not rated yet */
  rating: number | null;
  /** worked out on the server from the rating */
  npsCategory: "Promoters" | "Passives" | "Detractors" | "";
  complaint: string;
  dealerVoice: string;
  /** Customer Relation Executive who makes the PSF call (Employees, designation CRE); missing on older PSF */
  creId?: string;
  creName?: string;
  /** customer satisfied or not; missing on older PSF */
  satisfaction?: "Satisfied" | "Dissatisfied" | "";
  status: "Open" | "Closed";
  /** false while the job card is reopened / no longer an eligible closed job card (the feedback is kept) */
  active: boolean;
  inactiveReason: string;
  createdBy: string;
  updatedBy: string;
  history: { at: string; by: string; changes: string[] }[];
}

/**
 * Service Update History of the Original Service Tracker (append-only). Kept in
 * the tracker owner's branch; the servicing dealer / branch appear only here, on
 * the service they completed. One event per source job card (id made from it).
 */
export interface ServiceUpdate extends ScopedRecord {
  vehicleId: string;
  serviceId: string;
  serviceNo: number;
  serviceName: string;
  status: "Completed" | "Corrected";
  serviceDate: string;
  sourceJobCardId: string;
  sourceJobCardNo: string;
  updateSource: "Job Card - Auto Update" | "Manual Update" | "Data Import / Migration";
  servicingDealerId: string;
  servicingDealerCode: string;
  servicingDealerName: string;
  servicingBranchId: string;
  servicingBranchName: string;
  updatedBy: string;
  nextDueService: string;
  remarks: string;
}

export interface AuditLog extends BaseRecord {
  actor: string;
  role: string;
  dealerId: string;
  branchId: string;
  action: string;
  entity: string;
  entityId: string;
  summary: string;
}

// ---------------------------------------------------------------------------
// Workshop Performance Report
// ---------------------------------------------------------------------------

/** Job Card / Vehicle Inflow: one record per job card (counted once). */
export interface JobCard extends ScopedRecord {
  jobCardNo: string;
  /** YYYY-MM-DD; decides the report month */
  jobCardDate: string;
  /** "2026-27" */
  fy: string;
  /** "2026-04" */
  month: string;
  jobType: string;
  status: string;
  registrationNo: string;
  frameNo: string;
  customerName: string;
  customerMobile: string;
  serviceAdvisor: string;
  /** Employee id of the service advisor (manual job cards) */
  serviceAdvisorId?: string;
  remarks: string;
  source: "Manual" | "Upload";
  batchId: string;
  // Workshop workflow (manual job cards); the status follows these automatically
  technician?: string;
  technicianId?: string;
  jobCompletedDate?: string;
  invoiceNo?: string;
  invoiceDate?: string;
  /** invoice amount in rupees; missing on job cards closed before it was asked */
  invoiceValue?: number | null;
  /** the day the vehicle was delivered (set when the job card is closed) */
  closedDate?: string;
  cancelReason?: string;
  /** what the technician / advisor wrote in the employee app (newest last) */
  workNotes?: { at: string; by: string; text: string }[];
  // Accident job cards: policy details and the linked accident claim
  modelDescription?: string;
  customerType?: string;
  insuranceCompany?: string;
  policyNo?: string;
  insuranceExpiryDate?: string;
  accidentClaimId?: string;
  /** Super Admin reopened this Closed job card (newest last); the closed and invoice details it had are kept here */
  reopenHistory?: { at: string; by: string; reason: string; closedDate: string; invoiceNo: string; invoiceDate: string; invoiceValue?: number | null }[];
  /** source Vehicle Master record (any dealer) found by the frame number */
  masterVehicleId?: string;
}

export const EMPLOYEE_DEPARTMENTS = ["Sales", "Service", "Finance"] as const;
export type EmployeeDepartment = (typeof EMPLOYEE_DEPARTMENTS)[number];

export const EMPLOYEE_DESIGNATIONS = ["Service Advisor", "Technician", "Floor Supervisor", "Workshop Manager", "Washing", "Sales Executive", "Sales Manager", "Finance Executive", "Accountant", "CRE", "Other"] as const;
export type EmployeeDesignation = (typeof EMPLOYEE_DESIGNATIONS)[number];

/** Department a designation normally belongs to (pre-selected on the form and in imports). */
export const DESIGNATION_DEPARTMENT: Partial<Record<EmployeeDesignation, EmployeeDepartment>> = {
  "Service Advisor": "Service",
  Technician: "Service",
  "Floor Supervisor": "Service",
  "Workshop Manager": "Service",
  Washing: "Service",
  "Sales Executive": "Sales",
  "Sales Manager": "Sales",
  "Finance Executive": "Finance",
  Accountant: "Finance",
  CRE: "Service",
};

export interface Employee extends ScopedRecord {
  name: string;
  /** auto: first 4 letters of the name + running number of the branch (DHAR01, RAVI02 ...) */
  employeeCode: string;
  /** the running number in employeeCode */
  codeSerial?: number;
  department?: EmployeeDepartment;
  designation: EmployeeDesignation;
  mobile: string;
  /** monthly salary (₹) */
  salary?: number | null;
  /** date of joining (YYYY-MM-DD); salary of a joining month counts from this date */
  joiningDate?: string;
  active: boolean;
  /**
   * EMPLOYEE MANAGER role: given by the dealer Admin or Super Admin. The
   * employee then logs in to the DMS as EMPLOYEE MANAGER for one of these
   * branches (team attendance, employees, and payroll when `payroll` is on).
   */
  managerAccess?: EmployeeManagerAccess | null;
}

export interface EmployeeManagerAccess {
  /** branches of the employee's dealer this manager may manage */
  branchIds: string[];
  /** payroll: salaries, salary processing, slips, payment status */
  payroll: boolean;
  grantedBy: string;
  grantedAt: string;
}

// ---------------------------------------------------------------------------
// Employee attendance & simple salary
// ---------------------------------------------------------------------------

/**
 * Employee login (document id = the Employee ID, i.e. the employee code,
 * unique across all dealers). Holds only a bcrypt hash, never the password.
 * `sessionVersion` goes up on every password change / sign-out-everywhere,
 * which ends the employee's open sessions.
 */
export interface EmployeeLogin extends BaseRecord {
  employeeId: string;
  dealerId: string;
  branchId: string;
  passwordHash: string | null;
  mustChangePassword: boolean;
  sessionVersion: number;
  passwordSetAt: string;
  passwordSetBy: string;
  lastLoginAt: string;
}

export const ATTENDANCE_STATUSES = ["Present", "Half Day", "Leave", "Absent", "Weekly Off"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/** EMPLOYEE_PWA = punched by the employee in the app; MANUAL = entered / corrected by a manager. */
export type AttendanceSource = "EMPLOYEE_PWA" | "MANUAL";
export type AttendanceApproval = "Approved" | "Pending" | "Rejected";

/** "Captured" = location saved, but this branch does not check the distance. */
export type GpsResult = "Verified" | "Captured" | "Outside radius" | "Low accuracy" | "Location denied" | "Not required";

/** Location captured once, at the moment of a punch (never tracked in between). */
export interface GpsEvidence {
  lat: number | null;
  lng: number | null;
  /** reported accuracy of the reading, metres */
  accuracyM: number | null;
  /** device time of the reading (display only) */
  capturedAt: string;
  /** distance from the branch location, metres */
  distanceM: number | null;
  result: GpsResult;
}

/** A manager's correction waiting for approval; the record keeps its values until approved. */
export interface AttendanceChange {
  status: AttendanceStatus;
  /** HH:MM (IST) or "" */
  punchIn: string;
  punchOut: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
}

/** One attendance record per employee per date (the id is derived from both, so a second one cannot exist). */
export interface EmployeeAttendance extends ScopedRecord {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  department: string;
  /** business date in IST, YYYY-MM-DD */
  date: string;
  /** YYYY-MM */
  month: string;
  /** server timestamps (UTC ISO) */
  punchInAt: string | null;
  punchOutAt: string | null;
  durationMin: number | null;
  gpsIn: GpsEvidence | null;
  gpsOut: GpsEvidence | null;
  /** live selfie of each punch: address in Firebase Storage */
  selfieIn?: string;
  selfieOut?: string;
  /** branch QR scanned at the punch (null = QR not required) */
  qrIn: boolean | null;
  qrOut: boolean | null;
  /** QR code used at punch in (the same code cannot be used again for punch out) */
  qrInCode?: string;
  /** null while a punch is open or a record is only a request */
  status: AttendanceStatus | null;
  source: AttendanceSource;
  /** source before a manager's correction */
  originalSource?: AttendanceSource;
  approval: AttendanceApproval;
  /** why a punch needs review (outside radius, location denied ...) */
  reviewNote: string;
  /** reason given for a manual entry / correction */
  reason: string;
  enteredBy: string;
  enteredAt: string;
  approvedBy: string;
  approvedAt: string;
  rejectReason: string;
  pendingChange: AttendanceChange | null;
}

/** Audit trail of an attendance record: before / after of every punch, entry, correction, approval. */
export interface AttendanceAudit extends ScopedRecord {
  attendanceId: string;
  employeeId: string;
  date: string;
  action: "punch_in" | "punch_out" | "manual_create" | "correction_request" | "approve" | "reject";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string;
  actor: string;
  approver: string;
}

/** Weekly off rule from a date on (0 = Sunday ... 6 = Saturday). */
export interface WeeklyOffRule {
  days: number[];
  effectiveFrom: string;
  at: string;
  by: string;
}

/** Attendance settings of a branch (kept on the branch record). */
export interface BranchAttendanceSettings {
  /** every weekly-off rule ever saved, oldest first; the rule in force on a date is the last one effective by then */
  weeklyOff: WeeklyOffRule[];
  geofenceEnabled: boolean;
  latitude: number | null;
  longitude: number | null;
  radiusM: number;
  /** readings less accurate than this are not accepted as verified */
  maxAccuracyM: number;
  /** what happens to a punch that is outside the radius / without location */
  outsidePolicy: "review" | "reject";
  qrEnabled: boolean;
  /** branch login may enter and approve manual attendance */
  branchCanManage: boolean;
  /** branch login may see salaries and payroll */
  branchCanSeeSalary: boolean;
  /** shift timing (HH:MM IST, "" = not set): used only to flag Late punch in / Early punch out, never to deduct salary */
  shiftStart?: string;
  shiftEnd?: string;
  /** minutes allowed after the shift start / before the shift end */
  graceMin?: number;
  history: { at: string; by: string; summary: string }[];
  updatedAt: string;
  updatedBy: string;
}

export type SalarySlipStatus = "Final" | "Reopened";

/** Monthly salary slip: a frozen snapshot of the calculation (one per employee per month). */
/** Advance paid to an employee, or an incentive entered by hand: counts in the salary of the month of `date`. */
export interface SalaryEntry extends ScopedRecord {
  kind: "Advance" | "Incentive";
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  /** YYYY-MM-DD */
  date: string;
  /** YYYY-MM of `date` */
  month: string;
  amount: number;
  note: string;
  status: "Active" | "Cancelled";
  enteredBy: string;
  cancelledBy: string;
  cancelledAt: string;
}

/** Incentive scheme of a dealer (branchId ""): paid with the salary when the month's attendance reaches the limit. */
export interface IncentiveScheme extends ScopedRecord {
  name: string;
  /** ₹ per employee per month */
  amount: number;
  /** attendance needed, % of the working days (100 = no leave, absence or half day) */
  minAttendance: number;
  /** only this branch ("" = every branch) */
  forBranchId: string;
  /** only this department ("" = every department) */
  department: EmployeeDepartment | "";
  /** first and last salary month, YYYY-MM ("" = no end) */
  fromMonth: string;
  toMonth: string;
}

export interface SlipAmount {
  label: string;
  amount: number;
}

export interface SalarySlip extends ScopedRecord {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  mobile: string;
  designation: string;
  department: string;
  dealerName: string;
  branchName: string;
  /** YYYY-MM */
  month: string;
  monthlySalary: number;
  calendarDays: number;
  weeklyOffDates: string[];
  weeklyOffDays: number;
  workingDays: number;
  presentDays: number;
  leaveDays: number;
  halfDays: number;
  absentDays: number;
  /** working days of the month before the date of joining */
  notJoinedDays: number;
  /** extra weekly offs marked by a manager on working days (paid) */
  markedOffDays: number;
  deductionDays: number;
  perDaySalary: number;
  deductionAmount: number;
  /** the next six are missing on slips finalised before 23 Dec 2026 */
  weeklyOffWorkedDays?: number;
  weeklyOffPay?: number;
  incentives?: SlipAmount[];
  incentiveAmount?: number;
  advances?: SlipAmount[];
  advanceAmount?: number;
  netSalary: number;
  formulaVersion: string;
  status: SalarySlipStatus;
  finalizedBy: string;
  finalizedAt: string;
  reopenedBy: string;
  reopenedAt: string;
  reopenReason: string;
  /** earlier finalised versions (after a reopen) */
  history: {
    finalizedAt: string;
    finalizedBy: string;
    netSalary: number;
    deductionDays: number;
    reopenedAt: string;
    reopenedBy: string;
    reopenReason: string;
    /** payment recorded on that version, if any */
    payment?: string;
  }[];
  /** payment of the final salary (missing on older slips = Unpaid) */
  paymentStatus?: SalaryPaymentStatus;
  paidOn?: string;
  paymentMode?: string;
  paymentRef?: string;
  paidBy?: string;
  paidAt?: string;
}

export type SalaryPaymentStatus = "Unpaid" | "Paid";
export const SALARY_PAYMENT_MODES = ["Bank transfer", "Cash", "Cheque", "UPI"] as const;

export type InvoiceSource = "workshop" | "counter";

/** Raw source columns of one Excel row, exactly as read (audit / reconciliation). */
export type RawRow = Record<string, string>;

export interface InvoiceRevision {
  batchId: string;
  at: string;
  by: string;
  partsBase: number;
  partsSale: number;
  labour: number;
}

/** Job Card Invoice (workshop): one record per Inv No, detail rows aggregated. */
export interface WorkshopInvoice extends ScopedRecord {
  invNo: string;
  invDate: string;
  fy: string;
  month: string;
  jcNo: string;
  dealerRefNo: string;
  /** sums of the detail rows */
  partsAmt: number;
  labourAmt: number;
  /** invoice header values, applied once */
  headerDisc: number;
  rndOff: number;
  invAmt: number;
  /** partsAmt - headerDisc (30% of it is the parts profit) */
  partsBase: number;
  lineCount: number;
  flags: string[];
  raw: RawRow[];
  batchId: string;
  revisions: InvoiceRevision[];
}

/** Direct / Counter invoice: one record per DocNo, detail rows aggregated. */
export interface CounterInvoice extends ScopedRecord {
  docNo: string;
  docDate: string;
  fy: string;
  month: string;
  jcNo: string;
  customerId: string;
  custName: string;
  sourceDealerId: string;
  sourceBranchId: string;
  partTaxable: number;
  partNonTaxable: number;
  lubTaxable: number;
  lubNonTaxable: number;
  lineDisc: number;
  /** header values, applied once */
  hDisc: number;
  otherCharges: number;
  retOthCharg: number;
  invoiceValue: number;
  /** P101 file: Part Value (before line discount) and the signed Round Off */
  partValue?: number;
  roundOff?: number;
  /** Counter Parts Sale: Taxable Amt (P101), or Part_Taxable + Part_Non_Taxable (DMS export) */
  partsSale: number;
  /** partsSale - H_Disc (30% of it is the parts profit) */
  partsBase: number;
  lineCount: number;
  flags: string[];
  raw: RawRow[];
  batchId: string;
  revisions: InvoiceRevision[];
}

export type ImportSource = "workshopInvoice" | "counterInvoice" | "jobCards";
export type ImportBatchStatus = "Processing" | "Complete" | "Failed";

/** One Excel import (audit trail + reconciliation counts). */
export interface ImportBatch extends ScopedRecord {
  source: ImportSource;
  fileName: string;
  /** SHA-256 of the file */
  fileHash: string;
  uploadedBy: string;
  status: ImportBatchStatus;
  /** report months covered, "2026-04" */
  months: string[];
  sourceRows: number;
  sectionRows: number;
  records: number;
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: number;
  warnings: number;
  /** other branches written by the same file (counter invoices map rows by DEALER_ID / BRANCH_ID) */
  branchIds: string[];
  error: string;
}

export interface ManualValueChange {
  at: string;
  by: string;
  field: string;
  from: number | null;
  to: number | null;
  reason: string;
}

/** Sources a branch may confirm as "nothing this month" (instead of Pending). */
export type WprSourceKey = "jobCards" | "workshopInvoices" | "counterInvoices" | "fscClaims" | "warrantyClaims";

/** Manual monthly values for one branch + month. null = not entered (Pending). */
export interface WprMonthlyEntry extends ScopedRecord {
  fy: string;
  month: string;
  warrantyPartsLabour: number | null;
  otherLabour: number | null;
  incentive: number | null;
  /** sources confirmed as nil for the month */
  nil: Partial<Record<WprSourceKey, boolean>>;
  note: string;
  history: ManualValueChange[];
}

/** App-wide settings kept in Firestore (settings/{id}); Super Admin edits them. */
export interface AppSetting extends BaseRecord {
  /** Workshop report: job card statuses counted in Vehicle Inflow */
  countedJobCardStatuses?: string[];
  /** statuses that existed when the rule was saved (newer ones are counted until decided) */
  knownJobCardStatuses?: string[];
  /** job card number series of one branch (id "jobCardSeries_<branchId>") */
  lastJobCardNo?: string;
  /** last customer vehicle alert number of one branch (id "alertSeries_<branchId>") */
  lastAlertSerial?: number;
  /** reminder schedule of one dealer (id "alertReminders_<dealerId>") */
  alertReminders?: AlertReminderConfig;
  /** vehicle invoice seller details of one dealer (id "vehicleBilling_<dealerId>") */
  billingProfile?: VehicleBillingProfile;
  /** settings id "form21Models": Form 21 details of each model, common to all dealers */
  form21Models?: Form21Model[];
  /** key that signs the branch QR codes, shared by the website and the admin app (id "attendanceQr") */
  qrKey?: string;
  /** day the reminders of one dealer were last worked out (id "alertRun_<dealerId>") */
  lastAlertRun?: string;
  /** global complaint groups and types (id "complaintMasters") */
  complaintGroups?: ComplaintGroup[];
  /** last complaint number of a year (id "complaintSeries_<year>") */
  lastComplaintSerial?: number;
  /** last vendor warranty letter number (id "warrantyLetterSeries_<dealerId>_<TYRE|AUX>_<fy>") */
  lastWarrantyLetterSerial?: number;
  /** contact and policy of the vehicle warranty rejection notices (id "warrantyRejection_<dealerId>") */
  warrantyRejection?: RejectionConfig;
  /** last rejection notice number (id "warrantyRejectionSeries_<dealerId>_<fy>") */
  lastRejectionSerial?: number;
  updatedBy?: string;
}

// ---------------------------------------------------------------------------
// Customer & vehicle alerts
// ---------------------------------------------------------------------------

export type VehicleAlertStatus = "Active" | "Resolved" | "Closed";

/**
 * A pending issue of one customer and one vehicle. dealerId / branchId are the
 * vehicle's dealer and branch (checked against the login on the server); the
 * login that created it is kept separately. Never deleted.
 */
export interface VehicleAlert extends ScopedRecord {
  alertNo: string;
  status: VehicleAlertStatus;
  issue: string;
  /** primary vehicle key (normalised) */
  frameNo: string;
  /** record the details came from: Vehicle Master, or Service Tracker for vehicles sold before the DMS */
  vehicleId: string;
  vehicleSource: "vehicles" | "serviceVehicles";
  customerId: string;
  /** details at the time the alert was created (the current registration no. is read from the vehicle) */
  customerName: string;
  customerMobile: string;
  registrationNo: string;
  model: string;
  engineNo: string;
  department: EmployeeDepartment;
  employeeId: string;
  employeeName: string;
  /** "" = no fixed due date */
  targetDate: string;
  // login that created the alert (from the session)
  createdBy: string;
  createdByRole: string;
  loginDealerId: string;
  loginDealerName: string;
  loginBranchId: string;
  loginBranchName: string;
  // resolution (proof files are in attachments)
  resolutionRemarks: string;
  resolvedBy: string;
  resolvedAt: string;
  closedBy: string;
  closedAt: string;
  attachments?: Attachment[];
}

export type VehicleAlertEventType = "Created" | "Popup reason" | "Assignment changed" | "Target date changed" | "Follow-up note" | "Reminder" | "Escalation" | "Resolved" | "Closed";

/** One entry of an alert's history. Append-only: only the outcome of a pop-up reason is filled in after its transaction. */
export interface VehicleAlertEvent extends ScopedRecord {
  alertId: string;
  alertNo: string;
  customerId: string;
  frameNo: string;
  /** registration no. at that moment */
  registrationNo: string;
  type: VehicleAlertEventType;
  by: string;
  byRole: string;
  /** reason, note, resolution remarks... */
  text: string;
  before?: string;
  after?: string;
  // pop-up reason
  module?: string;
  action?: "New Entry" | "Edit";
  outcome?: "Started" | "Saved" | "Not completed";
  recordId?: string;
  recordHref?: string;
  // reminder / escalation (this is the notification log)
  recipientId?: string;
  recipient?: string;
  delivery?: string;
  // resolution
  proof?: { id: string; name: string }[];
}

export interface AlertReminderConfig {
  enabled: boolean;
  /** days before the target date on which the assigned employee is reminded (0 = on the day) */
  daysBefore: number[];
  /** first escalation, in days after the target date */
  escalateAfterDays: number;
  /** repeated every n days while overdue (0 = only once) */
  repeatEveryDays: number;
  escalateBranchAdmin: boolean;
  escalateDealerAdmin: boolean;
  escalateEmployeeIds: string[];
}

// ---------------------------------------------------------------------------
// Customer complaints (public portal)
// ---------------------------------------------------------------------------

export interface ComplaintType {
  id: string;
  name: string;
  /** responsible department, or CENTRAL (lib/complaints.ts) for Super Admin handling */
  department: string;
  active: boolean;
}

export interface ComplaintGroup extends ComplaintType {
  types: ComplaintType[];
}

export type ComplaintStatus = "Open" | "In Process" | "Resolved" | "Closed";

/**
 * One customer complaint, kept under the dealer / branch the customer chose.
 * Names are copies from the day it was created, so a later master change never
 * rewrites it. Never deleted.
 */
export interface Complaint extends ScopedRecord {
  ticketNo: string;
  customerId: string;
  customerName: string;
  customerMobile: string;
  /** the DMS record all three customer inputs matched */
  vehicleSource: "vehicles" | "serviceVehicles" | "jobCards";
  vehicleId: string;
  registrationNo: string;
  frameNo: string;
  model: string;
  dealerName: string;
  branchName: string;
  groupId: string;
  groupName: string;
  typeId: string;
  typeName: string;
  department: string;
  /** handled by Super Admin only */
  central: boolean;
  subject: string;
  description: string;
  /** customer's files */
  attachments: Attachment[];
  status: ComplaintStatus;
  assignedId: string;
  assignedName: string;
  /** employee who did the work (gets the rating); the login that clicked Resolve is resolvedByUser */
  resolvedById: string;
  resolvedByName: string;
  resolvedByUser: string;
  resolvedAt: string;
  resolutionRemarks: string;
  reopenCount: number;
  /** earlier complaints of the same frame, group and type */
  repeatOf: { id: string; ticketNo: string; createdAt: string }[];
  /** 1-5, 0 until the customer closes it */
  rating: number;
  satisfaction: string;
  feedback: string;
  closedAt: string;
  /** working time; missing while Open and on complaints started before it was added (then read from the history) */
  work?: WorkClock;
}

/** Runs from In Process, stops at Resolved, goes on if the customer reopens. */
export interface WorkClock {
  /** running since; "" while stopped */
  since: string;
  /** time of the finished runs */
  ms: number;
}

/** History entry. INTERNAL entries never leave the DMS. */
export interface ComplaintEvent extends ScopedRecord {
  /** complaint id */
  ticketId: string;
  ticketNo: string;
  type: "Open" | "Assigned" | "Reassigned" | "In Process" | "Public reply" | "Internal remark" | "Resolved" | "Reopened" | "Closed" | "Repeat linked";
  visibility: "PUBLIC" | "INTERNAL";
  text: string;
  before?: string;
  after?: string;
  employeeId?: string;
  rating?: number;
  by: string;
  byName: string;
  byRole: string;
}

/** Document id = complaint number: makes it unique in the whole DMS and finds the complaint in one read. */
/** Seller details printed on vehicle invoices (one per dealer, settings id "vehicleBilling_<dealerId>"). */
export interface VehicleBillingProfile {
  legalName: string;
  regdAddress: string;
  showroomAddress: string;
  phone: string;
  email: string;
  gstin: string;
  /** GST state, e.g. "07-Delhi" */
  state: string;
  landline: string;
  terms: string;
}

/** Form 21 technical details of a model (printed as entered). */
export const FORM21_SPEC_FIELDS = [
  ["vehicleClass", "Class of vehicle"],
  ["makerName", "Maker's name"],
  ["power", "Horse power / cubic capacity / kW"],
  ["fuel", "Fuel used"],
  ["cylinders", "Number of cylinders"],
  ["seating", "Seating capacity (including driver)"],
  ["unladenWeight", "Unladen weight"],
  ["frontAxle", "Front axle weight"],
  ["rearAxle", "Rear axle weight"],
  ["otherAxle", "Any other axle"],
  ["tandemAxle", "Tandem axle"],
  ["tyres", "Number and description of tyres"],
  ["grossWeight", "Gross vehicle weight"],
  ["form21Body", "Type of body"],
  ["cylCapacity", "CYL capacity (CNG)"],
] as const;
export type Form21SpecKey = (typeof FORM21_SPEC_FIELDS)[number][0];

export type Form21Specs = Partial<Record<Form21SpecKey, string>>;
export interface Form21Model {
  name: string;
  specs: Form21Specs;
}

export type BillingMasterKind = "Model" | "Financier" | "Insurance";

/** Dealer-level billing master (branchId ""): model & price, financier or insurance company. */
export interface BillingMaster extends ScopedRecord, Partial<Record<Form21SpecKey, string>> {
  kind: BillingMasterKind;
  /** model description (matched with the Vehicle Master model), financier or insurance company name */
  name: string;
  active: boolean;
  // Model only
  hsn?: string;
  gstRate?: number;
  /** price including GST */
  price?: number;
  /** body type printed on the invoice, e.g. FSD */
  bodyType?: string;
  history?: { at: string; by: string; changes: string[] }[];
}

/** GST split of a price that includes GST. */
export interface InvoiceAmounts {
  price: number;
  taxable: number;
  gstRate: number;
  /** same state: CGST + SGST; other state: IGST */
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  received: number;
}

export interface Form21Details {
  deliveryDate: string;
  /** "Yes" = temporary address same as permanent */
  tempSame: string;
  tempAddress: string;
  mfgMonthYear: string;
  /** CNG vehicles only */
  cngKitNo?: string;
  cngCylinderNo?: string;
  savedAt: string;
  savedBy: string;
  /** model details used when it was saved */
  specs: Partial<Record<Form21SpecKey, string>>;
}

/** One retail sale of a stock vehicle: RTO (1) -> Finance & Insurance (2) -> Tax Invoice (3, vehicle SOLD). */
export interface VehicleSale extends ScopedRecord {
  vehicleId: string;
  /** last step saved: 1, 2 or 3 */
  step: 1 | 2 | 3;
  status: "In Progress" | "Invoiced" | "Cancelled";
  invoiceNo: string;
  invoiceDate: string;
  fy: string;
  // vehicle (copied when the sale starts)
  chassisNo: string;
  engineNo: string;
  batteryNo: string;
  modelDescription: string;
  colour: string;
  bodyType: string;
  hsn: string;
  // customer (entered once; no customer master)
  customerName: string;
  relationName: string;
  address: string;
  state: string;
  pinCode: string;
  mobile: string;
  dob: string;
  aadhaar: string;
  pan: string;
  customerType: string;
  financierName: string;
  rto: InvoiceAmounts;
  finance?: InvoiceAmounts & { confirmedBy: string; confirmedAt: string };
  invoice?: InvoiceAmounts;
  // step 3: RTO and insurance (copied to the Vehicle Master)
  registrationNo?: string;
  registrationDate?: string;
  insuranceCompany?: string;
  insurancePolicyNo?: string;
  insuranceDate?: string;
  insuranceExpiryDate?: string;
  /** seller details as printed (frozen at the Tax Invoice) */
  seller: VehicleBillingProfile;
  form21?: Form21Details;
  cancelReason?: string;
  history: { at: string; by: string; changes: string[] }[];
}

export interface ComplaintNumber extends BaseRecord {
  complaintId: string;
}

/** Vendor / recipient of warranty letters (dealer-level, branchId ""). */
export interface WarrantyRecipient extends ScopedRecord {
  name: string;
  address: string;
  active: boolean;
}

export type WarrantyLetterType = "Tyre" | "Aux Battery";

/**
 * A vendor warranty letter: a snapshot of everything printed, so an old letter
 * prints the same after the masters change. No PDF is stored.
 */
export interface WarrantyLetter extends ScopedRecord {
  letterNo: string;
  letterDate: string;
  fy: string;
  type: WarrantyLetterType;
  subject: string;
  recipientId: string;
  recipientName: string;
  recipientAddress: string;
  /** dealer details printed under the logo */
  sender: { name: string; address: string; phone: string; gstin: string; email: string };
  customerName: string;
  mobile: string;
  registrationNo: string;
  frameNo: string;
  model: string;
  /** where the vehicle details came from */
  vehicleSource: "Vehicle Master" | "Service Tracker" | "Manual";
  createdBy: string;
  templateVersion: number;
}

export interface RejectionConfig {
  contactName: string;
  contactMobile: string;
  /** days after the due window before a service counts as overdue */
  graceDays: number;
  /** due km of service 1, 2, 3... separated by commas ("" = not used) */
  dueKm: string;
  decisionText: string;
  /** who confirmed that the policy and wording follow the manufacturer's terms; empty = notices cannot be issued */
  approvedBy: string;
  approvedAt: string;
}

/** One scheduled service as printed on a rejection notice. 0 / "" = not recorded. */
export interface RejectionService {
  serviceId: string;
  service: string;
  dueDate: string;
  dueKm: number;
  actualDate: string;
  actualKm: number;
  delayDays: number;
  status: "Completed" | "Overdue" | "Due" | "Upcoming" | "Record Not Available";
  followUps: number;
}

/** Vehicle Warranty Rejection Notice: a snapshot of everything printed. "Draft" is only a preview, never saved. */
export interface RejectionLetter extends ScopedRecord {
  letterNo: string;
  letterDate: string;
  fy: string;
  status: "Draft" | "Issued" | "Replaced" | "Cancelled";
  /** Service Tracker vehicle */
  vehicleId: string;
  sender: WarrantyLetter["sender"];
  customerName: string;
  mobile: string;
  address: string;
  registrationNo: string;
  frameNo: string;
  engineNo: string;
  model: string;
  saleDate: string;
  contactName: string;
  contactMobile: string;
  decisionText: string;
  graceDays: number;
  policyApprovedBy: string;
  policyApprovedAt: string;
  overdueCount: number;
  services: RejectionService[];
  createdBy: string;
  templateVersion: number;
  reissueOf?: string;
  reissueReason?: string;
  /** cancelled or replaced */
  closedBy?: string;
  closedAt?: string;
  closedReason?: string;
}

export interface CollectionMap {
  dealers: Dealer;
  branches: Branch;
  superAdmins: SuperAdminUser;
  credentials: LoginCredential;
  loginGuards: LoginGuard;
  passwordResets: PasswordReset;
  customerTypes: CustomerType;
  vehicles: Vehicle;
  claims: Claim;
  otherClaims: OtherClaim;
  accidentClaims: AccidentClaim;
  tat: TatRecord;
  serviceVehicles: ServiceVehicle;
  serviceEntries: ServiceEntry;
  serviceCalls: ServiceCall;
  creditBills: CreditBill;
  motorChassis: MotorChassisCase;
  supportTickets: SupportTicket;
  ticketActivity: TicketActivity;
  emailSettings: EmailSettings;
  emailLogs: EmailLog;
  mailSenders: MailSender;
  psf: PsfRecord;
  serviceUpdates: ServiceUpdate;
  auditLogs: AuditLog;
  jobCards: JobCard;
  employees: Employee;
  employeeLogins: EmployeeLogin;
  attendance: EmployeeAttendance;
  attendanceAudit: AttendanceAudit;
  salarySlips: SalarySlip;
  salaryEntries: SalaryEntry;
  incentiveSchemes: IncentiveScheme;
  workshopInvoices: WorkshopInvoice;
  counterInvoices: CounterInvoice;
  importBatches: ImportBatch;
  wprMonthly: WprMonthlyEntry;
  settings: AppSetting;
  vehicleAlerts: VehicleAlert;
  vehicleAlertEvents: VehicleAlertEvent;
  complaints: Complaint;
  complaintEvents: ComplaintEvent;
  complaintNumbers: ComplaintNumber;
  billingMasters: BillingMaster;
  vehicleSales: VehicleSale;
  warrantyRecipients: WarrantyRecipient;
  warrantyLetters: WarrantyLetter;
  rejectionLetters: RejectionLetter;
  couriers: Courier;
}

export type CollectionName = keyof CollectionMap;
