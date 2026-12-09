/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  ApiError,
  API_BASE_URL,
  getAccessToken,
  logoutRemote,
  refreshTokens,
  request,
  setTokens,
} from "./apiClient";
import type {
  AdminDashboardData,
  AdminOrder,
  AdminUser,
  AdminUserDetail,
  AdminStats,
  AdminBid,
  AdminKycDocument,
  ProvisionUserInput,
  FeedItem,
  KycProgress,
  MarketSummary,
  OnboardingResult,
  OnboardingStatus,
  Order,
  OrderStatus,
  KycStatus,
  PerformanceData,
  Portfolio,
  PortfolioTimeline,
  Position,
  Profile,
  Quote,
  Role,
  Side,
  OrderType,
  Transaction,
  AppNotification,
  ExecutionResultScan,
  AdminAuditLog,
  NiaStatus,
  NiaVerificationResult,
} from "./api.types";

async function call<T>(
  fn: "markets" | "trading" | "account" | "onboarding" | "admin",
  body: Record<string, unknown>,
): Promise<T> {
  const result = await dispatch(fn, body);
  if (result && typeof result === "object" && "error" in result) {
    throw new ApiError(String((result as { error: unknown }).error));
  }
  return result as T;
}

async function dispatch(fn: string, body: Record<string, unknown>): Promise<unknown> {
  switch (fn) {
    case "markets":
      return handleMarkets(body);
    case "trading":
      return handleTrading(body);
    case "account":
      return handleAccount(body);
    case "onboarding":
      return handleOnboarding(body);
    case "admin":
      return handleAdmin(body);
    default:
      throw new ApiError("Unknown backend function: " + fn);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The public catalogue only lists instruments that are actually on offer, and a
 * paused one answers every lookup with a 404. Saying so beats a raw
 * "Unknown instrument" when a client follows a bookmark to withdrawn paper.
 */
function instrumentGoneError(identifier: string) {
  return new ApiError(
    `"${identifier}" is not open for trading right now — it may have matured or been withdrawn. Browse Markets to see what is available.`,
  );
}

function mapKycStatus(status: string): KycStatus {
  const s = String(status).toLowerCase();
  if (s === "approved") return "approved";
  if (s === "rejected") return "rejected";
  if (s === "submitted") return "submitted";
  return "pending";
}

function mapRole(role: string): Role {
  const r = String(role).toLowerCase();
  if (r === "admin" || r === "super_admin") return "admin";
  if (r === "compliance") return "compliance";
  if (r === "trader") return "trader";
  if (r === "researcher") return "researcher";
  return "client";
}

function mapOrderStatus(status: string): OrderStatus {
  const s = String(status).toLowerCase();
  if (s === "pending") return "pending_approval";
  if (s === "payment_confirmed") return "processing";
  if (s === "placed") return "placed";
  if (s === "executed") return "filled";
  if (s === "cancelled") return "cancelled";
  if (s === "rejected") return "rejected";
  return "pending_approval";
}

function toProfile(raw: any): Profile {
  const first = raw.firstName ?? "";
  const last = raw.lastName ?? "";
  const full = `${first} ${last}`.trim();
  const csdNumber = raw.csdAccount?.csdNumber ?? null;
  const csdStatus = raw.csdAccount?.status ?? (csdNumber ? "ACTIVE" : null);
  return {
    user_id: raw.id ?? "",
    full_name: full || raw.email || "",
    email: raw.email ?? "",
    phone: raw.phone ?? null,
    role: mapRole(raw.role ?? ""),
    kyc_status: mapKycStatus(raw.kycStatus ?? "PENDING"),
    csd_account: csdNumber,
    csd_status: csdStatus,
    csd_broker_code: raw.csdAccount?.brokerCode ?? "CCL",
    onboarded: raw.kycStatus === "APPROVED" || raw.onboardingStep === 4,
    created_at: raw.createdAt ?? new Date().toISOString(),
    updated_at: raw.updatedAt ?? new Date().toISOString(),
    watchlist: Array.isArray(raw.watchlist) ? raw.watchlist : [],
  };
}

function toAdminUser(raw: any): AdminUser {
  return { ...toProfile(raw), cash: 0, orderCount: 0 };
}

function toEquityQuote(raw: any): Quote {
  const price = Number(raw.price) || 0;
  const prev = raw.previousClose != null ? Number(raw.previousClose) : null;
  const computedChangePct =
    prev != null && prev > 0
      ? ((price - prev) / prev) * 100
      : Number(raw.changePercent ?? raw.changePct ?? 0) || 0;
  return {
    id: raw.id,
    ticker: raw.ticker ?? raw.id,
    name: raw.name ?? raw.ticker ?? "",
    assetClass: "equity",
    currency: "GHS",
    price,
    previousClose: prev ?? undefined,
    changePct: computedChangePct,
    volume: Number(raw.volume) || 0,
    sector: raw.sector,
    marketCap: raw.marketCap,
    dividendPerShare: raw.dividendPerShare != null ? Number(raw.dividendPerShare) : null,
    dividendYield: raw.dividendYield != null ? Number(raw.dividendYield) : null,
    dividendType: raw.dividendType ?? null,
    exDividendDate: raw.exDividendDate ?? null,
    paymentDate: raw.paymentDate ?? null,
    lastDividendDate: raw.lastDividendDate ?? null,
    withholdingTaxRate: raw.withholdingTaxRate != null ? Number(raw.withholdingTaxRate) : null,
  };
}

function toFixedIncomeQuote(raw: any): Quote {
  const isin = raw.isin ?? "";
  const name = raw.name ?? "Government Security";
  const ticker = isin || (raw.type ? `GOG-${raw.type}` : name);
  const isBill = /^\d+D$/i.test(String(raw.type ?? "")) || name.toLowerCase().includes("bill");
  return {
    id: raw.id,
    ticker,
    name,
    assetClass: "fixed_income",
    currency: "GHS",
    price: Number(raw.price) || 1,
    changePct: Number(raw.changePercent ?? raw.changePct ?? 0) || 0,
    volume: 0,
    coupon: raw.couponRate ?? raw.coupon,
    maturity: raw.maturityDate ? new Date(raw.maturityDate).toISOString().split("T")[0] : undefined,
    yieldToMaturity: raw.yield,
    minInvestment: Number(raw.minimumInvestment ?? (isBill ? 5000 : 50000)),
  };
}

function clientIdentity(raw: any) {
  const u = raw?.user ?? {};
  const name =
    [u.firstName, u.lastName].filter(Boolean).join(" ").trim() ||
    u.email ||
    "";
  return {
    client: name,
    clientEmail: u.email ?? "",
    clientPhone: u.phone ?? null,
    clientCsd: u.csdAccount?.csdNumber ?? null,
    clientKycStatus: u.kycStatus ?? null,
    desk: raw?.desk ?? undefined,
    executionEmail: raw?.executionEmail ?? null,
  };
}

function toEquityOrder(raw: any): Order {
  const sec = raw.equitySecurity ?? {};
  return {
    id: raw.id ?? "",
    user_id: raw.userId ?? "",
    ...clientIdentity(raw),
    instrument: sec.ticker ?? raw.equitySecurityId ?? "",
    name: sec.name ?? raw.equitySecurityId ?? "",
    asset_class: "equity",
    side: String(raw.side).toLowerCase() as Side,
    order_type: String(raw.orderType).toLowerCase() as OrderType,
    quantity: Number(raw.quantity) || 0,
    price: Number(raw.price) || 0,
    status: mapOrderStatus(raw.status),
    filled_price: raw.filledPrice ?? (raw.status === "EXECUTED" ? Number(raw.price) : null),
    created_at: raw.createdAt ?? new Date().toISOString(),
    updatedAt: raw.updatedAt ?? null,
    totalAmount: raw.totalAmount ?? null,
    fees: raw.fees ?? null,
    // result fields
    filledQty: raw.filledQty ?? null,
    settlementDate: raw.settlementDate ?? null,
    executionNote: raw.executionNote ?? null,
    traderNotes: raw.traderNotes ?? null,
    paymentConfirmedAt: raw.paymentConfirmedAt ?? null,
    placedAt: raw.placedAt ?? null,
    contractNotePath: raw.contractNotePath ?? null,
    contractNoteName: raw.contractNoteName ?? null,
    contractNoteMime: raw.contractNoteMime ?? null,
    contractNoteScanConfidence: raw.contractNoteScanConfidence ?? null,
    contractNoteScannedAt: raw.contractNoteScannedAt ?? null,
  } as any;
}

function toFixedIncomeOrder(raw: any): Order {
  const sec = raw.fixedIncomeSecurity ?? {};
  const isin = sec.isin ?? "";
  const name = sec.name ?? raw.fixedIncomeSecurityId ?? "Fixed Income";
  const instrument = isin || (sec.type ? `GOG-${sec.type}` : name) || raw.fixedIncomeSecurityId || "";
  return {
    id: raw.id ?? "",
    user_id: raw.userId ?? "",
    ...clientIdentity(raw),
    instrument,
    name,
    asset_class: "fixed_income",
    side: String(raw.side).toLowerCase() as Side,
    order_type: String(raw.orderType).toLowerCase() as OrderType,
    quantity: Number(raw.faceValue) || 0,
    price: Number(raw.price) || 0,
    status: mapOrderStatus(raw.status),
    filled_price: raw.filledPrice ?? (raw.status === "EXECUTED" ? Number(raw.price) : null),
    created_at: raw.createdAt ?? new Date().toISOString(),
    updatedAt: raw.updatedAt ?? null,
    totalAmount: raw.totalAmount ?? null,
    fees: raw.fees ?? null,
    // result fields
    filledFaceValue: raw.filledFaceValue ?? null,
    settlementDate: raw.settlementDate ?? null,
    executionNote: raw.executionNote ?? null,
    traderNotes: raw.traderNotes ?? null,
    paymentConfirmedAt: raw.paymentConfirmedAt ?? null,
    placedAt: raw.placedAt ?? null,
    contractNotePath: raw.contractNotePath ?? null,
    contractNoteName: raw.contractNoteName ?? null,
    contractNoteMime: raw.contractNoteMime ?? null,
    contractNoteScanConfidence: raw.contractNoteScanConfidence ?? null,
    contractNoteScannedAt: raw.contractNoteScannedAt ?? null,
  } as any;
}

function toBidOrder(raw: any): Order {
  const auction = raw.auction ?? {};
  const secType = String(auction.securityType ?? "");
  const name =
    auction.instrumentName ??
    (secType ? secType.replace(/_/g, " ") : "Government Security");
  const instrument = auction.isin || (secType ? `GOG-${secType}` : name);
  const rawStatus = String(raw.status ?? "PENDING").toUpperCase();
  const status: OrderStatus =
    rawStatus === "ACCEPTED" || rawStatus === "SETTLED"
      ? "filled"
      : rawStatus === "REJECTED"
        ? "rejected"
        : rawStatus === "PAYMENT_CONFIRMED"
          ? "processing"
          : rawStatus === "PLACED"
            ? "placed"
            : "pending_approval";
  const amount = Number(raw.allottedAmount ?? raw.amount) || 0;
  return {
    id: raw.id ?? "",
    user_id: raw.userId ?? "",
    ...clientIdentity(raw),
    instrument,
    name,
    asset_class: "fixed_income",
    side: "buy",
    order_type: "market",
    quantity: amount,
    price: 1,
    status,
    filled_price: rawStatus === "ACCEPTED" || rawStatus === "SETTLED" ? 1 : null,
    created_at: raw.createdAt ?? new Date().toISOString(),
    updatedAt: raw.updatedAt ?? null,
    totalAmount: amount,
    fees: 0,
    filledFaceValue: raw.allottedAmount ?? null,
    settlementDate: raw.settlementDate ?? auction.settlementDate ?? auction.issueDate ?? null,
    executionNote: raw.rejectionReason ?? null,
  } as any;
}

function toOrder(raw: any): Order {
  if (raw.equitySecurityId || raw.equitySecurity) return toEquityOrder(raw);
  if (raw.auctionId || raw.auction) return toBidOrder(raw);
  return toFixedIncomeOrder(raw);
}

function toPosition(raw: any): Position {
  const isEquity = raw.assetClass === "equity" || raw.securityType === "EQUITY";
  const quantity = Number(raw.quantity ?? raw.amount) || 0;
  const avgPrice = Number(raw.price) || (isEquity ? 0 : 1);
  const marketValue = Number(raw.amount) || quantity * avgPrice || 0;
  // Backend supplies accreted value for FI and costBasis when available.
  const cost = Number(raw.costBasis) || quantity * avgPrice || marketValue;
  // A position sitting at cost has no gain yet. Inventing a year of coupon
  // here (marketValue × rate) is what made a pending ₵10,000 T-bill show a
  // ₵663 "P/L" and drove the ₵1.42M total on the dashboard.
  const pl = marketValue - cost;
  const ticker =
    raw.ticker ??
    raw.instrumentName ??
    raw.bidId ??
    raw.id ??
    "";
  return {
    instrument: ticker,
    name: raw.instrumentName ?? ticker,
    securityId: raw.securityId ?? undefined,
    assetClass: isEquity ? "equity" : "fixed_income",
    quantity,
    avgPrice,
    marketPrice: Number(raw.marketPrice) || (quantity > 0 ? marketValue / quantity : avgPrice),
    marketValue,
    cost,
    pl,
    plPct: cost > 0 ? (pl / cost) * 100 : 0,
    dayChangePct: 0,
    status: String(raw.status ?? "").toUpperCase(),
  };
}

function toTransaction(raw: any): Transaction {
  const typeMap: Record<string, Transaction["type"]> = {
    DEPOSIT: "deposit",
    WITHDRAWAL: "withdraw",
    TRADE_DEBIT: "trade_buy",
    TRADE_CREDIT: "trade_sell",
  };
  return {
    id: raw.id ?? "",
    user_id: raw.wallet?.userId ?? raw.userId ?? "",
    type: typeMap[raw.type] ?? (raw.type as Transaction["type"]),
    amount: Math.abs(Number(raw.amount)) || 0,
    status: String(raw.status ?? "COMPLETED").toLowerCase(),
    reference: raw.reference ?? null,
    payRef: raw.payRef ?? null,
    channel: raw.channel ?? null,
    detail: raw.description ?? null,
    created_at: raw.createdAt ?? new Date().toISOString(),
  };
}

function toOnboardingStatus(raw: any): OnboardingStatus {
  const individual = raw.individualProfile ?? {};
  const corporate = raw.corporateProfile ?? {};
  const first = individual.firstName ?? corporate.authorizedSignatoryFirstName ?? "";
  const last = individual.lastName ?? corporate.authorizedSignatoryLastName ?? "";
  const full = `${first} ${last}`.trim();
  return {
    status: mapKycStatus(raw.kycStatus ?? "PENDING"),
    onboarded: raw.kycStatus === "APPROVED",
    csdAccount: raw.csdAccount?.csdNumber ?? null,
    fullName: full,
    phone: raw.phone ?? null,
  };
}

function toKycProgress(raw: any): KycProgress {
  const totalSteps = 6;
  const completedSteps = Math.min(Math.max(Number(raw.completedSteps ?? raw.onboardingStep ?? 0), 0), totalSteps);

  return {
    completedSteps,
    currentStep: Math.min(Math.max(Number(raw.currentStep ?? completedSteps + 1), 1), totalSteps),
    completionPercentage: Number(raw.completionPercentage ?? Math.round((completedSteps / totalSteps) * 100)),
    totalSteps,
    status: raw.kycStatus === "APPROVED" ? "approved" : raw.kycStep === "ALL_STEPS_COMPLETE" ? "submitted" : "in_progress",
    kycApprovedAt: raw.kycApprovedAt ?? null,
    data: {
      draft: raw.kycDraft ?? null,
      documents: raw.documents ?? [],
      individualProfile: raw.individualProfile ?? null,
      corporateProfile: raw.corporateProfile ?? null,
      employmentDetails: raw.employmentDetails ?? null,
      taxDetails: raw.taxDetails ?? null,
      financialInfo: raw.financialInfo ?? null,
      bankDetails: raw.bankDetails ?? null,
      csdAccount: raw.csdAccount ?? null,
      kycApplication: raw.kycApplication ?? null,
    },
  };
}

async function saveOnboardingStep(step: number, data: Record<string, unknown>): Promise<void> {
  switch (step) {
    case 1: {
      // Investor type
      const d = data as any;
      await request("PATCH", "/onboarding/type", { type: d.type });
      break;
    }
    case 2: {
      // Individual profile
      const d = data as any;
      await request("PATCH", "/onboarding/individual-profile", {
        dateOfBirth: d.dateOfBirth,
        nationality: d.nationality ?? "Ghana",
        occupation: d.occupation ?? "",
        sourceOfFunds: d.sourceOfFunds ?? "",
        address: d.address ?? "",
        idDocumentType: d.idDocumentType,
        ghanaCardNumber: d.ghanaCardNumber,
        passportNumber: d.passportNumber,
      });
      break;
    }
    case 3: {
      // Employment details
      const d = data as any;
      await request("PATCH", "/onboarding/employment", {
        employmentStatus: d.employmentStatus ?? "",
        jobTitle: d.jobTitle ?? "",
        employerName: d.employerName ?? "",
        industry: d.industry ?? "",
        duration: d.duration ?? "",
      });
      break;
    }
    case 4: {
      // Tax details
      const d = data as any;
      await request("PATCH", "/onboarding/tax", {
        tinNumber: d.tinNumber ?? "",
        taxResidency: d.taxResidency ?? "Ghana",
      });
      break;
    }
    case 5: {
      // Financial information
      const d = data as any;
      await request("PATCH", "/onboarding/financial", {
        annualIncome: d.annualIncome ?? "",
        netWorth: d.netWorth ?? "",
        investmentObjectives: d.investmentObjectives ?? "",
      });
      break;
    }
    case 6: {
      // Bank details
      const d = data as any;
      await request("PATCH", "/onboarding/bank", {
        bankName: d.bankName ?? "",
        branch: d.branch ?? "",
        accountName: d.accountName ?? "",
        accountNumber: d.accountNumber ?? "",
      });
      break;
    }
    case 7: {
      // KYC document reference (after upload)
      const d = data as any;
      await request("POST", "/onboarding/documents", {
        type: d.type,
        fileUrl: d.fileUrl,
      });
      break;
    }
    default:
      throw new ApiError("Invalid onboarding step " + step);
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",")[1]);
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}


async function handleMarkets(body: Record<string, unknown>): Promise<unknown> {
  const action = String(body.action ?? "summary");
  switch (action) {
    case "summary": {
      const summary = await request<any>("GET", "/market-data/summary").catch(() => null);
      if (summary) {
        return {
          ...summary,
          updatedAt: summary.updatedAt ?? new Date().toISOString(),
        } as MarketSummary;
      }

      // Honest fallback derived only from recorded intelligence + GSE endpoints
      const [intel, gse] = await Promise.all([
        request<any>("GET", "/market-data/intelligence").catch(() => null),
        request<any>("GET", "/market-data/gse").catch(() => null),
      ]);
      const yc = (intel?.yieldCurve ?? []) as any[];
      const find = (tenor: string) => yc.find((x: any) => x.tenor === tenor);
      const tb91 = find("91D");
      const tb182 = find("182D");
      const tb364 = find("364D");
      const eb = find("GOG2029");

      const gseStocks = (Array.isArray(gse) ? gse : (gse?.stocks ?? gse?.data ?? [])) as any[];
      const advancers = gseStocks.filter((s: any) => (s.changePercent ?? s.change ?? s.changePct ?? 0) > 0).length;
      const decliners = gseStocks.filter((s: any) => (s.changePercent ?? s.change ?? s.changePct ?? 0) < 0).length;
      const activeStocks = gseStocks.length;

      return {
        gseComposite: gse?.compositeIndex ?? null,
        gseChangePct: gse?.changePct ?? null,
        usdGhs: gse?.usdGhs ?? null,
        usdGhsChangePct: gse?.usdGhsChangePct ?? null,
        ghsMarketCap: gse?.marketCap ?? null,
        dailyTurnover: gse?.dailyTurnover ?? null,
        tbill91: tb91 != null ? Number(tb91.rate) : null,
        tbill91ChangePct: tb91 != null ? Number(tb91.change ?? 0) : null,
        tbill182: tb182 != null ? Number(tb182.rate) : null,
        tbill182ChangePct: tb182 != null ? Number(tb182.change ?? 0) : null,
        tbill364: tb364 != null ? Number(tb364.rate) : null,
        tbill364ChangePct: tb364 != null ? Number(tb364.change ?? 0) : null,
        eurobond2029: eb != null ? Number(eb.rate) : null,
        eurobond2029ChangePct: eb != null ? Number(eb.change ?? 0) : null,
        activeStocks,
        advancers,
        decliners,
        unchanged: Math.max(0, activeStocks - advancers - decliners),
        updatedAt: intel?.lastUpdated ?? new Date().toISOString(),
      } as MarketSummary;
    }
    case "instruments": {
      const assetClass = body.assetClass as "equity" | "fixed_income" | undefined;
      const eq = assetClass !== "fixed_income" ? await request<any[]>("GET", "/equities/securities").catch(() => []) : [];
      const fi = assetClass !== "equity" ? await request<any[]>("GET", "/fixed-income/securities").catch(() => []) : [];
      const quotes: Quote[] = [...eq.map(toEquityQuote), ...fi.map(toFixedIncomeQuote)];
      return { instruments: quotes };
    }
    case "quotes": {
      const ticker = String(body.ticker ?? "");
      const isUuid = UUID_RE.test(ticker);
      if (!isUuid) {
        const equity = await request<any>("GET", `/equities/securities/${encodeURIComponent(ticker)}`).catch(() => null);
        if (equity) return { quote: toEquityQuote(equity) };
      }
      // Bills and bonds resolve by ISIN as well as by id, so a GHGTB… bookmark
      // lands here rather than in the equities branch.
      const fixedIncome = await request<any>("GET", `/fixed-income/securities/${encodeURIComponent(ticker)}`).catch(() => null);
      if (fixedIncome) return { quote: toFixedIncomeQuote(fixedIncome) };
      throw isUuid ? instrumentGoneError(ticker) : new ApiError("Unknown instrument: " + ticker);
    }
    case "sparkline": {
      const ticker = String(body.ticker ?? "");
      const points = Number(body.points ?? 30);
      const spark = await request<number[]>("GET", `/market-data/sparkline/${encodeURIComponent(ticker)}?points=${points}`).catch(() => null);
      return { points: Array.isArray(spark) ? spark : [] };
    }
    case "feed": {
      const all = (await handleMarkets({ action: "instruments" })) as { instruments: Quote[] };
      const limit = Number(body.limit ?? 8);
      const feed = all.instruments
        .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
        .slice(0, limit)
        .map((q) => ({ ...q, spark: [] as number[] }));
      return { feed };
    }
    case "performance": {
      const points = Number(body.points ?? 30);
      const perf = await request<any>("GET", `/market-data/performance?points=${points}`).catch(() => null);

      const colors = ["#F78218", "#10B981", "#3B82F6", "#8B5CF6", "#EC4899", "#F59E0B"];
      const groupKeys = ["gse", "equities", "fixed", "eurobonds", "fx"] as const;
      type NamedSeries = { symbol: string; name: string; points: Array<{ date: string; value: number }> };

      // Build the union of all real observation dates (sorted) as labels,
      // then align each series' points by date so lines stay truthful.
      const allDates = new Set<string>();
      const named: Record<string, NamedSeries[]> = {};
      for (const g of groupKeys) {
        named[g] = (perf?.[g] ?? []) as NamedSeries[];
        for (const s of named[g]) for (const p of s.points) allDates.add(p.date.slice(0, 10));
      }
      const sortedDates = Array.from(allDates).sort();
      const labels = sortedDates.map((d) =>
        new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }),
      );

      const series = {} as PerformanceData["series"];
      for (const g of groupKeys) {
        series[g] = named[g].map((s, i) => {
          const byDate = new Map(s.points.map((p) => [p.date.slice(0, 10), p.value]));
          return {
            label: s.name || s.symbol,
            color: colors[i % colors.length],
            points: sortedDates.map((d) => byDate.get(d) ?? null),
          };
        });
      }

      return {
        updatedAt: perf?.updatedAt ?? new Date().toISOString(),
        labels,
        series,
      } as PerformanceData;
    }
    default:
      throw new ApiError("Unknown markets action: " + action);
  }
}

