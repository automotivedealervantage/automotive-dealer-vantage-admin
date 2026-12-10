/**
 * Data model for the DMS. Field names follow the client's original database
 * (see given-by-client app/db.py) converted to camelCase. Every operational
 * record carries dealerId + branchId so dealer/branch scoping is enforced on
 * every read and write.
 */

export type Role = "SUPER_ADMIN" | "DEALER" | "BRANCH";
export type Department = "SALES" | "SERVICE" | "ADMIN";

/** A file stored in Cloudinary (private, "authenticated" delivery); only its metadata is in Firestore. */
export interface Attachment {
  id: string;
  publicId: string;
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
}

/** Branch profile (stored under its dealer). Its login passwords live in `credentials/{code}`. */
export interface Branch extends BaseRecord {
  dealerId: string;
  code: string;
  name: string;
  mobile: string;
  active: boolean;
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

export interface Claim extends ScopedRecord {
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

export interface OtherClaim extends ScopedRecord {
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
  /** photos / documents (Cloudinary) */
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
  assignedCre: string;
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
}

export interface ServiceCall extends ScopedRecord {
  serviceId: string;
  vehicleId: string;
  callDate: string;
  callStatus: string;
  customerResponse: string;
  nextFollowUpDate: string;
  callRemarks: string;
  assignedCre: string;
  calledBy: string;
}

export interface CreditPayment {
  id: string;
  date: string;
  amount: number;
  mode: "Cash" | "UPI";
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
  /** photos / documents (Cloudinary) */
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
}

export type TicketStatus = "Open" | "In Progress" | "Resolved" | "Closed";

export interface SupportTicket extends ScopedRecord {
  /** photos / documents (Cloudinary) */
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
  toEmails: string;
  ccEmails: string;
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
  status: "Queued" | "Sent" | "Failed";
  error: string;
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
  closedDate?: string;
  cancelReason?: string;
  // Accident job cards: policy details and the linked accident claim
  modelDescription?: string;
  customerType?: string;
  insuranceCompany?: string;
  policyNo?: string;
  insuranceExpiryDate?: string;
  accidentClaimId?: string;
}

export const EMPLOYEE_DEPARTMENTS = ["Sales", "Service", "Finance"] as const;
export type EmployeeDepartment = (typeof EMPLOYEE_DEPARTMENTS)[number];

export const EMPLOYEE_DESIGNATIONS = ["Service Advisor", "Technician", "Floor Supervisor", "Workshop Manager", "Washing", "Sales Executive", "Sales Manager", "Finance Executive", "Accountant", "Other"] as const;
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
  active: boolean;
}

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
  /** Part_Taxable + Part_Non_Taxable */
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
  updatedBy?: string;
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
  auditLogs: AuditLog;
  jobCards: JobCard;
  employees: Employee;
  workshopInvoices: WorkshopInvoice;
  counterInvoices: CounterInvoice;
  importBatches: ImportBatch;
  wprMonthly: WprMonthlyEntry;
  settings: AppSetting;
}

export type CollectionName = keyof CollectionMap;
