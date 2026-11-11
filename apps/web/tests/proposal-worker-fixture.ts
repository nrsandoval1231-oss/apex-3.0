/** Disposable local-only Worker fixture. No application bindings or customer records. */
import { renderProposalPdf } from "../lib/proposal-pdf";
import { documentFixture } from "../lib/proposal-test-fixture";

export default {
  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname !== "/proposal.pdf") return new Response("Local proposal renderer fixture", { status: 200 });
    const artifact = await renderProposalPdf(documentFixture());
    return new Response(new Uint8Array(artifact.bytes).buffer, {
      headers: {
        "content-type": "application/pdf",
        "cache-control": "private, no-store",
        "x-proposal-content-sha256": artifact.sha256,
        "x-proposal-renderer": artifact.rendererVersion,
      },
    });
  },
};
