import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";

import type { RawData, WebSocket } from "ws";

import {
  parseAgentToCloudMessage,
  type AgentConnectedMessage,
  type AgentErrorMessage,
  type CodexCommandResultMessage,
  type CodexEvent,
  type CodexInteractionResponseResultMessage,
  type CodexInterruptResultMessage,
  type CloudToAgentMessage,
  type RateLimitsResultMessage,
  type ThreadGetResultMessage,
  type ThreadsListResultMessage,
} from "./agent-protocol";
import { CodexApiError } from "./errors";
import type { CodexClientEvent } from "./events";
import type { CodexRateLimits } from "./remote";
import type { CodexThread, ThreadResumeResponse, ThreadStartResponse, TurnStartResponse } from "./protocol";

type PendingRequest = {
  method: string;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

type AgentConnection = {
  socket: WebSocket;
  machineId: string;
  connectedAt: number;
  remoteAddress: string | null;
  isAlive: boolean;
  heartbeatTimer: ReturnType<typeof setInterval> | null;
};

const CODEX_CLIENT_VERSION = 9;
const REQUEST_TIMEOUT_MS = 30_000;
const CONNECTION_WAIT_TIMEOUT_MS = 5_000;
const WEB_SOCKET_OPEN = 1;
const HEARTBEAT_INTERVAL_MS = 5_000;

export class CodexClient {
  private readonly eventEmitter = new EventEmitter();
  private readonly pendingRequests = new Map<string, PendingRequest>();

  private connection: AgentConnection | null = null;
  private nextRequestId = 1;

  constructor() {
    this.eventEmitter.setMaxListeners(100);
  }

  subscribeToEvents(callback: (event: CodexClientEvent) => void): () => void {
    this.eventEmitter.on("event", callback);
    return () => {
      this.eventEmitter.off("event", callback);
    };
  }

  acceptConnection(socket: WebSocket, request: IncomingMessage): void {
    socket.on("message", (data, isBinary) => {
      this.handleSocketMessage(socket, data, isBinary);
    });
    socket.on("pong", () => {
      this.handleSocketPong(socket);
    });
    socket.on("close", (code, reasonBuffer) => {
      this.handleSocketClose(socket, code, reasonBuffer.toString("utf8"));
    });
    socket.on("error", (error) => {
      this.emitProcessLog(`Agent websocket error: ${error.message}`);
    });

    this.emitProcessStatus(
      "starting",
      `Agent websocket connected from ${request.socket.remoteAddress ?? "unknown"}.`,
    );
  }

  async startThread(): Promise<ThreadStartResponse> {
    throw new CodexApiError(
      410,
      "The cloud app no longer launches Codex threads directly. Attach to an existing desktop thread instead.",
    );
  }

  async listThreads(): Promise<CodexThread[]> {
    const response = await this.sendRequest<ThreadsListResultMessage>("threads_list", (requestId) => ({
      type: "threads_list",
      requestId,
    }));

    return response.threads;
  }

  async getThread(threadId: string): Promise<ThreadResumeResponse> {
    const response = await this.sendRequest<ThreadGetResultMessage>("thread_get", (requestId) => ({
      type: "thread_get",
      requestId,
      threadId,
    }));

    return {
      thread: response.thread,
    };
  }

  async sendMessage(threadId: string, input: string): Promise<TurnStartResponse> {
    const response = await this.sendRequest<CodexCommandResultMessage>(
      "codex_command",
      (requestId) => ({
        type: "codex_command",
        requestId,
        threadId,
        input,
      }),
    );

    return {
      turn: response.turn,
    };
  }

  async interruptTurn(threadId: string, turnId: string): Promise<void> {
    await this.sendRequest<CodexInterruptResultMessage>(
      "codex_interrupt",
      (requestId) => ({
        type: "codex_interrupt",
        requestId,
        threadId,
        turnId,
      }),
    );
  }

  async respondToInteraction(
    threadId: string,
    interactionId: string,
    response:
      | {
          type: "decision";
          decision: "accept" | "acceptForSession" | "decline" | "cancel";
        }
      | {
          type: "user_input";
          answers: Record<string, string[]>;
        },
  ): Promise<void> {
    await this.sendRequest<CodexInteractionResponseResultMessage>(
      "codex_interaction_response",
      (requestId) => ({
        type: "codex_interaction_response",
        requestId,
        threadId,
        interactionId,
        response,
      }),
    );
  }

  async getRateLimits(): Promise<CodexRateLimits> {
    const response = await this.sendRequest<RateLimitsResultMessage>(
      "rate_limits_get",
      (requestId) => ({
        type: "rate_limits_get",
        requestId,
      }),
    );

    return response.rateLimits;
  }

  isAgentConnected(): boolean {
    return this.connection?.socket.readyState === WEB_SOCKET_OPEN;
  }

  getConnectionSnapshot(): {
    connected: boolean;
    machineId: string | null;
    connectedAt: number | null;
  } {
    return {
      connected: this.isAgentConnected(),
      machineId: this.connection?.machineId ?? null,
      connectedAt: this.connection?.connectedAt ?? null,
    };
  }

  private emit(event: CodexClientEvent): void {
    this.eventEmitter.emit("event", event);
  }

  private async waitForConnection(timeoutMs = CONNECTION_WAIT_TIMEOUT_MS): Promise<boolean> {
    if (this.isAgentConnected()) {
      return true;
    }

    return new Promise<boolean>((resolve) => {
      const handleEvent = (event: CodexClientEvent) => {
        if (event.type === "process.status" && event.status === "ready") {
          cleanup();
          resolve(true);
        }
      };

      const cleanup = () => {
        clearTimeout(timeout);
        this.eventEmitter.off("event", handleEvent);
      };

      const timeout = setTimeout(() => {
        cleanup();
        resolve(this.isAgentConnected());
      }, timeoutMs);

      this.eventEmitter.on("event", handleEvent);
    });
  }

  private emitProcessStatus(
    status: "starting" | "ready" | "restarting" | "stopped",
    detail: string,
  ): void {
    this.emit({
      type: "process.status",
      timestamp: Date.now(),
      status,
      detail,
    });
  }

  private emitProcessLog(message: string): void {
    this.emit({
      type: "process.log",
      timestamp: Date.now(),
      message,
    });
  }

  private emitError(
    message: string,
    detail?: string | null,
    threadId?: string,
    turnId?: string,
  ): void {
    this.emit({
      type: "error",
      timestamp: Date.now(),
      threadId,
      turnId,
      message,
      detail,
    });
  }

  private handleTransportFailure(socket: WebSocket, detail: string): void {
    if (!this.connection || this.connection.socket !== socket) {
      return;
    }

    this.clearHeartbeat(this.connection);
    const machineId = this.connection.machineId;
    this.connection = null;
    this.rejectPendingRequests(detail);
    this.emitProcessStatus(
      "stopped",
      `Desktop agent ${machineId} transport failed: ${detail}`,
    );

    try {
      socket.terminate();
    } catch {
      return;
    }
  }

  private async sendRequest<TResult>(
    method: string,
    createMessage: (requestId: string) => CloudToAgentMessage,
    allowRetry = true,
  ): Promise<TResult> {
    let connection = this.connection;

    if (!connection || connection.socket.readyState !== WEB_SOCKET_OPEN) {
      const didConnect = await this.waitForConnection();
      connection = this.connection;

      if (!didConnect || !connection || connection.socket.readyState !== WEB_SOCKET_OPEN) {
        throw new CodexApiError(
          503,
          "No local Codex agent is connected. Start the desktop agent and try again.",
        );
      }
    }

    if (!connection || connection.socket.readyState !== WEB_SOCKET_OPEN) {
      throw new CodexApiError(
        503,
        "No local Codex agent is connected. Start the desktop agent and try again.",
      );
    }

    const requestId = `${Date.now()}:${this.nextRequestId++}`;
    const message = createMessage(requestId);

    return new Promise<TResult>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        reject(new Error(`${method} timed out after ${REQUEST_TIMEOUT_MS}ms.`));
      }, REQUEST_TIMEOUT_MS);

      this.pendingRequests.set(requestId, {
        method,
        timeout,
        resolve: (value) => resolve(value as TResult),
        reject,
      });

      connection.socket.send(JSON.stringify(message), (error) => {
        if (!error) {
          return;
        }

        const pendingRequest = this.pendingRequests.get(requestId);
        if (!pendingRequest) {
          return;
        }

        clearTimeout(pendingRequest.timeout);
        this.pendingRequests.delete(requestId);
        const sendError = new Error(
          `Failed to send ${method} request to agent: ${error.message}`,
        );
        this.handleTransportFailure(connection.socket, sendError.message);

        if (!allowRetry) {
          reject(sendError);
          return;
        }

        void this.sendRequest<TResult>(method, createMessage, false)
          .then(resolve)
          .catch(reject);
      });
    });
  }

  private handleSocketMessage(
    socket: WebSocket,
    data: RawData,
    isBinary: boolean,
  ): void {
    if (isBinary) {
      socket.close(1003, "Binary websocket frames are not supported.");
      return;
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(data.toString());
    } catch {
      socket.close(1008, "Messages must be valid JSON.");
      return;
    }

    const message = parseAgentToCloudMessage(parsed);

    if (!message) {
      socket.close(1008, "Invalid agent message.");
      return;
    }

    switch (message.type) {
      case "agent_connected":
        this.handleAgentConnected(socket, message);
        return;
      case "threads_list_result":
      case "thread_get_result":
      case "codex_command_result":
      case "codex_interrupt_result":
      case "codex_interaction_response_result":
      case "rate_limits_result":
        this.resolvePendingRequest(message.requestId, message);
        return;
      case "codex_event":
        this.handleCodexEvent(message);
        return;
      case "agent_error":
        this.handleAgentError(message);
    }
  }

  private handleAgentConnected(socket: WebSocket, message: AgentConnectedMessage): void {
    if (this.connection && this.connection.socket !== socket) {
      this.clearHeartbeat(this.connection);
      this.connection.socket.close(1012, "Superseded by a new agent connection.");
    }

    this.connection = {
      socket,
      machineId: message.machineId,
      connectedAt: Date.now(),
      remoteAddress: socket.url ?? null,
      isAlive: true,
      heartbeatTimer: null,
    };
    this.startHeartbeat(this.connection);

    this.emitProcessStatus("ready", `Desktop agent ${message.machineId} is connected.`);
  }

  private handleCodexEvent(message: CodexEvent): void {
    this.emit(message.event);
  }

  private handleAgentError(message: AgentErrorMessage): void {
    if (message.requestId) {
      this.rejectPendingRequest(message.requestId, message.message, message.detail ?? null);
      return;
    }

    this.emitError(message.message, message.detail ?? null);
  }

  private handleSocketClose(socket: WebSocket, code: number, reason: string): void {
    if (!this.connection || this.connection.socket !== socket) {
      return;
    }

    this.clearHeartbeat(this.connection);
    const machineId = this.connection.machineId;
    this.connection = null;
    const detail = `Desktop agent ${machineId} disconnected (${code}${reason ? `: ${reason}` : ""}).`;
    this.rejectPendingRequests(detail);
    this.emitProcessStatus("stopped", detail);
  }

  private handleSocketPong(socket: WebSocket): void {
    if (!this.connection || this.connection.socket !== socket) {
      return;
    }

    this.connection.isAlive = true;
  }

  private startHeartbeat(connection: AgentConnection): void {
    this.clearHeartbeat(connection);
    connection.isAlive = true;
    connection.heartbeatTimer = setInterval(() => {
      if (!this.connection || this.connection.socket !== connection.socket) {
        this.clearHeartbeat(connection);
        return;
      }

      if (connection.socket.readyState !== WEB_SOCKET_OPEN) {
        this.handleTransportFailure(connection.socket, "Agent websocket is no longer open.");
        return;
      }

      if (!connection.isAlive) {
        this.handleTransportFailure(connection.socket, "Agent websocket heartbeat timed out.");
        return;
      }

      connection.isAlive = false;

      try {
        connection.socket.ping();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.handleTransportFailure(
          connection.socket,
          `Agent websocket heartbeat failed: ${detail}`,
        );
      }
    }, HEARTBEAT_INTERVAL_MS);
    connection.heartbeatTimer.unref?.();
  }

  private clearHeartbeat(connection: AgentConnection | null): void {
    if (!connection?.heartbeatTimer) {
      return;
    }

    clearInterval(connection.heartbeatTimer);
    connection.heartbeatTimer = null;
    connection.isAlive = false;
  }

  private resolvePendingRequest(requestId: string, value: unknown): void {
    const pendingRequest = this.pendingRequests.get(requestId);

    if (!pendingRequest) {
      return;
    }

    clearTimeout(pendingRequest.timeout);
    this.pendingRequests.delete(requestId);
    pendingRequest.resolve(value);
  }

  private rejectPendingRequest(
    requestId: string,
    message: string,
    detail?: string | null,
  ): void {
    const pendingRequest = this.pendingRequests.get(requestId);

    if (!pendingRequest) {
      this.emitError(message, detail ?? null);
      return;
    }

    clearTimeout(pendingRequest.timeout);
    this.pendingRequests.delete(requestId);
    pendingRequest.reject(
      new Error(detail ? `${message} ${detail}`.trim() : message),
    );
  }

  private rejectPendingRequests(message: string): void {
    for (const pendingRequest of this.pendingRequests.values()) {
      clearTimeout(pendingRequest.timeout);
      pendingRequest.reject(new Error(message));
    }

    this.pendingRequests.clear();
  }
}

