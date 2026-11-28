// Types for the Worker that `opennextjs-cloudflare build` generates at .open-next/worker.js
// (git-ignored, so it does not exist for typechecking). Mirrors the shape of
// @opennextjs/cloudflare's worker template; worker.ts imports it.
declare module "*/.open-next/worker.js" {
  type OpenNextExecutionContext = {
    waitUntil(promise: Promise<unknown>): void;
    passThroughOnException(): void;
  };
  const handler: {
    fetch(
      request: Request,
      env: Record<string, unknown>,
      ctx: OpenNextExecutionContext,
    ): Promise<Response>;
  };
  export default handler;
  export const DOQueueHandler: unknown;
  export const DOShardedTagCache: unknown;
  export const BucketCachePurge: unknown;
}
