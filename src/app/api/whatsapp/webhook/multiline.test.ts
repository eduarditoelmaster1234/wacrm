import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  afterCallbacks: [] as Array<() => Promise<void> | void>,
  messageInserts: [] as Row[],
}));

function makeQuery(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let singleMode: "single" | "maybeSingle" | null = null;
  let orderCol: string | null = null;
  let limitN: number | null = null;
  let patch: Row | null = null;
  let inserted: Row | null = null;

  const rows = () => (h.tables[table] ??= []);
  const run = () => {
    const matched = rows().filter((row) => filters.every((f) => f(row)));
    if (orderCol) {
      matched.sort((a, b) =>
        String(a[orderCol!] ?? "").localeCompare(String(b[orderCol!] ?? "")),
      );
    }
    const limited = limitN === null ? matched : matched.slice(0, limitN);
    if (patch) {
      for (const row of limited) Object.assign(row, patch);
      return { data: limited, error: null };
    }
    if (inserted) {
      const row = { id: `row-${rows().length + 1}`, ...inserted };
      rows().push(row);
      return { data: [row], error: null };
    }
    if (singleMode === "maybeSingle") {
      return { data: limited[0] ?? null, error: null };
    }
    if (singleMode === "single") {
      return { data: limited[0] ?? null, error: null };
    }
    return { data: limited, error: null };
  };

  const query: Record<string, unknown> = {
    select: () => query,
    insert: (row: Row) => {
      inserted = row;
      if (table === "messages") h.messageInserts.push(row);
      return query;
    },
    upsert: (row: Row) => {
      h.messageInserts.push(row);
      return {
        select: async () => ({ data: [{ id: "msg-inbound-1" }], error: null }),
      };
    },
    update: (next: Row) => {
      patch = next;
      return query;
    },
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return query;
    },
    is: (column: string, value: unknown) => {
      filters.push((row) => (row[column] ?? null) === value);
      return query;
    },
    in: (column: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[column]));
      return query;
    },
    order: (column: string) => {
      orderCol = column;
      return query;
    },
    limit: (n: number) => {
      limitN = n;
      return Promise.resolve(run());
    },
    maybeSingle: () => {
      singleMode = "maybeSingle";
      const result = run();
      const data = Array.isArray(result.data) ? (result.data[0] ?? null) : result.data;
      return Promise.resolve({ data, error: null });
    },
    single: () => {
      singleMode = "single";
      const result = run();
      const data = Array.isArray(result.data) ? (result.data[0] ?? null) : result.data;
      return Promise.resolve({ data, error: null });
    },
    then: (resolve: (value: unknown) => unknown) => resolve(run()),
  };
  return query;
}

vi.mock("next/server", () => ({
  after: (cb: () => Promise<void> | void) => {
    h.afterCallbacks.push(cb);
  },
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, ...init }),
  },
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => makeQuery(table),
    rpc: async () => ({ data: null, error: null }),
  }),
}));

vi.mock("@/lib/whatsapp/encryption", () => ({
  decrypt: () => "plain-token",
  encrypt: (value: string) => value,
  isLegacyFormat: () => false,
}));
vi.mock("@/lib/whatsapp/webhook-signature", () => ({
  verifyMetaWebhookSignature: () => ({ secret: "secret", hasOtherApps: false }),
  verifyTokenMatches: () => true,
}));
vi.mock("@/lib/whatsapp/app-binding", () => ({
  isSignedByAccountApp: async () => true,
}));
vi.mock("@/lib/whatsapp/registration-from-inbound", () => ({
  markRegisteredFromInbound: async () => {},
}));
vi.mock("@/lib/contacts/dedupe", () => ({
  findExistingContact: async () => ({
    id: "contact-1",
    account_id: "acct-1",
    name: "Ada",
    phone: "15551230000",
    referral_source: null,
  }),
  isUniqueViolation: () => false,
}));
vi.mock("@/lib/conversations/reopen", () => ({
  reopenClosedConversation: async () => {},
}));
vi.mock("@/lib/conversations/first-inbound", () => ({
  claimFirstInboundMessage: async () => true,
}));
vi.mock("@/lib/contacts/referral-source", () => ({
  captureReferralSource: async () => {},
}));
vi.mock("@/lib/automations/engine", () => ({
  resumeAwaitingReply: async () => false,
  runAutomationsForTrigger: async () => {},
}));
vi.mock("@/lib/flows/engine", () => ({
  dispatchInboundToFlows: async () => ({ consumed: false }),
}));
vi.mock("@/lib/ai/auto-reply", () => ({
  dispatchInboundToAiReply: async () => {},
}));
vi.mock("@/lib/webhooks/deliver", () => ({
  dispatchWebhookEvent: async () => {},
}));
vi.mock("@/lib/whatsapp/broadcast-recipient-webhook", () => ({
  applyBroadcastRecipientStatus: async () => {},
  flagBroadcastReply: async () => {},
}));
vi.mock("@/lib/whatsapp/template-webhook", () => ({
  isTemplateWebhookField: () => false,
  handleTemplateWebhookChange: async () => {},
}));
vi.mock("@/lib/whatsapp/message-status-sync", () => ({
  applyMessageStatus: async () => [],
}));
vi.mock("@/lib/whatsapp/meta-api", () => ({
  getMediaUrl: async () => ({ url: "", mimeType: "", fileSize: 0 }),
  downloadMedia: async () => ({ buffer: Buffer.alloc(0), contentType: "" }),
}));
vi.mock("@/lib/whatsapp/mirror-inbound-media", () => ({
  mirrorInboundMedia: async () => null,
}));
vi.mock("@/lib/payments/receipt-intake", () => ({
  maybeEnqueueReceiptFromWebhook: async () => ({ jobId: null, shouldProcess: false }),
}));
vi.mock("@/lib/payments/receipt-processor", () => ({
  processReceiptJob: async () => {},
}));

