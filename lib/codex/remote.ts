import type {
  CodexThread,
  CodexThreadItem,
  CodexThreadStatus,
  FileUpdateChange,
  GuardianApprovalReviewAction,
  HookPromptFragment,
  ThreadActiveFlag,
  UserInput,
} from "./protocol";

export type CodexThreadRunState = "running" | "waiting" | "complete";

export type CodexFileChangeKind = "add" | "delete" | "update";

export type CodexFileChange = {
  path: string;
  kind: CodexFileChangeKind;
  movePath: string | null;
  diff: string;
};

export type CodexLogSource =
  | "plan"
  | "reasoning"
  | "command_execution"
  | "terminal"
  | "hook_prompt"
  | "mcp"
  | "tool"
  | "web_search"
  | "system";

export type CodexInteractionStatus = "pending" | "submitted" | "resolved";

export type CodexInteractionDecision =
  | "accept"
  | "acceptForSession"
  | "decline"
  | "cancel";

export type CodexPermissionRequest = {
  networkEnabled: boolean | null;
  fileReadPaths: string[];
  fileWritePaths: string[];
};

export type CodexUserInputOption = {
  label: string;
  description: string;
};

export type CodexUserInputQuestion = {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: CodexUserInputOption[];
};

export type CodexInteractionRequest =
  | {
      requestId: string;
      turnId: string;
      itemId: string;
      requestType: "command_approval";
      status: CodexInteractionStatus;
      reason: string | null;
      command: string | null;
      cwd: string | null;
      availableDecisions: CodexInteractionDecision[];
    }
  | {
      requestId: string;
      turnId: string;
      itemId: string;
      requestType: "file_change_approval";
      status: CodexInteractionStatus;
      reason: string | null;
      grantRoot: string | null;
      availableDecisions: CodexInteractionDecision[];
    }
  | {
      requestId: string;
      turnId: string;
      itemId: string;
      requestType: "permissions_request";
      status: CodexInteractionStatus;
      reason: string | null;
      permissions: CodexPermissionRequest;
      availableDecisions: Extract<
        CodexInteractionDecision,
        "accept" | "acceptForSession"
      >[];
    }
  | {
      requestId: string;
      turnId: string;
      itemId: string;
      requestType: "user_input";
      status: CodexInteractionStatus;
      questions: CodexUserInputQuestion[];
    };

export type CodexInteractionResponsePayload =
  | {
      type: "decision";
      decision: CodexInteractionDecision;
    }
  | {
      type: "user_input";
      answers: Record<string, string[]>;
    };

export type CodexRateLimitWindow = {
  label: "5h" | "Weekly";
  usedPercent: number;
  remainingPercent: number;
  resetsAt: number | null;
  windowDurationMins: number | null;
};

export type CodexRateLimits = {
  updatedAt: number;
  fiveHour: CodexRateLimitWindow | null;
  weekly: CodexRateLimitWindow | null;
};

export type CodexThreadSummary = {
  threadId: string;
  title: string;
  name: string | null;
  preview: string;
  status: CodexThreadRunState;
  protocolStatus: CodexThreadStatus["type"];
  waitingOn: ThreadActiveFlag[];
  createdAt: number;
  lastUpdated: number;
  cwd: string;
  path: string | null;
  source: string;
};

