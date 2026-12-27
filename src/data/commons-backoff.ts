import { DirectoryQueryError } from "../ingest/public-directory-reads";
import { ProjectionTimeout } from "../ingest/public-projection-cache";
import type { DataFault } from "./commons-telemetry";

// Only actual D1 errors qualify for dated snapshots. A renderer, reader of
// price objects or parser can raise a similar message without touching D1.
const interrupted = new WeakSet<Error>();
const temporary = (fault: DataFault) => fault === "overloaded_queue" || fault === "overloaded_resources" || fault === "timeout";

export function recordInterruption(error: unknown, fault: DataFault) {
  if (error instanceof Error && temporary(fault)) interrupted.add(error);
}

export function interruptedRead(error: unknown) {
  return error instanceof Error && interrupted.has(error);
}

// Spread retries after temporary failures. The one-minute API limiter has
// its own fixed delay. Preserve any existing freshness and link headers.
export function retryAfter(response: Response, seconds = 30 + Math.floor(Math.random() * 31)) {
  response.headers.set("retry-after", String(seconds));
  response.headers.append("access-control-expose-headers", "retry-after");
  return response;
}

export function backoff(response: Response, error: unknown) {
  if (response.status !== 503) return response;
  const shared = error instanceof ProjectionTimeout || (error instanceof DirectoryQueryError && temporary(error.fault));
  return shared || interruptedRead(error) ? retryAfter(response) : response;
}
