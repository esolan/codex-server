import type { CodexClientEvent } from "./events";
import { getCodexClient } from "./client";
import { CodexApiError } from "./errors";
import type {
  CodexSseEnvelope,
  CodexThreadDetail,
  CodexInteractionDecision,
  CodexInteractionRequest,
  CodexInteractionResponsePayload,
  CodexThreadSummary,
  CodexTimelineEntry,
} from "./remote";
import {
  createApprovalEntry,
  createAssistantMessageEntry,
  createDiffEntry,
  createErrorEntry,
  createFileChangeEntry,
  createInteractionRequestEntry,
  createLogEntry,
  createPlaceholderThreadSummary,
  createTurnCompletedEntry,
  createTurnStartedEntry,
  createUserMessageEntry,
  describeApprovalAction,
  flattenUserInputs,
  mapThreadStatus,
  normalizeFileChanges,
  normalizeThreadSummary,
  normalizeThreadTimeline,
} from "./remote";
import { validateControlledPrompt } from "./safety";

type SessionState = {
  sessionId: string;
  activeThreadId: string | null;
};

type ThreadState = {
  summary: CodexThreadSummary;
  timeline: CodexTimelineEntry[];
  entryPositions: Map<string, number>;
  interactions: Map<string, CodexInteractionRequest>;
  subscribers: Map<string, (envelope: CodexSseEnvelope) => void>;
  eventBuffer: CodexSseEnvelope[];
  nextEventId: number;
};

const THREAD_EVENT_BUFFER_SIZE = 250;
const CODEX_SERVICE_VERSION = 5;
const SUPPORTED_INTERACTION_DECISIONS = new Set<CodexInteractionDecision>([
  "accept",
  "acceptForSession",
  "decline",
  "cancel",
]);

export class CodexService {
  private readonly sessions = new Map<string, SessionState>();
  private readonly threads = new Map<string, ThreadState>();
  private subscribedClient: ReturnType<typeof getCodexClient> | null = null;
  private unsubscribeFromClient: (() => void) | null = null;

  constructor() {
    this.ensureClientSubscription();
  }

  private getClient() {
    this.ensureClientSubscription();
    return getCodexClient();
  }

  private ensureClientSubscription(): void {
    const client = getCodexClient();

    if (this.subscribedClient === client) {
      return;
    }

    this.unsubscribeFromClient?.();
    this.subscribedClient = client;
    this.unsubscribeFromClient = client.subscribeToEvents((event) => {
      this.routeEvent(event);
    });
  }

  async startThread() {
    throw new CodexApiError(
      410,
      "The cloud relay does not create new Codex threads. Attach to an existing desktop thread instead.",
    );
  }

  async listThreads(sessionId: string): Promise<{
    activeThreadId: string | null;
    threads: CodexThreadSummary[];
  }> {
    const session = this.getOrCreateSession(sessionId);
    let summaries: CodexThreadSummary[];

    try {
      const threads = await this.getClient().listThreads();

      summaries = threads
        .map((thread) => normalizeThreadSummary(thread))
        .sort((left, right) => right.lastUpdated - left.lastUpdated);
    } catch (error) {
      if (this.threads.size === 0) {
        throw error;
      }

      summaries = [...this.threads.values()]
        .map((thread) => thread.summary)
        .sort((left, right) => right.lastUpdated - left.lastUpdated);
    }

    for (const summary of summaries) {
      const state = this.getOrCreateThreadState(summary.threadId);
      state.summary = summary;
    }

    if (
      session.activeThreadId !== null &&
      !summaries.some((thread) => thread.threadId === session.activeThreadId)
    ) {
      session.activeThreadId = null;
    }

    return {
      activeThreadId: session.activeThreadId,
      threads: summaries,
    };
  }