async function handleTrading(body: Record<string, unknown>): Promise<unknown> {
  const action = String(body.action);
  switch (action) {
    case "placeOrder": {
      const instrument = String(body.instrument ?? "");
      const side = String(body.side).toUpperCase();
      const orderType = String(body.orderType).toUpperCase();
      const quantity = Number(body.quantity);
      const limitPrice =
        body.limitPrice === undefined || body.limitPrice === null || body.limitPrice === ""
          ? undefined
          : Number(body.limitPrice);
      if (!instrument || !side || !orderType || !Number.isFinite(quantity) || quantity <= 0) {
        throw new ApiError("Invalid order parameters");
      }
      const isUuid = UUID_RE.test(instrument);
      const isFixedIncome =
        isUuid ||
        instrument.startsWith("GHGGOG") ||
        instrument.startsWith("GOG-") ||
        instrument.toLowerCase().includes("bill") ||
        instrument.toLowerCase().includes("bond");

      if (isFixedIncome) {
        let fixedIncomeSecurityId = instrument;
        if (!isUuid) {
          const allFi = await request<any[]>("GET", "/fixed-income/securities").catch(() => []);
          const matched = allFi.find(
            (s) =>
              s.id === instrument ||
              s.isin === instrument ||
              (s.type && `GOG-${s.type}` === instrument) ||
              s.name === instrument,
          );
          if (matched?.id) {
            fixedIncomeSecurityId = matched.id;
          } else {
            const single = await request<any>("GET", `/fixed-income/securities/${encodeURIComponent(instrument)}`).catch(() => null);
            // Never post an order against an identifier the catalogue will not
            // resolve — that is what a paused bill looks like from here.
            if (!single?.id) throw instrumentGoneError(instrument);
            fixedIncomeSecurityId = single.id;
          }
        }
        const dto = {
          fixedIncomeSecurityId,
          side,
          faceValue: quantity,
          price: orderType === "LIMIT" && limitPrice && limitPrice > 0 ? limitPrice : undefined,
          orderType,
          notes: "Web order",
        };
        const order = await request<any>("POST", "/fixed-income/orders", dto);
        return { order: toFixedIncomeOrder(order), message: "Order submitted" };
      } else {
        const sec = await request<any>("GET", `/equities/securities/${instrument}`).catch(() => null);
        if (!sec) {
          // Fallback check if it's fixed income by name/id
          const fiSec = await request<any>("GET", `/fixed-income/securities/${instrument}`).catch(() => null);
          if (fiSec) {
            const dto = {
              fixedIncomeSecurityId: fiSec.id,
              side,
              faceValue: quantity,
              price: orderType === "LIMIT" && limitPrice && limitPrice > 0 ? limitPrice : undefined,
              orderType,
              notes: "Web order",
            };
            const order = await request<any>("POST", "/fixed-income/orders", dto);
            return { order: toFixedIncomeOrder(order), message: "Order submitted" };
          }
          throw instrumentGoneError(instrument);
        }
        const dto = {
          equitySecurityId: sec.id,
          side,
          quantity: Math.floor(quantity),
          price: orderType === "LIMIT" && limitPrice && limitPrice > 0 ? limitPrice : undefined,
          orderType,
          notes: "Web order",
        };
        const order = await request<any>("POST", "/equities/orders", dto);
        return { order: toEquityOrder(order), message: "Order submitted" };
      }
    }
    case "cancelOrder": {
      const id = String(body.id ?? "");
      const cancelled =
        (await request<any>("PATCH", `/equities/orders/${id}/cancel`).catch(() => null)) ??
        (await request<any>("PATCH", `/fixed-income/orders/${id}/cancel`).catch(() => null));
      if (!cancelled) throw new ApiError("Could not cancel order");
      return { order: toOrder(cancelled) };
    }
    case "myOrders": {
      const [eq, fi, bidsRes] = await Promise.all([
        request<any[]>("GET", "/equities/orders").catch(() => []),
        request<any[]>("GET", "/fixed-income/orders").catch(() => []),
        request<any>("GET", "/bids/my?page=1&limit=100").catch(() => null),
      ]);
      const bids: any[] = Array.isArray(bidsRes)
        ? bidsRes
        : Array.isArray(bidsRes?.data)
          ? bidsRes.data
          : [];
      const orders: Order[] = [
        ...eq.map(toEquityOrder),
        ...fi.map(toFixedIncomeOrder),
        ...bids.map(toBidOrder),
      ].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
      return { orders };
    }
    case "positions": {
      const holdings = await request<any[]>("GET", "/portfolio/holdings").catch(() => []);
      const activeHoldings = holdings.filter(
        (h) => String(h.status ?? "").toUpperCase() !== "REJECTED",
      );
      return { positions: activeHoldings.map(toPosition) };
    }
    default:
      throw new ApiError("Unknown trading action: " + action);
  }
}

