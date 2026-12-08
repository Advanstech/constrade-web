"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  Briefcase,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  Eye,
  FileCheck2,
  FileText,
  Gavel,
  IdCard,
  Landmark,
  Loader2,
  Mail,
  PiggyBank,
  RotateCcw,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  UserRound,
  Users,
  WalletCards,
  Wand2,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { WalkInVerifications } from "@/components/admin/WalkInVerifications";
import { LoadError } from "@/components/layout/LoadError";
import { KycImageEditor } from "@/components/admin/KycImageEditor";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { adminApi } from "@/lib/api";
import { useRouter } from "next/navigation";
import type {
  AdminBid,
  AdminKycDocument,
  AdminStats,
  AdminUserDetail,
} from "@/lib/api.types";
import { BACKEND_ROLE_META } from "@/lib/permissions";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const BACKEND_ROLES = [
  "INVESTOR",
  "TRADER",
  "RESEARCHER",
  "COMPLIANCE",
  "ADMIN",
  "SUPER_ADMIN",
] as const;
const PAGE_SIZES = [10, 25, 50];

const DOC_TYPE_LABELS: Record<string, string> = {
  GHANA_CARD: "Ghana Card",
  PASSPORT: "Passport",
  DRIVERS_LICENSE: "Driver's Licence",
  VOTER_ID: "Voter ID",
  TAX_CLEARANCE: "Tax Clearance Certificate",
  BANK_STATEMENT: "Bank Statement",
  UTILITY_BILL: "Proof of Residence (Utility Bill / Bank Statement)",
  COMPANY_CERTIFICATE: "Certificate of Incorporation",
  SELFIE: "Passport Photo",
  SIGNATURE: "Digital Signature",
};

const ID_DOC_TYPES = new Set(["GHANA_CARD", "PASSPORT", "DRIVERS_LICENSE", "VOTER_ID"]);

function organizeDocs(
  docs: AdminKycDocument[],
): { doc: AdminKycDocument; label: string; superseded: boolean }[] {
  const byType = new Map<string, AdminKycDocument[]>();
  for (const d of docs) {
    const list = byType.get(d.type) ?? [];
    list.push(d);
    byType.set(d.type, list);
  }

  const out: { doc: AdminKycDocument; label: string; superseded: boolean }[] = [];
  for (const [type, list] of byType) {
    const base = DOC_TYPE_LABELS[type] ?? type.replace(/_/g, " ");
    const asc = [...list].sort(
      (a, b) => +new Date(a.createdAt) - +new Date(b.createdAt),
    );
    const currentIds = new Set<string>();
    const inferredSide = new Map<string, string>();

    if (ID_DOC_TYPES.has(type)) {
      const labeled = asc.filter((d) => d.side);
      for (const side of ["front", "back"]) {
        const sameSide = labeled.filter(
          (d) => String(d.side).toLowerCase() === side,
        );
        if (sameSide.length) currentIds.add(sameSide[sameSide.length - 1].id);
      }

      const unlabeled = asc.filter((d) => !d.side);
      const missingSides = ["back", "front"].filter(
        (s) =>
          !labeled.some(
            (d) => currentIds.has(d.id) && String(d.side).toLowerCase() === s,
          ),
      );
      for (
        let i = unlabeled.length - 1, j = 0;
        i >= 0 && j < missingSides.length;
        i--, j++
      ) {
        currentIds.add(unlabeled[i].id);
        inferredSide.set(unlabeled[i].id, missingSides[j]);
      }
      if (unlabeled.length === 1 && labeled.length === 0) {
        currentIds.add(unlabeled[0].id);
      }
    } else {
      currentIds.add(asc[asc.length - 1].id);
    }

    for (const d of asc) {
      const side = d.side
        ? String(d.side).toLowerCase()
        : inferredSide.get(d.id);
      out.push({
        doc: d,
        label: side ? `${base} — ${side[0].toUpperCase()}${side.slice(1)}` : base,
        superseded: !currentIds.has(d.id),
      });
    }
  }

  return out.sort(
    (a, b) =>
      Number(a.superseded) - Number(b.superseded) ||
      +new Date(b.doc.createdAt) - +new Date(a.doc.createdAt),
  );
}

type KycFilter = "ALL" | "PENDING" | "PARTIAL" | "APPROVED" | "REJECTED";
type RoleFilter =
  | "ALL"
  | "INVESTOR"
  | "TRADER"
  | "RESEARCHER"
  | "COMPLIANCE"
  | "ADMIN"
  | "SUPER_ADMIN";
type DrawerTab = "profile" | "activity" | "documents";

function display(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return new Date(value).toLocaleDateString("en-GB");
  }
  return String(value);
}

function recordValue(
  record: Record<string, unknown> | null | undefined,
  key: string,
): unknown {
  return record?.[key];
}

