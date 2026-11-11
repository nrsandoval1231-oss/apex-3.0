import { expect, it } from "vitest";
import { contractReviewPacket } from "./proposal-handoff";
it("bounds handoff to exact acknowledged source without a signed contract or project", () => {
  const source = {
    proposalId: "p",
    versionId: "v",
    version: 2,
    contentHash: "a".repeat(64),
    readiness: "ready",
    status: "accepted",
    acknowledgment: {
      eventId: "e",
      createdAt: "2026-11-11T00:00:00Z",
      contentHash: "a".repeat(64),
      versionId: "v",
    },
  };
  expect(contractReviewPacket(source)).toMatchObject({
    contractSigned: false,
    projectCreated: false,
    messageSent: false,
    customerAcknowledgment: {
      contractExecution: false,
      verifiedSignerIdentity: false,
    },
  });
  expect(() =>
    contractReviewPacket({ ...source, readiness: "preliminary" }),
  ).toThrow();
  expect(() =>
    contractReviewPacket({
      ...source,
      acknowledgment: { ...source.acknowledgment, versionId: "old" },
    }),
  ).toThrow();
});
