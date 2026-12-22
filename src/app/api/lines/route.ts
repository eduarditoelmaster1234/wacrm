import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { isUniqueViolation } from "@/lib/contacts/dedupe";
import { encrypt } from "@/lib/whatsapp/encryption";
import {
  listWabaPhoneNumbers,
  registerPhoneNumber,
  subscribeWabaToApp,
  verifyPhoneNumber,
} from "@/lib/whatsapp/meta-api";
import {
  explainMetaError,
  metaErrorPayload,
} from "@/lib/whatsapp/meta-error-explain";
import { phoneNumberBelongsToWaba } from "@/lib/whatsapp/waba-pairing";
import {
  manualConnectSchema,
} from "@/lib/lines/schema";
import {
  lineViewWithStats,
  metaFailureResponse,
  validationErrorResponse,
} from "@/lib/lines/route-helpers";
import { fetchActivityStats } from "@/lib/lines/server";
import {
  LINE_CLIENT_COLUMNS,
  normalizeQuality,
  summarizeLines,
  toLineView,
  type RawLineRow,
} from "@/lib/lines/server-utils";
import { LINE_STATUS_SORT_ORDER } from "@/lib/lines/status";
import type {
  LineDerivedStatus,
  LinesListResponse,
  LinesListQuery,
} from "@/lib/lines/types";

const t = getT("Api");

const VALID_STATUSES = new Set<LineDerivedStatus>([
  "operational",
  "warning",
  "offline",
  "disconnected",
  "pending_review",
]);

