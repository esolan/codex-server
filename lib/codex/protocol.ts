export type JsonRpcId = number;

export type JsonRpcRequest<TParams> = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  method: string;
  params?: TParams;
};

export type JsonRpcSuccess<TResult> = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result: TResult;
};

export type JsonRpcFailure = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
};

export type JsonRpcNotification<TParams = unknown> = {
  jsonrpc: "2.0";
  method: string;
  params: TParams;
};

export type JsonRpcMessage =
  | JsonRpcSuccess<unknown>
  | JsonRpcFailure
  | JsonRpcNotification<unknown>;

export type InitializeParams = {
  clientInfo: {
    name: string;
    version: string;
  };
  capabilities: {
    experimentalApi: boolean;
    optOutNotificationMethods?: string[] | null;
  } | null;
};

export type InitializeResponse = {
  userAgent: string;
  codexHome: string;
  platformFamily: string;
  platformOs: string;
};

export type AskForApproval =
  | "untrusted"
  | "on-failure"
  | "on-request"
  | "never"
  | {
      granular: {
        sandbox_approval: boolean;
        rules: boolean;
        skill_approval: boolean;
        request_permissions: boolean;
        mcp_elicitations: boolean;
      };
    };

export type SandboxMode = "read-only" | "workspace-write" | "danger-full-access";

export type ThreadActiveFlag = "waitingOnApproval" | "waitingOnUserInput";

export type CodexThreadStatus =
  | { type: "notLoaded" }
  | { type: "idle" }
  | { type: "systemError" }
  | { type: "active"; activeFlags: ThreadActiveFlag[] };

export type MessagePhase = "commentary" | "final_answer";

export type PatchChangeKind =
  | { type: "add" }
  | { type: "delete" }
  | { type: "update"; move_path: string | null };

export type FileUpdateChange = {
  path: string;
  kind: PatchChangeKind;
  diff: string;
};

export type PatchApplyStatus = "inProgress" | "completed" | "failed" | "declined";

export type TurnStatus = "completed" | "interrupted" | "failed" | "inProgress";

export type CommandExecutionStatus =
  | "inProgress"
  | "completed"
  | "failed"
  | "declined";

export type TurnError = {
  message: string;
  additionalDetails: string | null;
};

export type UserInput =
  | {
      type: "text";
      text: string;
      text_elements: Array<unknown>;
    }
  | {
      type: "image";
      url: string;
    }
  | {
      type: "localImage";
      path: string;
    }
  | {
      type: "skill";
      name: string;
      path: string;
    }
  | {
      type: "mention";
      name: string;
      path: string;
    };

export type HookPromptFragment = {
  type?: string;
  text?: string;
  [key: string]: unknown;
};

export type AdditionalFileSystemPermissions = {
  read: string[] | null;
  write: string[] | null;
};

export type AdditionalNetworkPermissions = {
  enabled: boolean | null;
};

export type RequestPermissionProfile = {
  network: AdditionalNetworkPermissions | null;
  fileSystem: AdditionalFileSystemPermissions | null;
};

export type PermissionGrantScope = "turn" | "session";

export type ToolRequestUserInputOption = {
  label: string;
  description: string;
};

export type ToolRequestUserInputQuestion = {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: ToolRequestUserInputOption[] | null;
};

export type CodexThreadItem =
  | {
      type: "userMessage";
      id: string;
      content: UserInput[];
    }
  | {
      type: "hookPrompt";
      id: string;
      fragments: HookPromptFragment[];
    }
  | {
      type: "agentMessage";
      id: string;
      text: string;
      phase: MessagePhase | null;
      memoryCitation?: unknown;
    }
  | {
      type: "plan";
      id: string;
      text: string;
    }
  | {
      type: "reasoning";
      id: string;
      summary: string[];
      content: string[];
    }
  | {
      type: "commandExecution";
      id: string;
      command: string;
      cwd: string;
      status: CommandExecutionStatus;
      aggregatedOutput: string | null;
      exitCode: number | null;
      durationMs: number | null;
      processId?: string | null;
      source?: string;
    }
  | {
      type: "fileChange";
      id: string;
      changes: FileUpdateChange[];
      status: PatchApplyStatus;
    }
  | {
      type: "mcpToolCall";
      id: string;
      server: string;
      tool: string;
      status: string;
      arguments: unknown;
      result: unknown;
      error: unknown;
      durationMs: number | null;
    }
  | {
      type: "dynamicToolCall";
      id: string;
      tool: string;
      arguments: unknown;
      status: string;
      contentItems: unknown[] | null;
      success: boolean | null;
      durationMs: number | null;
    }
  | {
      type: "webSearch";
      id: string;
      query: string;
      action: unknown;
    }
  | {
      type: string;
      id: string;
      [key: string]: unknown;
    };

