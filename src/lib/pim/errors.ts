export type PimErrorCode = "validation" | "not_found" | "conflict" | "family_not_found";

export class PimError extends Error {
  constructor(
    public readonly code: PimErrorCode,
    public readonly issues: string[],
  ) {
    super(issues.join("; "));
    this.name = "PimError";
  }
}