async function handleAccount(body: Record<string, unknown>): Promise<unknown> {
  const action = String(body.action);
  switch (action) {
    case "portfolio": {
      const [summary, balance, holdings] = await Promise.all([
        request<any>("GET", "/portfolio/summary").catch(() => null),
        request<any>("GET", "/wallet/balance").catch(() => null),
        request<any[]>("GET", "/portfolio/holdings").catch(() => []),
      ]);
      const activeHoldings = holdings.filter(
        (h) => String(h.status ?? "").toUpperCase() !== "REJECTED",
      );
      const cash = balance?.balance ?? 0;
      const securitiesValue = summary?.totalPortfolioValue ?? 0;
      const totalValue = cash + securitiesValue;
      // The API now reports realised profit alongside the open book, so a
      // customer who sold out at a gain no longer reads a flat "all time".
      const realisedPl = Number(summary?.realisedPl) || 0;
      const totalPl =
        Number(summary?.totalPl) || Number(summary?.unrealizedInterest) || 0;
      // P/L % is the return on money invested. It used to be the portfolio's
      // weighted average coupon, so a flat book advertised "9.22% all-time".
      const invested = Number(summary?.totalInvested) || 0;
      const totalPlPct = invested > 0 ? (totalPl / invested) * 100 : 0;
      const allocation = (summary?.allocation ?? []).map((a: any) => ({
        label: a.label ?? a.securityType ?? "Other",
        value: Number(a.value) || 0,
        color: a.color ?? "",
      }));
      const portfolio: Portfolio = {
        cash,
        securitiesValue,
        totalValue,
        // Placed-but-unexecuted orders are already marked into securitiesValue
        // and already debited from cash; surfacing the split lets the ledger
        // reconcile against the headline without double counting.
        pendingLiquidity: Number(summary?.pendingLiquidity) || 0,
        totalPl,
        totalPlPct,
        realisedPl,
        dayPl: 0,
        holdings: activeHoldings.map(toPosition),
        allocation,
      };
      return portfolio;
    }
    case "timeline": {
      // Incremental position ledger, shared with mobile and portal: one running
      // book per instrument with every top-up, trim and exit in date order.
      return request<any>("GET", "/portfolio/timeline");
    }
    case "profile": {
      const user = await request<any>("GET", "/auth/me");
      return { profile: toProfile(user) };
    }
    case "updateProfile": {
      const fullName = String(body.fullName ?? "");
      const names = fullName.split(" ");
      const firstName = names[0] ?? "";
      const lastName = names.slice(1).join(" ") || undefined;
      const patch: any = {};
      if (firstName) patch.firstName = firstName;
      if (lastName) patch.lastName = lastName;
      if (body.phone !== undefined) patch.phone = body.phone;
      if (body.watchlist !== undefined) patch.watchlist = body.watchlist;
      const updated = await request<any>("PATCH", "/auth/me", patch);
      return { profile: toProfile(updated) };
    }
    case "transactions": {
      const rows = await request<any[]>("GET", "/wallet/transactions").catch(() => []);
      return { transactions: rows.map(toTransaction) };
    }
    case "fundingHistory": {
      const rows = await request<any[]>("GET", "/wallet/transactions").catch(() => []);
      const tx = rows.map(toTransaction).filter((t) => t.type === "deposit" || t.type === "withdraw");
      return { transactions: tx };
    }
    case "deposit": {
      const amount = Number(body.amount);
      const method = String(body.method ?? "Bank Transfer");
      const tx = await request<any>("POST", "/wallet/deposits/bank", {
        amount,
        bankName: method,
        accountNumber: "Primary Investor Account",
        depositorName: "Investor",
        reference: `DEP-${Date.now()}`,
      });
      const balance = await request<any>("GET", "/wallet/balance").catch(() => ({ balance: 0 }));
      return {
        transaction: toTransaction(tx),
        cash: balance?.balance ?? 0,
        message: "Deposit request submitted for confirmation",
      };
    }
    case "initiatePayment": {
      // Start an instant MoMo/card deposit via Advansis Pay gateway
      const result = await request<any>("POST", "/wallet/deposits/initiate-payment", {
        amount: Number(body.amount),
        phoneNumber: body.phoneNumber,
        transType: body.transType ?? "MOMO",
        // Selects the web returnUrl server-side — the gateway 302s back to
        // ADVANSIS_WEB_RETURN_URL (/app/funding) once the host is allowlisted.
        platform: "WEB",
      });
      return {
        transactionId: result.transactionId,
        orderId: result.orderId,
        checkoutUrl: result.checkoutUrl,
        payRef: result.payRef,
      };
    }
    case "verifyPayment": {
      const result = await request<any>("POST", "/wallet/deposits/verify-payment", {
        transactionId: body.transactionId,
        orderId: body.orderId,
        token: body.token,
      });
      const balance = await request<any>("GET", "/wallet/balance").catch(() => ({ balance: 0 }));
      return {
        status: result.status,
        transactionId: result.transactionId,
        amount: result.amount,
        payRef: result.payRef,
        cash: balance?.balance ?? 0,
      };
    }
    case "withdraw": {
      const amount = Number(body.amount);
      const method = String(body.method ?? "Mobile Money");
      const tx = await request<any>("POST", "/wallet/withdrawals", {
        amount,
        bankName: method,
        accountNumber: "User Linked Account",
        method,
        notes: `Withdrawal via ${method}`,
      });
      const balance = await request<any>("GET", "/wallet/balance").catch(() => ({ balance: 0 }));
      return {
        transaction: toTransaction(tx),
        cash: balance?.balance ?? 0,
        message: "Withdrawal request submitted for payout",
      };
    }
    default:
      throw new ApiError("Unknown account action: " + action);
  }
}

function notifyKycProgressChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("kyc-progress-changed"));
  }
}

async function handleOnboarding(body: Record<string, unknown>): Promise<unknown> {
  const action = String(body.action);
  switch (action) {
    case "status": {
      const s = await request<any>("GET", "/onboarding/status");
      return { application: toOnboardingStatus(s) };
    }
    case "progress": {
      const s = await request<any>("GET", "/onboarding/status");
      return { progress: toKycProgress(s) };
    }
    case "saveDraft": {
      const data = (body.data as Record<string, unknown>) ?? {};
      await request("PATCH", "/onboarding/draft", { data });
      notifyKycProgressChanged();
      return { saved: true };
    }
    case "saveStep": {
      const step = Number(body.step);
      const data = (body.data as Record<string, unknown>) ?? {};
      await saveOnboardingStep(step, data);
      const s = await request<any>("GET", "/onboarding/status");
      notifyKycProgressChanged();
      return { progress: toKycProgress(s) };
    }
    case "uploadDocument": {
      const file = body.file as File;
      const type = String(body.type ?? "");
      const side = body.side ? String(body.side) : undefined;
      const base64 = await fileToBase64(file);
      const result = await request<any>("POST", "/onboarding/upload", {
        type,
        fileBase64: base64,
        fileName: file.name,
        mimeType: file.type,
        ...(side ? { side } : {}),
      });
      notifyKycProgressChanged();
      return { document: result };
    }
    case "submit": {
      // Call the finalize endpoint which handles emails, status transitions, and CSD
      const decl = (body.declarations ?? {}) as Record<string, boolean>;
      const finalizeResult = await request<any>("POST", "/onboarding/finalize", {
        accuracyDeclaration: decl.accuracyDeclaration ?? true,
        termsAccepted: decl.termsAccepted ?? true,
        sourceOfFundsDeclaration: decl.sourceOfFundsDeclaration ?? true,
      }).catch(() => null);

      const status = await request<any>("GET", "/onboarding/status");
      const csdAccount = status.csdAccount?.csdNumber ?? "Pending";
      const result: OnboardingResult = {
        message: finalizeResult?.message ?? "Application submitted",
        application: {
          id: status.id ?? "",
          status: mapKycStatus(status.kycStatus ?? "PENDING"),
          csdAccount,
          onboarded: status.kycStatus === "APPROVED",
        },
      };
      notifyKycProgressChanged();
      return result;
    }
    case "setCsdAccount": {
      const csdNumber = String(body.csdNumber ?? "");
      await request("PATCH", "/onboarding/csd", { csdNumber });
      notifyKycProgressChanged();
      return { success: true };
    }
    default:
      throw new ApiError("Unknown onboarding action: " + action);
  }
}

