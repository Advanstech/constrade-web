// ============================================================
// Typed contract between the frontend and the Constant Capital
// backend functions. Mirrors the shape of the real trading API
// so the backend team can swap the mock provider later without
// touching the frontend.
// ============================================================

export type AssetClass = "equity" | "fixed_income";
export type Side = "buy" | "sell";
export type OrderType = "market" | "limit";
export type OrderStatus =
  | "pending_approval"
  | "approved"
  | "processing"       // payment confirmed, dispatched to trading desk
  | "placed"           // placed on the exchange / GFIM / GSE
  | "rejected"
  | "filled"
  | "cancelled";

export type Role = "client" | "researcher" | "trader" | "compliance" | "admin";
export type BackendRole =
  | "INVESTOR"
  | "TRADER"
  | "RESEARCHER"
  | "COMPLIANCE"
  | "ADMIN"
  | "SUPER_ADMIN";
export type KycStatus = "pending" | "submitted" | "approved" | "rejected";

export interface Quote {
  id?: string;
  ticker: string;
  name: string;
  assetClass: AssetClass;
  currency: string;
  price: number;
  previousClose?: number;
  changePct: number;
  volume: number;
  marketCap?: number;
  sector?: string;
  coupon?: number;
  maturity?: string;
  yieldToMaturity?: number;
  minInvestment?: number;
  // API-provided dividend fields (equities only) — nullable when no
  // dividend is on record. Timing/eligibility is derived from the dates.
  dividendPerShare?: number | null;
  dividendYield?: number | null;
  dividendType?: string | null;
  exDividendDate?: string | null;
  paymentDate?: string | null;
  lastDividendDate?: string | null;
  withholdingTaxRate?: number | null;
}

export interface MarketSummary {
  gseComposite: number | null;
  gseChangePct: number | null;
  usdGhs: number | null;
  usdGhsChangePct: number | null;
  ghsMarketCap: number | null;
  dailyTurnover: number | null;
  tbill91: number | null;
  tbill91ChangePct: number | null;
  tbill182?: number | null;
  tbill182ChangePct?: number | null;
  tbill364?: number | null;
  tbill364ChangePct?: number | null;
  eurobond2029: number | null;
  eurobond2029ChangePct: number | null;
  activeStocks: number;
  advancers: number;
  decliners: number;
  unchanged?: number;
  updatedAt: string;
}

export interface FeedItem extends Quote {
  spark: number[];
}

export interface PerformanceSeries {
  label: string;
  color: string;
  // null marks a date where no real observation exists — rendered as a gap.
  points: (number | null)[];
}

export type PerformanceGroup = "gse" | "equities" | "fixed" | "eurobonds" | "fx";

export interface PerformanceData {
  updatedAt: string;
  labels: string[];
  series: Record<PerformanceGroup, PerformanceSeries[]>;
}

export interface Order {
  id: string;
  user_id: string;
  instrument: string;
  name: string;
  asset_class: AssetClass;
  side: Side;
  order_type: OrderType;
  quantity: number;
  price: number;
  status: OrderStatus;
  filled_price: number | null;
  created_at: string;
  // Execution result — populated once the trading desk uploads the outcome
  filledQty?: number | null;
  filledFaceValue?: number | null;
  settlementDate?: string | null;
  executionNote?: string | null;
  paymentConfirmedAt?: string | null;
  placedAt?: string | null;
  updatedAt?: string | null;
  totalAmount?: number | null;
  fees?: number | null;
  contractNotePath?: string | null;
  contractNoteName?: string | null;
  contractNoteMime?: string | null;
}

export interface Position {
  instrument: string;
  name: string;
  /** Security row backing the holding — the key the ledger groups fills by. */
  securityId?: string;
  assetClass: AssetClass;
  quantity: number;
  avgPrice: number;
  marketPrice: number;
  marketValue: number;
  cost: number;
  pl: number;
  plPct: number;
  dayChangePct: number;
  /** Raw book status (ACCEPTED, SETTLED, PLACED, PAYMENT_CONFIRMED, …). */
  status?: string;
}

export interface AllocationSlice {
  label: string;
  value: number;
  color: string;
}

export interface Portfolio {
  cash: number;
  securitiesValue: number;
  totalValue: number;
  /** Money already committed to placed orders that have not executed yet. */
  pendingLiquidity?: number;
  totalPl: number;
  totalPlPct: number;
  /** Profit already banked on sales — included in totalPl, shown separately. */
  realisedPl?: number;
  dayPl: number;
  holdings: Position[];
  allocation: AllocationSlice[];
}

