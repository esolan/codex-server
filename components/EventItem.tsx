"use client";

import { useState } from "react";

import type {
  CodexInteractionDecision,
  CodexInteractionResponsePayload,
  CodexTimelineEntry,
  CodexUserInputQuestion,
} from "@/lib/codex/remote";

import { DiffViewer } from "./DiffViewer";

type EventItemProps = {
  activeActionId: string | null;
  entry: CodexTimelineEntry;
  onResolveInteraction: (
    requestId: string,
    payload: CodexInteractionResponsePayload,
  ) => Promise<void>;
};

function formatTimestamp(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(timestamp);
}

function renderMeta(entry: CodexTimelineEntry): string | null {
  switch (entry.kind) {
    case "user_message":
    case "assistant_message":
      return null;
    case "turn_started":
      return entry.status;
    case "log":
      return entry.command ? `${entry.command}${entry.cwd ? ` / ${entry.cwd}` : ""}` : null;
    case "file_change":
      return entry.status;
    case "diff":
      return "working diff";
    case "approval":
      return entry.reviewStatus;
    case "interaction_request":
      return entry.request.status;
    case "turn_completed":
      return entry.durationMs ? `${Math.round(entry.durationMs / 1000)}s` : entry.status;
    case "error":
      return "error";
  }
}

function formatDecisionLabel(decision: CodexInteractionDecision): string {
  switch (decision) {
    case "accept":
      return "Approve once";
    case "acceptForSession":
      return "Approve session";
    case "decline":
      return "Decline";
    case "cancel":
      return "Cancel";
  }
}

function getDecisionButtonClasses(decision: CodexInteractionDecision): string {
  switch (decision) {
    case "accept":
    case "acceptForSession":
      return "border-emerald-400/30 bg-emerald-500/10 text-emerald-100 hover:border-emerald-300/50 hover:bg-emerald-500/15";
    case "decline":
      return "border-rose-400/30 bg-rose-500/10 text-rose-100 hover:border-rose-300/50 hover:bg-rose-500/15";
    case "cancel":
      return "border-white/10 bg-white/[0.04] text-slate-200 hover:border-white/20 hover:bg-white/[0.07]";
  }
}

function buildInitialQuestionValues(questions: CodexUserInputQuestion[]): Record<string, string> {
  return Object.fromEntries(questions.map((question) => [question.id, ""]));
}

function getLogPreview(message: string): { preview: string; truncated: boolean } {
  const normalized = message.trimEnd();

  if (!normalized) {
    return {
      preview: "",
      truncated: false,
    };
  }

  const lines = normalized.split(/\r?\n/);
  const previewLines = lines.slice(0, 8);
  let preview = previewLines.join("\n");
  let truncated = lines.length > previewLines.length;

  if (preview.length > 720) {
    preview = preview.slice(0, 720).trimEnd();
    truncated = true;
  }

  if (truncated) {
    preview = `${preview}\n...`;
  }

  return {
    preview,
    truncated,
  };
}