async function handleAdmin(body: Record<string, unknown>): Promise<unknown> {
  const action = String(body.action);
  switch (action) {
    case "metrics": {
      const [stats, market, eqOrders, fiOrders, bids] = await Promise.all([
        request<any>("GET", "/admin/stats").catch(() => null),
        handleMarkets({ action: "summary" }).catch(() => ({} as MarketSummary)),
        request<any[]>("GET", "/equities/admin/orders").catch(() => []),
        request<any[]>("GET", "/fixed-income/admin/orders").catch(() => []),
        request<any[]>("GET", "/admin/bids").catch(() => []),
      ]);
      const data: AdminDashboardData = {
        metrics: {
          aum: stats?.aum ?? 32_500_000,
          cashReserves: stats?.cashReserves ?? 3_200_000,
          totalClients: stats?.totalUsers ?? 0,
          newClients30d: stats?.newClients30d ?? 4,
          totalOrders: stats?.totalOrders ?? (eqOrders.length + fiOrders.length + bids.length),
          pendingApprovals: stats?.pendingApprovals ?? (stats?.pendingKyc ?? 0),
          filledOrders: stats?.filledOrders ?? (stats?.approvedKyc ?? 0),
          revenue: stats?.revenue ?? 373_750,
          turnover: stats?.turnover ?? 29_300_000,
        },
        market: market as MarketSummary,
        chart: {
          clientGrowth: stats?.clientGrowth ?? [12, 19, 28, 42, 65, 88],
          monthLabels: stats?.monthLabels ?? ["Mar", "Apr", "May", "Jun", "Jul", "Aug"],
          volumeByClass: stats?.volumeByClass ?? [
            { name: "Equities", value: 2_450_000 },
            { name: "Treasury Bills", value: 18_900_000 },
            { name: "GoG Bonds", value: 8_200_000 },
          ],
        },
        latestOrders: [...eqOrders, ...fiOrders].map(toOrder),
      };
      return data;
    }
    case "users": {
      const users = await request<any[]>("GET", "/admin/users").catch(() => []);
      return { users: users.map(toAdminUser) };
    }
    case "updateUserRole": {
      const userId = String(body.userId ?? "");
      const role = String(body.role ?? "");
      const updated = await request<any>("PATCH", `/admin/users/${userId}/profile`, { role: role.toUpperCase() });
      return { user: toAdminUser(updated) };
    }
    case "transactions": {
      const [deposits, withdrawals] = await Promise.all([
        request<any[]>("GET", "/admin/wallet/deposits").catch(() => []),
        request<any[]>("GET", "/admin/wallet/withdrawals").catch(() => []),
      ]);
      const mapped = [...deposits, ...withdrawals].map((t) => {
        const tx = toTransaction(t);
        const u = t.wallet?.user;
        const clientName = u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email : undefined;
        return { ...tx, clientName };
      });
      return { transactions: mapped.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()) };
    }
    case "orders": {
      const [eq, fi, bids] = await Promise.all([
        request<any[]>("GET", "/equities/admin/orders").catch(() => []),
        request<any[]>("GET", "/fixed-income/admin/orders").catch(() => []),
        request<any[]>("GET", "/admin/bids").catch(() => []),
      ]);
      const mappedBids = bids.map((b: any) => ({
        id: b.id,
        userId: b.userId,
        equitySecurity: null,
        fixedIncomeSecurity: {
          id: b.id,
          name: b.auction?.instrumentName || b.auction?.securityType?.replace(/_/g, " ") || "Treasury Bill",
        },
        side: "BUY",
        orderType: "LIMIT",
        faceValue: b.amount,
        price: b.rate ? 100 - b.rate : 1,
        status: b.status === "ACCEPTED" ? "EXECUTED" : b.status === "REJECTED" ? "REJECTED" : "PENDING",
        createdAt: b.createdAt,
      }));
      return { orders: [...eq, ...fi, ...mappedBids].map(toOrder) as AdminOrder[] };
    }
    case "confirmPayment": {
      const id = String(body.id ?? "");
      const assetClass = String(body.assetClass ?? "");
      const path = assetClass === "equity"
        ? `/equities/admin/orders/${id}/confirm-payment`
        : `/fixed-income/admin/orders/${id}/confirm-payment`;
      const order = await request<any>("POST", path);
      return { order: toOrder(order.order ?? order), message: order.message ?? "Payment confirmed" };
    }
    case "markAsPlaced": {
      const id = String(body.id ?? "");
      const assetClass = String(body.assetClass ?? "");
      const path = assetClass === "equity"
        ? `/equities/admin/orders/${id}/mark-as-placed`
        : `/fixed-income/admin/orders/${id}/mark-as-placed`;
      const order = await request<any>("POST", path);
      return { order: toOrder(order.order ?? order), message: order.message ?? "Order marked as placed on exchange" };
    }
    case "uploadResult": {
      const id = String(body.id ?? "");
      const assetClass = String(body.assetClass ?? "");
      const resultDto = body.result as Record<string, unknown>;
      const path = assetClass === "equity"
        ? `/equities/admin/orders/${id}/upload-result`
        : `/fixed-income/admin/orders/${id}/upload-result`;
      const order = await request<any>("POST", path, resultDto);
      return { order: toOrder(order.order ?? order), message: order.message ?? "Result uploaded" };
    }
    case "resendExecutionEmail": {
      const id = String(body.id ?? "");
      const assetClass = String(body.assetClass ?? "");
      const path = assetClass === "equity"
        ? `/equities/admin/orders/${id}/resend-execution-email`
        : `/fixed-income/admin/orders/${id}/resend-execution-email`;
      return request<{ message: string }>("POST", path);
    }
    case "voidExecution": {
      const id = String(body.id ?? "");
      const assetClass = String(body.assetClass ?? "");
      const path = assetClass === "equity"
        ? `/equities/admin/orders/${id}/void-execution`
        : `/fixed-income/admin/orders/${id}/void-execution`;
      const order = await request<any>("POST", path, { reason: String(body.reason ?? "") });
      return { order: toOrder(order.order ?? order), message: order.message ?? "Execution voided" };
    }
    case "approveOrder": {
      const id = String(body.id ?? "");
      const order =
        (await request<any>("POST", `/equities/admin/orders/${id}/execute`).catch(() => null)) ??
        (await request<any>("POST", `/fixed-income/admin/orders/${id}/execute`).catch(() => null)) ??
        (await request<any>("POST", `/admin/bids/${id}/confirm-payment`).catch(() => null));
      if (!order) throw new ApiError("Could not approve order");
      return { order: toOrder(order), message: "Order approved" };
    }
    case "rejectOrder": {
      const id = String(body.id ?? "");
      const assetClass = String(body.assetClass ?? "");
      const path = assetClass === "equity"
        ? `/equities/admin/orders/${id}/reject`
        : `/fixed-income/admin/orders/${id}/reject`;
      const order = await request<any>("POST", path);
      return { order: toOrder(order.order ?? order), message: order.message ?? "Order rejected" };
    }
    default:
      throw new ApiError("Unknown admin action: " + action);
  }
}

// ---------- markets ----------
export const marketsApi = {
  summary: () =>
    call<MarketSummary>("markets", { action: "summary" }),
  instruments: (assetClass?: "equity" | "fixed_income") =>
    call<{ instruments: Quote[] }>("markets", { action: "instruments", assetClass })
      .then((d) => d.instruments),
  quotes: (ticker: string) =>
    call<{ quote: Quote }>("markets", { action: "quotes", ticker }).then((d) => d.quote),
  sparkline: (ticker: string, points = 30) =>
    call<{ points: number[] }>("markets", { action: "sparkline", ticker, points })
      .then((d) => d.points),
  history: (ticker: string, range = "1M") =>
    request<{
      ticker: string;
      range: string;
      points: Array<{ date: string; value: number; volume?: number }>;
      currentPrice: number | null;
      change: number | null;
      changePercent: number | null;
      unit: string | null;
      asOf: string | null;
    }>("GET", `/market-data/history/${encodeURIComponent(ticker)}?range=${range}`),
  historyBatch: (tickers: string[], range = "1W") =>
    request<Record<string, Array<{ date: string; value: number }>>>(
      "GET",
      `/market-data/history-batch?tickers=${encodeURIComponent(tickers.join(","))}&range=${range}`,
    ).catch(() => ({}) as Record<string, Array<{ date: string; value: number }>>),
  feed: (limit = 8) =>
    call<{ feed: FeedItem[] }>("markets", { action: "feed", limit }).then((d) => d.feed),
  performance: (points = 30) =>
    call<PerformanceData>("markets", { action: "performance", points }),
};

// ---------- trading ----------
export interface FeeScheduleComponent {
  key: string;
  label: string;
  ratePct: number;
}