import { POST } from "./route";

async function deliver(phoneNumberId: string, wamid: string) {
  const body = JSON.stringify({
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: phoneNumberId },
              contacts: [{ wa_id: "15551230000", profile: { name: "Ada" } }],
              messages: [
                {
                  id: wamid,
                  from: "15551230000",
                  timestamp: "1700000100",
                  type: "text",
                  text: { body: "hola" },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  await POST(
    new Request("http://localhost/api/whatsapp/webhook", {
      method: "POST",
      headers: { "x-hub-signature-256": "sha256=fake" },
      body,
    }),
  );
  for (const cb of h.afterCallbacks.splice(0)) await cb();
}

beforeEach(() => {
  h.afterCallbacks.length = 0;
  h.messageInserts.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  h.tables = {
    whatsapp_config: [
      {
        id: "line-1",
        account_id: "acct-1",
        user_id: "user-1",
        phone_number_id: "pn-1",
        waba_id: "waba-1",
        access_token: "tok-1",
        status: "connected",
        registered_at: "2026-01-01T00:00:00Z",
      },
      {
        id: "line-2",
        account_id: "acct-1",
        user_id: "user-1",
        phone_number_id: "pn-2",
        waba_id: "waba-1",
        access_token: "tok-2",
        status: "connected",
        registered_at: "2026-01-01T00:00:00Z",
      },
    ],
    conversations: [
      {
        id: "conv-line-1",
        account_id: "acct-1",
        user_id: "user-1",
        contact_id: "contact-1",
        line_id: "line-1",
        created_at: "2026-01-01T00:00:00Z",
      },
    ],
    messages: [],
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("multi-line webhook routing", () => {
  it("routes an inbound message to its phone_number_id line and keeps conversations separated", async () => {
    await deliver("pn-2", "wamid.line2.first");

    const conversations = h.tables.conversations;
    expect(conversations).toHaveLength(2);
    const line2Conversation = conversations.find((c) => c.line_id === "line-2");
    expect(line2Conversation).toBeTruthy();
    expect(line2Conversation).toMatchObject({
      account_id: "acct-1",
      contact_id: "contact-1",
      line_id: "line-2",
    });
    // Existing conversation of line 1 was not reused/mixed.
    expect(conversations.find((c) => c.id === "conv-line-1")?.line_id).toBe(
      "line-1",
    );
    expect(h.messageInserts).toHaveLength(1);
    expect(h.messageInserts[0]).toMatchObject({
      line_id: "line-2",
      conversation_id: line2Conversation?.id,
    });
  });

  it("reuses the conversation of the same line on a second inbound and never mixes with the other line", async () => {
    await deliver("pn-2", "wamid.line2.first");
    await deliver("pn-2", "wamid.line2.second");

    const line2Conversations = h.tables.conversations.filter(
      (c) => c.line_id === "line-2",
    );
    expect(line2Conversations).toHaveLength(1);
    expect(h.messageInserts).toHaveLength(2);
    expect(h.messageInserts[1]).toMatchObject({
      line_id: "line-2",
      conversation_id: line2Conversations[0].id,
    });

    await deliver("pn-1", "wamid.line1.first");
    const line1Conversations = h.tables.conversations.filter(
      (c) => c.line_id === "line-1",
    );
    expect(line1Conversations).toHaveLength(1);
    expect(h.messageInserts[2]).toMatchObject({
      line_id: "line-1",
      conversation_id: "conv-line-1",
    });
  });
});
