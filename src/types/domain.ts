export type UserRole =
  | 'Super Admin'
  | 'Agency Owner'
  | 'Manager/Team Lead'
  | 'Sales Exec'
  | 'Visa/Ops Exec'
  | 'Accounts Exec'
  | 'Auditor';

export type ServiceType =
  | 'visa'
  | 'flight'
  | 'hotel'
  | 'tour_package'
  | 'dummy_ticket'
  | 'dummy_hotel'
  | 'us_visa_appt'
  | 'attestation'
  | 'insurance';

export type TaxMode = 'on-sc' | 'on-wp';

export interface ServiceDefinition {
  id: ServiceType;
  label: string;
  shortLabel: string;
  defaultTaxMode: TaxMode;
  defaultGstRate: number;
  sacCode: string;
  description: string;
  workflowSteps: string[];
  requiredFields: string[];
}

export interface Tenant {
  id: string;
  name: string;
  gstin: string;
  stateCode: string;
  stateName: string;
  address: string;
  phone: string;
  email: string;
  bankName: string;
  accountNo: string;
  ifsc: string;
  upiId: string;
  planName: string;
  monthlyFee: number;
  status?: 'Active' | 'Suspended';
}

export type LeadStage =
  | 'New'
  | 'Attempting Contact'
  | 'Contacted'
  | 'Qualified'
  | 'Planning'
  | 'Quote Drafted'
  | 'Quote Sent'
  | 'Negotiation'
  | 'Won'
  | 'Lost';

export interface Lead {
  id: string;
  tenantId: string;
  leadCode: string;
  name: string;
  phone: string;
  email: string;
  source: 'Website' | 'WhatsApp' | 'Email' | 'Walk-in' | 'Referral' | 'Manual';
  destination: string;
  travelDate: string;
  paxCount: number;
  services: ServiceType[];
  budget: number;
  owner: string;
  stage: LeadStage;
  nextAction: string;
  notes: string;
  createdAt: string;
  travellers: Array<{
    name: string;
    passportNo: string;
    relation: string;
  }>;
}

export interface Traveller {
  id: string;
  name: string;
  relation: 'Self' | 'Spouse' | 'Child' | 'Parent' | 'Corporate Staff';
  passportNo: string;
  passportExpiry: string;
  dob: string;
  nationality: string;
}

export interface Customer {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  type: 'Family' | 'Individual' | 'Corporate';
  childAccounts: string[];
  phone: string;
  email: string;
  gstin: string;
  stateCode: string;
  address: string;
  travellers: Traveller[];
  openingBalance: number;
  marketingOptOut?: boolean;
}

export interface Supplier {
  id: string;
  tenantId: string;
  name: string;
  category:
    | 'Flight Consolidator'
    | 'Hotel'
    | 'DMC'
    | 'Visa Provider'
    | 'Attestation Desk'
    | 'Insurance Provider';
  contactPerson: string;
  phone: string;
  email: string;
  paymentTerms: string;
  creditBalance: number;
}

export type QuoteStatus = 'Draft' | 'Sent' | 'Revised' | 'Accepted' | 'Rejected' | 'Expired';

export interface QuoteLineItem {
  id: string;
  serviceType: ServiceType;
  title: string;
  paxName: string;
  supplierId: string;
  supplierName: string;
  baseCost: number;
  supplierSc: number;
  customerSc: number;
  discount: number;
  qty: number;
  taxMode: TaxMode;
  gstRate: number;
}

export interface Quotation {
  id: string;
  tenantId: string;
  quoteNo: string;
  version: number;
  leadId?: string;
  customerId: string;
  customerName: string;
  destination: string;
  travelDate: string;
  validUntil: string;
  status: QuoteStatus;
  staffRef: string;
  notes: string;
  lines: QuoteLineItem[];
  convertedBookingId?: string;
  createdAt: string;
}

export type BookingStatus =
  | 'Created'
  | 'Awaiting Payment/Approval'
  | 'Confirmed'
  | 'In Service'
  | 'Completed'
  | 'Cancelled';

