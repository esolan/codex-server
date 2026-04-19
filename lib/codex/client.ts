import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { CodexClientEvent } from "./events";
import {
  isJsonRpcFailure,
  isJsonRpcNotification,
  isJsonRpcSuccess,
  type AgentMessageDeltaNotification,
  type CodexThread,
  type CommandExecutionOutputDeltaNotification,
  type ErrorNotification,
  type FileChangeOutputDeltaNotification,
  type InitializeParams,
  type InitializeResponse,
  type ItemCompletedNotification,
  type ItemGuardianApprovalReviewCompletedNotification,
  type ItemGuardianApprovalReviewStartedNotification,
  type ItemStartedNotification,
  type JsonRpcFailure,
  type JsonRpcId,
  type JsonRpcMessage,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcSuccess,
  type PlanDeltaNotification,
  type ReasoningTextDeltaNotification,
  type TerminalInteractionNotification,
  type ThreadLoadedListParams,
  type ThreadLoadedListResponse,
  type ThreadNameUpdatedNotification,
  type ThreadReadParams,
  type ThreadReadResponse,
  type ThreadResumeParams,
  type ThreadResumeResponse,
  type ThreadStartedNotification,
  type ThreadStartParams,
  type ThreadStartResponse,
  type ThreadStatusChangedNotification,
  type TurnCompletedNotification,
  type TurnDiffUpdatedNotification,
  type TurnStartedNotification,
  type TurnStartParams,
  type TurnStartResponse,
} from "./protocol";
import { FIXED_DEVELOPER_INSTRUCTIONS } from "./safety";

