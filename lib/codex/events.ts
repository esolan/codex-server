import type {
  CodexThread,
  CodexThreadItem,
  CodexThreadStatus,
  GuardianApprovalReview,
  GuardianApprovalReviewAction,
} from "./protocol";

export type CodexProcessStatus = "starting" | "ready" | "restarting" | "stopped";

export type CodexItemDeltaSource =
  | "agent_message"
  | "plan"
  | "reasoning"
  | "command_execution"
  | "terminal"
  | "file_change";

export type CodexClientEvent =
  | {
      type: "process.status";
      timestamp: number;
      status: CodexProcessStatus;
      detail: string;
    }
  | {
      type: "process.log";
      timestamp: number;
      message: string;
    }
  | {
      type: "thread.started";
      timestamp: number;
      thread: CodexThread;
    }
  | {
      type: "thread.status.changed";
      timestamp: number;
      threadId: string;
      status: CodexThreadStatus;
    }
  | {
      type: "thread.name.updated";
      timestamp: number;
      threadId: string;
      name: string | null;
    }
  | {
      type: "turn.started";
      timestamp: number;
      threadId: string;
      turnId: string;
      status: string;
      startedAt: number | null;
    }
  | {
      type: "turn.completed";
      timestamp: number;
      threadId: string;
      turnId: string;
      status: string;
      completedAt: number | null;
      durationMs: number | null;
      error: string | null;
    }
  | {
      type: "turn.diff.updated";
      timestamp: number;
      threadId: string;
      turnId: string;
      diff: string;
    }
  | {
      type: "item.started";
      timestamp: number;
      threadId: string;
      turnId: string;
      item: CodexThreadItem;
    }
  | {
      type: "item.delta";
      timestamp: number;
      threadId: string;
      turnId: string;
      itemId: string;
      source: CodexItemDeltaSource;
      delta: string;
    }
  | {
      type: "item.completed";
      timestamp: number;
      threadId: string;
      turnId: string;
      item: CodexThreadItem;
    }
  | {
      type: "approval.review";
      timestamp: number;
      phase: "started" | "completed";
      threadId: string;
      turnId: string;
      targetItemId: string;
      review: GuardianApprovalReview;
      action: GuardianApprovalReviewAction;
    }
  | {
      type: "error";
      timestamp: number;
      threadId?: string;
      turnId?: string;
      message: string;
      detail?: string | null;
    };
