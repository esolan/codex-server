import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import next from "next";
import { WebSocketServer } from "ws";

import { AGENT_SOCKET_PATH } from "./lib/codex/agent-protocol";
import {
  APP_AUTH_COOKIE_NAME,
  getConfiguredAppAccessToken,
  isAgentSocketAuthorized,
  isAppAccessProtectionEnabled,
  verifyAppAccessToken,
} from "./lib/codex/auth";
import { getCodexClient } from "./lib/codex/client";
import { CodexApiError } from "./lib/codex/errors";
import { getCodexService } from "./lib/codex/service";
import { SESSION_COOKIE_NAME } from "./lib/codex/session";

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const hostname = process.env.HOST ?? "0.0.0.0";
const dev = process.argv.includes("--dev");
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 12;
const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 8;
const SSE_KEEP_ALIVE_MS = 15_000;

type JsonRecord = Record<string, unknown>;

function parseCookies(request: IncomingMessage): Record<string, string> {
  const header = request.headers.cookie ?? "";

  return header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .reduce<Record<string, string>>((cookies, part) => {
      const separatorIndex = part.indexOf("=");
      if (separatorIndex === -1) {
        return cookies;
      }

      const name = part.slice(0, separatorIndex).trim();
      const value = part.slice(separatorIndex + 1).trim();
      cookies[name] = decodeURIComponent(value);
      return cookies;
    }, {});
}

function buildCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];

  if (secure) {
    parts.push("Secure");
  }

  return parts.join("; ");
}

function shouldUseSecureCookies(request: IncomingMessage): boolean {
  if (process.env.NODE_ENV !== "production") {
    return false;
  }

  const host = (request.headers.host ?? "").split(":")[0]?.toLowerCase() ?? "";
  return host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]";
}

function appendSetCookie(response: ServerResponse, cookie: string): void {
  const existing = response.getHeader("Set-Cookie");

  if (!existing) {
    response.setHeader("Set-Cookie", cookie);
    return;
  }

  const next = Array.isArray(existing) ? [...existing, cookie] : [String(existing), cookie];
  response.setHeader("Set-Cookie", next);
}

function isAppRequestAuthorized(request: IncomingMessage): boolean {
  const configuredToken = getConfiguredAppAccessToken();

  if (!configuredToken) {
    return true;
  }

  return parseCookies(request)[APP_AUTH_COOKIE_NAME] === "1";
}

function getOrCreateSession(request: IncomingMessage): {
  sessionId: string;
  isNewSession: boolean;
} {
  const cookies = parseCookies(request);
  const existing = cookies[SESSION_COOKIE_NAME] ?? null;

  return {
    sessionId: existing ?? randomUUID(),
    isNewSession: existing === null,
  };
}

function writeJson(
  response: ServerResponse,
  status: number,
  body: JsonRecord,
): void {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body));
}

function writeApiError(response: ServerResponse, error: unknown, fallbackMessage: string): void {
  const message = error instanceof Error ? error.message : fallbackMessage;
  const status = error instanceof CodexApiError ? error.status : 500;
  writeJson(response, status, { ok: false, error: message });
}

async function readJsonBody<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  const raw = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(raw) as T;
}

function sendSseComment(response: ServerResponse, comment: string): void {
  response.write(`: ${comment}\n\n`);
}

function sendSseData(response: ServerResponse, id: string, payload: unknown): void {
  response.write(`id: ${id}\ndata: ${JSON.stringify(payload)}\n\n`);
}

