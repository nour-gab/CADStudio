export type OpErrorCode = "NOT_FOUND" | "ALREADY_EXISTS" | "INVALID" | "IN_USE";

/** Machine-readable context: which object, which field. The agent learns from these. */
export type OpErrorDetails = {
  entityId?: string;
  layerId?: string;
  /** Path of the offending field, e.g. ["r"] or ["pts", 1, 0]. */
  path?: (string | number)[];
};

/** The shape an error takes when sent to a client or an agent (see `toJSON`). */
export type OpErrorJson = { code: OpErrorCode; message: string; details: OpErrorDetails };

/** A typed error so callers (UI, API, the agent) can react to the *kind* of failure and its target. */
export class OpError extends Error {
  readonly reason: string;

  constructor(
    readonly code: OpErrorCode,
    reason: string,
    readonly details: OpErrorDetails = {},
  ) {
    super(`${code}: ${reason}`);
    this.name = "OpError";
    this.reason = reason;
  }

  toJSON(): OpErrorJson {
    return { code: this.code, message: this.reason, details: this.details };
  }
}

/** One line for a status bar, a CLI or an agent: `INVALID b: a and b must be different points`. */
export const formatOpError = (e: OpError): string => {
  const path = e.details.path?.length ? ` ${e.details.path.join(".")}` : "";
  return `${e.code}${path}: ${e.reason}`;
};

type ZodLikeIssue = { path: readonly PropertyKey[]; message: string };

/** Turn the first Zod issue into an INVALID OpError that keeps the field path. */
export const invalidFromIssues = (
  issues: readonly ZodLikeIssue[],
  details: Omit<OpErrorDetails, "path"> = {},
): OpError => {
  const issue = issues[0];
  const path = (issue?.path ?? []).map((k) => (typeof k === "number" ? k : String(k)));
  return new OpError("INVALID", issue?.message ?? "invalid", { ...details, path });
};
