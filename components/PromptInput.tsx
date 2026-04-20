"use client";

import type { CodexRateLimits } from "@/lib/codex/remote";

import { useState } from "react";

type PromptInputProps = {
  canCommitAndPush?: boolean;
  disabled?: boolean;
  canStop?: boolean;
  isCommitting?: boolean;
  isRateLimitsLoading?: boolean;
  isRunning?: boolean;
  isSending: boolean;
  rateLimits?: CodexRateLimits | null;
  onCommitAndPush?: () => Promise<void>;
  onSend: (input: string) => Promise<void>;
  onStop?: () => Promise<void>;
  isStopping?: boolean;
};

export function PromptInput({
  canCommitAndPush,
  disabled,
  canStop,
  isCommitting,
  isRateLimitsLoading,
  isRunning,
  isSending,
  rateLimits,
  onCommitAndPush,
  onSend,
  onStop,
  isStopping,
}: PromptInputProps) {
  const [draft, setDraft] = useState("");

  const send = async () => {
    const input = draft.trim();
    if (!input || disabled || isSending || isRunning) {
      return;
    }

    try {
      await onSend(input);
      setDraft("");
    } catch {
      return;
    }
  };

  const usageLine =
    isRateLimitsLoading && !rateLimits
      ? "Usage loading..."
      : `5h ${rateLimits?.fiveHour?.remainingPercent ?? "--"}% remaining • Weekly ${rateLimits?.weekly?.remainingPercent ?? "--"}% remaining`;

  return (
    <div className="sticky bottom-0 z-10 border-t border-white/10 bg-slate-950/90 px-4 py-4 backdrop-blur-xl">
      <div className="mx-auto flex max-w-4xl flex-col gap-3">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              void send();
            }
          }}
          disabled={disabled || isSending || isRunning}
          placeholder={
            isRunning ? "Codex is already working on this thread..." : "Continue this Codex session..."
          }
          className="min-h-28 w-full resize-none rounded-3xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm leading-6 text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-cyan-400/50 focus:bg-white/[0.06] disabled:cursor-not-allowed disabled:bg-white/[0.02] disabled:text-slate-500"
        />

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            {isRunning
              ? "This thread is currently running. Stop it or wait for completion."
              : usageLine}
          </p>
          <div className="flex items-center gap-2">
            {canCommitAndPush && onCommitAndPush ? (
              <button
                type="button"
                onClick={() => {
                  void onCommitAndPush();
                }}
                disabled={disabled || isSending || isRunning || isCommitting}
                aria-label={isCommitting ? "Committing and pushing to GitHub" : "Commit and push to GitHub"}
                title={isCommitting ? "Committing and pushing to GitHub" : "Commit and push to GitHub"}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-slate-100 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.02] disabled:text-slate-500"
              >
                {isCommitting ? (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-400 border-t-slate-100" />
                ) : (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 16V5" />
                    <path d="m7 10 5-5 5 5" />
                    <path d="M5 19.5A2.5 2.5 0 0 0 7.5 22h9A2.5 2.5 0 0 0 19 19.5" />
                    <circle cx="7" cy="18" r="1.75" />
                    <circle cx="17" cy="18" r="1.75" />
                  </svg>
                )}
              </button>
            ) : null}
            {isRunning && canStop && onStop ? (
              <button
                type="button"
                onClick={() => {
                  void onStop();
                }}
                disabled={disabled || isStopping}
                className="rounded-full border border-red-300/30 bg-red-500/15 px-5 py-2 text-sm font-semibold text-red-50 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.04] disabled:text-slate-400"
              >
                {isStopping ? "Stopping..." : "Stop"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  void send();
                }}
                disabled={disabled || isSending || isRunning || draft.trim().length === 0}
                className="rounded-full bg-cyan-400 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
              >
                {isSending ? "Sending..." : isRunning ? "RUNNING" : "Send"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