export type CodexTimelineEntry =
  | {
      id: string;
      kind: "user_message";
      timestamp: number;
      threadId: string;
      turnId: string;
      text: string;
    }
  | {
      id: string;
      kind: "assistant_message";
      timestamp: number;
      threadId: string;
      turnId: string;
      text: string;
      phase: string | null;
    }
  | {
      id: string;
      kind: "turn_started";
      timestamp: number;
      threadId: string;
      turnId: string;
      status: string;
      label: string;
    }
  | {
      id: string;
      kind: "log";
      timestamp: number;
      threadId: string;
      turnId: string;
      itemId?: string;
      source: CodexLogSource;
      label: string;
      message: string;
      command?: string;
      cwd?: string;
      exitCode?: number | null;
      durationMs?: number | null;
    }
  | {
      id: string;
      kind: "file_change";
      timestamp: number;
      threadId: string;
      turnId: string;
      itemId: string;
      status: string;
      changes: CodexFileChange[];
      delta: string | null;
    }
  | {
      id: string;
      kind: "diff";
      timestamp: number;
      threadId: string;
      turnId: string;
      diff: string;
    }
  | {
      id: string;
      kind: "approval";
      timestamp: number;
      threadId: string;
      turnId: string;
      targetItemId: string;
      phase: "started" | "completed";
      reviewStatus: string;
      riskLevel: string | null;
      rationale: string | null;
      action: string;
    }
  | {
      id: string;
      kind: "interaction_request";
      timestamp: number;
      threadId: string;
      turnId: string;
      request: CodexInteractionRequest;
    }
  | {
      id: string;
      kind: "turn_completed";
      timestamp: number;
      threadId: string;
      turnId: string;
      status: string;
      completedAt: number | null;
      durationMs: number | null;
      error: string | null;
    }
  | {
      id: string;
      kind: "error";
      timestamp: number;
      threadId: string;
      turnId?: string;
      message: string;
      detail?: string | null;
    };

export type CodexThreadDetail = {
  thread: CodexThreadSummary;
  timeline: CodexTimelineEntry[];
};

export type CodexSseEnvelope = {
  id: string;
  threadId: string;
  thread: CodexThreadSummary;
  entry: CodexTimelineEntry;
};

export function toMilliseconds(value: number | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  return value * 1000;
}

export function createPlaceholderThreadSummary(threadId: string): CodexThreadSummary {
  const timestamp = Date.now();

  return {
    threadId,
    title: threadId,
    name: null,
    preview: "",
    status: "complete",
    protocolStatus: "notLoaded",
    waitingOn: [],
    createdAt: timestamp,
    lastUpdated: timestamp,
    cwd: "",
    path: null,
    source: "appServer",
  };
}

export function mapThreadStatus(status: CodexThreadStatus): {
  runState: CodexThreadRunState;
  protocolStatus: CodexThreadStatus["type"];
  waitingOn: ThreadActiveFlag[];
} {
  if (status.type === "active") {
    return {
      runState: status.activeFlags.length > 0 ? "waiting" : "running",
      protocolStatus: status.type,
      waitingOn: status.activeFlags,
    };
  }

  return {
    runState: "complete",
    protocolStatus: status.type,
    waitingOn: [],
  };
}

export function normalizeThreadSummary(thread: CodexThread): CodexThreadSummary {
  const status = mapThreadStatus(thread.status);

  return {
    threadId: thread.id,
    title: getThreadTitle(thread.name, thread.preview, thread.id),
    name: thread.name,
    preview: thread.preview,
    status: status.runState,
    protocolStatus: status.protocolStatus,
    waitingOn: status.waitingOn,
    createdAt: toMilliseconds(thread.createdAt) ?? Date.now(),
    lastUpdated: toMilliseconds(thread.updatedAt) ?? Date.now(),
    cwd: thread.cwd,
    path: thread.path,
    source: typeof thread.source === "string" ? thread.source : "appServer",
  };
}

export function normalizeFileChanges(changes: FileUpdateChange[]): CodexFileChange[] {
  return changes.map((change) => ({
    path: change.path,
    kind: change.kind.type,
    movePath: change.kind.type === "update" ? change.kind.move_path : null,
    diff: change.diff,
  }));
}

export function flattenUserInputs(inputs: UserInput[]): string {
  return inputs
    .map((input) => {
      switch (input.type) {
        case "text":
          return input.text;
        case "image":
          return `[image] ${input.url}`;
        case "localImage":
          return `[local image] ${input.path}`;
        case "skill":
          return `[skill] ${input.name} (${input.path})`;
        case "mention":
          return `[mention] ${input.name} (${input.path})`;
      }
    })
    .join("\n")
    .trim();
}

