import { afterEach, describe, expect, it, vi } from "vitest";
import {
  exchangeEmbeddedSignupCode,
  getBusinessPortfolioName,
  getPhoneNumberSyncInfo,
  MetaApiError,
} from "./meta-api";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Embedded Signup v4 server exchange", () => {
  it("exchanges the authorization code server-side with client_id/secret/code", async () => {
    const fetchMock = vi.fn<
      (input: string, init?: RequestInit) => Promise<Response>
    >(async () =>
      jsonResponse({ access_token: "EAAB-business-token", token_type: "bearer" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await exchangeEmbeddedSignupCode({
      appId: "123456",
      appSecret: "super-secret",
      code: "AQB-auth-code",
    });

    expect(result.accessToken).toBe("EAAB-business-token");
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v21.0/oauth/access_token");
    expect(url.searchParams.get("client_id")).toBe("123456");
    expect(url.searchParams.get("client_secret")).toBe("super-secret");
    expect(url.searchParams.get("code")).toBe("AQB-auth-code");
    // v4 must not request legacy sessionInfoVersion and the secret must
    // never be in the returned value.
    expect(url.searchParams.has("sessionInfoVersion")).toBe(false);
    expect(JSON.stringify(result)).not.toContain("super-secret");
  });

  it("throws MetaApiError when the exchange is rejected", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { error: { message: "Invalid OAuth client", code: 101 } },
          400,
        ),
      ),
    );
    await expect(
      exchangeEmbeddedSignupCode({
        appId: "1",
        appSecret: "bad",
        code: "code",
      }),
    ).rejects.toBeInstanceOf(MetaApiError);
  });
});

describe("getPhoneNumberSyncInfo", () => {
  it("falls back when beta name_status is rejected, preserving core fields", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { message: "Unsupported get request", code: 100 } },
          400,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          id: "111",
          display_phone_number: "+1 555",
          verified_name: "Acme",
          quality_rating: "GREEN",
          status: "CONNECTED",
          whatsapp_business_manager_messaging_limit: "TIER_2K",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const info = await getPhoneNumberSyncInfo({
      phoneNumberId: "111",
      accessToken: "token",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("name_status");
    expect(String(fetchMock.mock.calls[1]?.[0])).not.toContain("name_status");
    expect(info).toMatchObject({
      id: "111",
      status: "CONNECTED",
      quality_rating: "GREEN",
      whatsapp_business_manager_messaging_limit: "TIER_2K",
    });
  });

  it("does not retry authentication failures", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        { error: { message: "Invalid OAuth access token", code: 190 } },
        401,
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      getPhoneNumberSyncInfo({ phoneNumberId: "111", accessToken: "bad" }),
    ).rejects.toBeInstanceOf(MetaApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("getBusinessPortfolioName", () => {
  it("returns null instead of failing the whole sync", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 403)));
    await expect(
      getBusinessPortfolioName({ businessId: "999", accessToken: "token" }),
    ).resolves.toBeNull();
  });
});
