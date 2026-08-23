import type { Logger } from "./logger.js";

const REFRESH_SKEW_MS = 60_000;

export interface WallabagTag {
  id: number;
  label: string;
  slug: string;
}

export interface WallabagEntry {
  id: number;
  title: string;
  url: string;
  tags: WallabagTag[];
}

interface EntriesListResponse {
  page?: number;
  pages?: number;
  total?: number;
  limit?: number;
  _embedded?: { items?: WallabagEntry[] };
  items?: WallabagEntry[];
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

interface TokenState {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export class WallabagApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body?: string,
  ) {
    super(message);
    this.name = "WallabagApiError";
  }
}

export class RefreshRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefreshRejectedError";
  }
}

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

/** Internal: a non-2xx HTTP response from the token endpoint, as opposed to a network-level failure. */
class TokenHttpError {
  constructor(
    public readonly status: number,
    public readonly text: string,
  ) {}
}

export type FetchFn = typeof fetch;

export interface WallabagClientOptions {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  logger: Logger;
  fetchFn?: FetchFn;
  now?: () => number;
}

export interface WallabagClient {
  ensureToken(): Promise<string>;
  isReachable(): Promise<boolean>;
  listByTag(tag: string, perPage?: number): Promise<WallabagEntry[]>;
  downloadEpub(entryId: number): Promise<{ buffer: Buffer; sizeBytes: number }>;
  addTag(entryId: number, label: string): Promise<void>;
  removeTag(entryId: number, tagId: number): Promise<void>;
  findTagId(entry: WallabagEntry, label: string): number | undefined;
}

export function findTagId(entry: WallabagEntry, label: string): number | undefined {
  return entry.tags.find((t) => t.label === label)?.id;
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

function baseUrlJoin(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

export function createWallabagClient(opts: WallabagClientOptions): WallabagClient {
  const fetchFn: FetchFn = opts.fetchFn ?? fetch;
  const now: () => number = opts.now ?? Date.now;
  const logger = opts.logger;

  let token: TokenState | null = null;

  async function requestToken(body: URLSearchParams): Promise<TokenState> {
    const res = await fetchFn(baseUrlJoin(opts.baseUrl, "/oauth/v2/token"), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    if (!res.ok) {
      const text = await safeText(res);
      throw new TokenHttpError(res.status, text);
    }
    const data = (await res.json()) as TokenResponse;
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: now() + data.expires_in * 1000,
    };
  }

  function describeTokenFailure(err: unknown): string {
    if (err instanceof TokenHttpError) return `${err.status} ${err.text}`;
    if (err instanceof Error) {
      const cause = (err as Error & { cause?: unknown }).cause;
      return cause instanceof Error ? `${err.message}: ${cause.message}` : err.message;
    }
    return String(err);
  }

  async function authenticate(): Promise<TokenState> {
    try {
      const state = await requestToken(
        new URLSearchParams({
          grant_type: "password",
          client_id: opts.clientId,
          client_secret: opts.clientSecret,
          username: opts.username,
          password: opts.password,
        }),
      );
      logger.info("wallabag.authenticated");
      return state;
    } catch (err) {
      throw new AuthError(`Wallabag authentication failed: ${describeTokenFailure(err)}`);
    }
  }

  async function refresh(refreshToken: string): Promise<TokenState> {
    try {
      const state = await requestToken(
        new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          client_id: opts.clientId,
          client_secret: opts.clientSecret,
        }),
      );
      logger.info("wallabag.token_refreshed");
      return state;
    } catch (err) {
      throw new RefreshRejectedError(`Wallabag token refresh rejected: ${describeTokenFailure(err)}`);
    }
  }

  async function ensureTokenState(): Promise<TokenState> {
    if (token === null) {
      token = await authenticate();
      return token;
    }
    if (now() >= token.expiresAt - REFRESH_SKEW_MS) {
      try {
        token = await refresh(token.refreshToken);
      } catch (err) {
        if (err instanceof RefreshRejectedError) {
          logger.warn("wallabag.refresh_rejected_reauthenticating");
          token = await authenticate();
        } else {
          throw err;
        }
      }
    }
    return token;
  }

  async function ensureToken(): Promise<string> {
    const state = await ensureTokenState();
    return state.accessToken;
  }

  async function isReachable(): Promise<boolean> {
    try {
      await ensureTokenState();
      return true;
    } catch {
      return false;
    }
  }

  async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const doFetch = (accessToken: string) =>
      fetchFn(baseUrlJoin(opts.baseUrl, path), {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          Authorization: `Bearer ${accessToken}`,
        },
      });

    let state = await ensureTokenState();
    let res = await doFetch(state.accessToken);

    if (res.status === 401) {
      logger.warn("wallabag.unauthorized_retrying_once", { path });
      try {
        state = await refresh(state.refreshToken);
      } catch {
        state = await authenticate();
      }
      token = state;
      res = await doFetch(state.accessToken);
    }

    return res;
  }

  async function listByTag(tag: string, perPage = 30): Promise<WallabagEntry[]> {
    const entries: WallabagEntry[] = [];
    let page = 1;
    let pages = 1;

    do {
      const res = await authedFetch(
        `/api/entries.json?tags=${encodeURIComponent(tag)}&page=${page}&perPage=${perPage}`,
      );

      if (res.status === 404 && page === 1) {
        logger.warn("wallabag.list_404_treated_as_empty", { tag });
        return [];
      }
      if (!res.ok) {
        throw new WallabagApiError(
          `Failed to list entries for tag "${tag}"`,
          res.status,
          await safeText(res),
        );
      }

      const data = (await res.json()) as EntriesListResponse;
      const items = data._embedded?.items ?? data.items ?? [];
      entries.push(...items);
      pages = data.pages ?? 1;
      page += 1;
    } while (page <= pages);

    return entries;
  }

  async function downloadEpub(entryId: number): Promise<{ buffer: Buffer; sizeBytes: number }> {
    const res = await authedFetch(`/api/entries/${entryId}/export.epub`);
    if (!res.ok) {
      throw new WallabagApiError(
        `Failed to download epub for entry ${entryId}`,
        res.status,
        await safeText(res),
      );
    }
    const arrayBuffer = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    return { buffer, sizeBytes: buffer.byteLength };
  }

  async function addTag(entryId: number, label: string): Promise<void> {
    const res = await authedFetch(`/api/entries/${entryId}/tags`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tags: label }),
    });
    if (!res.ok) {
      throw new WallabagApiError(
        `Failed to add tag "${label}" to entry ${entryId}`,
        res.status,
        await safeText(res),
      );
    }
  }

  async function removeTag(entryId: number, tagId: number): Promise<void> {
    const res = await authedFetch(`/api/entries/${entryId}/tags/${tagId}`, { method: "DELETE" });
    if (!res.ok) {
      throw new WallabagApiError(
        `Failed to remove tag ${tagId} from entry ${entryId}`,
        res.status,
        await safeText(res),
      );
    }
  }

  return {
    ensureToken,
    isReachable,
    listByTag,
    downloadEpub,
    addTag,
    removeTag,
    findTagId,
  };
}