export function renderHookPrompt(fragments: HookPromptFragment[]): string {
  return fragments
    .map((fragment) => {
      if (typeof fragment.text === "string" && fragment.text.trim() !== "") {
        return fragment.text;
      }

      return JSON.stringify(fragment, null, 2);
    })
    .join("\n")
    .trim();
}

export function describeApprovalAction(action: GuardianApprovalReviewAction): string {
  switch (action.type) {
    case "command":
      return `${action.command} (${action.cwd})`;
    case "execve":
      return [action.program, ...action.argv].join(" ");
    case "applyPatch":
      return `Apply patch in ${action.cwd}`;
    case "networkAccess":
      return `${action.protocol}://${action.host}:${action.port}`;
    case "mcpToolCall":
      return `${action.server}/${action.toolName}`;
  }
}

export function createUserMessageEntry(args: {
  id: string;
  threadId: string;
  turnId: string;
  timestamp: number;
  text: string;
}): CodexTimelineEntry {
  return {
    id: args.id,
    kind: "user_message",
    timestamp: args.timestamp,
    threadId: args.threadId,
    turnId: args.turnId,
    text: args.text,
  };
}

export function createAssistantMessageEntry(args: {
  id: string;
  threadId: string;
  turnId: string;
  timestamp: number;
  text: string;
  phase: string | null;
}): CodexTimelineEntry {
  return {
    id: args.id,
    kind: "assistant_message",
    timestamp: args.timestamp,
    threadId: args.threadId,
    turnId: args.turnId,
    text: args.text,
    phase: args.phase,
  };
}

export function createTurnStartedEntry(args: {
  id: string;
  threadId: string;
  turnId: string;
  timestamp: number;
  status: string;
  label: string;
}): CodexTimelineEntry {
  return {
    id: args.id,
    kind: "turn_started",
    timestamp: args.timestamp,
    threadId: args.threadId,
    turnId: args.turnId,
    status: args.status,
    label: args.label,
  };
}

export function createLogEntry(args: {
  id: string;
  threadId: string;
  turnId: string;
  timestamp: number;
  source: CodexLogSource;
  label: string;
  message: string;
  itemId?: string;
  command?: string;
  cwd?: string;
  exitCode?: number | null;
  durationMs?: number | null;
}): CodexTimelineEntry {
  return {
    id: args.id,
    kind: "log",
    timestamp: args.timestamp,
    threadId: args.threadId,
    turnId: args.turnId,
    itemId: args.itemId,
    source: args.source,
    label: args.label,
    message: args.message,
    command: args.command,
    cwd: args.cwd,
    exitCode: args.exitCode,
    durationMs: args.durationMs,
  };
}

export function createFileChangeEntry(args: {
  id: string;
  threadId: string;
  turnId: string;
  timestamp: number;
  itemId: string;
  status: string;
  changes: CodexFileChange[];
  delta: string | null;
}): CodexTimelineEntry {
  return {
    id: args.id,
    kind: "file_change",
    timestamp: args.timestamp,
    threadId: args.threadId,
    turnId: args.turnId,
    itemId: args.itemId,
    status: args.status,
    changes: args.changes,
    delta: args.delta,
  };
}

export function createDiffEntry(args: {
  id: string;
  threadId: string;
  turnId: string;
  timestamp: number;
  diff: string;
}): CodexTimelineEntry {
  return {
    id: args.id,
    kind: "diff",
    timestamp: args.timestamp,
    threadId: args.threadId,
    turnId: args.turnId,
    diff: args.diff,
  };
}

export function createApprovalEntry(args: {
  id: string;
  threadId: string;
  turnId: string;
  timestamp: number;
  targetItemId: string;
  phase: "started" | "completed";
  reviewStatus: string;
  riskLevel: string | null;
  rationale: string | null;
  action: string;
}): CodexTimelineEntry {
  return {
    id: args.id,
    kind: "approval",
    timestamp: args.timestamp,
    threadId: args.threadId,
    turnId: args.turnId,
    targetItemId: args.targetItemId,
    phase: args.phase,
    reviewStatus: args.reviewStatus,
    riskLevel: args.riskLevel,
    rationale: args.rationale,
    action: args.action,
  };
}