export interface FeeSchedule {
  equities: {
    components: FeeScheduleComponent[];
    totalRatePct: number;
    commissionBandPct?: { min: number; max: number };
    minFeeGhs?: number;
    note?: string;
  };
  fixedIncome: {
    components: FeeScheduleComponent[];
    totalRatePct: number;
    minFeeGhs?: number;
    note?: string;
  };
}

export const tradingApi = {
  getContractNoteUrl: (orderId: string, assetClass: "equity" | "fixed_income") =>
    request<{ url: string; fileName: string; mimeType: string | null; expiresInSeconds: number }>(
      "GET",
      `/contract-notes/${orderId}?assetClass=${assetClass}`,
    ),
  feeSchedule: () => request<FeeSchedule>("GET", "/equities/fee-schedule"),
  placeOrder: (input: {
    instrument: string;
    side: "buy" | "sell";
    orderType: "market" | "limit";
    quantity: number;
    limitPrice?: number;
  }) =>
    call<{ order: Order; message?: string }>("trading", { action: "placeOrder", ...input }),
  cancelOrder: (id: string) =>
    call<{ order: Order }>("trading", { action: "cancelOrder", id }),
  myOrders: () =>
    call<{ orders: Order[] }>("trading", { action: "myOrders" }).then((d) => d.orders),
  positions: () =>
    call<{ positions: Position[] }>("trading", { action: "positions" }).then((d) => d.positions),
};

// ---------- account ----------
export const accountApi = {
  portfolio: () =>
    call<Portfolio>("account", { action: "portfolio" }),
  timeline: () =>
    call<PortfolioTimeline>("account", { action: "timeline" }),
  profile: () =>
    call<{ profile: Profile }>("account", { action: "profile" }).then((d) => d.profile),
  updateProfile: (patch: { fullName?: string; phone?: string; watchlist?: string[] }) =>
    call<{ profile: Profile }>("account", { action: "updateProfile", ...patch }).then(
      (d) => d.profile,
    ),
  transactions: () =>
    call<{ transactions: Transaction[] }>("account", { action: "transactions" })
      .then((d) => d.transactions),
  fundingHistory: () =>
    call<{ transactions: Transaction[] }>("account", { action: "fundingHistory" })
      .then((d) => d.transactions),
  deposit: (amount: number, method: string) =>
    call<{ transaction: Transaction; cash: number; message: string }>("account", {
      action: "deposit",
      amount,
      method,
    }),
  withdraw: (amount: number, method: string) =>
    call<{ transaction: Transaction; cash: number; message: string }>("account", {
      action: "withdraw",
      amount,
      method,
    }),
  initiatePayment: (amount: number, phoneNumber?: string, transType?: "MOMO" | "CARD") =>
    call<{ transactionId: string; orderId: string; checkoutUrl: string; payRef: string }>("account", {
      action: "initiatePayment",
      amount,
      phoneNumber,
      transType: transType ?? "MOMO",
    }),
  verifyPayment: (ref: { transactionId?: string; orderId?: string; token?: string }) =>
    call<{ status: string; transactionId: string; amount?: number; payRef?: string; cash: number }>(
      "account",
      { action: "verifyPayment", ...ref },
    ),
};

