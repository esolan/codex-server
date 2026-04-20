"use client";

import { useState } from "react";

type PromptInputProps = {
  disabled?: boolean;
  canStop?: boolean;
  isRunning?: boolean;
  isSending: boolean;
  onSend: (input: string) => Promise<void>;
  onStop?: () => Promise<void>;
  isStopping?: boolean;
};

export function PromptInput({
  disabled,
  canStop,
  isRunning,
  isSending,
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
              : "`Ctrl`/`Cmd` + `Enter` sends into the same thread."}
          </p>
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
  );
}
