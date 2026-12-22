"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  AlertTriangle,
  LayoutGrid,
  Loader2,
  Plus,
  RadioTower,
  RefreshCw,
  Search,
  Table2,
  X,
} from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/dashboard/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { parseMessagingLimit } from "@/lib/whatsapp/phone-health";
import type {
  LineDerivedStatus,
  LineView,
  LinesListResponse,
  LinesSummary,
} from "@/lib/lines/types";
import { LineStatusBadge } from "./line-status-badge";
import { LineActionsMenu } from "./line-actions-menu";
import { ConnectLineDialog, type ConnectSuccessMeta } from "./connect-line-dialog";
import { LineDetailsSheet } from "./line-details-sheet";
import { WebhookCheckPanel } from "./webhook-check-panel";

const STATUS_FILTERS: Array<LineDerivedStatus | "all"> = [
  "all",
  "operational",
  "warning",
  "pending_review",
  "offline",
  "disconnected",
];

const PAGE_SIZE = 10;

const EMPTY_SUMMARY: LinesSummary = {
  total: 0,
  connected: 0,
  operational: 0,
  withProblems: 0,
  pendingReview: 0,
  archived: 0,
};

const QUALITY_DOT: Record<string, string> = {
  GREEN: "bg-status-good",
  YELLOW: "bg-status-warning",
  RED: "bg-status-critical",
  NA: "bg-muted-foreground/60",
};