  async getThread(sessionId: string, threadId: string): Promise<CodexThreadDetail> {
    const session = this.getOrCreateSession(sessionId);
    try {
      const response = await this.getClient().getThread(threadId);
      const summary = normalizeThreadSummary(response.thread);
      const timeline = normalizeThreadTimeline(response.thread);
      const state = this.getOrCreateThreadState(threadId);

      session.activeThreadId = threadId;
      this.replaceThreadState(state, summary, timeline);

      return {
        thread: state.summary,
        timeline: [...state.timeline],
      };
    } catch (error) {
      const state = this.threads.get(threadId);

      if (!state || state.timeline.length === 0) {
        throw error;
      }

      session.activeThreadId = threadId;
      return {
        thread: state.summary,
        timeline: [...state.timeline],
      };
    }
  }

  async sendMessage(sessionId: string, threadId: string, input: string) {
    const session = this.getOrCreateSession(sessionId);
    const prompt = validateControlledPrompt(input);
    const state = this.getOrCreateThreadState(threadId);

    if (state.timeline.length === 0) {
      await this.getThread(sessionId, threadId);
    }

    const response = await this.getClient().sendMessage(threadId, prompt);
    session.activeThreadId = threadId;
    state.summary = {
      ...state.summary,
      status: "running",
      protocolStatus: "active",
      waitingOn: [],
      lastUpdated: Date.now(),
    };
    this.publishEntry(
      state,
      createUserMessageEntry({
        id: `turn:${response.turn.id}:user:pending`,
        threadId,
        turnId: response.turn.id,
        timestamp: Date.now(),
        text: prompt,
      }),
    );

    return {
      threadId,
      turn: response.turn,
    };
  }

  async interruptTurn(sessionId: string, threadId: string, turnId: string) {
    const session = this.getOrCreateSession(sessionId);
    const state = this.getOrCreateThreadState(threadId);

    session.activeThreadId = threadId;
    await this.getClient().interruptTurn(threadId, turnId);

    state.summary = {
      ...state.summary,
      lastUpdated: Date.now(),
    };
  }

  async respondToInteraction(
    sessionId: string,
    threadId: string,
    requestId: string,
    payload: CodexInteractionResponsePayload,
  ) {
    const session = this.getOrCreateSession(sessionId);
    const state = this.getOrCreateThreadState(threadId);
    const interaction = state.interactions.get(requestId);

    if (!interaction) {
      throw new CodexApiError(404, "That Codex action request is no longer available.");
    }

    if (interaction.requestType === "user_input") {
      if (payload.type !== "user_input") {
        throw new CodexApiError(400, "This request expects user input answers.");
      }

      const nextAnswers: Record<string, string[]> = {};
      for (const question of interaction.questions) {
        const answers = payload.answers[question.id]?.filter((value) => value.trim().length > 0);
        if (!answers || answers.length === 0) {
          throw new CodexApiError(400, `Missing an answer for ${question.header}.`);
        }

        nextAnswers[question.id] = answers;
      }

      await this.getClient().respondToInteraction(threadId, requestId, {
        type: "user_input",
        answers: nextAnswers,
      });
    } else {
      if (payload.type !== "decision") {
        throw new CodexApiError(400, "This request expects an approval decision.");
      }

      if (
        !interaction.availableDecisions.some(
          (decision) => decision === payload.decision,
        )
      ) {
        throw new CodexApiError(400, "That decision is not available for this request.");
      }

      await this.getClient().respondToInteraction(threadId, requestId, payload);
    }

    session.activeThreadId = threadId;
    const submittedRequest: CodexInteractionRequest = {
      ...interaction,
      status: "submitted",
    };

    state.interactions.set(requestId, submittedRequest);
    this.publishEntry(
      state,
      createInteractionRequestEntry({
        id: this.getInteractionEntryId(requestId),
        threadId,
        turnId: interaction.turnId,
        timestamp: Date.now(),
        request: submittedRequest,
      }),
    );
  }