/** One fill on an instrument's ledger — a top-up, a trim, or the closing sale. */
export interface TimelineEvent {
  id: string;
  date: string;
  side: "BUY" | "SELL";
  quantity: number;
  price: number;
  gross: number;
  fees: number;
  /** Signed cash effect: negative when paid, positive when received. */
  cashFlow: number;
  /** Profit banked on a sale; null on a purchase. */
  realisedPl: number | null;
  oversold: number;
  quantityAfter: number;
  costBasisAfter: number;
  averageCostAfter: number;
  /** Position valued at this fill's own price — the value matched that day. */
  positionValueAfter: number;
}

/** The running book of one instrument across all of its fills. */
export interface PositionTimeline {
  securityId: string;
  ticker: string | null;
  instrumentName: string;
  assetClass: AssetClass;
  unitLabel: string;
  quantity: number;
  averageCost: number;
  costBasis: number;
  marketPrice: number;
  marketValue: number;
  unrealisedPl: number;
  realisedPl: number;
  invested: number;
  proceeds: number;
  totalFees: number;
  boughtQuantity: number;
  soldQuantity: number;
  firstFillAt: string | null;
  lastFillAt: string | null;
  closed: boolean;
  events: TimelineEvent[];
}

export interface PortfolioTimeline {
  generatedAt: string;
  positions: PositionTimeline[];
  totals: {
    invested: number;
    proceeds: number;
    realisedPl: number;
    totalFees: number;
    costBasis: number;
    marketValue: number;
    unrealisedPl: number;
    openPositions: number;
    closedPositions: number;
    buyCount: number;
    sellCount: number;
  };
}

export interface Transaction {
  id: string;
  user_id: string;
  type: "deposit" | "withdraw" | "trade_buy" | "trade_sell" | "dividend" | "fee";
  amount: number;
  status: string;
  reference: string | null;
  payRef: string | null;
  channel: string | null;
  detail: string | null;
  created_at: string;
}

export interface OnboardingStatus {
  status: KycStatus;
  onboarded: boolean;
  csdAccount: string | null;
  fullName: string;
  phone: string | null;
}

export interface KycProgress {
  completedSteps: number;
  currentStep: number;
  completionPercentage: number;
  totalSteps: number;
  status: "in_progress" | "submitted" | "approved";
  /** When compliance approved the file; null until then. */
  kycApprovedAt?: string | null;
  data: Record<string, unknown>;
}

export interface OnboardingResult {
  message: string;
  application: {
    id: string;
    status: KycStatus;
    csdAccount: string;
    onboarded: boolean;
  };
}

// ---------- NIA Ghana Card face verification ----------

export type NiaVerificationStatusValue =
  | "UNVERIFIED"
  | "VERIFIED"
  | "FAILED"
  | "INVALID_DATA"
  | "WATCHLIST"
  | "ERROR";

export interface NiaVerificationResult {
  id: string | null;
  status: NiaVerificationStatusValue;
  verified: boolean;
  code: string | null;
  reason: string | null;
  message: string;
  transactionGuid: string | null;
  ghanaCardNumber: string;
  mode: "KYC" | "YES_NO";
  person: Record<string, unknown> | null;
  createdAt: string;
  cached: boolean;
  warnings: string[];
  /** Machine-readable cause when the attempt was rejected or failed. */
  failureCode: string | null;
}

export interface NiaRequirement {
  key: "KYC" | "NIA_IDENTITY" | "CSD_ACCOUNT" | "BANK_ACCOUNT" | string;
  label: string;
  met: boolean;
  blocking: boolean;
}

export interface NiaStatus {
  provider: "NIA";
  status: NiaVerificationStatusValue;
  verified: boolean;
  verifiedAt: string | null;
  cardNumber: string | null;
  applies: boolean;
  enforced: boolean;
  message: string;
  latestAttempt: {
    id: string;
    status: NiaVerificationStatusValue;
    responseCode: string | null;
    reason: string | null;
    createdAt: string;
    message: string;
    source?: string;
    failureCode?: string | null;
  } | null;
  recentAttempts: Array<{
    id: string;
    status: NiaVerificationStatusValue;
    responseCode: string | null;
    reason: string | null;
    createdAt: string;
    message: string;
    source?: string;
    failureCode?: string | null;
  }>;
  tradingEligibility: {
    eligible: boolean;
    missing: string[];
    requirements: NiaRequirement[];
  };
}

export interface Profile {
  user_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: Role;
  kyc_status: KycStatus;
  csd_account: string | null;
  csd_status?: string | null;
  csd_broker_code?: string | null;
  onboarded: boolean;
  created_at: string;
  updated_at: string;
  watchlist: string[];
}

export interface AdminUser extends Profile {
  id?: string;
  cash: number;
  orderCount: number;
}

