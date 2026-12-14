// Minimal runtime type used by the custom Cloudflare cron/fetch entry.
export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}
