/**
 * Data model for the DMS. Field names follow the client's original database
 * (see given-by-client app/db.py) converted to camelCase. Every operational
 * record carries dealerId + branchId so dealer/branch scoping is enforced on
 * every read and write.
 */

export type Role = "SUPER_ADMIN" | "DEALER" | "BRANCH";
export type Department = "SALES" | "SERVICE" | "ADMIN";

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
  status: VehicleStatus;
  remark: string;
  // Retail sale / RTO
  customerName: string;
  mobileNo: string;
  registrationDate: string;
  salesBranchName: string;
  customerType: string;
  insuranceCompany: string;
  insuranceExpiryDate: string;
  insuranceHistory: InsuranceHistoryEntry[];
  // Other dealer sale / transfer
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
  claimValue: number;
  creditValue: number;
  creditDate: string;
  rejectionValue: number;
  remarks: string;
}

export interface AccidentClaim extends ScopedRecord {
  claimNo: string;
  registrationNo: string;
  frameNo: string;
  jobCardNo: string;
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
}

export type CollectionName = keyof CollectionMap;