  subscribeToThread(
    sessionId: string,
    threadId: string,
    callback: (envelope: CodexSseEnvelope) => void,
    lastEventId?: string | null,
  ): () => void {
    const session = this.getOrCreateSession(sessionId);
    const thread = this.getOrCreateThreadState(threadId);
    const subscriptionId = crypto.randomUUID();
    const lastSeenEventId = lastEventId ? Number(lastEventId) : Number.NaN;

    session.activeThreadId = threadId;

    if (!Number.isNaN(lastSeenEventId)) {
      for (const envelope of thread.eventBuffer) {
        if (Number(envelope.id) > lastSeenEventId) {
          callback(envelope);
        }
      }
    }

    thread.subscribers.set(subscriptionId, callback);

    return () => {
      thread.subscribers.delete(subscriptionId);
    };
  }

  private getOrCreateSession(sessionId: string): SessionState {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      return existing;
    }

    const session: SessionState = {
      sessionId,
      activeThreadId: null,
    };

    this.sessions.set(sessionId, session);
    return session;
  }

  private getOrCreateThreadState(threadId: string): ThreadState {
    const existing = this.threads.get(threadId);
    if (existing) {
      return existing;
    }

    const state: ThreadState = {
      summary: createPlaceholderThreadSummary(threadId),
      timeline: [],
      entryPositions: new Map(),
      interactions: new Map(),
      subscribers: new Map(),
      eventBuffer: [],
      nextEventId: 1,
    };

    this.threads.set(threadId, state);
    return state;
  }

  private replaceThreadState(
    state: ThreadState,
    summary: CodexThreadSummary,
    timeline: CodexTimelineEntry[],
  ): void {
    const liveInteractionEntries = state.timeline.filter(
      (entry): entry is Extract<CodexTimelineEntry, { kind: "interaction_request" }> =>
        entry.kind === "interaction_request",
    );

    state.summary = summary;
    state.timeline = [...timeline, ...liveInteractionEntries].sort(
      (left, right) => left.timestamp - right.timestamp,
    );
    state.entryPositions = new Map(
      state.timeline.map((entry, index) => [entry.id, index]),
    );
  }

  private routeEvent(event: CodexClientEvent): void {
    switch (event.type) {
      case "process.status":
      case "process.log":
        return;
      case "thread.started": {
        const summary = normalizeThreadSummary(event.thread);
        const state = this.getOrCreateThreadState(summary.threadId);

        state.summary = summary;
        return;
      }
      case "thread.status.changed": {
        const state = this.getOrCreateThreadState(event.threadId);
        const status = mapThreadStatus(event.status);

        state.summary = {
          ...state.summary,
          status: status.runState,
          protocolStatus: status.protocolStatus,
          waitingOn: status.waitingOn,
          lastUpdated: event.timestamp,
        };
        return;
      }
      case "thread.name.updated": {
        const state = this.getOrCreateThreadState(event.threadId);

        state.summary = {
          ...state.summary,
          name: event.name,
          title:
            event.name?.trim() ||
            state.summary.preview.trim() ||
            state.summary.threadId,
          lastUpdated: event.timestamp,
        };
        return;
      }
      case "turn.started": {
        const state = this.getOrCreateThreadState(event.threadId);

        state.summary = {
          ...state.summary,
          status: "running",
          protocolStatus: "active",
          waitingOn: [],
          lastUpdated: event.timestamp,
        };
        this.publishEntry(
          state,
          createTurnStartedEntry({
            id: `turn:${event.turnId}:started`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            status: event.status,
            label: "Turn started",
          }),
        );
        return;
      }
      case "turn.completed": {
        const state = this.getOrCreateThreadState(event.threadId);

        state.summary = {
          ...state.summary,
          status: "complete",
          protocolStatus: "idle",
          waitingOn: [],
          lastUpdated: event.timestamp,
        };
        this.publishEntry(
          state,
          createTurnCompletedEntry({
            id: `turn:${event.turnId}:completed`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            status: event.status,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            error: event.error,
          }),
        );
        return;
      }
      case "turn.diff.updated": {
        const state = this.getOrCreateThreadState(event.threadId);

        state.summary = {
          ...state.summary,
          lastUpdated: event.timestamp,
        };
        this.publishEntry(
          state,
          createDiffEntry({
            id: `turn:${event.turnId}:diff`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            diff: event.diff,
          }),
        );
        return;
      }
      case "item.started":
        this.handleItemStarted(event);
        return;
      case "item.delta":
        this.handleItemDelta(event);
        return;
      case "item.completed":
        this.handleItemCompleted(event);
        return;
      case "approval.review": {
        const state = this.getOrCreateThreadState(event.threadId);

        state.summary = {
          ...state.summary,
          lastUpdated: event.timestamp,
        };
        this.publishEntry(
          state,
          createApprovalEntry({
            id: `turn:${event.turnId}:approval:${event.targetItemId}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            targetItemId: event.targetItemId,
            phase: event.phase,
            reviewStatus: event.review.status,
            riskLevel: event.review.riskLevel,
            rationale: event.review.rationale,
            action: describeApprovalAction(event.action),
          }),
        );
        return;
      }
      case "interaction.requested": {
        const state = this.getOrCreateThreadState(event.threadId);
        const interaction = this.normalizeInteractionRequest(event);

        state.interactions.set(interaction.requestId, interaction);
        state.summary = {
          ...state.summary,
          lastUpdated: event.timestamp,
        };
        this.publishEntry(
          state,
          createInteractionRequestEntry({
            id: this.getInteractionEntryId(interaction.requestId),
            threadId: event.threadId,
            turnId: interaction.turnId,
            timestamp: event.timestamp,
            request: interaction,
          }),
        );
        return;
      }
      case "interaction.resolved": {
        const state = this.getOrCreateThreadState(event.threadId);
        const interaction = state.interactions.get(event.requestId);

        if (!interaction) {
          return;
        }

        const resolvedRequest: CodexInteractionRequest = {
          ...interaction,
          status: "resolved",
        };
        state.interactions.set(event.requestId, resolvedRequest);
        this.publishEntry(
          state,
          createInteractionRequestEntry({
            id: this.getInteractionEntryId(event.requestId),
            threadId: event.threadId,
            turnId: resolvedRequest.turnId,
            timestamp: event.timestamp,
            request: resolvedRequest,
          }),
        );
        return;
      }
      case "error": {
        if (!event.threadId) {
          return;
        }

        const state = this.getOrCreateThreadState(event.threadId);
        state.summary = {
          ...state.summary,
          lastUpdated: event.timestamp,
        };
        this.publishEntry(
          state,
          createErrorEntry({
            id: `error:${event.threadId}:${event.turnId ?? "thread"}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            message: event.message,
            detail: event.detail,
          }),
        );
      }
    }
  }

  private handleItemStarted(event: Extract<CodexClientEvent, { type: "item.started" }>): void {
    const state = this.getOrCreateThreadState(event.threadId);

    state.summary = {
      ...state.summary,
      lastUpdated: event.timestamp,
    };

    switch (event.item.type) {
      case "agentMessage": {
        const item = event.item as Extract<
          typeof event.item,
          { type: "agentMessage" }
        >;
        this.publishEntry(
          state,
          createAssistantMessageEntry({
            id: `turn:${event.turnId}:assistant:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            text: item.text,
            phase: item.phase,
          }),
        );
        return;
      }
      case "commandExecution": {
        const item = event.item as Extract<
          typeof event.item,
          { type: "commandExecution" }
        >;
        this.publishEntry(
          state,
          createLogEntry({
            id: `turn:${event.turnId}:command:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            itemId: item.id,
            source: "command_execution",
            label: item.command,
            message: item.aggregatedOutput ?? "",
            command: item.command,
            cwd: item.cwd,
            exitCode: item.exitCode,
            durationMs: item.durationMs,
          }),
        );
        return;
      }
      case "fileChange": {
        const item = event.item as Extract<typeof event.item, { type: "fileChange" }>;
        this.publishEntry(
          state,
          createFileChangeEntry({
            id: `turn:${event.turnId}:file:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            itemId: item.id,
            status: item.status,
            changes: normalizeFileChanges(item.changes),
            delta: null,
          }),
        );
        return;
      }
      case "plan": {
        const item = event.item as Extract<typeof event.item, { type: "plan" }>;
        this.publishEntry(
          state,
          createLogEntry({
            id: `turn:${event.turnId}:plan:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            itemId: item.id,
            source: "plan",
            label: "Plan",
            message: item.text,
          }),
        );
        return;
      }
      case "reasoning": {
        const item = event.item as Extract<typeof event.item, { type: "reasoning" }>;
        this.publishEntry(
          state,
          createLogEntry({
            id: `turn:${event.turnId}:reasoning:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            itemId: item.id,
            source: "reasoning",
            label: "Reasoning",
            message: [...item.summary, ...item.content].join("\n\n"),
          }),
        );
        return;
      }
      default:
        return;
    }
  }

  private handleItemDelta(event: Extract<CodexClientEvent, { type: "item.delta" }>): void {
    const state = this.getOrCreateThreadState(event.threadId);
    const timestamp = event.timestamp;

    state.summary = {
      ...state.summary,
      lastUpdated: timestamp,
    };

    switch (event.source) {
      case "agent_message": {
        const id = `turn:${event.turnId}:assistant:${event.itemId}`;
        const existing = this.getTimelineEntry(state, id);
        const text =
          existing?.kind === "assistant_message" ? existing.text + event.delta : event.delta;

        this.publishEntry(
          state,
          createAssistantMessageEntry({
            id,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp,
            text,
            phase: existing?.kind === "assistant_message" ? existing.phase : null,
          }),
        );
        return;
      }
      case "plan":
      case "reasoning":
      case "command_execution":
      case "terminal": {
        const sourceMap = {
          plan: "plan",
          reasoning: "reasoning",
          command_execution: "command_execution",
          terminal: "terminal",
        } as const;
        const labelMap = {
          plan: "Plan",
          reasoning: "Reasoning",
          command_execution: "Command output",
          terminal: "Terminal input",
        } as const;
        const idPrefix =
          event.source === "command_execution" ? "command" : event.source;
        const id = `turn:${event.turnId}:${idPrefix}:${event.itemId}`;
        const existing = this.getTimelineEntry(state, id);
        const message =
          existing?.kind === "log" ? existing.message + event.delta : event.delta;

        this.publishEntry(
          state,
          createLogEntry({
            id,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp,
            itemId: event.itemId,
            source: sourceMap[event.source],
            label: existing?.kind === "log" ? existing.label : labelMap[event.source],
            message,
            command: existing?.kind === "log" ? existing.command : undefined,
            cwd: existing?.kind === "log" ? existing.cwd : undefined,
            exitCode: existing?.kind === "log" ? existing.exitCode : undefined,
            durationMs: existing?.kind === "log" ? existing.durationMs : undefined,
          }),
        );
        return;
      }
      case "file_change": {
        const id = `turn:${event.turnId}:file:${event.itemId}`;
        const existing = this.getTimelineEntry(state, id);
        const delta =
          existing?.kind === "file_change"
            ? `${existing.delta ?? ""}${event.delta}`
            : event.delta;

        this.publishEntry(
          state,
          createFileChangeEntry({
            id,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp,
            itemId: event.itemId,
            status: existing?.kind === "file_change" ? existing.status : "inProgress",
            changes: existing?.kind === "file_change" ? existing.changes : [],
            delta,
          }),
        );
      }
    }
  }

  private handleItemCompleted(
    event: Extract<CodexClientEvent, { type: "item.completed" }>,
  ): void {
    const state = this.getOrCreateThreadState(event.threadId);

    state.summary = {
      ...state.summary,
      lastUpdated: event.timestamp,
    };

    switch (event.item.type) {
      case "agentMessage": {
        const item = event.item as Extract<
          typeof event.item,
          { type: "agentMessage" }
        >;
        this.publishEntry(
          state,
          createAssistantMessageEntry({
            id: `turn:${event.turnId}:assistant:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            text: item.text,
            phase: item.phase,
          }),
        );
        return;
      }
      case "commandExecution": {
        const item = event.item as Extract<
          typeof event.item,
          { type: "commandExecution" }
        >;
        this.publishEntry(
          state,
          createLogEntry({
            id: `turn:${event.turnId}:command:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            itemId: item.id,
            source: "command_execution",
            label: item.command,
            message: item.aggregatedOutput ?? "",
            command: item.command,
            cwd: item.cwd,
            exitCode: item.exitCode,
            durationMs: item.durationMs,
          }),
        );
        return;
      }
      case "fileChange": {
        const item = event.item as Extract<typeof event.item, { type: "fileChange" }>;
        const existing = this.getTimelineEntry(
          state,
          `turn:${event.turnId}:file:${item.id}`,
        );
        this.publishEntry(
          state,
          createFileChangeEntry({
            id: `turn:${event.turnId}:file:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            itemId: item.id,
            status: item.status,
            changes: normalizeFileChanges(item.changes),
            delta: existing?.kind === "file_change" ? existing.delta : null,
          }),
        );
        return;
      }
      case "plan": {
        const item = event.item as Extract<typeof event.item, { type: "plan" }>;
        this.publishEntry(
          state,
          createLogEntry({
            id: `turn:${event.turnId}:plan:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            itemId: item.id,
            source: "plan",
            label: "Plan",
            message: item.text,
          }),
        );
        return;
      }
      case "reasoning": {
        const item = event.item as Extract<typeof event.item, { type: "reasoning" }>;
        this.publishEntry(
          state,
          createLogEntry({
            id: `turn:${event.turnId}:reasoning:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            itemId: item.id,
            source: "reasoning",
            label: "Reasoning",
            message: [...item.summary, ...item.content].join("\n\n"),
          }),
        );
        return;
      }
      case "userMessage": {
        const item = event.item as Extract<typeof event.item, { type: "userMessage" }>;
        const text = flattenUserInputs(item.content);

        if (!text) {
          return;
        }

        this.publishEntry(
          state,
          createUserMessageEntry({
            id: `turn:${event.turnId}:user:${item.id}`,
            threadId: event.threadId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            text,
          }),
        );
      }
    }
  }

  private getTimelineEntry(state: ThreadState, entryId: string): CodexTimelineEntry | null {
    const index = state.entryPositions.get(entryId);

    if (index === undefined) {
      return null;
    }

    return state.timeline[index] ?? null;
  }

  private getInteractionEntryId(requestId: string): string {
    return `interaction:${requestId}`;
  }

  private normalizeInteractionRequest(
    event: Extract<CodexClientEvent, { type: "interaction.requested" }>,
  ): CodexInteractionRequest {
    switch (event.request.requestType) {
      case "command_approval":
        {
          const availableDecisions = event.request.availableDecisions.filter((decision) =>
            SUPPORTED_INTERACTION_DECISIONS.has(decision as CodexInteractionDecision),
          ) as CodexInteractionDecision[];

        return {
          requestId: event.request.requestId,
          turnId: event.turnId,
          itemId: event.request.itemId,
          requestType: "command_approval",
          status: "pending",
          reason: event.request.reason,
          command: event.request.command,
          cwd: event.request.cwd,
          availableDecisions:
            availableDecisions.length > 0 ? availableDecisions : ["accept", "decline"],
        };
        }
      case "file_change_approval":
        {
          const availableDecisions = event.request.availableDecisions.filter((decision) =>
            SUPPORTED_INTERACTION_DECISIONS.has(decision as CodexInteractionDecision),
          ) as CodexInteractionDecision[];

        return {
          requestId: event.request.requestId,
          turnId: event.turnId,
          itemId: event.request.itemId,
          requestType: "file_change_approval",
          status: "pending",
          reason: event.request.reason,
          grantRoot: event.request.grantRoot,
          availableDecisions:
            availableDecisions.length > 0 ? availableDecisions : ["accept", "decline"],
        };
        }
      case "permissions_request":
        return {
          requestId: event.request.requestId,
          turnId: event.turnId,
          itemId: event.request.itemId,
          requestType: "permissions_request",
          status: "pending",
          reason: event.request.reason,
          permissions: {
            networkEnabled: event.request.permissions.network?.enabled ?? null,
            fileReadPaths: event.request.permissions.fileSystem?.read ?? [],
            fileWritePaths: event.request.permissions.fileSystem?.write ?? [],
          },
          availableDecisions: event.request.availableScopes.includes("session")
            ? ["accept", "acceptForSession"]
            : ["accept"],
        };
      case "user_input":
        return {
          requestId: event.request.requestId,
          turnId: event.turnId,
          itemId: event.request.itemId,
          requestType: "user_input",
          status: "pending",
          questions: event.request.questions.map((question) => ({
            id: question.id,
            header: question.header,
            question: question.question,
            isOther: question.isOther,
            isSecret: question.isSecret,
            options: question.options ?? [],
          })),
        };
    }
  }

  private publishEntry(state: ThreadState, entry: CodexTimelineEntry): void {
    const existingIndex = state.entryPositions.get(entry.id);

    state.summary = {
      ...state.summary,
      lastUpdated: Math.max(state.summary.lastUpdated, entry.timestamp),
    };

    if (existingIndex === undefined) {
      state.entryPositions.set(entry.id, state.timeline.length);
      state.timeline.push(entry);
    } else {
      state.timeline[existingIndex] = entry;
    }

    const envelope: CodexSseEnvelope = {
      id: String(state.nextEventId++),
      threadId: state.summary.threadId,
      thread: state.summary,
      entry,
    };

    state.eventBuffer.push(envelope);
    if (state.eventBuffer.length > THREAD_EVENT_BUFFER_SIZE) {
      state.eventBuffer.splice(
        0,
        state.eventBuffer.length - THREAD_EVENT_BUFFER_SIZE,
      );
    }

    for (const subscriber of state.subscribers.values()) {
      subscriber(envelope);
    }
  }
}

declare global {
  var __codexService__: unknown;
  var __codexServiceVersion__: number | undefined;
}

function hasCurrentCodexServiceShape(value: unknown): value is CodexService {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  return (
    typeof Reflect.get(value, "startThread") === "function" &&
    typeof Reflect.get(value, "listThreads") === "function" &&
    typeof Reflect.get(value, "getThread") === "function" &&
    typeof Reflect.get(value, "sendMessage") === "function" &&
    typeof Reflect.get(value, "interruptTurn") === "function" &&
    typeof Reflect.get(value, "respondToInteraction") === "function" &&
    typeof Reflect.get(value, "subscribeToThread") === "function"
  );
}

export function getCodexService(): CodexService {
  const existing = globalThis.__codexService__;
  const isCurrentVersion = globalThis.__codexServiceVersion__ === CODEX_SERVICE_VERSION;

  if (!isCurrentVersion || !hasCurrentCodexServiceShape(existing)) {
    globalThis.__codexService__ = new CodexService();
    globalThis.__codexServiceVersion__ = CODEX_SERVICE_VERSION;
  }

  return globalThis.__codexService__ as CodexService;
}