export type CodexTurn = {
  id: string;
  items: CodexThreadItem[];
  status: TurnStatus;
  error: TurnError | null;
  startedAt: number | null;
  completedAt: number | null;
  durationMs: number | null;
};

export type CodexThread = {
  id: string;
  forkedFromId?: string | null;
  preview: string;
  createdAt: number;
  updatedAt: number;
  status: CodexThreadStatus;
  path: string | null;
  cwd: string;
  source: string;
  name: string | null;
  turns: CodexTurn[];
};

export type ThreadStartParams = {
  cwd: string;
  approvalPolicy: AskForApproval;
  sandbox: SandboxMode;
  developerInstructions: string;
  serviceName: string;
  experimentalRawEvents?: boolean;
  persistExtendedHistory?: boolean;
};

export type ThreadStartResponse = {
  thread: CodexThread;
};

export type ThreadResumeParams = {
  threadId: string;
  persistExtendedHistory?: boolean;
};

export type ThreadResumeResponse = {
  thread: CodexThread;
  [key: string]: unknown;
};

export type ThreadReadParams = {
  threadId: string;
  includeTurns: boolean;
};

export type ThreadReadResponse = {
  thread: CodexThread;
};

export type ThreadLoadedListParams = {
  cursor?: string | null;
  limit?: number | null;
};

export type ThreadLoadedListResponse = {
  data: string[];
  nextCursor: string | null;
};

export type TurnStartParams = {
  threadId: string;
  input: UserInput[];
};

export type TurnStartResponse = {
  turn: CodexTurn;
};

export type ThreadStartedNotification = {
  thread: CodexThread;
};

export type ThreadStatusChangedNotification = {
  threadId: string;
  status: CodexThreadStatus;
};

export type ThreadNameUpdatedNotification = {
  threadId: string;
  threadName?: string;
};

export type TurnStartedNotification = {
  threadId: string;
  turn: CodexTurn;
};

export type TurnCompletedNotification = {
  threadId: string;
  turn: CodexTurn;
};

export type TurnDiffUpdatedNotification = {
  threadId: string;
  turnId: string;
  diff: string;
};

export type ItemStartedNotification = {
  threadId: string;
  turnId: string;
  item: CodexThreadItem;
};

export type AgentMessageDeltaNotification = {
  threadId: string;
  turnId: string;
  itemId: string;
  delta: string;
};

export type PlanDeltaNotification = {
  threadId: string;
  turnId: string;
  itemId: string;
  delta: string;
};

export type ReasoningTextDeltaNotification = {
  threadId: string;
  turnId: string;
  itemId: string;
  delta: string;
};

export type CommandExecutionOutputDeltaNotification = {
  threadId: string;
  turnId: string;
  itemId: string;
  delta: string;
};

export type TerminalInteractionNotification = {
  threadId: string;
  turnId: string;
  itemId: string;
  stdin: string;
};

export type FileChangeOutputDeltaNotification = {
  threadId: string;
  turnId: string;
  itemId: string;
  delta: string;
};

export type ItemCompletedNotification = {
  threadId: string;
  turnId: string;
  item: CodexThreadItem;
};

export type GuardianApprovalReview = {
  status: string;
  riskLevel: string | null;
  userAuthorization: string | null;
  rationale: string | null;
};

export type GuardianApprovalReviewAction =
  | {
      type: "command";
      source: string;
      command: string;
      cwd: string;
    }
  | {
      type: "execve";
      source: string;
      program: string;
      argv: string[];
      cwd: string;
    }
  | {
      type: "applyPatch";
      cwd: string;
      files: string[];
    }
  | {
      type: "networkAccess";
      target: string;
      host: string;
      protocol: string;
      port: number;
    }
  | {
      type: "mcpToolCall";
      server: string;
      toolName: string;
      connectorId: string | null;
      connectorName: string | null;
      toolTitle: string | null;
    };

export type ItemGuardianApprovalReviewStartedNotification = {
  threadId: string;
  turnId: string;
  targetItemId: string;
  review: GuardianApprovalReview;
  action: GuardianApprovalReviewAction;
};

export type ItemGuardianApprovalReviewCompletedNotification = {
  threadId: string;
  turnId: string;
  targetItemId: string;
  review: GuardianApprovalReview;
  action: GuardianApprovalReviewAction;
};

export type ErrorNotification = {
  threadId?: string;
  turnId?: string;
  error: TurnError;
  willRetry: boolean;
};

export function isJsonRpcSuccess(message: JsonRpcMessage): message is JsonRpcSuccess<unknown> {
  return "id" in message && "result" in message;
}

export function isJsonRpcFailure(message: JsonRpcMessage): message is JsonRpcFailure {
  return "id" in message && "error" in message;
}

export function isJsonRpcNotification(
  message: JsonRpcMessage,
): message is JsonRpcNotification<unknown> {
  return "method" in message && !("id" in message);
}
