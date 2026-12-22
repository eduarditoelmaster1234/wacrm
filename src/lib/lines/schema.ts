import { z } from "zod";

const META_ID = /^\d+$/;
const PIN = /^\d{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Meta object ids (Phone Number ID / WABA ID / Business ID) are decimal strings. */
export const metaIdSchema = z
  .string({ error: "phone_number_id" })
  .trim()
  .min(1, "required")
  .max(64, "too_long")
  .regex(META_ID, "digits");

export const optionalMetaIdSchema = z
  .union([metaIdSchema, z.literal("")])
  .optional()
  .nullable()
  .transform((value) => (value ? value : null));

export const aliasSchema = z
  .string()
  .trim()
  .max(80, "alias_too_long")
  .optional()
  .nullable()
  .transform((value) => (value ? value : null));

export const pinSchema = z
  .union([z.string().trim().regex(PIN, "pin_digits"), z.literal("")])
  .optional()
  .nullable()
  .transform((value) => (value ? value : null));

export const manualConnectSchema = z.object({
  alias: aliasSchema,
  phone_number_id: metaIdSchema,
  waba_id: optionalMetaIdSchema,
  access_token: z
    .string({ error: "access_token" })
    .trim()
    .min(1, "required")
    .max(4096, "too_long"),
  verify_token: z
    .string()
    .trim()
    .max(4096, "too_long")
    .optional()
    .nullable()
    .transform((value) => (value ? value : null)),
  pin: pinSchema,
});

export type ManualConnectInput = z.infer<typeof manualConnectSchema>;

export const manualReconnectSchema = z.object({
  alias: aliasSchema,
  waba_id: optionalMetaIdSchema,
  access_token: z
    .string({ error: "access_token" })
    .trim()
    .min(1, "required")
    .max(4096, "too_long"),
  verify_token: z
    .string()
    .trim()
    .max(4096, "too_long")
    .optional()
    .nullable()
    .transform((value) => (value ? value : null)),
  pin: pinSchema,
});

export type ManualReconnectInput = z.infer<typeof manualReconnectSchema>;

export const lineAliasPatchSchema = z.object({
  alias: aliasSchema,
});

export const registerLineSchema = z.object({
  pin: z
    .string({ error: "pin_digits" })
    .trim()
    .regex(PIN, "pin_digits"),
});

export const embeddedExchangeSchema = z.object({
  code: z
    .string({ error: "code_required" })
    .trim()
    .min(10, "code_required")
    .max(8192, "too_long"),
  phone_number_id: metaIdSchema,
  waba_id: metaIdSchema,
  business_id: optionalMetaIdSchema,
  pin: pinSchema,
  alias: aliasSchema,
  verify_token: z
    .string()
    .trim()
    .max(4096, "too_long")
    .optional()
    .nullable()
    .transform((value) => (value ? value : null)),
  line_id: z
    .string()
    .trim()
    .regex(UUID, "invalid_line_id")
    .optional()
    .nullable(),
});

export type EmbeddedExchangeInput = z.infer<typeof embeddedExchangeSchema>;

export const lineIdSchema = z.string().trim().regex(UUID, "invalid_line_id");

export function firstIssueField(error: z.ZodError): {
  field: string | null;
  code: string | null;
} {
  const issue = error.issues[0];
  if (!issue) return { field: null, code: null };
  const field = issue.path[0] ? String(issue.path[0]) : null;
  return { field, code: issue.message || null };
}
