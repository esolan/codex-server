export class CodexApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "CodexApiError";
    this.status = status;
  }
}
