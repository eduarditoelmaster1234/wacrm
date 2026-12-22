// Shared, client-safe contracts for the Lines module. Never put raw
// credentials or token fields on these types.

export type LineConnectionOrigin = "manual" | "embedded_signup";

export type LineDerivedStatus =
  | "operational"
  | "warning"
  | "offline"
  | "disconnected"
  | "pending_review";

export type LineLocalStatus = "connected" | "disconnected";

export interface LineView {
  id: string;
  alias: string | null;
  /** Best human label: alias → verified name → phone → Phone Number ID. */
  displayName: string;
  phoneNumberId: string;
  wabaId: string | null;
  businessPortfolioId: string | null;
  businessPortfolioName: string | null;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  origin: LineConnectionOrigin;
  status: LineDerivedStatus;
  localStatus: LineLocalStatus;
  metaStatus: string | null;
  qualityRating: string | null;
  messagingLimit: string | null;
  nameStatus: string | null;
  codeVerificationStatus: string | null;
  registered: boolean;
  registeredAt: string | null;
  subscribedAppsAt: string | null;
  lastRegistrationError: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  isArchived: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string | null;
  conversationCount: number;
  lastMessageAt: string | null;
  hasVerifyToken: boolean;
}

export interface LinesSummary {
  total: number;
  connected: number;
  operational: number;
  withProblems: number;
  pendingReview: number;
  archived: number;
}

export interface LinesListResponse {
  items: LineView[];
  summary: LinesSummary;
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface LinesListQuery {
  archived?: "active" | "archived";
  q?: string;
  status?: LineDerivedStatus | "all";
  sort?: "name" | "status" | "activity";
  page?: number;
  pageSize?: number;
}

export interface LineActivityStat {
  line_id: string;
  conversation_count: number | string;
  last_message_at: string | null;
}

export type WebhookCheckStatus =
  | "ok"
  | "warning"
  | "error"
  | "unverifiable";

export interface WebhookCheck {
  status: WebhookCheckStatus;
  detail?: string | null;
  meta?: Record<string, unknown>;
}

export interface WebhookLineSubscription {
  lineId: string;
  wabaId: string;
  lineName: string;
  status: WebhookCheckStatus;
  subscribed: boolean | null;
  appIdMatch: boolean | null;
  error?: string | null;
}

export interface WebhookDiagnosticsResponse {
  webhookUrl: string;
  overall: "configured" | "attention" | "unverifiable";
  checks: {
    signatureValidation: WebhookCheck;
    endpointAccessibility: WebhookCheck;
    verifyHandshake: WebhookCheck;
    wabaSubscriptions: WebhookCheck & {
      subscribedWabas: number;
      checkedWabas: number;
      lines: WebhookLineSubscription[];
    };
    metaDelivery: WebhookCheck;
  };
}

export interface EmbeddedConfigResponse {
  enabled: boolean;
  appId: string | null;
  configId: string | null;
  graphVersion: string;
  missing: string[];
}

export interface LineSyncResult {
  lineId: string;
  ok: boolean;
  status: LineDerivedStatus | null;
  error?: string | null;
}
