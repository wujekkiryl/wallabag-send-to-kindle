import * as http from "node:http";
import type { Logger } from "./logger.js";
import type { StatusPayload } from "./status.js";

export interface ServerDeps {
  checkHealth: () => Promise<boolean>;
  getStatus: () => StatusPayload;
  logger: Logger;
}

export function createServer(deps: ServerDeps): http.Server {
  return http.createServer((req, res) => {
    void handleRequest(req, res, deps);
  });
}

async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  deps: ServerDeps,
): Promise<void> {
  const method = req.method ?? "GET";
  const url = req.url ?? "/";

  if (method === "GET" && url === "/health") {
    let ok = false;
    try {
      ok = await deps.checkHealth();
    } catch (err) {
      deps.logger.error("health.check_failed", { error: String(err) });
    }
    res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: ok ? "ok" : "unreachable" }));
    return;
  }

  if (method === "GET" && url === "/status") {
    const payload = deps.getStatus();
    const statusCode = payload.unsent.length > 0 ? 503 : 200;
    res.writeHead(statusCode, { "Content-Type": "application/json" });
    res.end(JSON.stringify(payload));
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "not_found" }));
}