type PendingRequest = {
  method: string;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

const REQUEST_TIMEOUT_MS = 30_000;
const RESTART_DELAY_MS = 1_500;
const THREAD_LIST_PAGE_SIZE = 100;
const CODEX_CLIENT_VERSION = 2;

function resolveCodexExecutable(): string {
  const configuredPath = process.env.CODEX_CLI_PATH;

  if (configuredPath) {
    return configuredPath;
  }

  const sandboxBinary = join(
    homedir(),
    ".codex",
    ".sandbox-bin",
    process.platform === "win32" ? "codex.exe" : "codex",
  );

  if (existsSync(sandboxBinary)) {
    return sandboxBinary;
  }

  return "codex";
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

export class CodexClient {
  private readonly eventEmitter = new EventEmitter();
  private readonly executablePath = resolveCodexExecutable();
  private readonly subscribedThreadIds = new Set<string>();

  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = "";
  private stderrBuffer = "";
  private nextRequestId = 1;
  private pendingRequests = new Map<JsonRpcId, PendingRequest>();
  private startPromise: Promise<void> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalShutdown = false;

  constructor() {
    this.eventEmitter.setMaxListeners(100);
  }

  subscribeToEvents(callback: (event: CodexClientEvent) => void): () => void {
    this.eventEmitter.on("event", callback);
    return () => {
      this.eventEmitter.off("event", callback);
    };
  }

  async subscribeToThread(
    threadId: string,
    callback: (event: CodexClientEvent) => void,
  ): Promise<() => void> {
    await this.getThread(threadId);

    const unsubscribe = this.subscribeToEvents((event) => {
      if ("threadId" in event && event.threadId === threadId) {
        callback(event);
        return;
      }

      if (event.type === "thread.started" && event.thread.id === threadId) {
        callback(event);
      }
    });

    return unsubscribe;
  }

  async startThread(): Promise<ThreadStartResponse> {
    await this.ensureStarted();

    const params: ThreadStartParams = {
      cwd: process.cwd(),
      approvalPolicy: "on-request",
      sandbox: "workspace-write",
      developerInstructions: FIXED_DEVELOPER_INSTRUCTIONS,
      serviceName: "codex-next-app",
    };

    const response = await this.sendRpc<ThreadStartResponse>("thread/start", params);
    this.subscribedThreadIds.add(response.thread.id);
    return response;
  }

  async listThreads(): Promise<CodexThread[]> {
    await this.ensureStarted();

    const threadIds = await this.listLoadedThreadIds();
    const threads = await Promise.all(
      threadIds.map(async (threadId) => {
        try {
          const params: ThreadReadParams = {
            threadId,
            includeTurns: false,
          };
          const response = await this.sendRpc<ThreadReadResponse>("thread/read", params);
          return response.thread;
        } catch (error) {
          this.emitProcessLog(`Skipping thread ${threadId}: ${toErrorMessage(error)}`);
          return null;
        }
      }),
    );

    return threads.filter((thread): thread is CodexThread => thread !== null);
  }

  async getThread(threadId: string): Promise<ThreadResumeResponse> {
    await this.ensureStarted();
    this.subscribedThreadIds.add(threadId);

    const params: ThreadResumeParams = {
      threadId,
    };

    return this.sendRpc<ThreadResumeResponse>("thread/resume", params);
  }

  async sendMessage(threadId: string, input: string): Promise<TurnStartResponse> {
    await this.ensureStarted();
    this.subscribedThreadIds.add(threadId);

    const params: TurnStartParams = {
      threadId,
      input: [
        {
          type: "text",
          text: input,
          text_elements: [],
        },
      ],
    };

    return this.sendRpc<TurnStartResponse>("turn/start", params);
  }

  private emit(event: CodexClientEvent): void {
    this.eventEmitter.emit("event", event);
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

  private async ensureStarted(): Promise<void> {
    if (this.child !== null) {
      return;
    }

    if (this.startPromise !== null) {
      return this.startPromise;
    }

    this.startPromise = this.startProcess().finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  private async startProcess(): Promise<void> {
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }

    const isRestart = this.child === null && this.subscribedThreadIds.size > 0;
    this.intentionalShutdown = false;
    this.emitProcessStatus(
      isRestart ? "restarting" : "starting",
      `Launching ${this.executablePath} app-server`,
    );

    const child = spawn(this.executablePath, ["app-server", "--listen", "stdio://"], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.handleStdoutData(chunk);
    });
    child.stderr.on("data", (chunk: string) => {
      this.handleStderrData(chunk);
    });
    child.on("exit", (code, signal) => {
      this.handleProcessExit(code, signal);
    });
    child.on("error", (error) => {
      this.emitError(`Codex process error: ${error.message}`);
    });

    await new Promise<void>((resolve, reject) => {
      const handleSpawn = () => {
        cleanup();
        resolve();
      };

      const handleError = (error: Error) => {
        cleanup();
        reject(error);
      };

      const cleanup = () => {
        child.off("spawn", handleSpawn);
        child.off("error", handleError);
      };

      child.once("spawn", handleSpawn);
      child.once("error", handleError);
    });

    this.child = child;
    await this.initialize();
    await this.resubscribeThreads();
    this.emitProcessStatus("ready", "Codex app-server is ready.");
  }

  private async initialize(): Promise<InitializeResponse> {
    const params: InitializeParams = {
      clientInfo: {
        name: "codex-next-app",
        version: "0.1.0",
      },
      capabilities: {
        experimentalApi: false,
      },
    };

    return this.sendRpc<InitializeResponse>("initialize", params);
  }

  private async listLoadedThreadIds(): Promise<string[]> {
    const results: string[] = [];
    let cursor: string | null = null;

    do {
      const params: ThreadLoadedListParams = {
        cursor,
        limit: THREAD_LIST_PAGE_SIZE,
      };

      const response = await this.sendRpc<ThreadLoadedListResponse>(
        "thread/loaded/list",
        params,
      );

      results.push(...response.data);
      cursor = response.nextCursor;
    } while (cursor);

    return results;
  }

  private async resubscribeThreads(): Promise<void> {
    for (const threadId of this.subscribedThreadIds) {
      const params: ThreadResumeParams = {
        threadId,
      };

      try {
        await this.sendRpc<ThreadResumeResponse>("thread/resume", params);
      } catch (error) {
        this.emitError(
          `Failed to resume thread ${threadId} after reconnect.`,
          toErrorMessage(error),
          threadId,
        );
      }
    }
  }

  private async sendRpc<TResult>(method: string, params?: unknown): Promise<TResult> {
    const child = this.child;

    if (child === null) {
      throw new Error(`Cannot send ${method}: Codex app-server is not running.`);
    }

    const id = this.nextRequestId++;
    const payload: JsonRpcRequest<unknown> = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params === undefined ? {} : { params }),
    };

    return new Promise<TResult>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error(`${method} timed out after ${REQUEST_TIMEOUT_MS}ms.`));
      }, REQUEST_TIMEOUT_MS);

      this.pendingRequests.set(id, {
        method,
        timeout,
        resolve: (value) => resolve(value as TResult),
        reject,
      });

      child.stdin.write(`${JSON.stringify(payload)}\n`, (error) => {
        if (!error) {
          return;
        }

        const pendingRequest = this.pendingRequests.get(id);
        if (!pendingRequest) {
          return;
        }

        clearTimeout(pendingRequest.timeout);
        this.pendingRequests.delete(id);
        reject(new Error(`Failed to write ${method} request: ${error.message}`));
      });
    });
  }

  private handleStdoutData(chunk: string): void {
    this.stdoutBuffer += chunk;
    const lines = this.stdoutBuffer.split(/\r?\n/);
    this.stdoutBuffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed) {
        this.handleStdoutLine(trimmed);
      }
    }
  }

  private handleStderrData(chunk: string): void {
    this.stderrBuffer += chunk;
    const lines = this.stderrBuffer.split(/\r?\n/);
    this.stderrBuffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed) {
        this.emitProcessLog(trimmed);
      }
    }
  }

  private handleStdoutLine(line: string): void {
    let parsed: JsonRpcMessage;

    try {
      parsed = JSON.parse(line) as JsonRpcMessage;
    } catch {
      this.emitProcessLog(line);
      return;
    }

    if (isJsonRpcNotification(parsed)) {
      this.handleNotification(parsed);
      return;
    }

    if (isJsonRpcSuccess(parsed)) {
      this.handleSuccess(parsed);
      return;
    }

    if (isJsonRpcFailure(parsed)) {
      this.handleFailure(parsed);
    }
  }

  private handleSuccess(message: JsonRpcSuccess<unknown>): void {
    const pendingRequest = this.pendingRequests.get(message.id);
    if (!pendingRequest) {
      return;
    }

    clearTimeout(pendingRequest.timeout);
    this.pendingRequests.delete(message.id);
    pendingRequest.resolve(message.result);
  }

  private handleFailure(message: JsonRpcFailure): void {
    const pendingRequest = this.pendingRequests.get(message.id);
    const error = new Error(
      `Codex ${pendingRequest?.method ?? "request"} failed: ${message.error.message}`,
    );

    if (!pendingRequest) {
      this.emitError(error.message);
      return;
    }

    clearTimeout(pendingRequest.timeout);
    this.pendingRequests.delete(message.id);
    pendingRequest.reject(error);
  }

  private handleNotification(notification: JsonRpcNotification<unknown>): void {
    switch (notification.method) {
      case "thread/started": {
        const params = notification.params as ThreadStartedNotification;
        this.emit({
          type: "thread.started",
          timestamp: Date.now(),
          thread: params.thread,
        });
        return;
      }
      case "thread/status/changed": {
        const params = notification.params as ThreadStatusChangedNotification;
        this.emit({
          type: "thread.status.changed",
          timestamp: Date.now(),
          threadId: params.threadId,
          status: params.status,
        });
        return;
      }
      case "thread/name/updated": {
        const params = notification.params as ThreadNameUpdatedNotification;
        this.emit({
          type: "thread.name.updated",
          timestamp: Date.now(),
          threadId: params.threadId,
          name: params.threadName ?? null,
        });
        return;
      }
      case "turn/started": {
        const params = notification.params as TurnStartedNotification;
        this.emit({
          type: "turn.started",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turn.id,
          status: params.turn.status,
          startedAt: params.turn.startedAt,
        });
        return;
      }
      case "turn/completed": {
        const params = notification.params as TurnCompletedNotification;
        this.emit({
          type: "turn.completed",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turn.id,
          status: params.turn.status,
          completedAt: params.turn.completedAt,
          durationMs: params.turn.durationMs,
          error: params.turn.error?.message ?? params.turn.error?.additionalDetails ?? null,
        });
        return;
      }
      case "turn/diff/updated": {
        const params = notification.params as TurnDiffUpdatedNotification;
        this.emit({
          type: "turn.diff.updated",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turnId,
          diff: params.diff,
        });
        return;
      }
      case "item/started": {
        const params = notification.params as ItemStartedNotification;
        this.emit({
          type: "item.started",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turnId,
          item: params.item,
        });
        return;
      }
      case "item/agentMessage/delta": {
        const params = notification.params as AgentMessageDeltaNotification;
        this.emit({
          type: "item.delta",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turnId,
          itemId: params.itemId,
          source: "agent_message",
          delta: params.delta,
        });
        return;
      }
      case "item/plan/delta": {
        const params = notification.params as PlanDeltaNotification;
        this.emit({
          type: "item.delta",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turnId,
          itemId: params.itemId,
          source: "plan",
          delta: params.delta,
        });
        return;
      }
      case "item/reasoning/textDelta":
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/summaryPartAdded": {
        const params = notification.params as ReasoningTextDeltaNotification;
        this.emit({
          type: "item.delta",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turnId,
          itemId: params.itemId,
          source: "reasoning",
          delta: params.delta,
        });
        return;
      }
      case "item/commandExecution/outputDelta": {
        const params = notification.params as CommandExecutionOutputDeltaNotification;
        this.emit({
          type: "item.delta",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turnId,
          itemId: params.itemId,
          source: "command_execution",
          delta: params.delta,
        });
        return;
      }
      case "item/commandExecution/terminalInteraction": {
        const params = notification.params as TerminalInteractionNotification;
        this.emit({
          type: "item.delta",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turnId,
          itemId: params.itemId,
          source: "terminal",
          delta: params.stdin,
        });
        return;
      }
      case "item/fileChange/outputDelta": {
        const params = notification.params as FileChangeOutputDeltaNotification;
        this.emit({
          type: "item.delta",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turnId,
          itemId: params.itemId,
          source: "file_change",
          delta: params.delta,
        });
        return;
      }
      case "item/completed": {
        const params = notification.params as ItemCompletedNotification;
        this.emit({
          type: "item.completed",
          timestamp: Date.now(),
          threadId: params.threadId,
          turnId: params.turnId,
          item: params.item,
        });
        return;
      }
      case "item/autoApprovalReview/started": {
        const params =
          notification.params as ItemGuardianApprovalReviewStartedNotification;
        this.emit({
          type: "approval.review",
          timestamp: Date.now(),
          phase: "started",
          threadId: params.threadId,
          turnId: params.turnId,
          targetItemId: params.targetItemId,
          review: params.review,
          action: params.action,
        });
        return;
      }
      case "item/autoApprovalReview/completed": {
        const params =
          notification.params as ItemGuardianApprovalReviewCompletedNotification;
        this.emit({
          type: "approval.review",
          timestamp: Date.now(),
          phase: "completed",
          threadId: params.threadId,
          turnId: params.turnId,
          targetItemId: params.targetItemId,
          review: params.review,
          action: params.action,
        });
        return;
      }
      case "error": {
        const params = notification.params as ErrorNotification;
        this.emitError(
          params.error.message,
          params.error.additionalDetails,
          params.threadId,
          params.turnId,
        );
        return;
      }
      default: {
        return;
      }
    }
  }

  private handleProcessExit(code: number | null, signal: NodeJS.Signals | null): void {
    this.child = null;
    const exitSummary = `Codex app-server exited (${signal ?? code ?? "unknown"}).`;
    this.rejectPendingRequests(exitSummary);
    this.emitProcessStatus("stopped", exitSummary);

    if (this.intentionalShutdown) {
      return;
    }

    this.scheduleRestart(exitSummary);
  }

  private rejectPendingRequests(message: string): void {
    for (const pendingRequest of this.pendingRequests.values()) {
      clearTimeout(pendingRequest.timeout);
      pendingRequest.reject(new Error(message));
    }

    this.pendingRequests.clear();
  }

  private scheduleRestart(detail: string): void {
    if (this.restartTimer !== null) {
      return;
    }

    this.emitProcessStatus("restarting", `${detail} Restarting soon.`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.ensureStarted().catch((error) => {
        this.emitError("Failed to restart Codex app-server.", toErrorMessage(error));
        this.scheduleRestart("Retrying Codex app-server restart.");
      });
    }, RESTART_DELAY_MS);
  }
}

declare global {
  var __codexClient__: CodexClient | undefined;
  var __codexClientVersion__: number | undefined;
}

function hasCurrentCodexClientShape(value: unknown): value is CodexClient {
  if (!(value instanceof CodexClient)) {
    return false;
  }

  return (
    typeof value.startThread === "function" &&
    typeof value.listThreads === "function" &&
    typeof value.getThread === "function" &&
    typeof value.sendMessage === "function"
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