export function LinesView() {
  const t = useTranslations("Lines");
  const tActions = useTranslations("Lines.actions");
  const format = useFormatter();
  const {
    user,
    accountId,
    loading: authLoading,
    profileLoading,
    canEditSettings,
  } = useAuth();

  const [data, setData] = useState<LinesListResponse | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [archivedTab, setArchivedTab] = useState<"active" | "archived">("active");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [statusFilter, setStatusFilter] = useState<LineDerivedStatus | "all">(
    "all",
  );
  const [sort, setSort] = useState<"activity" | "name" | "status">("activity");
  const [view, setView] = useState<"table" | "cards">("table");
  const [page, setPage] = useState(1);

  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [registerRequestId, setRegisterRequestId] = useState(0);
  const [connectDialog, setConnectDialog] = useState<{
    open: boolean;
    mode: "connect" | "reconnect";
    line: LineView | null;
  }>({ open: false, mode: "connect", line: null });
  const [confirmArchiveLine, setConfirmArchiveLine] = useState<LineView | null>(
    null,
  );
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  const requestIdRef = useRef(0);

  const loadLines = useCallback(async () => {
    if (!accountId) return;
    const requestId = ++requestIdRef.current;
    setFetching(true);
    try {
      const params = new URLSearchParams({
        archived: archivedTab,
        status: statusFilter,
        sort,
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (deferredSearch.trim()) params.set("q", deferredSearch.trim());
      const res = await fetch(`/api/lines?${params.toString()}`, {
        cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      if (requestId !== requestIdRef.current) return;
      if (!res.ok) {
        setError(body.error || t("empty.errorDescription"));
        return;
      }
      setError(null);
      setData(body as LinesListResponse);
      const pagination = (body as LinesListResponse).pagination;
      if (
        pagination &&
        pagination.totalPages > 0 &&
        pagination.page > pagination.totalPages
      ) {
        setPage(pagination.totalPages);
      }
    } catch {
      if (requestId !== requestIdRef.current) return;
      setError(t("empty.errorDescription"));
    } finally {
      if (requestId === requestIdRef.current) {
        setFetching(false);
        setInitialLoading(false);
      }
    }
  }, [
    accountId,
    archivedTab,
    deferredSearch,
    page,
    sort,
    statusFilter,
    t,
  ]);

  useEffect(() => {
    if (authLoading || profileLoading) return;
    if (!user || !accountId) {
      setInitialLoading(false);
      return;
    }
    void loadLines();
  }, [
    accountId,
    authLoading,
    loadLines,
    profileLoading,
    user,
  ]);

  const summary = data?.summary ?? EMPTY_SUMMARY;
  const items = useMemo(() => data?.items ?? [], [data]);
  const pagination = data?.pagination ?? {
    page,
    pageSize: PAGE_SIZE,
    total: 0,
    totalPages: 0,
  };
  const selectedLine = useMemo(
    () => (selectedLineId ? items.find((line) => line.id === selectedLineId) ?? null : null),
    [items, selectedLineId],
  );

  const dateShort = (value: string | null): string => {
    if (!value) return t("activity.noActivity");
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return t("activity.noActivity");
    return format.dateTime(date, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const qualityLabel = (line: LineView): string => {
    const q = (line.qualityRating ?? "").toUpperCase();
    if (q === "GREEN") return t("meta.qualityGreen");
    if (q === "YELLOW") return t("meta.qualityYellow");
    if (q === "RED") return t("meta.qualityRed");
    if (q === "NA") return t("meta.qualityUnknown");
    return t("meta.notAvailable");
  };

  const limitLabel = (line: LineView): string => {
    if (!line.messagingLimit) return t("meta.notAvailable");
    const parsed = parseMessagingLimit(line.messagingLimit);
    if (!parsed) return line.messagingLimit;
    if (parsed.kind === "unlimited") return t("meta.limitUnlimited");
    return t("meta.limitPerDay", {
      count: format.number(parsed.perDay, { notation: "compact" }),
    });
  };

  const nameStatusLabel = (line: LineView): string => {
    const value = (line.nameStatus ?? "").toUpperCase();
    switch (value) {
      case "APPROVED":
        return t("meta.nameApproved");
      case "AVAILABLE_WITHOUT_REVIEW":
        return t("meta.nameAvailableWithoutReview");
      case "PENDING_REVIEW":
        return t("meta.namePending");
      case "DECLINED":
        return t("meta.nameDeclined");
      case "EXPIRED":
        return t("meta.nameExpired");
      case "NONE":
        return t("meta.nameNone");
      default:
        return value || t("meta.notAvailable");
    }
  };

  async function handleSyncAll() {
    setSyncing(true);
    try {
      const res = await fetch("/api/lines/sync", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t("toast.syncFailed"), { duration: 10000 });
      } else if (body.failed > 0) {
        toast.warning(
          t("toast.bulkSyncPartial", {
            ok: body.succeeded ?? 0,
            failed: body.failed ?? 0,
          }),
          { duration: 10000 },
        );
      } else {
        toast.success(
          t("toast.refreshed", { count: body.succeeded ?? 0 }),
        );
      }
      await loadLines();
    } catch {
      toast.error(t("toast.syncFailed"));
    } finally {
      setSyncing(false);
    }
  }

  async function handleRowSync(line: LineView) {
    setRowBusyId(line.id);
    try {
      const res = await fetch(`/api/lines/${line.id}/sync`, {
        method: "POST",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(body.error || t("toast.syncFailed"));
      else toast.success(t("toast.lineSynced"));
      await loadLines();
    } catch {
      toast.error(t("toast.syncFailed"));
    } finally {
      setRowBusyId(null);
    }
  }

  async function handleConfirmArchiveToggle() {
    if (!confirmArchiveLine) return;
    setConfirmBusy(true);
    const action = confirmArchiveLine.isArchived ? "restore" : "archive";
    try {
      const res = await fetch(`/api/lines/${confirmArchiveLine.id}/${action}`, {
        method: "POST",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t("toast.updateFailed"));
        return;
      }
      toast.success(
        action === "archive" ? t("toast.archived") : t("toast.restored"),
      );
      setConfirmArchiveLine(null);
      await loadLines();
    } catch {
      toast.error(t("toast.updateFailed"));
    } finally {
      setConfirmBusy(false);
    }
  }

  function handleConnectSuccess(line: LineView, meta?: ConnectSuccessMeta) {
    if (meta?.registration_error) {
      toast.warning(
        t("toast.savedButRegisterFailed", { error: meta.registration_error }),
        { duration: 12000 },
      );
    } else if (meta?.registration_skipped) {
      toast.warning(t("toast.savedRegistrationPending"), { duration: 10000 });
    } else {
      toast.success(
        connectDialog.mode === "reconnect"
          ? t("toast.reconnectSuccess")
          : t("toast.connectSuccess", { name: line.displayName }),
      );
    }
    void loadLines();
  }

  function clearFilters() {
    setSearch("");
    setStatusFilter("all");
    setPage(1);
  }

  const hasNoLines =
    archivedTab === "active" &&
    summary.total === 0 &&
    !deferredSearch.trim() &&
    statusFilter === "all";
  const hasNoArchived =
    archivedTab === "archived" && summary.archived === 0;
  const hasNoResults = items.length === 0 && !hasNoLines && !hasNoArchived;

  const from =
    pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1;
  const to = Math.min(
    pagination.page * pagination.pageSize,
    pagination.total,
  );

  const renderMetaCell = (line: LineView) => (
    <div className="flex flex-col gap-1">
      <span className="flex items-center gap-1.5 text-xs text-foreground">
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            QUALITY_DOT[(line.qualityRating ?? "").toUpperCase()] ??
              "bg-muted-foreground/60",
          )}
        />
        {qualityLabel(line)}
        <span className="text-muted-foreground">·</span>
        <span className="text-muted-foreground">{limitLabel(line)}</span>
      </span>
      <span className="text-xs text-muted-foreground">
        {nameStatusLabel(line)}
      </span>
    </div>
  );

  const renderActivityCell = (line: LineView) => (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-foreground">
        {t("activity.conversationsCount", {
          count: format.number(line.conversationCount),
        })}
      </span>
      <span className="text-xs text-muted-foreground">
        {dateShort(line.lastMessageAt)}
      </span>
    </div>
  );

  const renderLineButton = (line: LineView) => (
    <button
      type="button"
      onClick={() => setSelectedLineId(line.id)}
      className="group flex min-w-0 flex-col gap-0.5 rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="truncate text-sm font-medium text-foreground group-hover:text-primary">
          {line.displayName}
        </span>
        <Badge variant="outline" className="h-4 px-1.5 text-[10px] font-normal">
          {line.origin === "embedded_signup"
            ? t("origin.embedded_signup")
            : t("origin.manual")}
        </Badge>
        {line.isArchived && (
          <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
            {t("status.archived")}
          </Badge>
        )}
      </span>
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {line.displayPhoneNumber && (
          <span>{line.displayPhoneNumber}</span>
        )}
        <code className="font-mono text-[11px]">{line.phoneNumberId}</code>
      </span>
    </button>
  );

  const renderRowActions = (line: LineView) => (
    <div className="flex justify-end">
      {rowBusyId === line.id ? (
        <Loader2
          className="size-4 animate-spin text-muted-foreground"
          aria-hidden
        />
      ) : (
        <LineActionsMenu
          line={line}
          canManage={canEditSettings}
          onOpen={() => setSelectedLineId(line.id)}
          onSync={() => void handleRowSync(line)}
          onReconnect={() =>
            setConnectDialog({ open: true, mode: "reconnect", line })
          }
          onRegister={() => {
            setSelectedLineId(line.id);
            setRegisterRequestId((value) => value + 1);
          }}
          onArchiveToggle={() => setConfirmArchiveLine(line)}
        />
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex max-w-2xl flex-col gap-1.5">
            <h1 className="font-heading text-3xl font-semibold tracking-tight text-foreground">
              {t("page.title")}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t("page.description")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <GatedButton
              canAct={canEditSettings}
              gateReason={tActions("gateReason")}
              type="button"
              variant="outline"
              onClick={handleSyncAll}
              disabled={syncing || initialLoading}
            >
              {syncing ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <RefreshCw aria-hidden />
              )}
              {syncing ? t("page.refreshingStatus") : t("page.refreshStatus")}
            </GatedButton>
            <GatedButton
              canAct={canEditSettings}
              gateReason={tActions("gateReason")}
              type="button"
              onClick={() =>
                setConnectDialog({ open: true, mode: "connect", line: null })
              }
            >
              <Plus aria-hidden />
              {t("page.connectLine")}
            </GatedButton>
          </div>
        </div>

        <div
          className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground"
          aria-label={t("page.summaryLabel")}
        >
          {initialLoading ? (
            <>
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-32" />
            </>
          ) : (
            <>
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-1.5 rounded-full bg-primary"
                />
                {t("page.summaryConnected", { count: summary.connected })}
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-1.5 rounded-full bg-status-good"
                />
                {t("page.summaryOperational", { count: summary.operational })}
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-1.5 rounded-full bg-status-warning"
                />
                {t("page.summaryProblems", { count: summary.withProblems })}
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-1.5 rounded-full bg-brand-cyan"
                />
                {t("page.summaryPending", { count: summary.pendingReview })}
              </span>
            </>
          )}
        </div>
      </header>

      <section className="surface-panel overflow-hidden rounded-2xl">
        <div className="flex flex-col gap-3 border-b border-border/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs
              value={archivedTab}
              onValueChange={(value) => {
                setArchivedTab(value === "archived" ? "archived" : "active");
                setPage(1);
              }}
            >
              <TabsList aria-label={t("toolbar.tabsLabel")}>
                <TabsTrigger value="active">
                  {t("toolbar.activeTab")}
                  <span className="ml-1 rounded-full bg-card-2 px-1.5 text-[11px] text-muted-foreground">
                    {summary.total}
                  </span>
                </TabsTrigger>
                <TabsTrigger value="archived">
                  {t("toolbar.archivedTab")}
                  <span className="ml-1 rounded-full bg-card-2 px-1.5 text-[11px] text-muted-foreground">
                    {summary.archived}
                  </span>
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <Tabs
              value={view}
              onValueChange={(value) =>
                setView(value === "cards" ? "cards" : "table")
              }
            >
              <TabsList aria-label={t("toolbar.viewLabel")}>
                <TabsTrigger value="table">
                  <Table2 aria-hidden className="size-3.5" />
                  {t("toolbar.viewTable")}
                </TabsTrigger>
                <TabsTrigger value="cards">
                  <LayoutGrid aria-hidden className="size-3.5" />
                  {t("toolbar.viewCards")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative min-w-0 flex-1 sm:min-w-[220px]">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder={t("toolbar.searchPlaceholder")}
                aria-label={t("toolbar.searchLabel")}
                className="pl-9 pr-9"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setPage(1);
                  }}
                  aria-label={t("toolbar.clearSearch")}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              )}
            </div>

            <Select
              value={statusFilter}
              onValueChange={(value) => {
                const next = value as LineDerivedStatus | "all";
                setStatusFilter(next);
                setPage(1);
              }}
            >
              <SelectTrigger
                className="w-full sm:w-44"
                aria-label={t("toolbar.statusFilterLabel")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUS_FILTERS.map((status) => (
                  <SelectItem key={status} value={status}>
                    {status === "all" ? t("toolbar.allStatuses") : t(`status.${status}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={sort}
              onValueChange={(value) => {
                const next =
                  value === "name" || value === "status"
                    ? value
                    : ("activity" as const);
                setSort(next);
                setPage(1);
              }}
            >
              <SelectTrigger
                className="w-full sm:w-44"
                aria-label={t("toolbar.sortLabel")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="activity">{t("toolbar.sortActivity")}</SelectItem>
                <SelectItem value="name">{t("toolbar.sortName")}</SelectItem>
                <SelectItem value="status">{t("toolbar.sortStatus")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {error && !data ? (
          <div className="p-4">
            <Alert variant="destructive">
              <AlertTitle>{t("empty.errorTitle")}</AlertTitle>
              <AlertDescription className="flex flex-col gap-3">
                <span>{error}</span>
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void loadLines()}
                  >
                    <RefreshCw aria-hidden />
                    {t("empty.retry")}
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          </div>
        ) : initialLoading ? (
          <div className="flex flex-col gap-3 p-4" aria-busy="true">
            {Array.from({ length: 5 }).map((_, index) => (
              <div
                key={index}
                className="flex items-center gap-4 rounded-lg border border-border/60 p-3"
              >
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-4 w-32" />
                <Skeleton className="ml-auto h-4 w-16" />
              </div>
            ))}
          </div>
        ) : hasNoLines ? (
          <div className="flex flex-col items-center gap-3 px-4 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-primary-soft text-primary">
              <RadioTower className="size-6" aria-hidden />
            </div>
            <div className="flex max-w-md flex-col gap-1">
              <h2 className="font-heading text-base font-semibold text-foreground">
                {t("empty.title")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t("empty.description")}
              </p>
            </div>
            <GatedButton
              canAct={canEditSettings}
              gateReason={tActions("gateReason")}
              type="button"
              onClick={() =>
                setConnectDialog({ open: true, mode: "connect", line: null })
              }
            >
              <Plus aria-hidden />
              {t("empty.connectCta")}
            </GatedButton>
          </div>
        ) : hasNoArchived ? (
          <div className="flex flex-col items-center gap-2 px-4 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-card-2 text-muted-foreground">
              <RadioTower className="size-6" aria-hidden />
            </div>
            <h2 className="font-heading text-base font-semibold text-foreground">
              {t("empty.archivedTitle")}
            </h2>
            <p className="max-w-md text-sm text-muted-foreground">
              {t("empty.archivedDescription")}
            </p>
          </div>
        ) : hasNoResults ? (
          <div className="flex flex-col items-center gap-3 px-4 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-card-2 text-muted-foreground">
              <Search className="size-6" aria-hidden />
            </div>
            <div className="flex max-w-md flex-col gap-1">
              <h2 className="font-heading text-base font-semibold text-foreground">
                {t("empty.noResultsTitle")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t("empty.noResultsDescription")}
              </p>
            </div>
            <Button type="button" variant="outline" onClick={clearFilters}>
              <X aria-hidden />
              {t("empty.clearFilters")}
            </Button>
          </div>
        ) : view === "table" ? (
          <div className={cn("transition-opacity", fetching && "opacity-70")}>
            <Table className="min-w-[860px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("table.line")}</TableHead>
                  <TableHead>{t("table.status")}</TableHead>
                  <TableHead>{t("table.meta")}</TableHead>
                  <TableHead>{t("table.activity")}</TableHead>
                  <TableHead className="text-right">
                    {t("table.actions")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell className="max-w-[300px] whitespace-normal">
                      {renderLineButton(line)}
                    </TableCell>
                    <TableCell>
                      <LineStatusBadge status={line.status} />
                    </TableCell>
                    <TableCell>{renderMetaCell(line)}</TableCell>
                    <TableCell>{renderActivityCell(line)}</TableCell>
                    <TableCell className="text-right">
                      {renderRowActions(line)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div
            className={cn(
              "grid gap-3 p-4 transition-opacity md:grid-cols-2 xl:grid-cols-3",
              fetching && "opacity-70",
            )}
          >
            {items.map((line) => (
              <article
                key={line.id}
                className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card-2/20 p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  {renderLineButton(line)}
                  {renderRowActions(line)}
                </div>
                <div>
                  <LineStatusBadge status={line.status} />
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <div className="flex flex-col gap-0.5">
                    <dt className="text-muted-foreground">{t("meta.quality")}</dt>
                    <dd className="text-foreground">{qualityLabel(line)}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className="text-muted-foreground">{t("meta.limit")}</dt>
                    <dd className="text-foreground">{limitLabel(line)}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className="text-muted-foreground">
                      {t("meta.nameStatus")}
                    </dt>
                    <dd className="text-foreground">{nameStatusLabel(line)}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className="text-muted-foreground">
                      {t("meta.lastSync")}
                    </dt>
                    <dd className="text-foreground">
                      {line.lastSyncedAt
                        ? dateShort(line.lastSyncedAt)
                        : t("meta.notAvailable")}
                    </dd>
                  </div>
                </dl>
                <Separator />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {t("activity.conversationsCount", {
                      count: format.number(line.conversationCount),
                    })}
                  </span>
                  <span>{dateShort(line.lastMessageAt)}</span>
                </div>
              </article>
            ))}
          </div>
        )}

        {pagination.total > 0 && (
          <div className="flex flex-col gap-2 border-t border-border/70 px-4 py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <span>
              {t("pagination.showing", {
                from,
                to,
                total: pagination.total,
              })}
            </span>
            <div className="flex items-center gap-2">
              <span>
                {t("pagination.page", {
                  page: pagination.page,
                  totalPages: Math.max(1, pagination.totalPages),
                })}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                disabled={pagination.page <= 1}
              >
                {t("pagination.previous")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setPage((value) => Math.min(pagination.totalPages || 1, value + 1))
                }
                disabled={pagination.page >= pagination.totalPages}
              >
                {t("pagination.next")}
              </Button>
            </div>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-border/70 bg-card/60">
        <Accordion>
          <AccordionItem value="info" className="border-0">
            <AccordionTrigger className="px-4 py-3 hover:no-underline">
              <span className="flex flex-col gap-0.5 text-left">
                <span className="font-heading text-sm font-semibold text-foreground">
                  {t("info.title")}
                </span>
                <span className="text-xs font-normal text-muted-foreground">
                  {t("info.description")}
                </span>
              </span>
            </AccordionTrigger>
            <AccordionContent className="px-4 pb-4">
              <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
                {[
                  { title: "howTitle", body: "howBody" },
                  { title: "qualityTitle", body: "qualityBody" },
                  { title: "limitsTitle", body: "limitsBody" },
                  { title: "statusesTitle", body: "statusesBody" },
                  { title: "troubleshootingTitle", body: "troubleshootingBody" },
                ].map((block) => (
                  <div key={block.title} className="flex flex-col gap-1">
                    <h3 className="font-heading text-sm font-semibold text-foreground">
                      {t(`info.${block.title}`)}
                    </h3>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {t(`info.${block.body}`)}
                    </p>
                  </div>
                ))}
              </div>
              <Separator className="my-4" />
              <div className="flex flex-col gap-1">
                <h3 className="font-heading text-sm font-semibold text-foreground">
                  {t("info.webhookTitle")}
                </h3>
                <WebhookCheckPanel canManage={canEditSettings} />
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </section>

      <ConnectLineDialog
        open={connectDialog.open}
        onOpenChange={(open) =>
          setConnectDialog((prev) => ({ ...prev, open }))
        }
        mode={connectDialog.mode}
        line={connectDialog.line}
        onSuccess={handleConnectSuccess}
      />

      <LineDetailsSheet
        open={Boolean(selectedLine)}
        onOpenChange={(open) => {
          if (!open) setSelectedLineId(null);
        }}
        line={selectedLine}
        canManage={canEditSettings}
        registerRequestId={registerRequestId}
        onReconnect={(line) =>
          setConnectDialog({ open: true, mode: "reconnect", line })
        }
        onChanged={loadLines}
      />

      <AlertDialog
        open={Boolean(confirmArchiveLine)}
        onOpenChange={(open) => {
          if (!open) setConfirmArchiveLine(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmArchiveLine?.isArchived
                ? t("archive.restoreConfirmTitle")
                : t("archive.confirmTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmArchiveLine?.isArchived
                ? t("archive.restoreConfirmDescription")
                : t("archive.confirmDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirmBusy}>
              {t("archive.cancelButton")}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={confirmBusy}
              onClick={(event) => {
                event.preventDefault();
                void handleConfirmArchiveToggle();
              }}
            >
              {confirmArchiveLine?.isArchived
                ? t("archive.restoreConfirmButton")
                : t("archive.confirmButton")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {error && data && (
        <Alert variant="destructive" className="fixed right-4 bottom-4 z-40 max-w-sm shadow-lg">
          <AlertTitle className="flex items-center gap-2">
            <AlertTriangle aria-hidden />
            {t("empty.errorTitle")}
          </AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