export function createInteractionRequestEntry(args: {
  id: string;
  threadId: string;
  turnId: string;
  timestamp: number;
  request: CodexInteractionRequest;
}): CodexTimelineEntry {
  return {
    id: args.id,
    kind: "interaction_request",
    timestamp: args.timestamp,
    threadId: args.threadId,
    turnId: args.turnId,
    request: args.request,
  };
}

export function createTurnCompletedEntry(args: {
  id: string;
  threadId: string;
  turnId: string;
  timestamp: number;
  status: string;
  completedAt: number | null;
  durationMs: number | null;
  error: string | null;
}): CodexTimelineEntry {
  return {
    id: args.id,
    kind: "turn_completed",
    timestamp: args.timestamp,
    threadId: args.threadId,
    turnId: args.turnId,
    status: args.status,
    completedAt: args.completedAt,
    durationMs: args.durationMs,
    error: args.error,
  };
}

export function createErrorEntry(args: {
  id: string;
  threadId: string;
  turnId?: string;
  timestamp: number;
  message: string;
  detail?: string | null;
}): CodexTimelineEntry {
  return {
    id: args.id,
    kind: "error",
    timestamp: args.timestamp,
    threadId: args.threadId,
    turnId: args.turnId,
    message: args.message,
    detail: args.detail,
  };
}

export function normalizeThreadTimeline(thread: CodexThread): CodexTimelineEntry[] {
  const timeline: CodexTimelineEntry[] = [];
  const fallbackStart = toMilliseconds(thread.createdAt) ?? Date.now();

  thread.turns.forEach((turn, turnIndex) => {
    const startedAt = toMilliseconds(turn.startedAt) ?? fallbackStart + turnIndex * 1000;
    timeline.push(
      createTurnStartedEntry({
        id: `turn:${turn.id}:started`,
        threadId: thread.id,
        turnId: turn.id,
        timestamp: startedAt,
        status: turn.status,
        label: "Turn started",
      }),
    );

    let cursor = startedAt + 1;

    for (const item of turn.items) {
      const entries = normalizeThreadItem(thread.id, turn.id, cursor, item);

      for (const entry of entries) {
        timeline.push(entry);
        cursor = Math.max(cursor, entry.timestamp + 1);
      }
    }

    const completedAt = toMilliseconds(turn.completedAt) ?? cursor;
    timeline.push(
      createTurnCompletedEntry({
        id: `turn:${turn.id}:completed`,
        threadId: thread.id,
        turnId: turn.id,
        timestamp: completedAt,
        status: turn.status,
        completedAt,
        durationMs: turn.durationMs,
        error: turn.error?.message ?? turn.error?.additionalDetails ?? null,
      }),
    );
  });

  return timeline.sort((left, right) => left.timestamp - right.timestamp);
}

