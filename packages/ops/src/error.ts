export type OpErrorCode = "NOT_FOUND" | "ALREADY_EXISTS" | "INVALID";

/** A typed error so callers (UI, API, the agent later) can react to the *kind* of failure. */
export class OpError extends Error {
  constructor(
    readonly code: OpErrorCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = "OpError";
  }
}
