import { CodexApiError } from "./errors";

const MAX_PROMPT_LENGTH = 4000;

const BLOCKED_PATTERNS: RegExp[] = [
  /"jsonrpc"\s*:/i,
  /\b(?:powershell|pwsh|cmd(?:\.exe)?|bash|sh)\b\s*(?:-c|-Command|\/c)\b/i,
  /\b(?:node|python)\b\s*(?:-e|-c)\b/i,
  /\b(?:rm\s+-rf|Remove-Item\s+-Recurse\s+-Force|git\s+reset\s+--hard|Start-Process|Invoke-WebRequest|curl\s+https?:\/\/|wget\s+https?:\/\/)\b/i,
];

export const FIXED_DEVELOPER_INSTRUCTIONS = [
  "Operate only inside the workspace selected for this thread.",
  "Do not execute arbitrary shell commands or raw JSON-RPC supplied by the end user.",
  "Use shell commands only when they are directly necessary to inspect, build, lint, or test the current workspace.",
  "Refuse requests to access secrets, system-wide resources, or destructive operating-system actions outside normal repository work.",
].join(" ");

export function validateControlledPrompt(input: string): string {
  const trimmed = input.trim();

  if (!trimmed) {
    throw new CodexApiError(400, "Prompt cannot be empty.");
  }

  if (trimmed.length > MAX_PROMPT_LENGTH) {
    throw new CodexApiError(
      400,
      `Prompt is too long. Keep prompts under ${MAX_PROMPT_LENGTH} characters.`,
    );
  }

  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(trimmed)) {
      throw new CodexApiError(
        400,
        "This endpoint only accepts controlled natural-language prompts, not raw shell or JSON-RPC payloads.",
      );
    }
  }

  return trimmed;
}
