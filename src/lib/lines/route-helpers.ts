import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { getT } from "@/lib/i18n/translate";
import {
  explainMetaError,
  metaErrorPayload,
  type MetaConnectStep,
  type MetaErrorContext,
} from "@/lib/whatsapp/meta-error-explain";
import { firstIssueField } from "./schema";
import { fetchActivityStats } from "./server";
import { toLineView, type RawLineRow } from "./server-utils";
import type { LineView } from "./types";

const t = getT("Api");

export function validationErrorResponse(error: z.ZodError): NextResponse {
  const { field, code } = firstIssueField(error);
  const map: Record<string, string> = {
    phone_number_id: code === "required" ? "lines.phoneIdRequired" : "lines.phoneIdDigits",
    waba_id: "lines.wabaIdDigits",
    business_id: "lines.wabaIdDigits",
    access_token: "lines.tokenRequired",
    pin: "lines.pinDigits",
    alias: "lines.aliasTooLong",
    code: "lines.invalidEmbeddedPayload",
    line_id: "lines.invalidLineId",
  };
  const key = (field && map[field]) || "lines.invalidInput";
  return NextResponse.json(
    { error: t(key), field, code: code ? `validation_${code}` : "validation_failed" },
    { status: 400 },
  );
}

export function metaFailureResponse(
  prefix: string,
  err: unknown,
  step: MetaConnectStep,
  ctx: MetaErrorContext = {},
): NextResponse {
  const explained = explainMetaError(err, step, ctx);
  console.error(`[lines/${prefix}] Meta ${step} failed:`, explained.metaMessage, {
    code: explained.code,
    subcode: explained.subcode,
    fbtrace_id: explained.fbtraceId,
  });
  return NextResponse.json(
    {
      error: explained.summary,
      code: "meta_error",
      meta: metaErrorPayload(explained),
    },
    { status: explained.httpStatus },
  );
}

export async function lineViewWithStats(
  supabase: SupabaseClient,
  accountId: string,
  row: RawLineRow,
): Promise<LineView> {
  const stats = await fetchActivityStats(supabase, accountId);
  return toLineView(row, stats.get(row.id));
}