export type TripStatus =
  | 'Pre-Trip'
  | 'Travel Ready'
  | 'Departed'
  | 'In Progress'
  | 'Returned'
  | 'Completed';

export interface DeliveryDocument {
  id: string;
  travellerName: string;
  docType: 'E-Ticket' | 'Hotel Voucher' | 'Visa Copy' | 'Itinerary' | 'Payment Receipt' | 'Insurance Policy' | 'Attestation POD';
  fileName: string;
  channel: 'WhatsApp' | 'Email' | 'Manual Handover';
  deliveredAt: string;
  acknowledged: boolean;
}

export interface Booking {
  id: string;
  tenantId: string;
  bookingRef: string;
  groupCode: string;
  quoteId?: string;
  quoteVersion?: number;
  customerId: string;
  customerName: string;
  destination: string;
  travelDate: string;
  returnDate: string;
  services: ServiceType[];
  travellers: Array<{ name: string; passportNo: string }>;
  bookingStatus: BookingStatus;
  tripStatus: TripStatus;
  owner: string;
  deliveries: DeliveryDocument[];
  createdAt: string;
}

export type VisaStage =
  | 'Enquiry'
  | 'Documents Pending'
  | 'Under Review'
  | 'Ready for Submission'
  | 'Appointment'
  | 'Submitted'
  | 'Under Processing'
  | 'Decision Received'
  | 'Passport Returned'
  | 'Closed';

export interface VisaChecklistItem {
  id: string;
  label: string;
  required: boolean;
  received: boolean;
  verifiedBy?: string;
}

export interface VisaCase {
  id: string;
  tenantId: string;
  caseNo: string;
  bookingId?: string;
  bookingRef?: string;
  customerId: string;
  travellerName: string;
  passportNo: string;
  country: string;
  visaType: string;
  entryType: 'Single' | 'Multiple';
  processingTier: 'Normal' | 'Express' | 'Super Priority';
  travelDate: string;
  appointmentDate?: string;
  applicationRef: string;
  embassyFee: number;
  stage: VisaStage;
  externalDecision: 'Pending' | 'Approved' | 'Rejected' | 'Additional Docs Requested';
  visaExpiryDate?: string;
  owner: string;
  checklist: VisaChecklistItem[];
}

export type FlightStatus =
  | 'Draft'
  | 'Quoted'
  | 'Customer Accepted'
  | 'PNR Held/Manual PNR'
  | 'Ticketed'
  | 'Changed/Cancelled/Refund Processing'
  | 'Closed';

export interface FlightCancellation {
  requestedAt: string;
  fareRuleVerified: boolean;
  airlinePenalty: number;
  agencyCancelFee: number;
  airlineApprovedRefund: number;
  airlineReceivedRefund: number;
  customerRefundPayable: number;
  customerRefundPaid: number;
  creditNoteNo: string;
  airlineRefundStatus: 'Pending' | 'Approved by Airline' | 'Received from Airline';
  customerRefundStatus: 'Pending' | 'Credit Note Issued' | 'Refunded to Customer';
}

export interface FlightServiceRecord {
  id: string;
  tenantId: string;
  bookingId?: string;
  bookingRef: string;
  customerId: string;
  customerName: string;
  paxName: string;
  passportNo: string;
  tripType: 'One-Way' | 'Round-Trip' | 'Multi-City';
  airline: string;
  flightNo: string;
  sector: string;
  cabin: 'Economy' | 'Premium Economy' | 'Business';
  departureDate: string;
  returnDate?: string;
  pnr: string;
  ticketNo: string; // 13-digit e.g. 176-2348901234
  supplierId: string;
  supplierName: string;
  baseFare: number;
  yqTax: number;
  otherTaxes: number;
  netFare: number;
  markup: number;
  serviceFee: number;
  gstAmount: number;
  customerTotal: number;
  status: FlightStatus;
  cancellation?: FlightCancellation;
}