export interface AdminKycDocument {
  id: string;
  type: string;
  side?: string | null;
  fileUrl: string;
  status: string;
  reviewNote?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface AdminUserDetail {
  canViewSpecialInstruments?: boolean;
  id: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  investorType?: "INDIVIDUAL" | "CORPORATE" | null;
  onboardingStep: number;
  kycStep?: string;
  role: string;
  kycStatus: string;
  kycApprovedAt?: string | null;
  kycApprovedBy?: {
    id: string;
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null;
  createdAt: string;
  updatedAt: string;
  isPendingEmailConfirmation?: boolean;
  individualProfile?: Record<string, unknown> | null;
  corporateProfile?: Record<string, unknown> | null;
  employmentDetails?: Record<string, unknown> | null;
  taxDetails?: Record<string, unknown> | null;
  financialInfo?: Record<string, unknown> | null;
  bankDetails?: Record<string, unknown> | null;
  csdAccount?: Record<string, unknown> | null;
  subscription?: { tier?: string; status?: string } | null;
  kycDocuments: AdminKycDocument[];
  kycDraft?: Record<string, unknown> | null;
  kycApplication?: Record<string, unknown> | null;
  bids?: AdminBid[];
  equityOrders?: AdminUserOrder[];
  fixedIncomeOrders?: AdminUserOrder[];
  wallet?: { balance: number; transactions?: AdminWalletTransaction[] } | null;
}

export interface AdminUserOrder {
  id: string;
  side?: string;
  quantity?: number | null;
  faceValue?: number | null;
  price?: number | null;
  totalAmount?: number | null;
  status: string;
  createdAt: string;
  equitySecurity?: { ticker?: string | null; name?: string | null } | null;
  fixedIncomeSecurity?: { name?: string | null; type?: string | null } | null;
}

export interface AdminWalletTransaction {
  id: string;
  type: string;
  amount: number;
  status: string;
  reference?: string | null;
  description?: string | null;
  channel?: string | null;
  proofUrl?: string | null;
  createdAt: string;
}

export interface AdminStats {
  totalUsers?: number;
  pendingKyc?: number;
  approvedKyc?: number;
  newClients30d?: number;
  pendingEmailConfirmations?: number;
  [key: string]: unknown;
}

export interface AdminBid {
  id: string;
  amount: string | number;
  rate: string | number;
  status: string;
  createdAt: string;
  allottedAmount?: string | number | null;
  rejectionReason?: string | null;
  auction?: {
    instrumentName?: string | null;
    securityType?: string | null;
    isin?: string | null;
  } | null;
}

export interface ProvisionUserInput {
  firstName: string;
  lastName: string;
  email: string;
  role: BackendRole;
}

export interface AdminMetrics {
  aum: number;
  cashReserves: number;
  totalClients: number;
  newClients30d: number;
  totalOrders: number;
  pendingApprovals: number;
  filledOrders: number;
  revenue: number;
  turnover: number;
}

export interface AdminDashboardData {
  metrics: AdminMetrics;
  market: MarketSummary;
  chart: {
    clientGrowth: number[];
    monthLabels: string[];
    volumeByClass: { name: string; value: number }[];
  };
  latestOrders: Order[];
}

export interface OrderDeskActor {
  name: string;
  email: string;
  at: string;
}

export interface AdminOrder extends Order {
  client: string;
  clientEmail?: string;
  clientPhone?: string | null;
  clientCsd?: string | null;
  clientKycStatus?: string | null;
  desk?: Partial<
    Record<
      "confirmedBy" | "placedBy" | "executedBy" | "rejectedBy" | "voidedBy",
      OrderDeskActor
    >
  >;
  // Latest EXECUTED-confirmation email delivery attempt (null = never sent/tracked)
  executionEmail?: { sent: boolean; at: string; error?: string | null } | null;
  // Result fields — populated after execution
  filledPrice?: number | null;
  filledQty?: number | null;
  filledFaceValue?: number | null;
  settlementDate?: string | null;
  executionNote?: string | null;
  traderNotes?: string | null;
  paymentConfirmedAt?: string | null;
  placedAt?: string | null;
  contractNotePath?: string | null;
  contractNoteName?: string | null;
  contractNoteMime?: string | null;
  contractNoteScanConfidence?: number | null;
  contractNoteScannedAt?: string | null;
}

export interface ExecutionResultScan {
  fileName: string;
  filledPrice?: number;
  filledQty?: number;
  filledFaceValue?: number;
  settlementDate?: string;
  executionNote: string;
  confidence: number;
  extractedTextPreview: string;
  requiresReview: boolean;
  contractNotePath: string;
  contractNoteBucket: string;
  contractNoteName: string;
  contractNoteMime: string;
}

export type NotificationType =
  | "ORDER"
  | "PAYMENT"
  | "EXECUTION"
  | "SYSTEM"
  | "KYC"
  | "TRANSACTION"
  | "GENERAL";

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string | null;
  metadata?: Record<string, unknown> | null;
  read: boolean;
  createdAt: string;
}

export interface AdminAuditLog {
  id: string;
  action: string;
  entityId?: string | null;
  details?: Record<string, unknown> | null;
  createdAt: string;
  user?: {
    id?: string;
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    role?: string | null;
  } | null;
}

