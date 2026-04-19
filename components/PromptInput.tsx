"use client";

import { useState } from "react";

type PromptInputProps = {
  disabled?: boolean;
  isSending: boolean;
  onSend: (input: string) => Promise<void>;
};

export function PromptInput({ disabled, isSending, onSend }: PromptInputProps) {
  const [draft, setDraft] = useState("");

  const send = async () => {
    const input = draft.trim();
    if (!input || disabled || isSending) {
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
          disabled={disabled || isSending}
          placeholder="Continue this Codex session..."
          className="min-h-28 w-full resize-none rounded-3xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm leading-6 text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-cyan-400/50 focus:bg-white/[0.06]"
        />

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            `Ctrl`/`Cmd` + `Enter` sends into the same thread.
          </p>
          <button
            type="button"
            onClick={() => {
              void send();
            }}
            disabled={disabled || isSending || draft.trim().length === 0}
            className="rounded-full bg-cyan-400 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {isSending ? "Sending..." : "Send"}
          </button>
        </div>
      </div>
    </div>
  );
}