export interface DocumentOcrRecord {
  id: string;
  tenantId: string;
  bookingRef: string;
  travellerName: string;
  docType: 'Passport' | 'Visa Photo' | 'Emirates ID / Pan';
  fileName: string;
  uploadedAt: string;
  status: 'Pending OCR' | 'Awaiting Human Review' | 'Approved & Linked';
  fields: Array<{
    key: string;
    label: string;
    extractedValue: string;
    verifiedValue: string;
    confidence: number;
  }>;
  approvedBy?: string;
  approvedAt?: string;
}

export interface PhotoStudioJob {
  id: string;
  tenantId: string;
  travellerName: string;
  bookingRef: string;
  preset: 'US Visa 2x2 in (51x51mm, White BG)' | 'Schengen 35x45mm (Light Grey BG)' | 'UAE Visa 43x55mm (White BG)' | 'UK Visa 35x45mm (Cream/Grey BG)';
  presetVersion: string;
  originalLabel: string;
  brightnessAdj: number;
  bgCleanApplied: boolean;
  zoomPct: number;
  status: 'Draft Preview' | 'Approved for Download';
  approvedBy?: string;
  approvedAt?: string;
}

export interface InvoiceLineItem {
  id: string;
  serviceType: ServiceType;
  packageTitle: string;
  passportNo: string;
  paxName: string;
  supplierId: string;
  supplierName: string;
  agentName: string;
  baseCost: number;
  supplierSc: number;
  customerSc: number;
  discount: number;
  qty: number;
  taxMode: TaxMode;
  gstRate: number;
  chargesOnTotal: number;
  roundOff: number;
  agentComm: number;
  serviceMeta: Record<string, string>;
}

export interface InvoiceAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: UserRole;
  summary: string;
  previousNet: number;
  newNet: number;
}

export interface Invoice {
  id: string;
  tenantId: string;
  invoiceNo: string;
  invoiceType: 'Tax Invoice' | 'Proforma' | 'Corporate' | 'Credit Note';
  customerId: string;
  customerName: string;
  customerGstin: string;
  customerStateCode: string;
  childAccount: string;
  staffRef: string;
  txnDate: string;
  dueDate: string;
  groupCode: string;
  bookingRef?: string;
  note: string;
  invoiceRoundOff: number;
  isDummy: boolean;
  isLocked: boolean;
  lines: InvoiceLineItem[];
  adjustments: InvoiceAuditEntry[];
  createdAt: string;
}

export interface Receipt {
  id: string;
  tenantId: string;
  receiptNo: string;
  customerId: string;
  customerName: string;
  date: string;
  amount: number;
  mode: 'UPI' | 'NEFT/RTGS' | 'IMPS' | 'Card' | 'Cash' | 'Cheque';
  utrRef: string;
  notes: string;
  allocations: Array<{
    invoiceId: string;
    invoiceNo: string;
    allocatedAmount: number;
  }>;
}

export type LedgerType = 'platform_usage' | 'flight_booking' | 'customer_account';

export interface LedgerEntry {
  id: string;
  tenantId: string;
  ledgerType: LedgerType;
  date: string;
  txnType: 'CREDIT' | 'DEBIT';
  category: string;
  description: string;
  relatedRef: string;
  amount: number;
  actor: string;
  idempotencyKey: string;
}

export interface GlobalAuditLog {
  id: string;
  tenantId: string;
  timestamp: string;
  actor: string;
  role: UserRole;
  module: string;
  action: string;
  targetRef: string;
  details: string;
}

export interface AppState {
  activeTenantId: string;
  activeRole: UserRole;
  activeUserName: string;
  tenants: Tenant[];
  leads: Lead[];
  customers: Customer[];
  suppliers: Supplier[];
  quotations: Quotation[];
  bookings: Booking[];
  visaCases: VisaCase[];
  flights: FlightServiceRecord[];
  ocrRecords: DocumentOcrRecord[];
  photoJobs: PhotoStudioJob[];
  invoices: Invoice[];
  receipts: Receipt[];
  ledgerEntries: LedgerEntry[];
  auditLogs: GlobalAuditLog[];
}
