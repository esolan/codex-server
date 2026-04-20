import type { CodexClientEvent } from "./events";
import type { CodexThread, CodexTurn, CodexThreadStatus } from "./protocol";
import type { CodexRateLimits } from "./remote";

export const AGENT_SOCKET_PATH = "/api/agent/socket";

export type AgentConnectedMessage = {
  type: "agent_connected";
  machineId: string;
  agentVersion?: string | null;
};

export type ThreadsListRequestMessage = {
  type: "threads_list";
  requestId: string;
};

export type ThreadsListResultMessage = {
  type: "threads_list_result";
  requestId: string;
  threads: CodexThread[];
};

export type ThreadGetRequestMessage = {
  type: "thread_get";
  requestId: string;
  threadId: string;
};

export type ThreadGetResultMessage = {
  type: "thread_get_result";
  requestId: string;
  thread: CodexThread;
};

export type CodexCommand = {
  type: "codex_command";
  threadId: string;
  input: string;
  requestId?: string;
};

export type CodexInterruptRequestMessage = {
  type: "codex_interrupt";
  requestId: string;
  threadId: string;
  turnId: string;
};

export type CodexInterruptResultMessage = {
  type: "codex_interrupt_result";
  requestId: string;
  threadId: string;
  turnId: string;
};

export type CodexInteractionResponseMessage = {
  type: "codex_interaction_response";
  requestId: string;
  threadId: string;
  interactionId: string;
  response:
    | {
        type: "decision";
        decision: "accept" | "acceptForSession" | "decline" | "cancel";
      }
    | {
        type: "user_input";
        answers: Record<string, string[]>;
      };
};

export type CodexInteractionResponseResultMessage = {
  type: "codex_interaction_response_result";
  requestId: string;
  threadId: string;
  interactionId: string;
};

export type RateLimitsRequestMessage = {
  type: "rate_limits_get";
  requestId: string;
};

export type RateLimitsResultMessage = {
  type: "rate_limits_result";
  requestId: string;
  rateLimits: CodexRateLimits;
};

export type CodexCommandResultMessage = {
  type: "codex_command_result";
  requestId: string;
  threadId: string;
  turn: CodexTurn;
};

export type CodexEvent = {
  type: "codex_event";
  threadId: string;
  event: CodexClientEvent;
};

export type AgentErrorMessage = {
  type: "agent_error";
  requestId?: string;
  message: string;
  detail?: string | null;
};

export type CloudToAgentMessage =
  | ThreadsListRequestMessage
  | ThreadGetRequestMessage
  | CodexCommand
  | CodexInterruptRequestMessage
  | CodexInteractionResponseMessage
  | RateLimitsRequestMessage;

export type AgentToCloudMessage =
  | AgentConnectedMessage
  | ThreadsListResultMessage
  | ThreadGetResultMessage
  | CodexCommandResultMessage
  | CodexInterruptResultMessage
  | CodexInteractionResponseResultMessage
  | RateLimitsResultMessage
  | CodexEvent
  | AgentErrorMessage;

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null;
}

function isNullableString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

function isCodexThreadStatus(value: unknown): value is CodexThreadStatus {
  if (!isRecord(value) || typeof value.type !== "string") {
    return false;
  }

  switch (value.type) {
    case "notLoaded":
    case "idle":
    case "systemError":
      return true;
    case "active":
      return Array.isArray(value.activeFlags) && value.activeFlags.every((flag) => typeof flag === "string");
    default:
      return false;
  }
}

function isCodexThreadItem(value: unknown): boolean {
  return isRecord(value) && typeof value.id === "string" && typeof value.type === "string";
}

function isCodexTurn(value: unknown): value is CodexTurn {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    Array.isArray(value.items) &&
    value.items.every(isCodexThreadItem) &&
    typeof value.status === "string" &&
    (typeof value.startedAt === "number" || value.startedAt === null) &&
    (typeof value.completedAt === "number" || value.completedAt === null) &&
    (typeof value.durationMs === "number" || value.durationMs === null) &&
    (value.error === null || isRecord(value.error))
  );
}

function isCodexThread(value: unknown): value is CodexThread {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.preview === "string" &&
    typeof value.createdAt === "number" &&
    typeof value.updatedAt === "number" &&
    isCodexThreadStatus(value.status) &&
    isNullableString(value.path) &&
    typeof value.cwd === "string" &&
    typeof value.source === "string" &&
    isNullableString(value.name) &&
    Array.isArray(value.turns) &&
    value.turns.every(isCodexTurn)
  );
}

function isCodexClientEvent(value: unknown): value is CodexClientEvent {
  return isRecord(value) && typeof value.type === "string" && typeof value.timestamp === "number";
}

function isCodexRateLimitWindow(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.label === "5h" || value.label === "Weekly") &&
    typeof value.usedPercent === "number" &&
    typeof value.remainingPercent === "number" &&
    (typeof value.resetsAt === "number" || value.resetsAt === null) &&
    (typeof value.windowDurationMins === "number" || value.windowDurationMins === null)
  );
}

function isCodexRateLimits(value: unknown): value is CodexRateLimits {
  return (
    isRecord(value) &&
    typeof value.updatedAt === "number" &&
    (value.fiveHour === null || isCodexRateLimitWindow(value.fiveHour)) &&
    (value.weekly === null || isCodexRateLimitWindow(value.weekly))
  );
}

export function parseAgentToCloudMessage(value: unknown): AgentToCloudMessage | null {
  if (!isRecord(value) || typeof value.type !== "string") {
    return null;
  }

  switch (value.type) {
    case "agent_connected":
      return typeof value.machineId === "string" ? (value as AgentConnectedMessage) : null;
    case "threads_list_result":
      return typeof value.requestId === "string" &&
        Array.isArray(value.threads) &&
        value.threads.every(isCodexThread)
        ? (value as ThreadsListResultMessage)
        : null;
    case "thread_get_result":
      return typeof value.requestId === "string" && isCodexThread(value.thread)
        ? (value as ThreadGetResultMessage)
        : null;
    case "codex_command_result":
      return typeof value.requestId === "string" &&
        typeof value.threadId === "string" &&
        isCodexTurn(value.turn)
        ? (value as CodexCommandResultMessage)
        : null;
    case "codex_interrupt_result":
      return typeof value.requestId === "string" &&
        typeof value.threadId === "string" &&
        typeof value.turnId === "string"
        ? (value as CodexInterruptResultMessage)
        : null;
    case "codex_interaction_response_result":
      return typeof value.requestId === "string" &&
        typeof value.threadId === "string" &&
        typeof value.interactionId === "string"
        ? (value as CodexInteractionResponseResultMessage)
        : null;
    case "rate_limits_result":
      return typeof value.requestId === "string" && isCodexRateLimits(value.rateLimits)
        ? (value as RateLimitsResultMessage)
        : null;
    case "codex_event":
      return typeof value.threadId === "string" && isCodexClientEvent(value.event)
        ? (value as CodexEvent)
        : null;
    case "agent_error":
      return typeof value.message === "string" ? (value as AgentErrorMessage) : null;
    default:
      return null;
  }
}