function normalizeThreadItem(
  threadId: string,
  turnId: string,
  timestamp: number,
  item: CodexThreadItem,
): CodexTimelineEntry[] {
  switch (item.type) {
    case "userMessage": {
      const userItem = item as Extract<CodexThreadItem, { type: "userMessage" }>;
      const text = flattenUserInputs(userItem.content);

      return text
        ? [
            createUserMessageEntry({
              id: `turn:${turnId}:user:${userItem.id}`,
              threadId,
              turnId,
              timestamp,
              text,
            }),
          ]
        : [];
    }
    case "agentMessage": {
      const agentItem = item as Extract<CodexThreadItem, { type: "agentMessage" }>;

      return agentItem.text.trim()
        ? [
            createAssistantMessageEntry({
              id: `turn:${turnId}:assistant:${agentItem.id}`,
              threadId,
              turnId,
              timestamp,
              text: agentItem.text,
              phase: agentItem.phase,
            }),
          ]
        : [];
    }
    case "plan": {
      const planItem = item as Extract<CodexThreadItem, { type: "plan" }>;

      return [
        createLogEntry({
          id: `turn:${turnId}:plan:${planItem.id}`,
          threadId,
          turnId,
          timestamp,
          itemId: planItem.id,
          source: "plan",
          label: "Plan",
          message: planItem.text,
        }),
      ];
    }
    case "reasoning": {
      const reasoningItem = item as Extract<CodexThreadItem, { type: "reasoning" }>;
      const message = [...reasoningItem.summary, ...reasoningItem.content]
        .join("\n\n")
        .trim();

      return message
        ? [
            createLogEntry({
              id: `turn:${turnId}:reasoning:${reasoningItem.id}`,
              threadId,
              turnId,
              timestamp,
              itemId: reasoningItem.id,
              source: "reasoning",
              label: "Reasoning",
              message,
            }),
          ]
        : [];
    }
    case "commandExecution": {
      const commandItem = item as Extract<CodexThreadItem, { type: "commandExecution" }>;

      return [
        createLogEntry({
          id: `turn:${turnId}:command:${commandItem.id}`,
          threadId,
          turnId,
          timestamp,
          itemId: commandItem.id,
          source: "command_execution",
          label: commandItem.command,
          message: commandItem.aggregatedOutput ?? "",
          command: commandItem.command,
          cwd: commandItem.cwd,
          exitCode: commandItem.exitCode,
          durationMs: commandItem.durationMs,
        }),
      ];
    }
    case "fileChange": {
      const fileItem = item as Extract<CodexThreadItem, { type: "fileChange" }>;

      return [
        createFileChangeEntry({
          id: `turn:${turnId}:file:${fileItem.id}`,
          threadId,
          turnId,
          timestamp,
          itemId: fileItem.id,
          status: fileItem.status,
          changes: normalizeFileChanges(fileItem.changes),
          delta: null,
        }),
      ];
    }
    case "hookPrompt": {
      const hookItem = item as Extract<CodexThreadItem, { type: "hookPrompt" }>;
      const message = renderHookPrompt(hookItem.fragments);

      return message
        ? [
            createLogEntry({
              id: `turn:${turnId}:hook:${hookItem.id}`,
              threadId,
              turnId,
              timestamp,
              itemId: hookItem.id,
              source: "hook_prompt",
              label: "Hook prompt",
              message,
            }),
          ]
        : [];
    }
    case "mcpToolCall": {
      const mcpItem = item as Extract<CodexThreadItem, { type: "mcpToolCall" }>;
      const message = mcpItem.error
        ? JSON.stringify(mcpItem.error, null, 2)
        : mcpItem.result
          ? JSON.stringify(mcpItem.result, null, 2)
          : "";

      return [
        createLogEntry({
          id: `turn:${turnId}:mcp:${mcpItem.id}`,
          threadId,
          turnId,
          timestamp,
          itemId: mcpItem.id,
          source: "mcp",
          label: `${mcpItem.server}/${mcpItem.tool}`,
          message,
          durationMs: mcpItem.durationMs,
        }),
      ];
    }
    case "dynamicToolCall": {
      const toolItem = item as Extract<CodexThreadItem, { type: "dynamicToolCall" }>;

      return [
        createLogEntry({
          id: `turn:${turnId}:tool:${toolItem.id}`,
          threadId,
          turnId,
          timestamp,
          itemId: toolItem.id,
          source: "tool",
          label: toolItem.tool,
          message: toolItem.contentItems
            ? JSON.stringify(toolItem.contentItems, null, 2)
            : "",
          durationMs: toolItem.durationMs,
        }),
      ];
    }
    case "webSearch": {
      const searchItem = item as Extract<CodexThreadItem, { type: "webSearch" }>;

      return [
        createLogEntry({
          id: `turn:${turnId}:search:${searchItem.id}`,
          threadId,
          turnId,
          timestamp,
          itemId: searchItem.id,
          source: "web_search",
          label: "Web search",
          message: searchItem.query,
        }),
      ];
    }
    default:
      return [];
  }
}

function getThreadTitle(name: string | null, preview: string, threadId: string): string {
  const preferred = name?.trim() || preview.trim();
  const firstLine = preferred.split(/\r?\n/, 1)[0]?.trim();

  return firstLine && firstLine.length > 0 ? firstLine : threadId;
}
