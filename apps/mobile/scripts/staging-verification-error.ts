import { MobileApiError } from "../src/platform/network/apiError.ts";

const CODE = /^[A-Z0-9][A-Z0-9_.-]{1,79}$/u;
const TRACE_ID = /^[A-Za-z0-9._:-]{8,128}$/u;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/u;

function identifier(value: unknown, pattern: RegExp): string | null {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

/** Never print arbitrary messages, URLs, payloads, credentials, causes or nested details. */
export function formatStagingVerificationError(error: unknown) {
  if (!(error instanceof MobileApiError)) return { status: "failed", code: "STAGING_VERIFICATION_FAILED" };
  const details = error.details && typeof error.details === "object" && !Array.isArray(error.details)
    ? error.details as Readonly<Record<string, unknown>> : {};
  return {
    status: "failed",
    code: identifier(error.code, CODE) ?? "STAGING_VERIFICATION_FAILED",
    httpStatus: typeof error.status === "number" && Number.isInteger(error.status) && error.status >= 100 && error.status <= 599 ? error.status : null,
    traceId: identifier(error.traceId, TRACE_ID),
    probe: details.probe === "health" || details.probe === "readiness" ? details.probe : null,
    requestId: identifier(details.requestId, REQUEST_ID),
  };
}
