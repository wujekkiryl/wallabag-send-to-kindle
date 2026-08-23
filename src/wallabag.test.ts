import { describe, expect, it, vi } from "vitest";
import { createWallabagClient, findTagId, type WallabagEntry } from "./wallabag.js";
import { createLogger } from "./logger.js";

const silentLogger = createLogger("error", () => {}, () => {});

function tokenResponse(overrides: Partial<{ access_token: string; refresh_token: string; expires_in: number }> = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      access_token: "access-1",
      refresh_token: "refresh-1",
      expires_in: 3600,
      ...overrides,
    }),
    text: async () => "",
  } as Response;
}

function rejectedResponse(status = 400) {
  return {
    ok: false,
    status,
    json: async () => ({}),
    text: async () => "invalid_grant",
  } as Response;
}

function unauthorizedResponse() {
  return { ok: false, status: 401, json: async () => ({}), text: async () => "unauthorized" } as Response;
}

function entriesPage(items: WallabagEntry[], page: number, pages: number) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ page, pages, total: items.length, _embedded: { items } }),
    text: async () => "",
  } as Response;
}

function okJson(body: unknown) {
  return { ok: true, status: 200, json: async () => body, text: async () => "" } as Response;
}

function entry(id: number, tags: { id: number; label: string; slug: string }[] = []): WallabagEntry {
  return { id, title: `Entry ${id}`, url: `https://example.com/${id}`, tags };
}

describe("findTagId", () => {
  it("finds the matching tag id by label", () => {
    const e = entry(1, [{ id: 10, label: "kindle", slug: "kindle" }, { id: 11, label: "other", slug: "other" }]);
    expect(findTagId(e, "kindle")).toBe(10);
    expect(findTagId(e, "missing")).toBeUndefined();
  });
});

describe("createWallabagClient auth", () => {
  it("authenticates lazily on first use", async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(entriesPage([], 1, 1));
    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
    });

    const result = await client.listByTag("kindle");

    expect(result).toEqual([]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    const [authUrl] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(authUrl).toContain("/oauth/v2/token");
  });

  it("refreshes proactively before expiry without hitting a 401", async () => {
    let currentTime = 0;
    const now = () => currentTime;
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(tokenResponse({ expires_in: 100 })) // initial auth
      .mockResolvedValueOnce(entriesPage([], 1, 1)) // first data call
      .mockResolvedValueOnce(tokenResponse({ access_token: "access-2" })) // proactive refresh
      .mockResolvedValueOnce(entriesPage([], 1, 1)); // second data call

    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
      now,
    });

    await client.listByTag("kindle");
    currentTime = 50_000; // within the 60s skew of the 100s expiry
    await client.listByTag("kindle");

    expect(fetchFn).toHaveBeenCalledTimes(4);
    const [, secondCallInit] = fetchFn.mock.calls[3] as [string, RequestInit];
    const headers = secondCallInit.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer access-2");
  });

  it("retries once transparently on a 401 by refreshing, then succeeds", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(tokenResponse()) // initial auth
      .mockResolvedValueOnce(unauthorizedResponse()) // first data call -> 401
      .mockResolvedValueOnce(tokenResponse({ access_token: "access-2" })) // refresh
      .mockResolvedValueOnce(entriesPage([], 1, 1)); // retried data call succeeds

    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
    });

    const result = await client.listByTag("kindle");

    expect(result).toEqual([]);
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it("falls back to full re-authentication when the refresh token is rejected", async () => {
    let currentTime = 0;
    const now = () => currentTime;
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(tokenResponse({ expires_in: 100 })) // initial auth
      .mockResolvedValueOnce(entriesPage([], 1, 1)) // first data call
      .mockResolvedValueOnce(rejectedResponse(400)) // proactive refresh rejected
      .mockResolvedValueOnce(tokenResponse({ access_token: "access-3" })) // full re-auth
      .mockResolvedValueOnce(entriesPage([], 1, 1)); // second data call

    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
      now,
    });

    await client.listByTag("kindle");
    currentTime = 50_000;
    await client.listByTag("kindle");

    expect(fetchFn).toHaveBeenCalledTimes(5);
    const [, lastCallInit] = fetchFn.mock.calls[4] as [string, RequestInit];
    const headers = lastCallInit.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer access-3");
  });

  it("preserves the underlying error message on a network-level failure (not an HTTP error response)", async () => {
    const fetchFn = vi.fn().mockRejectedValue(new TypeError("fetch failed: getaddrinfo ENOTFOUND wb.example.com"));
    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
    });

    await expect(client.ensureToken()).rejects.toThrow(/ENOTFOUND wb\.example\.com/);
  });

  it("surfaces Node fetch's wrapped cause (e.g. a DNS error) alongside the top-level message", async () => {
    const dnsError = new Error("getaddrinfo ENOTFOUND wb.example.com");
    const fetchError = new TypeError("fetch failed", { cause: dnsError });
    const fetchFn = vi.fn().mockRejectedValue(fetchError);
    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
    });

    await expect(client.ensureToken()).rejects.toThrow("fetch failed: getaddrinfo ENOTFOUND wb.example.com");
  });

  it("isReachable returns false when authentication fails", async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(rejectedResponse(401));
    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
    });

    expect(await client.isReachable()).toBe(false);
  });
});

describe("createWallabagClient listByTag pagination", () => {
  it("follows multi-page pagination and flattens results", async () => {
    const page1Items = [entry(1), entry(2)];
    const page2Items = [entry(3)];
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(entriesPage(page1Items, 1, 2))
      .mockResolvedValueOnce(entriesPage(page2Items, 2, 2));

    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
    });

    const result = await client.listByTag("kindle");
    expect(result.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("returns an empty array when a tag has no entries", async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(entriesPage([], 1, 1));
    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
    });

    expect(await client.listByTag("kindle")).toEqual([]);
  });
});

describe("createWallabagClient tagging and epub", () => {
  it("downloadEpub returns the buffer and its size", async () => {
    const payload = new TextEncoder().encode("fake epub bytes");
    const fetchFn = vi.fn().mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce({
      ok: true,
      status: 200,
      arrayBuffer: async () => payload.buffer,
      text: async () => "",
    } as unknown as Response);

    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
    });

    const { buffer, sizeBytes } = await client.downloadEpub(42);
    expect(sizeBytes).toBe(payload.byteLength);
    expect(buffer.toString()).toBe("fake epub bytes");
  });

  it("addTag posts the label and removeTag deletes by tag id", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(okJson({}))
      .mockResolvedValueOnce(okJson({}));

    const client = createWallabagClient({
      baseUrl: "https://wb.example.com",
      clientId: "id",
      clientSecret: "secret",
      username: "user",
      password: "pass",
      logger: silentLogger,
      fetchFn,
    });

    await client.addTag(1, "sent-to-kindle");
    await client.removeTag(1, 99);

    const [addUrl, addInit] = fetchFn.mock.calls[1] as [string, RequestInit];
    expect(addUrl).toContain("/api/entries/1/tags");
    expect(addInit.method).toBe("POST");
    expect(addInit.body).toBe(JSON.stringify({ tags: "sent-to-kindle" }));

    const [removeUrl, removeInit] = fetchFn.mock.calls[2] as [string, RequestInit];
    expect(removeUrl).toContain("/api/entries/1/tags/99");
    expect(removeInit.method).toBe("DELETE");
  });
});