declare global {
  var __codexClient__: unknown;
  var __codexClientVersion__: number | undefined;
}

function hasCurrentCodexClientShape(value: unknown): value is CodexClient {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  return (
    typeof Reflect.get(value, "acceptConnection") === "function" &&
    typeof Reflect.get(value, "startThread") === "function" &&
    typeof Reflect.get(value, "listThreads") === "function" &&
    typeof Reflect.get(value, "getThread") === "function" &&
    typeof Reflect.get(value, "sendMessage") === "function" &&
    typeof Reflect.get(value, "interruptTurn") === "function" &&
    typeof Reflect.get(value, "respondToInteraction") === "function" &&
    typeof Reflect.get(value, "getRateLimits") === "function" &&
    typeof Reflect.get(value, "getConnectionSnapshot") === "function" &&
    typeof Reflect.get(value, "subscribeToEvents") === "function"
  );
}

export function getCodexClient(): CodexClient {
  const existing = globalThis.__codexClient__;
  const isCurrentVersion = globalThis.__codexClientVersion__ === CODEX_CLIENT_VERSION;

  if (!isCurrentVersion || !hasCurrentCodexClientShape(existing)) {
    globalThis.__codexClient__ = new CodexClient();
    globalThis.__codexClientVersion__ = CODEX_CLIENT_VERSION;
  }

  return globalThis.__codexClient__ as CodexClient;
}