export function EventItem({
  activeActionId,
  entry,
  onResolveInteraction,
}: EventItemProps) {
  const [logExpanded, setLogExpanded] = useState(false);
  const [questionValues, setQuestionValues] = useState<Record<string, string>>(
    entry.kind === "interaction_request" && entry.request.requestType === "user_input"
      ? buildInitialQuestionValues(entry.request.questions)
      : {},
  );
  const meta = renderMeta(entry);
  const logPreview = entry.kind === "log" ? getLogPreview(entry.message) : null;
  const isSubmittingInteraction =
    entry.kind === "interaction_request" && activeActionId === entry.request.requestId;
  const userInputRequest =
    entry.kind === "interaction_request" && entry.request.requestType === "user_input"
      ? entry.request
      : null;
  const approvalRequest =
    entry.kind === "interaction_request" && entry.request.requestType !== "user_input"
      ? entry.request
      : null;

  return (
    <article className="rounded-[1.75rem] border border-white/10 bg-white/[0.03] p-4 shadow-[0_18px_50px_rgba(2,6,23,0.24)]">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs uppercase tracking-[0.22em] text-slate-500">
          <span>{entry.kind.replace(/_/g, " ")}</span>
          {meta ? <span className="text-slate-400">{meta}</span> : null}
        </div>
        <span className="text-xs text-slate-500">{formatTimestamp(entry.timestamp)}</span>
      </div>

      {entry.kind === "user_message" ? (
        <div className="space-y-3">
          <div className="text-sm font-medium text-slate-200">Prompt</div>
          <div className="whitespace-pre-wrap text-sm leading-6 text-white">{entry.text}</div>
        </div>
      ) : null}

      {entry.kind === "assistant_message" ? (
        <div className="space-y-3">
          <div className="text-sm font-medium text-slate-200">Codex</div>
          <div className="whitespace-pre-wrap text-sm leading-6 text-slate-100">
            {entry.text || "Waiting for output..."}
          </div>
        </div>
      ) : null}

      {entry.kind === "turn_started" ? (
        <div className="rounded-2xl bg-cyan-500/10 px-3 py-3 text-sm text-cyan-100">
          {entry.label}
        </div>
      ) : null}

      {entry.kind === "log" ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="text-sm font-medium text-slate-200">{entry.label}</div>
            {logPreview?.truncated ? (
              <button
                type="button"
                onClick={() => {
                  setLogExpanded((current) => !current);
                }}
                className="shrink-0 text-xs font-medium uppercase tracking-[0.18em] text-slate-500 transition hover:text-slate-200"
              >
                {logExpanded ? "Less" : "More"}
              </button>
            ) : null}
          </div>
          <div className="rounded-2xl border border-white/10 bg-slate-950/80 p-3">
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-6 text-slate-200">
              {(logExpanded ? entry.message : logPreview?.preview) || "(no output)"}
            </pre>
          </div>
        </div>
      ) : null}

      {entry.kind === "file_change" ? (
        <div className="space-y-3">
          <div className="text-sm font-medium text-slate-200">File changes</div>
          <div className="space-y-2">
            {entry.changes.map((change) => (
              <div
                key={`${change.path}-${change.movePath ?? ""}`}
                className="rounded-2xl border border-white/10 bg-slate-950/60 p-3"
              >
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className="truncate font-mono text-sm text-slate-100">{change.path}</div>
                  <div className="text-xs uppercase tracking-[0.18em] text-slate-500">
                    {change.kind}
                  </div>
                </div>
                <DiffViewer diff={change.diff} label={change.path} />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {entry.kind === "diff" ? (
        <div className="space-y-3">
          <div className="text-sm font-medium text-slate-200">Turn diff</div>
          <DiffViewer diff={entry.diff} label="Inline diff" />
        </div>
      ) : null}

      {entry.kind === "approval" ? (
        <div className="space-y-3 rounded-2xl border border-amber-400/25 bg-amber-500/10 p-4">
          <div className="text-sm font-medium text-amber-100">Approval review</div>
          <div className="text-sm leading-6 text-amber-50">
            {entry.action}
            {entry.rationale ? ` - ${entry.rationale}` : ""}
          </div>
          <div className="flex flex-wrap gap-2 text-xs uppercase tracking-[0.18em] text-amber-200/80">
            <span>{entry.phase}</span>
            {entry.riskLevel ? <span>{entry.riskLevel}</span> : null}
            <span>{entry.reviewStatus}</span>
          </div>
        </div>
      ) : null}

      {entry.kind === "interaction_request" ? (
        <div className="space-y-4 rounded-2xl border border-red-400/20 bg-red-500/10 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-red-50">
                {entry.request.requestType === "user_input"
                  ? "Input required"
                  : "Approval required"}
              </div>
              <div className="mt-1 text-sm leading-6 text-red-100/90">
                {entry.request.requestType === "command_approval"
                  ? entry.request.reason ??
                    (entry.request.command
                      ? `Allow ${entry.request.command}`
                      : "Codex is asking to run a command.")
                  : entry.request.requestType === "file_change_approval"
                    ? entry.request.reason ??
                      "Codex needs confirmation before applying a file change."
                    : entry.request.requestType === "permissions_request"
                      ? entry.request.reason ??
                        "Codex is requesting extra permissions for this turn."
                      : "Codex is waiting for an answer before it can continue."}
              </div>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] ${
                entry.request.status === "resolved"
                  ? "bg-emerald-500/15 text-emerald-100"
                  : entry.request.status === "submitted"
                    ? "bg-amber-500/15 text-amber-100"
                    : "bg-red-500/15 text-red-100"
              }`}
            >
              {entry.request.status}
            </span>
          </div>

          {entry.request.requestType === "command_approval" ? (
            <div className="rounded-2xl border border-white/10 bg-slate-950/70 p-3 font-mono text-xs leading-6 text-slate-100">
              <div>{entry.request.command ?? "(command unavailable)"}</div>
              {entry.request.cwd ? (
                <div className="mt-2 text-slate-500">{entry.request.cwd}</div>
              ) : null}
            </div>
          ) : null}

          {entry.request.requestType === "file_change_approval" && entry.request.grantRoot ? (
            <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-3 text-sm text-slate-200">
              Grant root: <span className="font-mono text-xs">{entry.request.grantRoot}</span>
            </div>
          ) : null}

          {entry.request.requestType === "permissions_request" ? (
            <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-3 text-sm leading-6 text-slate-200">
              <div>Network: {entry.request.permissions.networkEnabled ? "enabled" : "not requested"}</div>
              {entry.request.permissions.fileReadPaths.length > 0 ? (
                <div className="mt-2">
                  Read: {entry.request.permissions.fileReadPaths.join(", ")}
                </div>
              ) : null}
              {entry.request.permissions.fileWritePaths.length > 0 ? (
                <div className="mt-2">
                  Write: {entry.request.permissions.fileWritePaths.join(", ")}
                </div>
              ) : null}
            </div>
          ) : null}

          {userInputRequest ? (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                const answers = Object.fromEntries(
                  userInputRequest.questions.map((question) => [
                    question.id,
                    [questionValues[question.id]?.trim() ?? ""].filter(Boolean),
                  ]),
                );
                void onResolveInteraction(userInputRequest.requestId, {
                  type: "user_input",
                  answers,
                });
              }}
            >
              {userInputRequest.questions.map((question) => {
                const currentValue = questionValues[question.id] ?? "";
                const options = question.options;
                const selectedOption =
                  currentValue === "__other__"
                    ? "__other__"
                    : options.some((option) => option.label === currentValue)
                      ? currentValue
                      : question.isOther && currentValue
                        ? "__other__"
                        : "";
                const useFreeformInput =
                  options.length === 0 || selectedOption === "__other__";

                return (
                  <div key={question.id} className="space-y-2">
                    <label className="block text-sm font-medium text-red-50">
                      {question.header}
                    </label>
                    <p className="text-sm leading-6 text-red-100/85">{question.question}</p>
                    {options.length > 0 ? (
                      <select
                        value={selectedOption}
                        onChange={(event) => {
                          const nextValue = event.target.value;
                          setQuestionValues((current) => ({
                            ...current,
                            [question.id]: nextValue,
                          }));
                        }}
                        disabled={entry.request.status !== "pending" || isSubmittingInteraction}
                        className="w-full rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-3 text-sm text-white outline-none transition focus:border-red-400/50"
                      >
                        <option value="" disabled>
                          Select an answer
                        </option>
                        {options.map((option) => (
                          <option key={option.label} value={option.label}>
                            {option.label}
                          </option>
                        ))}
                        {question.isOther ? <option value="__other__">Other</option> : null}
                      </select>
                    ) : null}
                    {useFreeformInput ? (
                      <input
                        type={question.isSecret ? "password" : "text"}
                        value={currentValue === "__other__" ? "" : currentValue}
                        onChange={(event) => {
                          setQuestionValues((current) => ({
                            ...current,
                            [question.id]: event.target.value,
                          }));
                        }}
                        disabled={entry.request.status !== "pending" || isSubmittingInteraction}
                        className="w-full rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-3 text-sm text-white outline-none transition focus:border-red-400/50"
                        placeholder="Type your answer"
                      />
                    ) : null}
                  </div>
                );
              })}

              <button
                type="submit"
                disabled={entry.request.status !== "pending" || isSubmittingInteraction}
                className="rounded-full border border-red-300/30 bg-red-500/15 px-4 py-2 text-sm font-semibold text-red-50 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.04] disabled:text-slate-400"
              >
                {isSubmittingInteraction ? "Submitting..." : "Submit response"}
              </button>
            </form>
          ) : approvalRequest && approvalRequest.availableDecisions.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {approvalRequest.availableDecisions.map((decision) => (
                <button
                  key={decision}
                  type="button"
                  onClick={() => {
                    void onResolveInteraction(approvalRequest.requestId, {
                      type: "decision",
                      decision,
                    });
                  }}
                  disabled={approvalRequest.status !== "pending" || isSubmittingInteraction}
                  className={`rounded-full border px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.04] disabled:text-slate-400 ${getDecisionButtonClasses(
                    decision,
                  )}`}
                >
                  {isSubmittingInteraction ? "Submitting..." : formatDecisionLabel(decision)}
                </button>
              ))}
            </div>
          ) : (
            <div className="text-sm text-red-100/75">
              This request cannot be answered from the web client yet.
            </div>
          )}
        </div>
      ) : null}

      {entry.kind === "turn_completed" ? (
        <div
          className={`rounded-2xl px-4 py-3 text-sm ${
            entry.error
              ? "bg-rose-500/12 text-rose-100"
              : "bg-emerald-500/12 text-emerald-100"
          }`}
        >
          {entry.error ? entry.error : `Turn completed with status ${entry.status}.`}
        </div>
      ) : null}

      {entry.kind === "error" ? (
        <div className="rounded-2xl bg-rose-500/12 px-4 py-3 text-sm leading-6 text-rose-100">
          <div>{entry.message}</div>
          {entry.detail ? <div className="mt-2 text-rose-100/80">{entry.detail}</div> : null}
        </div>
      ) : null}
    </article>
  );
}