async function handleCustomApiRequest(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<boolean> {
  const requestUrl = new URL(
    request.url ?? "/",
    `http://${request.headers.host ?? "localhost"}`,
  );
  const pathname = requestUrl.pathname;
  const method = request.method ?? "GET";
  const secureCookies = shouldUseSecureCookies(request);

  if (pathname === "/api/auth/status" && method === "GET") {
    writeJson(response, 200, {
      ok: true,
      authenticated: isAppRequestAuthorized(request),
      protectionEnabled: isAppAccessProtectionEnabled(),
    });
    return true;
  }

  if (pathname === "/api/auth/unlock" && method === "POST") {
    const configuredToken = getConfiguredAppAccessToken();

    if (!configuredToken) {
      writeJson(response, 200, {
        ok: true,
        authenticated: true,
        protectionEnabled: false,
      });
      return true;
    }

    let body: { token?: string };

    try {
      body = await readJsonBody<{ token?: string }>(request);
    } catch {
      writeJson(response, 400, {
        ok: false,
        error: "Request body must be valid JSON.",
      });
      return true;
    }

    if (typeof body.token !== "string") {
      writeJson(response, 400, {
        ok: false,
        error: "The `token` field must be a string.",
      });
      return true;
    }

    if (!verifyAppAccessToken(body.token)) {
      writeJson(response, 401, {
        ok: false,
        error: "Invalid access token.",
      });
      return true;
    }

    appendSetCookie(
      response,
      buildCookie(APP_AUTH_COOKIE_NAME, "1", COOKIE_MAX_AGE_SECONDS, secureCookies),
    );
    writeJson(response, 200, {
      ok: true,
      authenticated: true,
      protectionEnabled: true,
    });
    return true;
  }

  if (!pathname.startsWith("/api/codex")) {
    return false;
  }

  if (!isAppRequestAuthorized(request)) {
    writeJson(response, 401, { ok: false, error: "Authentication required." });
    return true;
  }

  const { sessionId, isNewSession } = getOrCreateSession(request);
  if (isNewSession) {
    appendSetCookie(
      response,
      buildCookie(
        SESSION_COOKIE_NAME,
        sessionId,
        SESSION_COOKIE_MAX_AGE_SECONDS,
        secureCookies,
      ),
    );
  }

  try {
    if (pathname === "/api/codex/threads" && method === "GET") {
      const result = await getCodexService().listThreads(sessionId);
      writeJson(response, 200, {
        ok: true,
        ...result,
      });
      return true;
    }

    if (pathname === "/api/codex/rate-limits" && method === "GET") {
      const rateLimits = await getCodexClient().getRateLimits();
      writeJson(response, 200, {
        ok: true,
        rateLimits,
      });
      return true;
    }

    if (pathname === "/api/codex/status" && method === "GET") {
      writeJson(response, 200, {
        ok: true,
        agent: getCodexClient().getConnectionSnapshot(),
      });
      return true;
    }

    const threadMatch = pathname.match(/^\/api\/codex\/thread\/([^/]+)$/);
    if (threadMatch && method === "GET") {
      const threadId = decodeURIComponent(threadMatch[1] ?? "");
      const detail = await getCodexService().getThread(sessionId, threadId);
      writeJson(response, 200, {
        ok: true,
        ...detail,
      });
      return true;
    }

    const messageMatch = pathname.match(/^\/api\/codex\/thread\/([^/]+)\/message$/);
    if (messageMatch && method === "POST") {
      const threadId = decodeURIComponent(messageMatch[1] ?? "");
      let body: { input?: string };

      try {
        body = await readJsonBody<{ input?: string }>(request);
      } catch {
        writeJson(response, 400, {
          ok: false,
          error: "Request body must be valid JSON.",
        });
        return true;
      }

      if (typeof body.input !== "string") {
        writeJson(response, 400, {
          ok: false,
          error: "The `input` field must be a string.",
        });
        return true;
      }

      const result = await getCodexService().sendMessage(sessionId, threadId, body.input);
      writeJson(response, 200, {
        ok: true,
        threadId: result.threadId,
        turnId: result.turn.id,
        turn: result.turn,
      });
      return true;
    }

    const stopMatch = pathname.match(/^\/api\/codex\/thread\/([^/]+)\/stop$/);
    if (stopMatch && method === "POST") {
      const threadId = decodeURIComponent(stopMatch[1] ?? "");
      let body: { turnId?: string };

      try {
        body = await readJsonBody<{ turnId?: string }>(request);
      } catch {
        writeJson(response, 400, {
          ok: false,
          error: "Request body must be valid JSON.",
        });
        return true;
      }

      if (typeof body.turnId !== "string" || body.turnId.trim().length === 0) {
        writeJson(response, 400, {
          ok: false,
          error: "The `turnId` field must be a non-empty string.",
        });
        return true;
      }

      await getCodexService().interruptTurn(sessionId, threadId, body.turnId);
      writeJson(response, 200, {
        ok: true,
        threadId,
        turnId: body.turnId,
      });
      return true;
    }

    const actionMatch = pathname.match(/^\/api\/codex\/thread\/([^/]+)\/action$/);
    if (actionMatch && method === "POST") {
      const threadId = decodeURIComponent(actionMatch[1] ?? "");
      let body: {
        requestId?: string;
        payload?: {
          type: "decision" | "user_input";
          [key: string]: unknown;
        };
      };

      try {
        body = await readJsonBody<{
          requestId?: string;
          payload?: {
            type: "decision" | "user_input";
            [key: string]: unknown;
          };
        }>(request);
      } catch {
        writeJson(response, 400, {
          ok: false,
          error: "Request body must be valid JSON.",
        });
        return true;
      }

      if (typeof body.requestId !== "string" || body.requestId.trim().length === 0) {
        writeJson(response, 400, {
          ok: false,
          error: "The `requestId` field must be a non-empty string.",
        });
        return true;
      }

      if (!body.payload || typeof body.payload !== "object" || !("type" in body.payload)) {
        writeJson(response, 400, {
          ok: false,
          error: "The `payload` field is required.",
        });
        return true;
      }

      await getCodexService().respondToInteraction(
        sessionId,
        threadId,
        body.requestId,
        body.payload as never,
      );
      writeJson(response, 200, {
        ok: true,
        threadId,
        requestId: body.requestId,
      });
      return true;
    }

    const streamMatch = pathname.match(/^\/api\/codex\/thread\/([^/]+)\/stream$/);
    if (streamMatch && method === "GET") {
      const threadId = decodeURIComponent(streamMatch[1] ?? "");
      await getCodexService().getThread(sessionId, threadId);

      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      response.flushHeaders?.();

      const lastEventIdHeader = request.headers["last-event-id"];
      const lastEventId =
        typeof lastEventIdHeader === "string"
          ? lastEventIdHeader
          : Array.isArray(lastEventIdHeader)
            ? lastEventIdHeader[0] ?? null
            : null;

      const send = (envelope: unknown & { id: string }) => {
        sendSseData(response, envelope.id, envelope);
      };

      const unsubscribe = getCodexService().subscribeToThread(
        sessionId,
        threadId,
        send as never,
        lastEventId,
      );

      sendSseComment(response, "connected");
      const keepAlive = setInterval(() => {
        sendSseComment(response, "ping");
      }, SSE_KEEP_ALIVE_MS);

      const teardown = () => {
        clearInterval(keepAlive);
        unsubscribe();
        response.end();
      };

      request.on("close", teardown);
      request.on("aborted", teardown);
      response.on("close", teardown);
      return true;
    }

    if (pathname === "/api/codex/start" || pathname === "/api/codex/message" || pathname === "/api/codex/stream") {
      writeJson(response, 410, {
        ok: false,
        error: "This app no longer launches new Codex tasks directly. Attach to an existing desktop thread instead.",
      });
      return true;
    }
  } catch (error) {
    writeApiError(response, error, "Codex request failed.");
    return true;
  }

  return false;
}

async function main() {
  const httpServer = createServer();
  const app = next({
    dev,
    hostname,
    port,
    httpServer,
  });
  const handle = app.getRequestHandler();
  const socketServer = new WebSocketServer({
    noServer: true,
  });

  socketServer.on("connection", (socket, request) => {
    getCodexClient().acceptConnection(socket, request);
  });

  httpServer.on("request", (request, response) => {
    void (async () => {
      const handled = await handleCustomApiRequest(request, response);
      if (!handled) {
        await handle(request, response);
      }
    })();
  });

  httpServer.on("upgrade", (request, socket, head) => {
    const requestUrl = new URL(
      request.url ?? AGENT_SOCKET_PATH,
      `http://${request.headers.host ?? "localhost"}`,
    );

    if (requestUrl.pathname !== AGENT_SOCKET_PATH) {
      return;
    }

    if (!isAgentSocketAuthorized(request)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    socketServer.handleUpgrade(request, socket, head, (websocket) => {
      socketServer.emit("connection", websocket, request);
    });
  });

  await app.prepare();

  httpServer.listen(port, hostname, () => {
    console.log(
      `> Server listening at http://${hostname}:${port} (${dev ? "development" : "production"})`,
    );
  });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