function parseQuery(request: Request): LinesListQuery {
  const params = new URL(request.url).searchParams;
  const archived = params.get("archived") === "archived" ? "archived" : "active";
  const q = (params.get("q") ?? "").trim().slice(0, 120);
  const rawStatus = params.get("status");
  const status =
    rawStatus && VALID_STATUSES.has(rawStatus as LineDerivedStatus)
      ? (rawStatus as LineDerivedStatus)
      : "all";
  const rawSort = params.get("sort");
  const sort =
    rawSort === "name" || rawSort === "status" || rawSort === "activity"
      ? rawSort
      : "activity";
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const requestedSize =
    Number.parseInt(params.get("pageSize") ?? "10", 10) || 10;
  const pageSize = Math.min(100, Math.max(1, requestedSize));
  return { archived, q, status, sort, page, pageSize };
}

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole("viewer");

    const { data, error } = await supabase
      .from("whatsapp_config")
      .select(LINE_CLIENT_COLUMNS)
      .eq("account_id", accountId);

    if (error) {
      console.error("[lines] list query failed:", error.message);
      return NextResponse.json(
        { error: t("lines.loadFailed") },
        { status: 500 },
      );
    }

    const rows = (Array.isArray(data) ? data : data ? [data] : []) as unknown as RawLineRow[];
    const stats = await fetchActivityStats(supabase, accountId);
    const summary = summarizeLines(rows, stats);
    const query = parseQuery(request);

    const filtered = rows
      .map((row) => ({ row, view: toLineView(row, stats.get(row.id)) }))
      .filter(({ view }) =>
        query.archived === "archived"
          ? view.isArchived
          : !view.isArchived,
      )
      .filter(({ view }) => query.status === "all" || view.status === query.status)
      .filter(({ row, view }) => {
        if (!query.q) return true;
        const needle = query.q.toLowerCase();
        return [
          view.displayName,
          view.alias,
          view.displayPhoneNumber,
          view.verifiedName,
          view.phoneNumberId,
          view.wabaId,
          view.businessPortfolioId,
          view.businessPortfolioName,
          row.phone_number_id,
        ]
          .filter((value): value is string => typeof value === "string")
          .some((value) => value.toLowerCase().includes(needle));
      });

    const sort = query.sort ?? "activity";
    filtered.sort((a, b) => {
      if (sort === "name") {
        return a.view.displayName.localeCompare(b.view.displayName, undefined, {
          sensitivity: "base",
        });
      }
      if (sort === "status") {
        const order =
          LINE_STATUS_SORT_ORDER[a.view.status] -
          LINE_STATUS_SORT_ORDER[b.view.status];
        return order || a.view.displayName.localeCompare(b.view.displayName);
      }
      const aTime = a.view.lastMessageAt ? Date.parse(a.view.lastMessageAt) : 0;
      const bTime = b.view.lastMessageAt ? Date.parse(b.view.lastMessageAt) : 0;
      return (
        bTime - aTime ||
        Date.parse(b.view.createdAt) - Date.parse(a.view.createdAt)
      );
    });

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const total = filtered.length;
    const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
    const start = (page - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize).map(({ view }) => view);

    const body: LinesListResponse = {
      items,
      summary,
      pagination: { page, pageSize, total, totalPages },
    };
    return NextResponse.json(body);
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole("admin");
    const limit = checkRateLimit(
      `lines-admin:${userId}`,
      RATE_LIMITS.whatsappAdmin,
    );
    if (!limit.success) return rateLimitResponse(limit);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: t("lines.invalidJson") },
        { status: 400 },
      );
    }

    const parsed = manualConnectSchema.safeParse(body);
    if (!parsed.success) return validationErrorResponse(parsed.error);
    const input = parsed.data;

    // One Meta phone number can only belong to one line/account.
    const { data: claimed, error: claimedErr } = await supabaseAdmin()
      .from("whatsapp_config")
      .select("id, account_id, alias, is_archived")
      .eq("phone_number_id", input.phone_number_id)
      .maybeSingle();
    if (claimedErr) {
      console.error("[lines] duplicate check failed:", claimedErr.message);
      return NextResponse.json(
        { error: t("lines.loadFailed") },
        { status: 500 },
      );
    }
    if (claimed) {
      return NextResponse.json(
        {
          error:
            claimed.account_id === accountId
              ? t("lines.numberAlreadyInAccount")
              : t("lines.numberLinkedElsewhere"),
          code: "phone_number_id_exists",
        },
        { status: 409 },
      );
    }

    const metaCtx = {
      phoneNumberId: input.phone_number_id,
      wabaId: input.waba_id,
    };

    let phoneInfo;
    try {
      phoneInfo = await verifyPhoneNumber({
        phoneNumberId: input.phone_number_id,
        accessToken: input.access_token,
      });
    } catch (err) {
      return metaFailureResponse("manual-connect", err, "verify_number", metaCtx);
    }

    if (input.waba_id) {
      let wabaNumbers;
      try {
        wabaNumbers = await listWabaPhoneNumbers({
          wabaId: input.waba_id,
          accessToken: input.access_token,
        });
      } catch (err) {
        return metaFailureResponse(
          "manual-connect",
          err,
          "waba_phone_numbers",
          metaCtx,
        );
      }
      if (!phoneNumberBelongsToWaba(wabaNumbers, input.phone_number_id)) {
        return NextResponse.json(
          {
            error: t("lines.wabaMismatch"),
            field: "waba_id",
            code: "waba_mismatch",
            meta: { step: "waba_phone_numbers", field: "waba_id" },
          },
          { status: 400 },
        );
      }
    }

    let encryptedToken: string;
    let encryptedVerifyToken: string | null;
    try {
      encryptedToken = encrypt(input.access_token);
      encryptedVerifyToken = input.verify_token
        ? encrypt(input.verify_token)
        : null;
    } catch {
      return NextResponse.json(
        { error: t("lines.encryptFailed") },
        { status: 500 },
      );
    }

    let registeredAt: string | null = null;
    let registrationError: string | null = null;
    let registrationMeta: ReturnType<typeof metaErrorPayload> | null = null;
    const registrationSkipped = !input.pin;

    if (input.pin) {
      try {
        await registerPhoneNumber({
          phoneNumberId: input.phone_number_id,
          accessToken: input.access_token,
          pin: input.pin,
        });
        registeredAt = new Date().toISOString();
      } catch (err) {
        const explained = explainMetaError(err, "register", metaCtx);
        registrationError = explained.summary;
        registrationMeta = metaErrorPayload(explained);
        console.error(
          "[lines] phone number /register failed:",
          explained.metaMessage,
          registrationMeta,
        );
      }
    }

    let subscribedAppsAt: string | null = null;
    if (input.waba_id) {
      try {
        await subscribeWabaToApp({
          wabaId: input.waba_id,
          accessToken: input.access_token,
        });
        subscribedAppsAt = new Date().toISOString();
      } catch (err) {
        return metaFailureResponse(
          "manual-connect",
          err,
          "subscribe_waba",
          metaCtx,
        );
      }
    }

    const now = new Date().toISOString();
    const row = {
      account_id: accountId,
      user_id: userId,
      alias: input.alias,
      phone_number_id: input.phone_number_id,
      waba_id: input.waba_id,
      connection_origin: "manual",
      access_token: encryptedToken,
      verify_token: encryptedVerifyToken,
      status: registrationError ? "disconnected" : "connected",
      connected_at: registrationError ? null : now,
      registered_at: registrationError ? null : registeredAt,
      subscribed_apps_at: subscribedAppsAt,
      last_registration_error: registrationError,
      display_phone_number: phoneInfo.display_phone_number ?? null,
      verified_name: phoneInfo.verified_name ?? null,
      quality_rating: normalizeQuality(phoneInfo.quality_rating),
      last_synced_at: now,
      last_sync_error: null,
      updated_at: now,
    };

    const { data: inserted, error: insertErr } = await supabaseAdmin()
      .from("whatsapp_config")
      .insert(row)
      .select(LINE_CLIENT_COLUMNS)
      .single();
    if (insertErr || !inserted) {
      if (isUniqueViolation(insertErr)) {
        return NextResponse.json(
          { error: t("lines.numberAlreadyInAccount"), code: "phone_number_id_exists" },
          { status: 409 },
        );
      }
      console.error("[lines] insert failed:", insertErr?.message ?? insertErr);
      return NextResponse.json(
        { error: t("lines.saveFailed") },
        { status: 500 },
      );
    }

    const line = await lineViewWithStats(
      supabase,
      accountId,
      inserted as unknown as RawLineRow,
    );
    return NextResponse.json({
      success: !registrationError,
      saved: true,
      registered: registeredAt != null,
      registration_skipped: registrationSkipped && !registrationError,
      registration_error: registrationError,
      meta: registrationMeta,
      line,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Re-export for tests that want the pure query parser without booting auth.
export const __testParseQuery = parseQuery;
