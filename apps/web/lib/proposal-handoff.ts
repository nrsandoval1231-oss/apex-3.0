import { ProposalInputError } from "../../../packages/domain/src/proposal";
/** Bounded future-provider contracts. This module performs no delivery, signing, ledger or project mutation. */
export const PROPOSAL_INTEGRATIONS = Object.freeze({
  email: {
    status: "unavailable",
    reason:
      "No authorized delivery provider is configured. Share the private review link explicitly.",
  },
  electronicSignature: {
    status: "unavailable",
    reason:
      "Signer identity, consent, jurisdiction and record-retention requirements require a validated contract provider.",
  },
  projectHandoff: {
    status: "unavailable",
    reason:
      "A separate executed construction contract and authorized handoff are required before creating a project.",
  },
  quickBooks: {
    status: "unavailable",
    reason:
      "QuickBooks remains the accounting authority. No accounting transaction is created by proposal review.",
  },
} as const);
export function contractReviewPacket(input: {
  proposalId: string;
  versionId: string;
  version: number;
  contentHash: string;
  readiness: string;
  status: string;
  acknowledgment: {
    eventId: string;
    createdAt: string;
    contentHash: string;
    versionId: string;
  } | null;
}) {
  if (
    input.status !== "accepted" ||
    input.readiness !== "ready" ||
    !input.acknowledgment ||
    input.acknowledgment.contentHash !== input.contentHash ||
    input.acknowledgment.versionId !== input.versionId
  )
    throw new ProposalInputError(
      "Contract review requires a ready proposal and acknowledgment of this exact version and hash",
    );
  return Object.freeze({
    schemaVersion: 1,
    source: {
      proposalId: input.proposalId,
      versionId: input.versionId,
      version: input.version,
      contentHash: input.contentHash,
    },
    customerAcknowledgment: {
      ...input.acknowledgment,
      method: "private-capability-link",
      verifiedSignerIdentity: false,
      contractExecution: false,
    },
    nextAction: "Separate authorized construction contract review",
    integrations: PROPOSAL_INTEGRATIONS,
    projectCreated: false,
    contractSigned: false,
    messageSent: false,
  });
}
