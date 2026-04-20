import { createServer } from "node:http";

import next from "next";
import { WebSocketServer } from "ws";

import { AGENT_SOCKET_PATH } from "./lib/codex/agent-protocol";
import { isAgentSocketAuthorized } from "./lib/codex/auth";
import { getCodexClient } from "./lib/codex/client";

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const hostname = process.env.HOST ?? "0.0.0.0";
const dev = process.argv.includes("--dev");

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
    void handle(request, response);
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