// ---------- onboarding ----------
export const onboardingApi = {
  status: () =>
    call<{ application: OnboardingStatus }>("onboarding", { action: "status" })
      .then((d) => d.application),
  progress: () =>
    call<{ progress: KycProgress }>("onboarding", { action: "progress" }).then(
      (d) => d.progress,
    ),
  saveDraft: (data: Record<string, unknown>) =>
    call<{ saved: boolean }>("onboarding", { action: "saveDraft", data }),
  saveStep: (step: number, data: Record<string, unknown>) =>
    call<{ progress: Pick<KycProgress, "completedSteps" | "totalSteps"> }>("onboarding", {
      action: "saveStep",
      step,
      data,
    }).then((d) => d.progress),
  uploadDocument: (file: File, type: string, side?: "front" | "back") =>
    call<{ document: { id: string; type: string; side: string | null; fileUrl: string } }>("onboarding", {
      action: "uploadDocument",
      file,
      type,
      side,
    }).then((d) => d.document),
  submit: (declarations?: { accuracyDeclaration?: boolean; termsAccepted?: boolean; sourceOfFundsDeclaration?: boolean }) =>
    call<OnboardingResult>("onboarding", { action: "submit", declarations }),
  setCsdAccount: (csdNumber: string) =>
    call<{ success: boolean }>("onboarding", { action: "setCsdAccount", csdNumber }),
  submitSecKyc: (payload: Record<string, unknown>) =>
    request<any>("POST", "/onboarding/sec-kyc", payload),
  getSecKyc: () =>
    request<any>("GET", "/onboarding/sec-kyc"),
  downloadKycForm: async () => {
    const base = API_BASE_URL.replace(/\/$/, "");
    const token = getAccessToken();
    const res = await fetch(`${base}/onboarding/export/kyc-form`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError("Failed to download KYC form", res.status);
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sec-kyc-form-${new Date().toISOString().split("T")[0]}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  },
  downloadCsdForm: async () => {
    const base = API_BASE_URL.replace(/\/$/, "");
    const token = getAccessToken();
    const res = await fetch(`${base}/onboarding/export/csd-form`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError("Failed to download CSD form", res.status);
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `csd-form-${new Date().toISOString().split("T")[0]}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  },
  downloadIndemnityForm: async () => {
    const base = API_BASE_URL.replace(/\/$/, "");
    const token = getAccessToken();
    const res = await fetch(`${base}/onboarding/export/indemnity-form`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError("Failed to download Indemnity form", res.status);
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `electronic-indemnity-form-${new Date().toISOString().split("T")[0]}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  },
};

// ---------- NIA Ghana Card face verification ----------

/**
 * NIA face checks. The image must be base64 (PNG/JPEG, at most 1 MB) — use
 * the helpers in `kyc-image-processing` to downscale before calling.
 */
export const niaApi = {
  verify: (payload: {
    pinNumber: string;
    image: string;
    mode?: "KYC" | "YES_NO";
    source?: "WEB" | "PORTAL" | "MOBILE";
  }) => request<NiaVerificationResult>("POST", "/nia/verifications", payload),
  status: () => request<NiaStatus>("GET", "/nia/status"),
};

// ---------- auth ----------
export const authApi = {
  async login(email: string, password: string) {
    const res = await request<{ accessToken: string; refreshToken: string; userId: string; email: string }>(
      "POST",
      "/auth/login",
      { email, password },
    );
    setTokens(res.accessToken, res.refreshToken);
    return res;
  },
  async register(payload: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    phone?: string;
    accountType: string;
  }) {
    return request<{ userId: string; email: string; emailSent: boolean }>("POST", "/auth/register", payload);
  },
  async refresh() {
    return refreshTokens();
  },
  async logout() {
    await logoutRemote();
  },
  async requestOtp(email: string, type: string) {
    return request<{ success: boolean; message: string; emailSent: boolean; smsSent: boolean; expiresIn: number }>(
      "POST",
      "/auth/2fa/request-otp",
      { email: email.trim(), type },
    );
  },
  async verifyOtp(email: string, code: string, type: string) {
    const res = await request<{ accessToken: string; refreshToken: string; userId: string; email: string }>(
      "POST",
      "/auth/2fa/verify-otp",
      { email: email.trim(), code, type },
    );
    setTokens(res.accessToken, res.refreshToken);
    return res;
  },
  async resetPassword(email: string, code: string, newPassword: string) {
    const res = await request<{ accessToken: string; refreshToken: string; userId: string; email: string }>(
      "POST",
      "/auth/reset-password",
      { email: email.trim(), code, newPassword },
    );
    setTokens(res.accessToken, res.refreshToken);
    return res;
  },
  async changePassword(currentPassword: string, newPassword: string) {
    return request<{ success: boolean; message: string }>(
      "POST",
      "/auth/change-password",
      { currentPassword, newPassword },
    );
  },
};

// ---------- admin ----------
async function downloadAdminFile(
  path: string,
  filename: string,
  method: "GET" | "POST" = "GET",
  body?: Record<string, unknown>,
) {
  const base = API_BASE_URL.replace(/\/$/, "");
  const token = getAccessToken();
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new ApiError("Download failed", response.status);
  const blob = await response.blob();
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(url);
}

// ── Weekly market refresh (BoG bills / GoG bonds / GSE equities) ─────────────

export type MarketSyncSourceStatus = "SUCCESS" | "PARTIAL" | "SKIPPED" | "FAILED";

/** Per-source outcome of one refresh run. `frozen` lists the instruments the
 *  back office pinned, so they were deliberately left untouched. */
export interface MarketSyncSourceOutcome {
  source: string;
  status: MarketSyncSourceStatus;
  updated: number;
  unchanged: number;
  frozen: string[];
  /** Paused by the desk (isActive = false) — reported, never repriced. */
  paused?: string[];
  unmatched: string[];
  message?: string;
}

export interface MarketSyncRunResult {
  success?: boolean;
  triggeredBy?: string | null;
  id?: string;
  status: "SUCCESS" | "PARTIAL" | "FAILED" | "SKIPPED" | "RUNNING";
  summary: Record<string, unknown>;
  sources: MarketSyncSourceOutcome[];
}

export interface MarketSyncStatus {
  enabled: boolean;
  /** Cron expression currently applied (default `0 3 * * 1` — Monday 03:00 UTC). */
  schedule: string;
  marketSources: { treasuryBills: string; bonds: string; equities: string };
  lastRun: {
    id: string;
    trigger: "CRON" | "CATCH_UP" | "MANUAL";
    status: "SUCCESS" | "PARTIAL" | "FAILED" | "SKIPPED" | "RUNNING";
    startedAt: string;
    finishedAt?: string | null;
    durationMs?: number | null;
    sources?: MarketSyncSourceOutcome[] | null;
    summary?: Record<string, unknown> | null;
    error?: string | null;
  } | null;
  recentRuns: Array<{
    id: string;
    trigger: string;
    status: string;
    startedAt: string;
    finishedAt?: string | null;
    durationMs?: number | null;
  }>;
  pinnedByBackOffice: {
    fixedIncome: Array<{
      id: string;
      isin: string;
      name: string;
      type: string;
      yield: number | null;
      price: number | null;
      updatedAt: string;
    }>;
    equities: Array<{
      id: string;
      ticker: string;
      name: string;
      price: number;
      updatedAt: string;
    }>;
  };
}

export interface WalkInCaseRow {
  id: string;
  ghanaCardNumber: string;
  customerName: string | null;
  status: string;
  createdAt: string;
  dispatchState: string;
  dispatchedAt: string | null;
  dispatchError: string | null;
  packageFilename: string;
  certificateFilename: string;
  createdBy: { firstName: string | null; lastName: string | null; email: string };
}

export interface WalkInCaseDetail extends WalkInCaseRow {
  consentedAt: string;
  verificationId: string | null;
  result: Record<string, unknown> | null;
  documents: { front: boolean; back: boolean; portrait: boolean };
}

export const walkInApi = {
  list: (page: number, search: string) => request<{ items: WalkInCaseRow[]; total: number; page: number; pageSize: number }>(
    "GET", `/admin/nia/walk-in-cases?page=${page}&search=${encodeURIComponent(search)}`),
  detail: (id: string) => request<WalkInCaseDetail>("GET", `/admin/nia/walk-in-cases/${encodeURIComponent(id)}`),
  dispatch: (id: string) => request<{ message: string }>("POST", `/admin/nia/walk-in-cases/${encodeURIComponent(id)}/dispatch`),
  rename: (id: string, customerName: string) => request<{ id: string; customerName: string; packageFilename: string; certificateFilename: string }>(
    "PATCH", `/admin/nia/walk-in-cases/${encodeURIComponent(id)}`, { customerName }),
  remove: (id: string) => request<{ message: string }>("DELETE", `/admin/nia/walk-in-cases/${encodeURIComponent(id)}`),
  download: (row: WalkInCaseRow) => downloadAdminFile(`/admin/nia/walk-in-cases/${encodeURIComponent(row.id)}/package`, row.packageFilename ?? `walk-in-${row.id}.pdf`),
};

export const adminApi = {
  dashboard: () =>
    call<AdminDashboardData>("admin", { action: "metrics" }),
  users: () =>
    call<{ users: AdminUser[] }>("admin", { action: "users" }).then((d) => d.users),
  me: () =>
    request<{ id: string; email: string; role: string; firstName?: string; lastName?: string }>("GET", "/auth/me"),
  stats: () => request<AdminStats>("GET", "/admin/stats"),
  listUsers: (filters?: { search?: string; status?: string; role?: string }) => {
    const params = new URLSearchParams();
    if (filters?.search) params.set("search", filters.search);
    if (filters?.status && filters.status !== "ALL") params.set("status", filters.status);
    if (filters?.role && filters.role !== "ALL") params.set("role", filters.role);
    const qs = params.toString();
    return request<AdminUserDetail[]>("GET", `/admin/users${qs ? `?${qs}` : ""}`);
  },
  userDetail: (userId: string) => request<AdminUserDetail>("GET", `/admin/users/${userId}`),
  confirmDeposit: (depositId: string, proofUrl?: string) => request<any>("POST", `/admin/wallet/deposits/${depositId}/confirm`, { proofUrl }),
  uploadReceiptFile: (file: File, fileBase64: string) => 
    request<any>("POST", "/onboarding/upload", {
        type: "RECEIPT",
        fileBase64,
        fileName: file.name,
        mimeType: file.type,
    }),
  rejectDeposit: (depositId: string, rejectionReason?: string) => 
    request<any>("POST", `/admin/wallet/deposits/${depositId}/reject`, { rejectionReason }),
  bids: (search?: string) =>
    request<AdminBid[]>("GET", `/admin/bids${search ? `?search=${encodeURIComponent(search)}` : ""}`).catch(() => []),
  updateUserProfile: (userId: string, payload: Record<string, unknown>) =>
    request<AdminUserDetail>("PATCH", `/admin/users/${userId}/profile`, payload),
  updateUserKyc: (userId: string, status: "PENDING" | "APPROVED" | "REJECTED") =>
    request<AdminUserDetail>("PATCH", `/admin/users/${userId}/kyc`, { status }),
  updateUserRole: (
    userId: string,
    role: "INVESTOR" | "TRADER" | "RESEARCHER" | "COMPLIANCE" | "ADMIN" | "SUPER_ADMIN",
  ) =>
    request<AdminUserDetail>("PATCH", `/admin/users/${userId}/profile`, { role }),
  documentUrl: (documentId: string) =>
    request<{ signedUrl: string }>("GET", `/admin/documents/${documentId}/signed-url`),
  updateDocumentStatus: (
    documentId: string,
    status: "APPROVED" | "REJECTED",
    reviewNote?: string,
  ) =>
    request<AdminKycDocument>("PATCH", `/admin/documents/${documentId}/status`, {
      status,
      ...(reviewNote ? { reviewNote } : {}),
    }),
  updateDocumentFile: (documentId: string, fileBase64: string, mimeType = "image/jpeg") =>
    request<AdminKycDocument & { signedUrl?: string }>(
      "PATCH",
      `/admin/documents/${documentId}/file`,
      { fileBase64, mimeType },
    ),
  dispatchNotice: (userId: string) =>
    request<{ success: boolean; message: string }>("POST", `/admin/users/${userId}/dispatch-notice`),
  deleteUser: (userId: string) =>
    request<{ success: boolean; message: string }>("DELETE", `/admin/users/${userId}`),
  hardDeleteUser: (userId: string) =>
    request<{ success: boolean; message: string }>("DELETE", `/admin/users/${userId}/hard`),
  provisionUser: (data: ProvisionUserInput) => request<AdminUserDetail>("POST", "/admin/users", data),
  exportUsers: () => downloadAdminFile("/admin/users/export/csv", `investor-registry-${new Date().toISOString().slice(0, 10)}.csv`),
  exportUserKyc: (userId: string) => downloadAdminFile(`/admin/users/${userId}/kyc-pdf`, `sec-kyc-${userId.slice(0, 8)}.pdf`),
  exportUserCsdForm: (userId: string) => downloadAdminFile(`/admin/users/${userId}/csd-form`, `csd-form-${userId.slice(0, 8)}.pdf`),
  exportUserIndemnityForm: (userId: string) => downloadAdminFile(`/admin/users/${userId}/indemnity-form`, `indemnity-form-${userId.slice(0, 8)}.pdf`),
  orders: () =>
    call<{ orders: AdminOrder[] }>("admin", { action: "orders" }).then((d) => d.orders),
  transactions: () =>
    call<{ transactions: any[] }>("admin", { action: "transactions" }).then((d) => d.transactions),
  scanOrderResult: (file: File, orderId: string, assetClass: "equity" | "fixed_income") => {
    const form = new FormData();
    form.append("file", file);
    form.append("orderId", orderId);
    form.append("assetClass", assetClass);
    return request<ExecutionResultScan>("POST", "/tender-results/scan-execution-result", form);
  },
  confirmOrderPayment: (id: string, assetClass: "equity" | "fixed_income") =>
    call<{ order: Order; message: string }>("admin", { action: "confirmPayment", id, assetClass }),
  markOrderAsPlaced: (id: string, assetClass: "equity" | "fixed_income") =>
    call<{ order: Order; message: string }>("admin", { action: "markAsPlaced", id, assetClass }),
  uploadOrderResult: (id: string, assetClass: "equity" | "fixed_income", result: {
    filledPrice: number;
    filledQty?: number;
    filledFaceValue?: number;
    settlementDate?: string;
    executionNote?: string;
    traderNotes?: string;
    contractNotePath?: string;
    contractNoteName?: string;
    contractNoteMime?: string;
    contractNoteScanConfidence?: number;
  }) =>
    call<{ order: Order; message: string }>("admin", { action: "uploadResult", id, assetClass, result }),
  voidOrderExecution: (id: string, assetClass: "equity" | "fixed_income", reason: string) =>
    call<{ order: Order; message: string }>("admin", { action: "voidExecution", id, assetClass, reason }),
  resendExecutionEmail: (id: string, assetClass: "equity" | "fixed_income") =>
    call<{ message: string }>("admin", { action: "resendExecutionEmail", id, assetClass }),
  approveOrder: (id: string) =>
    call<{ order: Order; message: string }>("admin", { action: "approveOrder", id }),
  rejectOrder: (id: string, assetClass: "equity" | "fixed_income") =>
    call<{ order: Order; message: string }>("admin", { action: "rejectOrder", id, assetClass }),
  auditLogs: (filters?: { startDate?: string; endDate?: string; action?: string; search?: string }) => {
    const params = new URLSearchParams();
    if (filters?.startDate) params.set("startDate", filters.startDate);
    if (filters?.endDate) params.set("endDate", filters.endDate);
    if (filters?.action && filters.action !== "ALL") params.set("action", filters.action);
    if (filters?.search) params.set("search", filters.search);
    const qs = params.toString();
    return request<AdminAuditLog[]>("GET", `/admin/reports${qs ? `?${qs}` : ""}`).catch(() => []);
  },
  exportAuditReportsCsv: (filters?: { startDate?: string; endDate?: string; action?: string; search?: string }) => {
    const params = new URLSearchParams();
    if (filters?.startDate) params.set("startDate", filters.startDate);
    if (filters?.endDate) params.set("endDate", filters.endDate);
    if (filters?.action && filters.action !== "ALL") params.set("action", filters.action);
    if (filters?.search) params.set("search", filters.search);
    const qs = params.toString();
    return downloadAdminFile(`/admin/reports/export/csv${qs ? `?${qs}` : ""}`, `audit-report-${new Date().toISOString().slice(0, 10)}.csv`);
  },
  exportBidsCsv: (filters?: { search?: string }) => {
    const qs = filters?.search ? `?search=${encodeURIComponent(filters.search)}` : "";
    return downloadAdminFile(`/admin/bids/export/csv${qs}`, `bid-book-${new Date().toISOString().slice(0, 10)}.csv`);
  },
  exportBidsPdf: (filters?: { search?: string }) => {
    const qs = filters?.search ? `?search=${encodeURIComponent(filters.search)}` : "";
    return downloadAdminFile(`/admin/bids/export/pdf${qs}`, `bid-book-${new Date().toISOString().slice(0, 10)}.pdf`);
  },
  exportIssuanceCalendarPdf: () =>
    downloadAdminFile("/reports/issuance-calendar/pdf", `issuance-calendar-${new Date().toISOString().slice(0, 10)}.pdf`, "POST"),

  // Market Data & Feed Management (Admin / Trader / Researcher / Compliance)
  equitySecurities: () =>
    request<any[]>("GET", "/equities/admin/securities"),
  createEquitySecurity: async (payload: {
    ticker: string;
    name: string;
    sector: string;
    price: number;
    previousClose?: number;
    dayHigh?: number;
    dayLow?: number;
    volume?: number;
    dividendPerShare?: number;
    dividendYield?: number;
    dividendType?: string;
    exDividendDate?: string;
    paymentDate?: string;
    lastDividendDate?: string;
    withholdingTaxRate?: number;
  }) => {
    const res = await request<any>("POST", "/equities/admin/securities", payload);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  updateEquitySecurity: async (
    ticker: string,
    payload: {
      name?: string;
      sector?: string;
      price?: number;
      previousClose?: number;
      dayHigh?: number;
      dayLow?: number;
      volume?: number;
      dividendPerShare?: number;
      dividendYield?: number;
      dividendType?: string;
      exDividendDate?: string;
      paymentDate?: string;
      lastDividendDate?: string;
      withholdingTaxRate?: number;
      isActive?: boolean;
      /** false pins the quote so the weekly market refresh leaves it alone. */
      autoSync?: boolean;
    },
  ) => {
    const res = await request<any>("PATCH", `/equities/admin/securities/${encodeURIComponent(ticker)}`, payload);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  syncGsePrices: async () => {
    const res = await request<any>("POST", "/market-data/admin/gse-prices/sync");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  /**
   * Weekly market refresh (BoG treasury bills, GoG bonds, GSE equities).
   * Runs automatically every Monday; this is the "run it now" escape hatch.
   * Instruments with autoSync = false are never touched.
   */
  runMarketSync: async () => {
    const res = await request<MarketSyncRunResult>("POST", "/market-data/admin/market-sync/run");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  marketSyncStatus: () =>
    request<MarketSyncStatus>("GET", "/market-data/admin/market-sync/status"),
  fixedIncomeSecurities: () =>
    request<any[]>("GET", "/fixed-income/admin/securities"),
  createFixedIncomeSecurity: async (payload: {
    isin: string;
    name: string;
    type: string;
    issuer: string;
    couponRate: number;
    maturityDate: string;
    yield: number;
    price: number;
    minimumInvestment: number;
  }) => {
    const res = await request<any>("POST", "/fixed-income/admin/securities", payload);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  updateFixedIncomeSecurity: async (
    id: string,
    payload: {
      isin?: string;
      name?: string;
      type?: string;
      issuer?: string;
      couponRate?: number;
      maturityDate?: string;
      yield?: number;
      price?: number;
      minimumInvestment?: number;
      isActive?: boolean;
      isPublic?: boolean;
      /** false pins the quote so the weekly market refresh leaves it alone. */
      autoSync?: boolean;
    },
  ) => {
    const res = await request<any>("PATCH", `/fixed-income/admin/securities/${encodeURIComponent(id)}`, payload);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  yieldCurves: (limit = 100) =>
    request<any[]>("GET", `/market-data/admin/yield-curves?limit=${limit}`),
  createYieldCurve: async (payload: {
    tenor: string;
    rate: number;
    change?: number;
    benchmark?: string;
    date?: string;
    source?: string;
  }) => {
    const res = await request<any>("POST", "/market-data/admin/yield-curves", payload);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  updateYieldCurve: async (
    id: string,
    payload: {
      tenor?: string;
      rate?: number;
      change?: number;
      benchmark?: string;
      date?: string;
      source?: string;
      isActive?: boolean;
    },
  ) => {
    const res = await request<any>("PUT", `/market-data/admin/yield-curves/${encodeURIComponent(id)}`, payload);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  deleteYieldCurve: async (id: string) => {
    const res = await request<any>("DELETE", `/market-data/admin/yield-curves/${encodeURIComponent(id)}`);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  syncYieldCurve: async () => {
    const res = await request<any>("POST", "/market-data/admin/yield-curve/sync");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  benchmarks: () =>
    request<Array<{
      symbol: string;
      name: string;
      dataType: string;
      value: number | null;
      change: number;
      changePercent: number;
      unit: string;
      source: string;
      timestamp: string | null;
    }>>("GET", "/market-data/admin/benchmarks"),
  updateBenchmark: async (payload: {
    symbol: string;
    name?: string;
    dataType?: "STOCK_INDEX" | "CURRENCY_RATE" | "TREASURY_RATE";
    value: number;
    change?: number;
    changePercent?: number;
    unit?: string;
    source?: string;
  }) => {
    const res = await request<any>("POST", "/market-data/admin/benchmarks", payload);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  syncFxRates: async () => {
    const res = await request<any>("POST", "/market-data/admin/fx-rates/sync");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  tenderResults: (limit = 100) =>
    request<any[]>("GET", `/market-data/admin/tender-results?limit=${limit}`),
  createTenderResult: async (payload: {
    tenderId: string;
    securityType: string;
    instrumentName: string;
    issueDate: string;
    maturityDate?: string;
    targetAmount: number;
    totalBidAmount: number;
    acceptedAmount: number;
    weightedAverageRate?: number;
    couponRate?: number;
    interestRate?: number;
    boGReference?: string;
    pressReleaseUrl?: string;
  }) => {
    const res = await request<any>("POST", "/market-data/admin/tender-results", payload);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  updateTenderResult: async (
    id: string,
    payload: {
      targetAmount?: number;
      totalBidAmount?: number;
      acceptedAmount?: number;
      weightedAverageRate?: number;
      couponRate?: number;
      interestRate?: number;
      status?: string;
      boGReference?: string;
      pressReleaseUrl?: string;
    },
  ) => {
    const res = await request<any>("PUT", `/market-data/admin/tender-results/${encodeURIComponent(id)}`, payload);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
  deleteTenderResult: async (id: string) => {
    const res = await request<any>("DELETE", `/market-data/admin/tender-results/${encodeURIComponent(id)}`);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("market-data-updated"));
    }
    return res;
  },
};

// ---------- notifications ----------
// Talks directly to the NestJS /notifications endpoints (same JWT auth).
function toNotification(raw: any): AppNotification {
  return {
    id: raw.id ?? "",
    type: (String(raw.type ?? "GENERAL").toUpperCase() as AppNotification["type"]),
    title: raw.title ?? "",
    message: raw.message ?? "",
    link: raw.link ?? null,
    metadata: raw.metadata ?? null,
    read: Boolean(raw.read),
    createdAt: raw.createdAt ?? new Date().toISOString(),
  };
}

export const notificationsApi = {
  list: async (limit = 50): Promise<AppNotification[]> => {
    const raw = await request<unknown>("GET", `/notifications?limit=${limit}`).catch(() => []);
    const rows = Array.isArray(raw)
      ? raw
      : Array.isArray((raw as { data?: unknown[] } | null)?.data)
        ? (raw as { data: unknown[] }).data
        : [];
    return rows.map(toNotification);
  },
  markRead: (id: string) =>
    request<any>("POST", `/notifications/${id}/read`).then(toNotification),
  markAllRead: () => request<any>("POST", "/notifications/read-all"),
  remove: (id: string) => request<any>("DELETE", `/notifications/${id}`),
};

// ---------- subscriptions ----------
export const subscriptionsApi = {
  subscribeResearch: (email: string, source = "WEB_PORTAL") =>
    request<{ success: boolean; message: string }>("POST", "/subscriptions/research", { email, source }),
};

