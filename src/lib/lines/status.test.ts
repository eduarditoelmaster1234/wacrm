import { describe, expect, it } from "vitest";
import {
  deriveLineStatus,
  formatLinePhone,
  lineDisplayName,
} from "./status";
import { summarizeLines, toLineView, type RawLineRow } from "./server-utils";

const baseRow: RawLineRow = {
  id: "line-1",
  account_id: "acct-1",
  phone_number_id: "111",
  waba_id: "222",
  alias: "Ventas",
  status: "connected",
  created_at: "2026-01-01T00:00:00.000Z",
};

describe("deriveLineStatus", () => {
  it("returns disconnected when WACRM has no active credentials", () => {
    expect(deriveLineStatus({ status: "disconnected", metaStatus: "CONNECTED" })).toBe(
      "disconnected",
    );
  });

  it("returns pending_review for Meta pending states/name review", () => {
    expect(
      deriveLineStatus({ status: "connected", nameStatus: "PENDING_REVIEW" }),
    ).toBe("pending_review");
    expect(deriveLineStatus({ status: "connected", metaStatus: "PENDING" })).toBe(
      "pending_review",
    );
  });

  it("returns offline when Meta reports the number disconnected", () => {
    expect(
      deriveLineStatus({ status: "connected", metaStatus: "DISCONNECTED" }),
    ).toBe("offline");
  });

  it("returns warning for quality, name, meta restrictions and sync errors", () => {
    expect(deriveLineStatus({ status: "connected", qualityRating: "RED" })).toBe(
      "warning",
    );
    expect(
      deriveLineStatus({ status: "connected", nameStatus: "DECLINED" }),
    ).toBe("warning");
    expect(
      deriveLineStatus({ status: "connected", metaStatus: "RESTRICTED" }),
    ).toBe("warning");
    expect(
      deriveLineStatus({ status: "connected", lastSyncError: "boom" }),
    ).toBe("warning");
  });

  it("returns operational when connected without alerts", () => {
    expect(
      deriveLineStatus({
        status: "connected",
        metaStatus: "CONNECTED",
        qualityRating: "GREEN",
        nameStatus: "APPROVED",
      }),
    ).toBe("operational");
  });
});

describe("line display helpers", () => {
  it("prefers alias, then verified name, then phone, then phone id", () => {
    expect(
      lineDisplayName({
        alias: "Ventas",
        verifiedName: "Acme",
        displayPhoneNumber: "+1 555",
        phoneNumberId: "111",
      }),
    ).toBe("Ventas");
    expect(
      lineDisplayName({
        verifiedName: "Acme",
        displayPhoneNumber: "+1 555",
        phoneNumberId: "111",
      }),
    ).toBe("Acme");
    expect(
      lineDisplayName({ displayPhoneNumber: "+1 555", phoneNumberId: "111" }),
    ).toBe("+1 555");
    expect(lineDisplayName({ phoneNumberId: "111" })).toBe("111");
  });

  it("keeps already formatted numbers intact", () => {
    expect(formatLinePhone("+1 555-010-1234")).toBe("+1 555-010-1234");
  });
});

describe("line view and summary", () => {
  it("never includes token fields on the client view", () => {
    const view = toLineView({
      ...baseRow,
      access_token: "enc-secret-token",
      verify_token: "enc-verify",
      conversation_count: 3,
    });
    expect(JSON.stringify(view)).not.toContain("enc-secret-token");
    expect(JSON.stringify(view)).not.toContain("enc-verify");
    expect(view.hasVerifyToken).toBe(true);
    expect(view.status).toBe("operational");
  });

  it("summarizes active and archived lines from real counts", () => {
    const summary = summarizeLines(
      [
        baseRow,
        { ...baseRow, id: "line-2", status: "connected", quality_rating: "RED" },
        {
          ...baseRow,
          id: "line-3",
          status: "connected",
          meta_name_status: "PENDING_REVIEW",
        },
        { ...baseRow, id: "line-4", status: "disconnected" },
        { ...baseRow, id: "line-5", is_archived: true },
      ],
      new Map([["line-1", { conversation_count: 4, last_message_at: null }]]),
    );
    expect(summary).toEqual({
      total: 4,
      connected: 3,
      operational: 1,
      withProblems: 2,
      pendingReview: 1,
      archived: 1,
    });
  });
});