function fullName(user: AdminUserDetail): string {
  return `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email;
}

function identityInfo(user: AdminUserDetail): { type: string; number: string } {
  const ind = user.individualProfile;
  const corp = user.corporateProfile;
  if (ind) {
    const idNumber = ind.ghanaCardNumber || ind.passportNumber;
    return {
      type: idNumber ? "Ghana Card / ID" : "Individual",
      number: idNumber ? String(idNumber) : "—",
    };
  }
  if (corp) {
    return {
      type: "Certificate of Incorporation",
      number: corp.registrationNumber ? String(corp.registrationNumber) : "—",
    };
  }
  return { type: "Pending profile", number: "—" };
}

function kycBadgeClass(status: string): string {
  if (status === "APPROVED") return "bg-success/10 text-success";
  if (status === "REJECTED") return "bg-danger/10 text-danger";
  return "bg-brand-bronze/15 text-brand-bronze";
}

/* ─── Editable profile section (kept mounted while editing) ─── */

interface SectionField {
  key: string;
  label: string;
  value: unknown;
  type?: string;
  readOnly?: boolean;
}

interface ProfileSectionProps {
  id: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  fields: SectionField[];
  saveKey: string;
  missingLabel?: string;
  editingSection: string | null;
  collapsedSections: Record<string, boolean>;
  editDraft: Record<string, string>;
  isProcessing: boolean;
  onToggle: (id: string) => void;
  onStartEdit: (id: string, initial: Record<string, string>) => void;
  onCancelEdit: () => void;
  onSave: (id: string, payload: Record<string, unknown>) => void;
  onDraftChange: (draft: Record<string, string>) => void;
}

function ProfileSection({
  id,
  icon: Icon,
  title,
  fields,
  saveKey,
  missingLabel,
  editingSection,
  collapsedSections,
  editDraft,
  isProcessing,
  onToggle,
  onStartEdit,
  onCancelEdit,
  onSave,
  onDraftChange,
}: ProfileSectionProps) {
  const isEditing = editingSection === id;
  const isCollapsed = collapsedSections[id];
  const editable = fields.filter((f) => !f.readOnly);
  const hasData = fields.some((f) => f.value != null && f.value !== "");

  const initialDraft = () =>
    Object.fromEntries(
      editable.map((f) => {
        const v = f.value;
        if (v == null) return [f.key, ""];
        if (f.type === "date" && typeof v === "string") {
          return [f.key, v.split("T")[0]];
        }
        return [f.key, String(v)];
      }),
    );

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border transition-colors",
        hasData
          ? "border-border bg-card"
          : "border-dashed border-border/70 bg-muted/20",
      )}
    >
      <div className="flex items-center justify-between px-4 py-3">
        <button
          type="button"
          onClick={() => onToggle(id)}
          className="flex flex-1 items-center gap-2.5 text-left"
        >
          <span
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-lg",
              hasData
                ? "bg-brand-bronze/10 text-brand-bronze"
                : "bg-muted text-muted-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            {title}
          </span>
          {!hasData && (
            <Badge variant="outline" className="text-[10px] text-muted-foreground">
              Not filled
            </Badge>
          )}
          <span className="ml-auto text-muted-foreground">
            {isCollapsed ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
          </span>
        </button>
        {!isEditing && (
          <Button
            variant="ghost"
            size="icon"
            className="ml-2 h-7 w-7"
            title="Edit section"
            onClick={() => onStartEdit(id, initialDraft())}
          >
            <Edit3 className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {!isCollapsed && (
        <div className="px-4 pb-4">
          {isEditing ? (
            <>
              <div className="mb-3 grid gap-3 sm:grid-cols-2">
                {editable.map((f) => (
                  <div key={f.key}>
                    <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      {f.label}
                    </label>
                    <Input
                      type={f.type || "text"}
                      value={editDraft[f.key] ?? ""}
                      onChange={(e) =>
                        onDraftChange({ ...editDraft, [f.key]: e.target.value })
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  disabled={isProcessing}
                  onClick={() =>
                    onSave(
                      id,
                      saveKey === "__basic"
                        ? Object.fromEntries(
                            editable.map((f) => [
                              f.key,
                              editDraft[f.key]?.trim() || null,
                            ]),
                          )
                        : {
                            [saveKey]: Object.fromEntries(
                              editable.map((f) => [
                                f.key,
                                f.type === "date"
                                  ? editDraft[f.key] || null
                                  : editDraft[f.key]?.trim() ?? "",
                              ]),
                            ),
                          },
                    )
                  }
                >
                  {isProcessing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  Save Changes
                </Button>
                <Button variant="outline" size="sm" onClick={onCancelEdit}>
                  Cancel
                </Button>
              </div>
            </>
          ) : hasData ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {fields
                .filter((f) => f.value != null && f.value !== "")
                .map((f) => (
                  <div
                    key={f.key}
                    className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2"
                  >
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      {f.label}
                    </p>
                    <p className="truncate text-xs font-medium text-foreground">
                      {display(f.value)}
                    </p>
                  </div>
                ))}
            </div>
          ) : (
            <div className="py-5 text-center">
              <p className="text-xs text-muted-foreground">
                {missingLabel || "Not completed yet."}
              </p>
              <button
                type="button"
                onClick={() => onStartEdit(id, initialDraft())}
                className="mt-2 text-[11px] font-bold uppercase tracking-wider text-brand-bronze hover:underline"
              >
                Fill in on behalf of investor
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─── KYC document card with signed-URL preview + review actions ─── */

function DocCard({
  doc,
  label,
  superseded,
  onStatusChange,
}: {
  doc: AdminKycDocument;
  label: string;
  superseded: boolean;
  onStatusChange: (updated: AdminKycDocument) => void;
}) {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [updating, setUpdating] = useState(false);

  const isImage = (url: string) => /\.(jpe?g|png|gif|webp)(\?|$)/i.test(url);
  const isPdf = (url: string) => /\.pdf(\?|$)/i.test(url);

  const fetchSignedUrl = async (): Promise<string | null> => {
    if (signedUrl) return signedUrl;
    setLoadingUrl(true);
    try {
      const { signedUrl: url } = await adminApi.documentUrl(doc.id);
      setSignedUrl(url);
      return url;
    } catch (err) {
      toast.error("Could not access document", {
        description: err instanceof Error ? err.message : undefined,
      });
      return null;
    } finally {
      setLoadingUrl(false);
    }
  };

  const handlePreview = async () => {
    const url = await fetchSignedUrl();
    if (url) setPreviewing(true);
  };

  const handleDownload = async () => {
    const url = await fetchSignedUrl();
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = `${doc.type}-${doc.id.slice(0, 8)}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleStatus = async (status: "APPROVED" | "REJECTED") => {
    setUpdating(true);
    try {
      const updated = await adminApi.updateDocumentStatus(doc.id, status);
      onStatusChange({ ...doc, ...updated });
      toast.success(`Document marked as ${status.toLowerCase()}.`);
    } catch (err) {
      toast.error("Status update failed", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setUpdating(false);
    }
  };

  const handleEditSave = async (fileBase64: string) => {
    const updated = await adminApi.updateDocumentFile(doc.id, fileBase64, "image/jpeg");
    const nextUrl = updated.signedUrl ?? updated.fileUrl;
    setSignedUrl(nextUrl);
    onStatusChange({ ...doc, ...updated });
    setEditing(false);
    setPreviewing(true);
    toast.success("Document image updated.");
  };

  const canEditImage = !superseded && isImage(signedUrl ?? doc.fileUrl);

  return (
    <>
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-border bg-card",
        superseded && "opacity-55",
      )}
    >
      {previewing && signedUrl && (
        <div className="relative border-b border-border bg-muted/30">
          <Button
            variant="secondary"
            size="icon"
            className="absolute right-2 top-2 z-10 h-7 w-7"
            onClick={() => setPreviewing(false)}
          >
            <XCircle className="h-3.5 w-3.5" />
          </Button>
          {isImage(signedUrl) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={signedUrl} alt={label} className="max-h-72 w-full object-contain" />
          ) : isPdf(signedUrl) ? (
            <iframe src={signedUrl} title={label} className="h-72 w-full border-0" />
          ) : (
            <div className="py-8 text-center text-sm text-muted-foreground">
              Preview not available — use download
            </div>
          )}
        </div>
      )}
      <div className="flex items-center justify-between gap-3 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-bronze/10 text-brand-bronze">
            <FileCheck2 className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">{label}</p>
            <div className="mt-0.5 flex items-center gap-2">
              {superseded && (
                <Badge variant="outline" className="text-[10px] text-muted-foreground">
                  Superseded
                </Badge>
              )}
              <Badge
                className={cn(
                  "text-[10px]",
                  doc.status === "APPROVED"
                    ? "bg-success/10 text-success"
                    : doc.status === "REJECTED"
                      ? "bg-danger/10 text-danger"
                      : "bg-brand-bronze/15 text-brand-bronze",
                )}
              >
                {doc.status}
              </Badge>
              <span className="text-[10px] text-muted-foreground">
                {formatDate(doc.createdAt)}
              </span>
            </div>
            {doc.reviewNote && (
              <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                Note: {doc.reviewNote}
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!superseded && doc.status !== "APPROVED" && (
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8 text-success hover:bg-success hover:text-white"
              title="Approve document"
              disabled={updating}
              onClick={() => void handleStatus("APPROVED")}
            >
              {updating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
            </Button>
          )}
          {!superseded && doc.status !== "REJECTED" && (
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8 text-danger hover:bg-danger hover:text-white"
              title="Reject document"
              disabled={updating}
              onClick={() => void handleStatus("REJECTED")}
            >
              <AlertCircle className="h-3.5 w-3.5" />
            </Button>
          )}
          {canEditImage && (
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              title="Edit / enhance image"
              onClick={async () => {
                setLoadingUrl(true);
                try {
                  const { signedUrl: url } = await adminApi.documentUrl(doc.id);
                  setSignedUrl(url);
                  setEditing(true);
                } catch (err) {
                  toast.error("Could not access document", {
                    description: err instanceof Error ? err.message : undefined,
                  });
                } finally {
                  setLoadingUrl(false);
                }
              }}
            >
              <Wand2 className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            title="Preview"
            disabled={loadingUrl}
            onClick={() => void handlePreview()}
          >
            {loadingUrl ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            title="Download"
            disabled={loadingUrl}
            onClick={() => void handleDownload()}
          >
            {loadingUrl ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
          </Button>
        </div>
      </div>
    </div>

    <Dialog open={editing} onOpenChange={(open) => !open && setEditing(false)}>
      <DialogContent className="flex h-[88vh] max-h-[88vh] w-[min(96vw,64rem)] max-w-none flex-col overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-4 py-3">
          <DialogTitle className="text-base">Edit KYC document image</DialogTitle>
          <DialogDescription className="text-xs">
            {label} — rotate, flip, crop, or adjust brightness, contrast and
            sharpness, then save back to the document record.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1">
          {editing && signedUrl && (
            <KycImageEditor
              imageUrl={signedUrl}
              title={label}
              onSave={handleEditSave}
              onClose={() => setEditing(false)}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}

/* ─── Page ─── */

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUserDetail[] | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<KycFilter>("ALL");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [activityPage, setActivityPage] = useState(1);

  const router = useRouter();
  const [me, setMe] = useState<{ role?: string } | null>(null);
  const [selected, setSelected] = useState<AdminUserDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [userBids, setUserBids] = useState<AdminBid[]>([]);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("profile");

  const [editingSection, setEditingSection] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Record<string, string>>({});
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [csdQuickNumber, setCsdQuickNumber] = useState("");

  const [pendingDelete, setPendingDelete] = useState(false);
  const [pendingHardDelete, setPendingHardDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [newUser, setNewUser] = useState({
    firstName: "",
    lastName: "",
    email: "",
    role: "INVESTOR" as (typeof BACKEND_ROLES)[number],
  });

  const isSuperAdmin = me?.role === "SUPER_ADMIN";
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    adminApi
      .me()
      .then((raw) => setMe({ role: raw.role }))
      .catch(() => setMe(null));
  }, []);

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => setDebouncedSearch(search), 400);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [search]);

  const load = useCallback(() => {
    setError(false);
    adminApi
      .listUsers({
        search: debouncedSearch || undefined,
        status: statusFilter,
        role: roleFilter,
      })
      .then((list) => setUsers(Array.isArray(list) ? list : []))
      .catch(() => {
        setError(true);
        setUsers([]);
      });
    adminApi
      .stats()
      .then(setStats)
      .catch(() => setStats(null));
  }, [debouncedSearch, statusFilter, roleFilter]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, statusFilter, roleFilter, pageSize]);

  const openUser = (user: AdminUserDetail) => {
    setSelected(user);
    setCsdQuickNumber(String(recordValue(user.csdAccount, "csdNumber") ?? ""));
    setDrawerTab("profile");
    setEditingSection(null);
    setEditDraft({});
    setCollapsedSections({});
    setUserBids([]);
    setActivityPage(1);
    setPendingDelete(false);
    setPendingHardDelete(false);

    if (user.isPendingEmailConfirmation) return;

    setDetailLoading(true);
    void Promise.all([
      adminApi.userDetail(user.id).catch(() => null),
      adminApi.bids(user.email).catch(() => []),
    ])
      .then(([detail, bids]) => {
        if (detail) {
          setSelected(detail);
          setCsdQuickNumber(String(recordValue(detail.csdAccount, "csdNumber") ?? ""));
        }
        const detailBids = detail?.bids ?? [];
        const merged = [...(bids ?? [])];
        for (const bid of detailBids) {
          if (!merged.some((b) => b.id === bid.id)) merged.push(bid);
        }
        setUserBids(merged);
      })
      .finally(() => setDetailLoading(false));
  };

  // Unified investor activity feed: auction bids, equity & fixed-income
  // orders, and wallet movements — merged chronologically.
  type ActivityItem = {
    id: string;
    kind: "bid" | "equity" | "fixed" | "wallet";
    title: string;
    detail: string;
    amount: number | null;
    amountSigned?: boolean;
    status: string;
    at: string;
  };

  const activityItems = useMemo<ActivityItem[]>(() => {
    const items: ActivityItem[] = [];
    for (const b of userBids) {
      items.push({
        id: `bid-${b.id}`,
        kind: "bid",
        title:
          b.auction?.instrumentName ||
          b.auction?.securityType?.replace(/_/g, " ") ||
          "Auction bid",
        detail: `${Number(b.rate || 0).toFixed(2)}% yield bid`,
        amount: Number(b.amount || 0),
        status: b.status,
        at: b.createdAt,
      });
    }
    for (const o of selected?.equityOrders ?? []) {
      items.push({
        id: `eq-${o.id}`,
        kind: "equity",
        title: `${o.side === "SELL" || o.side === "sell" ? "Sell" : "Buy"} ${o.equitySecurity?.ticker ?? "equity"}`,
        detail: `${o.quantity ?? 0} shares${o.price ? ` @ GHS ${Number(o.price).toFixed(2)}` : ""}`,
        amount: o.totalAmount ?? null,
        status: o.status,
        at: o.createdAt,
      });
    }
    for (const o of selected?.fixedIncomeOrders ?? []) {
      items.push({
        id: `fi-${o.id}`,
        kind: "fixed",
        title: `${o.side === "SELL" || o.side === "sell" ? "Sell" : "Buy"} ${o.fixedIncomeSecurity?.name ?? "fixed income"}`,
        detail: `Face value GHS ${Number(o.faceValue ?? 0).toLocaleString()}`,
        amount: o.totalAmount ?? null,
        status: o.status,
        at: o.createdAt,
      });
    }
    for (const t of selected?.wallet?.transactions ?? []) {
      const credit = String(t.type).toUpperCase().includes("DEPOSIT") || String(t.type).toUpperCase().includes("CREDIT");
      items.push({
        id: `tx-${t.id}`,
        kind: "wallet",
        title: `${t.type.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}${credit ? "" : ""}`,
        detail: t.description ?? t.reference ?? "",
        amount: Math.abs(Number(t.amount || 0)) * (credit ? 1 : -1),
        amountSigned: true,
        status: t.status,
        at: t.createdAt,
      });
    }
    return items.sort(
      (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
    );
  }, [userBids, selected]);

  const saveSection = async (
    _section: string,
    payload: Record<string, unknown>,
  ) => {
    if (!selected) return;
    setActionLoading("section");
    try {
      const updated = await adminApi.updateUserProfile(selected.id, payload);
      setSelected(updated);
      setEditingSection(null);
      setEditDraft({});
      toast.success("Profile updated.");
      load();
    } catch (err) {
      toast.error("Save failed", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionLoading(null);
    }
  };

  const handleKyc = async (status: "APPROVED" | "REJECTED" | "PENDING") => {
    if (!selected) return;
    setActionLoading(status);
    try {
      const updated = await adminApi.updateUserKyc(selected.id, status);
      if (updated?.id) setSelected(updated);
      else
        setSelected((prev) => (prev ? { ...prev, kycStatus: status } : prev));
      toast.success(`KYC status updated to ${status.toLowerCase()}.`);
      load();
    } catch (err) {
      toast.error("Could not update KYC status", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionLoading(null);
    }
  };

  const handleSpecialInstruments = async () => {
    if (!selected) return;
    const next = selected.canViewSpecialInstruments !== true;
    setActionLoading("special");
    try {
      const updated = await adminApi.updateUserProfile(selected.id, {
        canViewSpecialInstruments: next,
      });
      setSelected((prev) =>
        prev
          ? { ...prev, ...(updated?.id ? updated : {}), canViewSpecialInstruments: next }
          : prev,
      );
      toast.success(
        `Special-instruments access ${next ? "granted" : "revoked"}.`,
      );
    } catch (err) {
      toast.error("Update failed", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionLoading(null);
    }
  };

  const handleApproveCsd = async () => {
    if (!selected) return;
    const trimmed = csdQuickNumber.trim();
    if (!trimmed) {
      toast.error("Enter a CSD Securities Account Number to activate.");
      return;
    }
    setActionLoading("approveCsd");
    try {
      const updated = await adminApi.updateUserProfile(selected.id, {
        csd: {
          csdNumber: trimmed,
          brokerCode:
            String(recordValue(selected.csdAccount, "brokerCode") || "").trim() ||
            "CCL",
          status: "ACTIVE",
        },
      });
      setSelected(updated);
      setCsdQuickNumber(String(recordValue(updated.csdAccount, "csdNumber") ?? trimmed));
      toast.success(
        `CSD account ${trimmed} activated — investor notified by email and in-app.`,
      );
      load();
    } catch (err) {
      toast.error("Could not activate CSD account", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionLoading(null);
    }
  };

  const handleDispatch = async () => {
    if (!selected) return;
    setActionLoading("dispatch");
    try {
      const result = await adminApi.dispatchNotice(selected.id);
      toast.success(
        result?.message ?? `CSD package dispatched to trading@constantcap.com.gh.`,
      );
    } catch (err) {
      toast.error("Failed to dispatch CSD package", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionLoading(null);
    }
  };

  const handleDelete = async () => {
    if (!selected) return;
    if (!pendingDelete) {
      setPendingDelete(true);
      return;
    }
    setActionLoading("delete");
    try {
      await adminApi.deleteUser(selected.id);
      toast.info(`${selected.email} anonymized per AML Act 1044.`);
      setSelected(null);
      load();
    } catch (err) {
      toast.error("Failed to anonymize user", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionLoading(null);
      setPendingDelete(false);
    }
  };

  const handleHardDelete = async () => {
    if (!selected) return;
    if (!pendingHardDelete) {
      setPendingHardDelete(true);
      return;
    }
    setActionLoading("hardDelete");
    try {
      await adminApi.hardDeleteUser(selected.id);
      toast.success(`${selected.email} permanently deleted.`);
      setSelected(null);
      load();
    } catch (err) {
      toast.error("Failed to delete user", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionLoading(null);
      setPendingHardDelete(false);
    }
  };

  const handleRoleChange = async (userId: string, role: (typeof BACKEND_ROLES)[number]) => {
    try {
      await adminApi.updateUserRole(userId, role);
      toast.success(`Role updated to ${role}.`);
      if (selected?.id === userId)
        setSelected((prev) => (prev ? { ...prev, role } : prev));
      load();
    } catch (err) {
      toast.error("Could not update role", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const runDownload = async (key: string, action: () => Promise<void>) => {
    setActionLoading(key);
    try {
      await action();
      toast.success("Download ready");
    } catch (err) {
      toast.error("Download failed", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionLoading(null);
    }
  };

  const exportRegistry = async () => {
    setExporting(true);
    try {
      await adminApi.exportUsers();
      toast.success("Registry exported.");
    } catch (err) {
      toast.error("Export failed", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setExporting(false);
    }
  };

  const provision = async () => {
    setActionLoading("provision");
    try {
      await adminApi.provisionUser(newUser);
      toast.success(`Account provisioned for ${newUser.email}.`);
      setProvisionOpen(false);
      setNewUser({ firstName: "", lastName: "", email: "", role: "INVESTOR" });
      load();
    } catch (err) {
      toast.error("Failed to provision account", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionLoading(null);
    }
  };

  const filtered = useMemo(() => users ?? [], [users]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const start = (currentPage - 1) * pageSize;
  const pageUsers = filtered.slice(start, start + pageSize);

  const counts = useMemo(
    () => ({
      total: stats?.totalUsers ?? filtered.length,
      pending:
        stats?.pendingKyc ??
        filtered.filter(
          (u) => u.kycStatus === "PENDING" || u.kycStatus === "PARTIAL",
        ).length,
      approved:
        stats?.approvedKyc ?? filtered.filter((u) => u.kycStatus === "APPROVED").length,
      rejected: filtered.filter((u) => u.kycStatus === "REJECTED").length,
      csd: filtered.filter((u) => Boolean(u.csdAccount?.csdNumber)).length,
    }),
    [stats, filtered],
  );

  const sectionProps = {
    editingSection,
    collapsedSections,
    editDraft,
    isProcessing: actionLoading === "section",
    onToggle: (id: string) =>
      setCollapsedSections((prev) => ({ ...prev, [id]: !prev[id] })),
    onStartEdit: (id: string, initial: Record<string, string>) => {
      setEditingSection(id);
      setEditDraft(initial);
    },
    onCancelEdit: () => {
      setEditingSection(null);
      setEditDraft({});
    },
    onSave: (id: string, payload: Record<string, unknown>) => void saveSection(id, payload),
    onDraftChange: setEditDraft,
  };

  return (
    <div className="space-y-6 p-3 sm:p-5 lg:p-6 xl:p-8">
      <PageHeader
        title="Investor Governance"
        subtitle="Compliance, CSD account-opening and access management for every investor on the platform."
        actions={
          <div className="flex flex-wrap gap-2 lg:flex-nowrap">
            <Button variant="outline" size="sm" onClick={load}>
              <RotateCcw className="h-3.5 w-3.5" /> Refresh
            </Button>
            <Button variant="outline" size="sm" onClick={() => setProvisionOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" /> Provision Account
            </Button>
            <Button
              variant="premium"
              size="sm"
              onClick={() => void exportRegistry()}
              disabled={exporting || !users?.length}
            >
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              Export Trader Registry
            </Button>
          </div>
        }
      />

      {me?.role && ["ADMIN", "SUPER_ADMIN", "COMPLIANCE", "TRADER"].includes(me.role) && <WalkInVerifications />}

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:gap-4">
        {[
          { label: "Total Investors", value: counts.total, icon: Users },
          { label: "Pending KYC", value: counts.pending, icon: ShieldAlert },
          { label: "KYC Approved", value: counts.approved, icon: ShieldCheck },
          { label: "Rejected", value: counts.rejected, icon: XCircle },
          { label: "CSD Linked", value: counts.csd, icon: WalletCards },
        ].map(({ label, value, icon: Icon }) => (
          <Card key={label}>
            <CardContent className="flex items-center justify-between p-4 xl:p-5">
              <div>
                <p className="text-xs font-medium text-muted-foreground">{label}</p>
                <p className="mt-1 text-xl font-bold text-foreground xl:text-2xl">{value}</p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-bronze/10 text-brand-bronze xl:h-10 xl:w-10">
                <Icon className="h-4 w-4 xl:h-5 xl:w-5" />
              </span>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Registry table */}
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:max-w-sm">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Search by name, email or institution…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={statusFilter}
              onValueChange={(value) => setStatusFilter(value as KycFilter)}
            >
              <SelectTrigger className="h-9 min-w-0 flex-1 sm:w-[150px] sm:flex-none">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                <SelectItem value="PENDING">Pending</SelectItem>
                <SelectItem value="PARTIAL">Partial</SelectItem>
                <SelectItem value="APPROVED">Approved</SelectItem>
                <SelectItem value="REJECTED">Rejected</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={roleFilter}
              onValueChange={(value) => setRoleFilter(value as RoleFilter)}
            >
              <SelectTrigger className="h-9 min-w-0 flex-1 sm:w-[175px] sm:flex-none">
                <SelectValue placeholder="Role" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Roles</SelectItem>
                {BACKEND_ROLES.map((role) => (
                  <SelectItem key={role} value={role}>
                    {BACKEND_ROLE_META[role]?.label ?? role.replace("_", " ")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {error ? (
          <div className="p-4">
            <LoadError message="We couldn't load the investor registry." onRetry={load} />
          </div>
        ) : !users ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-14" />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableHead className="px-4 py-3 xl:px-6">Investor</TableHead>
                  <TableHead className="hidden px-3 py-3 sm:table-cell xl:px-4">Identity</TableHead>
                  <TableHead className="px-3 py-3 xl:px-4">KYC</TableHead>
                  <TableHead className="hidden px-4 py-3 2xl:table-cell">CSD</TableHead>
                  <TableHead className="px-3 py-3 xl:px-4">Role</TableHead>
                  <TableHead className="hidden px-3 py-3 xl:table-cell xl:px-4">Joined</TableHead>
                  <TableHead className="px-4 py-3 text-right whitespace-nowrap xl:px-6">Official PDFs &amp; Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageUsers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-16 text-center text-muted-foreground">
                      No investors match these filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  pageUsers.map((user) => {
                    const idInfo = identityInfo(user);
                    const csdNum = recordValue(user.csdAccount, "csdNumber");
                    return (
                      <TableRow
                        key={user.id}
                        className="cursor-pointer"
                        onClick={() => openUser(user)}
                      >
                        <TableCell className="px-4 py-3.5 xl:px-6">
                          <div className="flex items-center gap-2.5 xl:gap-3">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-navy text-xs font-bold text-white dark:bg-brand-bronze xl:h-9 xl:w-9">
                              {(user.firstName || user.email).slice(0, 2).toUpperCase()}
                            </span>
                            <div className="min-w-0 max-w-[180px] lg:max-w-[210px] xl:max-w-[260px] 2xl:max-w-xs">
                              <p className="truncate font-semibold text-foreground">
                                {fullName(user)}
                              </p>
                              <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                                <Mail className="h-3 w-3 shrink-0" />
                                <span className="truncate">{user.email}</span>
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="hidden px-3 py-3.5 sm:table-cell xl:px-4">
                          <p className="text-xs font-medium text-foreground">{idInfo.type}</p>
                          <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                            {idInfo.number}
                          </p>
                          {csdNum && (
                            <p className="mt-0.5 max-w-[140px] truncate font-mono text-[10px] text-brand-bronze 2xl:hidden" title={String(csdNum)}>
                              CSD: {String(csdNum)}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="px-3 py-3.5 xl:px-4">
                          <div className="flex flex-col items-start gap-1.5">
                            <Badge className={cn("whitespace-nowrap", kycBadgeClass(user.kycStatus))}>
                              {user.isPendingEmailConfirmation
                                ? "Awaiting Email"
                                : user.kycStatus === "PENDING"
                                  ? `PENDING (${
                                      user.kycStep === "ALL_STEPS_COMPLETE" || Number(user.onboardingStep || 0) >= 6
                                        ? "100%"
                                        : `${Math.round((Math.max(0, Math.min(Number(user.onboardingStep || 0), 6)) / 6) * 100)}%`
                                    })`
                                  : user.kycStatus}
                            </Badge>
                            {user.kycStatus === "PENDING" && !user.isPendingEmailConfirmation && (
                              <div className="h-1.5 w-full max-w-[80px] overflow-hidden rounded-full bg-muted">
                                <div 
                                  className={cn("h-full", user.kycStep === "ALL_STEPS_COMPLETE" || Number(user.onboardingStep || 0) >= 6 ? "bg-success/60" : "bg-brand-bronze/60")}
                                  style={{ width: `${user.kycStep === "ALL_STEPS_COMPLETE" ? 100 : (Math.max(0, Math.min(Number(user.onboardingStep || 0), 6)) / 6) * 100}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="hidden px-4 py-3.5 font-mono text-xs 2xl:table-cell">
                          {display(csdNum)}
                        </TableCell>
                        <TableCell className="px-3 py-3.5 xl:px-4" onClick={(e) => e.stopPropagation()}>
                          <Select
                            value={user.role}
                            onValueChange={(value) =>
                              void handleRoleChange(
                                user.id,
                                value as (typeof BACKEND_ROLES)[number],
                              )
                            }
                          >
                            <SelectTrigger className="h-8 w-[124px] text-xs font-medium xl:w-36">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {BACKEND_ROLES.map((role) => (
                                <SelectItem key={role} value={role}>
                                  {BACKEND_ROLE_META[role]?.label ?? role.replace("_", " ")}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell className="hidden px-3 py-3.5 text-xs whitespace-nowrap text-muted-foreground xl:table-cell xl:px-4">
                          {formatDate(user.createdAt)}
                        </TableCell>
                        <TableCell className="px-4 py-3.5 text-right whitespace-nowrap xl:px-6" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1 xl:gap-1.5">
                            {!user.isPendingEmailConfirmation && (
                              <>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-[11px] font-semibold"
                                  title="Download filled 5-page SEC KYC Form (PDF)"
                                  disabled={actionLoading === `kyc-${user.id}`}
                                  onClick={() =>
                                    void runDownload(`kyc-${user.id}`, () =>
                                      adminApi.exportUserKyc(user.id),
                                    )
                                  }
                                >
                                  <Download className="mr-1 h-3 w-3 text-brand-bronze" />
                                  KYC
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-[11px] font-semibold"
                                  title="Download filled CSD Account Opening Form 1 (PDF)"
                                  disabled={actionLoading === `csd-${user.id}`}
                                  onClick={() =>
                                    void runDownload(`csd-${user.id}`, () =>
                                      adminApi.exportUserCsdForm(user.id),
                                    )
                                  }
                                >
                                  <Download className="mr-1 h-3 w-3 text-brand-bronze" />
                                  CSD
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-[11px] font-semibold"
                                  title="Download filled Electronic Communication Indemnity Form (PDF)"
                                  disabled={actionLoading === `indemnity-${user.id}`}
                                  onClick={() =>
                                    void runDownload(`indemnity-${user.id}`, () =>
                                      adminApi.exportUserIndemnityForm(user.id),
                                    )
                                  }
                                >
                                  <Download className="mr-1 h-3 w-3 text-brand-bronze" />
                                  Indemnity
                                </Button>
                              </>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 shrink-0"
                              title="Open full investor compliance drawer"
                              onClick={() => openUser(user)}
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        )}

        {filtered.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4">
            <p className="text-xs text-muted-foreground">
              Showing {start + 1}–{Math.min(start + pageSize, filtered.length)} of{" "}
              {filtered.length}
            </p>
            <div className="flex items-center gap-2">
              <select
                value={pageSize}
                onChange={(event) => setPageSize(Number(event.target.value))}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground"
              >
                {PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size} rows
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                disabled={currentPage === 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="px-1 text-xs text-muted-foreground">
                {currentPage} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                disabled={currentPage === totalPages}
                onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="h-4 w-4 text-brand-bronze" />
        Records retained per AML Act 1044. Downloads are restricted to authorized
        administrators.
      </div>

      {/* ── Investor drawer ── */}
      <Sheet
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <SheetContent className="flex w-full flex-col gap-0 border-l-border bg-background p-0 sm:w-[92vw] lg:w-[720px] xl:w-[820px] 2xl:w-[920px] sm:max-w-none">
          {detailLoading && !selected?.kycDocuments ? (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading investor record…
            </div>
          ) : selected ? (
            <>
              {/* Drawer header */}
              <div className="border-b border-border bg-card px-6 py-5 pr-14">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-bronze/10 text-lg font-bold text-brand-bronze">
                      {(selected.firstName || selected.email).slice(0, 1).toUpperCase()}
                    </span>
                    <div>
                      <SheetTitle className="text-lg">{fullName(selected)}</SheetTitle>
                      <SheetDescription className="mt-0.5 text-xs">
                        ID {selected.id.slice(0, 8).toUpperCase()} · {selected.email}
                      </SheetDescription>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <Badge className={kycBadgeClass(selected.kycStatus)}>
                      {selected.isPendingEmailConfirmation
                        ? "AWAITING EMAIL CONFIRMATION"
                        : selected.kycStatus === "PENDING"
                          ? `KYC PENDING (${
                              selected.kycStep === "ALL_STEPS_COMPLETE" || Number(selected.onboardingStep || 0) >= 6
                                ? "100%"
                                : `${Math.round((Math.max(0, Math.min(Number(selected.onboardingStep || 0), 6)) / 6) * 100)}%`
                            })`
                          : `KYC ${selected.kycStatus}`}
                    </Badge>
                    {selected.kycStatus === "PENDING" && !selected.isPendingEmailConfirmation && (
                      <div className="h-1.5 w-full max-w-[80px] overflow-hidden rounded-full bg-muted">
                        <div 
                          className={cn("h-full", selected.kycStep === "ALL_STEPS_COMPLETE" || Number(selected.onboardingStep || 0) >= 6 ? "bg-success/60" : "bg-brand-bronze/60")}
                          style={{ width: `${selected.kycStep === "ALL_STEPS_COMPLETE" ? 100 : (Math.max(0, Math.min(Number(selected.onboardingStep || 0), 6)) / 6) * 100}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
                {selected.isPendingEmailConfirmation && (
                  <p className="mt-3 rounded-lg bg-brand-bronze/10 px-3 py-2 text-xs text-brand-bronze">
                    This signup hasn't confirmed their email yet — no compliance
                    profile exists until they do.
                  </p>
                )}
                {selected.kycApprovedBy && selected.kycStatus === "APPROVED" && (
                  <p className="mt-3 rounded-lg bg-success/10 px-3 py-2 text-xs text-success border border-success/20 font-medium">
                    Verified by: {selected.kycApprovedBy.firstName || ''} {selected.kycApprovedBy.lastName || ''} ({selected.kycApprovedBy.email})
                  </p>
                )}
              </div>

              {/* KYC actions banner */}
              {!selected.isPendingEmailConfirmation && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-6 py-3">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    {selected.kycStatus === "APPROVED" ? (
                      <ShieldCheck className="h-4 w-4 text-success" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-brand-bronze" />
                    )}
                    <span className="font-semibold text-foreground">
                      Compliance Status
                    </span>
                    <span>· Verification actions apply immediately</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selected.kycStatus !== "APPROVED" && (
                      <Button
                        size="sm"
                        variant="success"
                        disabled={actionLoading !== null}
                        onClick={() => void handleKyc("APPROVED")}
                      >
                        {actionLoading === "APPROVED" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        Approve
                      </Button>
                    )}
                    {selected.kycStatus !== "REJECTED" && (
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={actionLoading !== null}
                        onClick={() => void handleKyc("REJECTED")}
                      >
                        {actionLoading === "REJECTED" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        Reject
                      </Button>
                    )}
                    {selected.kycStatus !== "PENDING" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={actionLoading !== null}
                        onClick={() => void handleKyc("PENDING")}
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Re-open
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={actionLoading !== null}
                      onClick={() => void handleSpecialInstruments()}
                    >
                      {actionLoading === "special" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )}
                      {selected.canViewSpecialInstruments ===
                      true
                        ? "Revoke special instruments"
                        : "Grant special instruments"}
                    </Button>
                  </div>
                </div>
              )}

              {/* Always-visible Official Regulatory PDFs & Dispatch Bar */}
              {!selected.isPendingEmailConfirmation && (
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-brand-bronze/5 px-6 py-2.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-brand-bronze">
                    Official Filled PDFs:
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs font-semibold"
                      disabled={actionLoading === "kyc"}
                      onClick={() =>
                        void runDownload("kyc", () =>
                          adminApi.exportUserKyc(selected.id),
                        )
                      }
                    >
                      {actionLoading === "kyc" ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="mr-1.5 h-3.5 w-3.5 text-brand-bronze" />
                      )}
                      SEC KYC Form (PDF)
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs font-semibold"
                      disabled={actionLoading === "csd"}
                      onClick={() =>
                        void runDownload("csd", () =>
                          adminApi.exportUserCsdForm(selected.id),
                        )
                      }
                    >
                      {actionLoading === "csd" ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="mr-1.5 h-3.5 w-3.5 text-brand-bronze" />
                      )}
                      CSD Form 1 (PDF)
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs font-semibold"
                      disabled={actionLoading === "indemnity"}
                      onClick={() =>
                        void runDownload("indemnity", () =>
                          adminApi.exportUserIndemnityForm(selected.id),
                        )
                      }
                    >
                      {actionLoading === "indemnity" ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="mr-1.5 h-3.5 w-3.5 text-brand-bronze" />
                      )}
                      Indemnity Form (PDF)
                    </Button>
                  </div>
                </div>
              )}

              {/* CSD Depository Registration & Approval bar */}
              {!selected.isPendingEmailConfirmation && (
                <div className="flex flex-col gap-2.5 border-b border-border bg-muted/25 px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2 text-xs">
                    <Landmark className="h-4 w-4 shrink-0 text-brand-bronze" />
                    <span className="font-semibold text-foreground">
                      CSD Depository Registration
                    </span>
                    <Badge
                      className={cn(
                        "text-[10px]",
                        recordValue(selected.csdAccount, "csdNumber") &&
                          String(recordValue(selected.csdAccount, "status") ?? "ACTIVE").toUpperCase() === "ACTIVE"
                          ? "bg-success/10 text-success"
                          : "bg-brand-bronze/15 text-brand-bronze",
                      )}
                    >
                      {recordValue(selected.csdAccount, "csdNumber")
                        ? `${String(recordValue(selected.csdAccount, "status") ?? "ACTIVE")} · ${String(recordValue(selected.csdAccount, "brokerCode") || "CCL")}`
                        : "AWAITING CSD NUMBER"}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      value={csdQuickNumber}
                      onChange={(e) => setCsdQuickNumber(e.target.value)}
                      placeholder="Enter CSD account no. (e.g. 10293847)"
                      className="h-8 w-52 font-mono text-xs"
                    />
                    <Button
                      size="sm"
                      variant="premium"
                      className="h-8 shrink-0"
                      disabled={actionLoading !== null || !csdQuickNumber.trim()}
                      onClick={() => void handleApproveCsd()}
                    >
                      {actionLoading === "approveCsd" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      {recordValue(selected.csdAccount, "csdNumber") &&
                      String(recordValue(selected.csdAccount, "status") ?? "").toUpperCase() === "ACTIVE" &&
                      csdQuickNumber.trim() === String(recordValue(selected.csdAccount, "csdNumber"))
                        ? "Re-notify CSD"
                        : "Approve & Activate CSD"}
                    </Button>
                  </div>
                </div>
              )}

              {/* Drawer tabs */}
              <div className="flex gap-1 border-b border-border bg-card px-6 pt-3">
                {(
                  [
                    ["profile", "Profile"],
                    ["activity", `Activity (${activityItems.length})`],
                    ["documents", `KYC Docs (${selected.kycDocuments?.length ?? 0})`],
                  ] as const
                ).map(([tab, label]) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setDrawerTab(tab)}
                    className={cn(
                      "rounded-t-lg px-4 py-2 text-xs font-bold uppercase tracking-wider transition-colors",
                      drawerTab === tab
                        ? "border-b-2 border-brand-bronze text-brand-bronze"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Drawer body */}
              <div className="flex-1 space-y-4 overflow-y-auto p-6">
                {drawerTab === "profile" && (
                  <>
                    {/* Summary */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      {[
                        {
                          label: "Profile Type",
                          value: selected.corporateProfile
                            ? "Corporate"
                            : selected.individualProfile
                              ? "Individual"
                              : "Pending",
                        },
                        {
                          label: "Subscription",
                          value: `${selected.subscription?.tier ?? "FREE"}${
                            selected.subscription?.status
                              ? ` · ${selected.subscription.status}`
                              : ""
                          }`,
                        },
                        { label: "Joined", value: formatDate(selected.createdAt) },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className="rounded-xl border border-border bg-muted/20 px-3 py-2.5"
                        >
                          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            {item.label}
                          </p>
                          <p className="mt-0.5 truncate text-xs font-bold text-foreground">
                            {item.value}
                          </p>
                        </div>
                      ))}
                    </div>

                    {/* Personal details */}
                    <ProfileSection
                      {...sectionProps}
                      id="basic"
                      icon={UserRound}
                      title="Personal Details"
                      saveKey="__basic"
                      fields={[
                        { key: "firstName", label: "First Name", value: selected.firstName ?? null },
                        { key: "lastName", label: "Last Name", value: selected.lastName ?? null },
                        { key: "phone", label: "Phone", value: selected.phone ?? null },
                        { key: "email", label: "Email", value: selected.email, readOnly: true },
                      ]}
                      missingLabel="Basic user details not set."
                    />

                    {/* Individual KYC */}
                    {(selected.individualProfile ||
                      !selected.corporateProfile) && (
                      <ProfileSection
                        {...sectionProps}
                        id="individual"
                        icon={IdCard}
                        title="Individual KYC"
                        saveKey="individual"
                        fields={[
                          {
                            key: "idDocumentType",
                            label: "ID Doc Type",
                            value:
                              recordValue(selected.individualProfile, "idDocumentType") ??
                              "GHANA_CARD",
                            readOnly: true,
                          },
                          {
                            key: "ghanaCardNumber",
                            label: "Ghana Card No.",
                            value: recordValue(selected.individualProfile, "ghanaCardNumber"),
                          },
                          {
                            key: "passportNumber",
                            label: "Passport No.",
                            value: recordValue(selected.individualProfile, "passportNumber"),
                          },
                          {
                            key: "dateOfBirth",
                            label: "Date of Birth",
                            value: recordValue(selected.individualProfile, "dateOfBirth"),
                            type: "date",
                          },
                          {
                            key: "nationality",
                            label: "Nationality",
                            value: recordValue(selected.individualProfile, "nationality"),
                          },
                          {
                            key: "occupation",
                            label: "Occupation",
                            value: recordValue(selected.individualProfile, "occupation"),
                          },
                          {
                            key: "sourceOfFunds",
                            label: "Source of Funds",
                            value: recordValue(selected.individualProfile, "sourceOfFunds"),
                          },
                          {
                            key: "address",
                            label: "Address",
                            value: recordValue(selected.individualProfile, "address"),
                          },
                          {
                            key: "residentialAddress",
                            label: "Residential Address",
                            value: recordValue(selected.individualProfile, "residentialAddress"),
                          },
                          {
                            key: "mailingAddress",
                            label: "Mailing Address",
                            value: recordValue(selected.individualProfile, "mailingAddress"),
                          },
                          {
                            key: "secondaryPhone",
                            label: "Secondary Phone",
                            value: recordValue(selected.individualProfile, "secondaryPhone"),
                          },
                          {
                            key: "mothersMaidenName",
                            label: "Mother's Maiden Name",
                            value:
                              recordValue(selected.individualProfile, "mothersMaidenName") ??
                              recordValue(selected.kycApplication, "motherMaidenName"),
                          },
                          {
                            key: "placeOfBirth",
                            label: "Place of Birth",
                            value:
                              recordValue(selected.individualProfile, "placeOfBirth") ??
                              recordValue(selected.kycApplication, "placeOfBirth"),
                          },
                          {
                            key: "digitalAddress",
                            label: "GhanaPost Digital GPS",
                            value:
                              recordValue(selected.individualProfile, "digitalAddress") ??
                              recordValue(selected.kycApplication, "digitalAddress"),
                          },
                          {
                            key: "nearestLandmark",
                            label: "Nearest Landmark",
                            value:
                              recordValue(selected.individualProfile, "nearestLandmark") ??
                              recordValue(selected.kycApplication, "nearestLandmark"),
                          },
                        ]}
                        missingLabel="Individual KYC profile not submitted."
                      />
                    )}

                    {/* SEC Suitability, Mandate & Next of Kin */}
                    {selected.kycApplication && (
                      <>
                        <ProfileSection
                          {...sectionProps}
                          id="sec-suitability"
                          icon={Shield}
                          title="SEC Suitability & Account Mandate"
                          saveKey="secSuitability"
                          fields={[
                            {
                              key: "category",
                              label: "Ownership Category",
                              value: recordValue(selected.kycApplication, "category"),
                              readOnly: true,
                            },
                            {
                              key: "signingMandate",
                              label: "Signing Mandate",
                              value: recordValue(selected.kycApplication, "signingMandate"),
                              readOnly: true,
                            },
                            {
                              key: "riskTolerance",
                              label: "Risk Tolerance",
                              value: recordValue(selected.kycApplication, "riskTolerance"),
                              readOnly: true,
                            },
                            {
                              key: "investmentHorizon",
                              label: "Investment Horizon",
                              value: recordValue(selected.kycApplication, "investmentHorizon"),
                              readOnly: true,
                            },
                            {
                              key: "investmentKnowledge",
                              label: "Investment Knowledge",
                              value: recordValue(selected.kycApplication, "investmentKnowledge"),
                              readOnly: true,
                            },
                            {
                              key: "marketLossReaction",
                              label: "10% Year-1 Loss Reaction",
                              value: recordValue(selected.kycApplication, "marketLossReaction"),
                              readOnly: true,
                            },
                            {
                              key: "topUpFrequency",
                              label: "Top-up Frequency",
                              value: recordValue(selected.kycApplication, "topUpFrequency"),
                              readOnly: true,
                            },
                            {
                              key: "modeOfInstructions",
                              label: "Mode of Instructions",
                              value: recordValue(selected.kycApplication, "modeOfInstructions"),
                              readOnly: true,
                            },
                            {
                              key: "modeOfStatementDelivery",
                              label: "Statement Delivery",
                              value: `${recordValue(selected.kycApplication, "modeOfStatementDelivery") ?? "EMAIL"} (${recordValue(selected.kycApplication, "statementFrequency") ?? "MONTHLY"})`,
                              readOnly: true,
                            },
                          ]}
                          missingLabel="SEC suitability profile not submitted."
                        />

                        {Boolean((selected.kycApplication as Record<string, unknown>)?.nextOfKin) && (
                          <ProfileSection
                            {...sectionProps}
                            id="sec-nok"
                            icon={Users}
                            title="SEC Next of Kin Particulars"
                            saveKey="secNok"
                            fields={(() => {
                              const nok = (selected.kycApplication as Record<string, unknown>)
                                ?.nextOfKin as Record<string, unknown> | undefined;
                              return [
                                {
                                  key: "fullName",
                                  label: "Full Name",
                                  value: `${recordValue(nok, "title") ?? ""} ${recordValue(nok, "firstName") ?? ""} ${recordValue(nok, "surname") ?? ""}`.trim(),
                                  readOnly: true,
                                },
                                {
                                  key: "relationship",
                                  label: "Relationship",
                                  value: recordValue(nok, "relationship"),
                                  readOnly: true,
                                },
                                {
                                  key: "contactNumber",
                                  label: "Contact Phone",
                                  value: recordValue(nok, "contactNumber"),
                                  readOnly: true,
                                },
                                {
                                  key: "emailAddress",
                                  label: "Email Address",
                                  value: recordValue(nok, "emailAddress"),
                                  readOnly: true,
                                },
                                {
                                  key: "idNumber",
                                  label: "Identity Document",
                                  value: `${recordValue(nok, "idType") ?? "GHANA_CARD"} · ${recordValue(nok, "idNumber") ?? "—"}`,
                                  readOnly: true,
                                },
                              ];
                            })()}
                            missingLabel="Next of Kin details not submitted."
                          />
                        )}
                      </>
                    )}

                    {/* Corporate KYC */}
                    {(selected.corporateProfile ||
                      selected.investorType === "CORPORATE") && (
                      <ProfileSection
                        {...sectionProps}
                        id="corporate"
                        icon={Building2}
                        title="Corporate KYC"
                        saveKey="corporate"
                        fields={[
                          {
                            key: "companyName",
                            label: "Company Name",
                            value: recordValue(selected.corporateProfile, "companyName"),
                          },
                          {
                            key: "registrationNumber",
                            label: "Reg. Number",
                            value: recordValue(selected.corporateProfile, "registrationNumber"),
                          },
                          {
                            key: "tinNumber",
                            label: "TIN Number",
                            value: recordValue(selected.corporateProfile, "tinNumber"),
                          },
                          {
                            key: "incorporationDate",
                            label: "Incorporation Date",
                            value: recordValue(selected.corporateProfile, "incorporationDate"),
                            type: "date",
                          },
                          {
                            key: "registeredAddress",
                            label: "Registered Address",
                            value: recordValue(selected.corporateProfile, "registeredAddress"),
                          },
                          {
                            key: "authorizedSignatory",
                            label: "Authorized Signatory",
                            value: recordValue(selected.corporateProfile, "authorizedSignatory"),
                          },
                        ]}
                        missingLabel="Corporate KYC profile not submitted."
                      />
                    )}

                    {/* Employment */}
                    <ProfileSection
                      {...sectionProps}
                      id="employment"
                      icon={Briefcase}
                      title="Employment Details"
                      saveKey="employment"
                      fields={[
                        { key: "employerName", label: "Employer", value: recordValue(selected.employmentDetails, "employerName") },
                        { key: "jobTitle", label: "Job Title", value: recordValue(selected.employmentDetails, "jobTitle") },
                        { key: "industry", label: "Industry", value: recordValue(selected.employmentDetails, "industry") },
                        { key: "duration", label: "Duration", value: recordValue(selected.employmentDetails, "duration") },
                      ]}
                      missingLabel="Employment details not submitted."
                    />

                    {/* Tax & compliance */}
                    <ProfileSection
                      {...sectionProps}
                      id="tax"
                      icon={Shield}
                      title="Tax & Compliance"
                      saveKey="tax"
                      fields={[
                        { key: "tinNumber", label: "TIN Number", value: recordValue(selected.taxDetails, "tinNumber") },
                        { key: "taxResidency", label: "Tax Residency", value: recordValue(selected.taxDetails, "taxResidency") },
                        {
                          key: "politicallyExposedPerson",
                          label: "PEP Status",
                          value: recordValue(selected.taxDetails, "politicallyExposedPerson"),
                          readOnly: true,
                        },
                      ]}
                      missingLabel="Tax information not submitted."
                    />

                    {/* Financial */}
                    <ProfileSection
                      {...sectionProps}
                      id="financial"
                      icon={WalletCards}
                      title="Financial Profile"
                      saveKey="financial"
                      fields={[
                        { key: "annualIncome", label: "Annual Income", value: recordValue(selected.financialInfo, "annualIncome") },
                        { key: "netWorth", label: "Net Worth", value: recordValue(selected.financialInfo, "netWorth") },
                        {
                          key: "investmentObjectives",
                          label: "Investment Objectives",
                          value: recordValue(selected.financialInfo, "investmentObjectives"),
                        },
                      ]}
                      missingLabel="Financial information not submitted."
                    />

                    {/* Bank */}
                    <ProfileSection
                      {...sectionProps}
                      id="bank"
                      icon={PiggyBank}
                      title="Bank Account"
                      saveKey="bank"
                      fields={[
                        { key: "bankName", label: "Bank Name", value: recordValue(selected.bankDetails, "bankName") },
                        { key: "branch", label: "Branch", value: recordValue(selected.bankDetails, "branch") },
                        { key: "accountName", label: "Account Name", value: recordValue(selected.bankDetails, "accountName") },
                        { key: "accountNumber", label: "Account No.", value: recordValue(selected.bankDetails, "accountNumber") },
                      ]}
                      missingLabel="Bank details not submitted."
                    />

                    {/* CSD */}
                    <ProfileSection
                      {...sectionProps}
                      id="csd"
                      icon={Landmark}
                      title="CSD Account"
                      saveKey="csd"
                      fields={[
                        { key: "csdNumber", label: "CSD Number", value: recordValue(selected.csdAccount, "csdNumber") },
                        { key: "brokerCode", label: "Broker Code", value: recordValue(selected.csdAccount, "brokerCode") },
                        { key: "status", label: "CSD Status", value: recordValue(selected.csdAccount, "status"), readOnly: true },
                      ]}
                      missingLabel="CSD account not yet assigned."
                    />
                  </>
                )}

                {drawerTab === "activity" && (
                  <div>
                    <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      {[
                        { label: "Total Entries", value: String(activityItems.length) },
                        {
                          label: "Orders",
                          value: String(
                            (selected?.equityOrders?.length ?? 0) +
                              (selected?.fixedIncomeOrders?.length ?? 0),
                          ),
                        },
                        {
                          label: "Wallet Movements",
                          value: `GHS ${(
                            (selected?.wallet?.transactions ?? []).reduce(
                              (s, t) =>
                                s +
                                Math.abs(Number(t.amount || 0)) *
                                  (String(t.type).toUpperCase().includes("DEPOSIT") ||
                                  String(t.type).toUpperCase().includes("CREDIT")
                                    ? 1
                                    : 0),
                              0,
                            ) / 1e3
                          ).toFixed(1)}K`,
                        },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className="rounded-xl border border-border bg-muted/20 px-3 py-2.5"
                        >
                          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            {item.label}
                          </p>
                          <p className="mt-0.5 font-mono text-sm font-bold text-foreground">
                            {item.value}
                          </p>
                        </div>
                      ))}
                    </div>
                    {activityItems.length > 0 ? (
                      <div className="space-y-4">
                        <div className="space-y-2">
                          {activityItems
                            .slice((activityPage - 1) * 10, activityPage * 10)
                            .map((item) => (
                              <div
                                key={item.id}
                                onClick={() => {
                                  setSelected(null);
                                  if (item.kind === "bid") router.push(`/admin/bids?id=${item.id.replace('bid-', '')}`);
                                  else if (item.kind === "wallet") router.push(`/admin/transactions?id=${item.id.replace('tx-', '')}`);
                                  else router.push(`/admin/orders?id=${item.id.replace('eq-', '').replace('fi-', '')}`);
                                }}
                                className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-muted/20 p-4 transition-colors hover:bg-muted/40"
                              >
                                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-bronze/10 text-brand-bronze">
                                  {item.kind === "bid" ? (
                                    <Gavel className="h-4 w-4" />
                                  ) : item.kind === "equity" ? (
                                    <Briefcase className="h-4 w-4" />
                                  ) : item.kind === "fixed" ? (
                                    <Landmark className="h-4 w-4" />
                                  ) : (
                                    <WalletCards className="h-4 w-4" />
                                  )}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-xs font-semibold text-foreground">
                                    {item.title}
                                  </p>
                                  <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                    {formatDate(item.at)}
                                    {item.detail ? ` · ${item.detail}` : ""}
                                  </p>
                                </div>
                                <div className="text-right">
                                  {item.amount != null && (
                                    <p
                                      className={cn(
                                        "font-mono text-sm font-bold",
                                        item.amountSigned && item.amount < 0
                                          ? "text-danger"
                                          : item.amountSigned
                                            ? "text-success"
                                            : "text-foreground",
                                      )}
                                    >
                                      {item.amountSigned && item.amount >= 0 ? "+" : ""}
                                      GHS {Math.abs(item.amount).toLocaleString()}
                                    </p>
                                  )}
                                </div>
                                <Badge
                                  className={cn(
                                    "shrink-0 text-[10px]",
                                    ["ACCEPTED", "COMPLETED", "EXECUTED", "FILLED", "SUCCESS"].includes(
                                      item.status.toUpperCase(),
                                    )
                                      ? "bg-success/10 text-success"
                                      : ["REJECTED", "FAILED", "CANCELLED"].includes(
                                            item.status.toUpperCase(),
                                          )
                                        ? "bg-danger/10 text-danger"
                                        : "bg-brand-bronze/15 text-brand-bronze",
                                  )}
                                >
                                  {item.status}
                                </Badge>
                              </div>
                          ))}
                        </div>
                        {activityItems.length > 10 && (
                          <div className="flex items-center justify-between border-t border-border pt-4">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={activityPage === 1}
                              onClick={() => setActivityPage((p) => p - 1)}
                            >
                              <ChevronLeft className="mr-1 h-4 w-4" /> Previous
                            </Button>
                            <span className="text-xs text-muted-foreground">
                              Page {activityPage} of {Math.ceil(activityItems.length / 10)}
                            </span>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={activityPage >= Math.ceil(activityItems.length / 10)}
                              onClick={() => setActivityPage((p) => p + 1)}
                            >
                              Next <ChevronRight className="ml-1 h-4 w-4" />
                            </Button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-2xl border-2 border-dashed border-border py-12 text-center">
                        <Gavel className="mx-auto mb-2 h-7 w-7 text-muted-foreground/30" />
                        <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                          No activity found for this investor
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {drawerTab === "documents" && (
                  <div className="space-y-3">
                    <div className="rounded-xl border border-brand-bronze/30 bg-brand-bronze/5 p-3.5 space-y-2.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-brand-bronze">
                        Official Regulatory PDFs (Auto-Filled &amp; Signed)
                      </p>
                      <div className="grid grid-cols-1 gap-2">
                        <Button
                          variant="outline"
                          className="w-full justify-start"
                          onClick={() =>
                            void runDownload("kyc", () =>
                              adminApi.exportUserKyc(selected.id),
                            )
                          }
                          disabled={actionLoading === "kyc"}
                        >
                          {actionLoading === "kyc" ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <FileText className="h-4 w-4 text-brand-bronze" />
                          )}
                          1. Download SEC KYC Form (PDF)
                        </Button>
                        <Button
                          variant="outline"
                          className="w-full justify-start"
                          onClick={() =>
                            void runDownload("csd", () =>
                              adminApi.exportUserCsdForm(selected.id),
                            )
                          }
                          disabled={actionLoading === "csd"}
                        >
                          {actionLoading === "csd" ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Download className="h-4 w-4 text-brand-bronze" />
                          )}
                          2. Download CSD Account Form 1 (PDF)
                        </Button>
                        <Button
                          variant="premium"
                          className="w-full justify-start"
                          onClick={() =>
                            void runDownload("indemnity", () =>
                              adminApi.exportUserIndemnityForm(selected.id),
                            )
                          }
                          disabled={actionLoading === "indemnity"}
                        >
                          {actionLoading === "indemnity" ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <ShieldCheck className="h-4 w-4" />
                          )}
                          3. Download Electronic Indemnity Form (PDF)
                        </Button>
                      </div>
                    </div>
                    {(() => {
                      // Uploaded files can also live in the KYC draft (saved
                      // before submission) without a KycDocument row — surface
                      // those so reviewers don't miss them.
                      const draftDocs: { label: string; url: string }[] = [];
                      interface DraftStep4 {
                        identityDocs?: { type?: string; fileUrl?: string }[];
                        passportPhotoUrl?: string;
                      }
                      interface DraftStep5 {
                        signatureUrl?: string;
                      }
                      const draft = selected.kycDraft as
                        | { "4"?: DraftStep4; "5"?: DraftStep5 }
                        | null
                        | undefined;
                      const step4 = draft?.["4"];
                      if (Array.isArray(step4?.identityDocs)) {
                        for (const d of step4.identityDocs) {
                          if (d?.fileUrl) draftDocs.push({ label: d.type || "Identity document", url: d.fileUrl });
                        }
                      }
                      if (step4?.passportPhotoUrl) draftDocs.push({ label: "Passport photo", url: step4.passportPhotoUrl });
                      const step5 = draft?.["5"];
                      if (step5?.signatureUrl) draftDocs.push({ label: "Signature", url: step5.signatureUrl });
                      if ((selected.kycDocuments?.length ?? 0) > 0 || draftDocs.length === 0) return null;
                      return (
                        <div className="rounded-xl border border-dashed border-brand-bronze/40 bg-brand-bronze/5 p-3">
                          <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-brand-bronze">
                            Draft uploads (not yet submitted)
                          </p>
                          <div className="space-y-1.5">
                            {draftDocs.map((d, i) => (
                              <a
                                key={i}
                                href={d.url}
                                target="_blank"
                                rel="noreferrer"
                                className="flex items-center gap-2 text-xs font-medium text-foreground hover:text-brand-bronze"
                              >
                                <FileText className="h-3.5 w-3.5" /> {d.label}
                              </a>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                    {(selected.kycDocuments ?? []).length > 0 ? (
                      organizeDocs(selected.kycDocuments ?? []).map(({ doc, label, superseded }) => (
                        <DocCard
                          key={doc.id}
                          doc={doc}
                          label={label}
                          superseded={superseded}
                          onStatusChange={(updated) =>
                            setSelected((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    kycDocuments: prev.kycDocuments.map((d) =>
                                      d.id === updated.id ? { ...d, ...updated } : d,
                                    ),
                                  }
                                : prev,
                            )
                          }
                        />
                      ))
                    ) : (
                      <div className="rounded-2xl border-2 border-dashed border-border py-12 text-center">
                        <FileText className="mx-auto mb-3 h-8 w-8 text-muted-foreground/30" />
                        <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                          No documents uploaded
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          The investor has not uploaded any KYC documents yet.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Drawer footer actions */}
              <div className="flex items-center gap-2 border-t border-border bg-card p-4">
                <Button
                  variant="outline"
                  className="flex-1"
                  disabled={actionLoading !== null || selected.isPendingEmailConfirmation}
                  title="Emails trading@constantcap.com.gh with the investor's filled CSD Form 1, SEC KYC Form, and Electronic Communication Indemnity Form PDFs attached"
                  onClick={() => void handleDispatch()}
                >
                  {actionLoading === "dispatch" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Dispatch CSD, KYC &amp; Indemnity PDFs
                </Button>
                <Button
                  variant="danger"
                  disabled={actionLoading !== null}
                  className={pendingDelete ? "animate-pulse" : ""}
                  onClick={() => void handleDelete()}
                >
                  {actionLoading === "delete" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                  {pendingDelete ? "Confirm Anonymize" : "Anonymize"}
                </Button>
                {isSuperAdmin && (
                  <Button
                    variant="danger"
                    disabled={actionLoading !== null}
                    className={pendingHardDelete ? "animate-pulse" : ""}
                    onClick={() => void handleHardDelete()}
                  >
                    {actionLoading === "hardDelete" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                    {pendingHardDelete ? "Confirm Permanent Delete" : "Complete Delete"}
                  </Button>
                )}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* ── Provision account modal ── */}
      <Dialog open={provisionOpen} onOpenChange={setProvisionOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Provision Account</DialogTitle>
            <DialogDescription>
              Create a platform account and send a Supabase invite so the user can set
              their password.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  First Name
                </label>
                <Input
                  value={newUser.firstName}
                  onChange={(e) => setNewUser({ ...newUser, firstName: e.target.value })}
                  placeholder="First name"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Last Name
                </label>
                <Input
                  value={newUser.lastName}
                  onChange={(e) => setNewUser({ ...newUser, lastName: e.target.value })}
                  placeholder="Last name"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Work Email
              </label>
              <Input
                type="email"
                value={newUser.email}
                onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                placeholder="email@institution.gh"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Role
              </label>
              <Select
                value={newUser.role}
                onValueChange={(value) =>
                  setNewUser({ ...newUser, role: value as (typeof BACKEND_ROLES)[number] })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BACKEND_ROLES.map((role) => (
                    <SelectItem key={role} value={role}>
                      {BACKEND_ROLE_META[role]?.label ?? role.replace("_", " ")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {BACKEND_ROLE_META[newUser.role] && (
                <p className="text-[11px] text-muted-foreground">
                  {BACKEND_ROLE_META[newUser.role].description}
                </p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setProvisionOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="premium"
              disabled={actionLoading === "provision" || !newUser.email}
              onClick={() => void provision()}
            >
              {actionLoading === "provision" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <UserPlus className="h-4 w-4" />
              )}
              Generate Invitation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
