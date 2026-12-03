import { describe, expect, it } from "vitest";
import {
  MAX_EVIDENCE_BYTES,
  acceptanceErrors,
  evidenceFileProblem,
  formatFileSize,
  showEvidenceError,
  sha256OfFile,
  toAcceptanceInput,
  type AcceptanceForm,
} from "./contract-panel";

const base: AcceptanceForm = {
  signerName: "Dana Reed",
  signerEmail: "",
  method: "wet-ink-upload",
  acceptedAt: "2026-11-28T14:30",
  evidenceSha256: "",
};

describe("signed-document fingerprint", () => {
  it("computes the lowercase SHA-256 of the file's bytes in the browser", async () => {
    // FIPS 180-2 test vector for "abc".
    expect(await sha256OfFile(new Blob(["abc"]))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(await sha256OfFile(new Blob([new Uint8Array([1, 2, 3])]))).toMatch(
      /^[a-f0-9]{64}$/,
    );
  });

  it("gives a different fingerprint when the file changes", async () => {
    expect(await sha256OfFile(new Blob(["signed v1"]))).not.toBe(
      await sha256OfFile(new Blob(["signed v2"])),
    );
  });

  it("submits the fingerprint in the field the server already expects", async () => {
    const digest = await sha256OfFile(new Blob(["signed original"]));
    expect(
      toAcceptanceInput({ ...base, evidenceSha256: digest }),
    ).toMatchObject({ method: "wet-ink-upload", evidenceSha256: digest });
  });

  it("refuses an empty or oversized file with a plain message", () => {
    expect(evidenceFileProblem({ size: 0 })).toMatch(/empty/i);
    expect(evidenceFileProblem({ size: MAX_EVIDENCE_BYTES + 1 })).toMatch(
      /Choose a PDF or scan under 25\.0 MB/,
    );
    expect(evidenceFileProblem({ size: MAX_EVIDENCE_BYTES })).toBeNull();
    expect(evidenceFileProblem({ size: 1 })).toBeNull();
  });

  it("keeps the missing-file message hidden until the input is used or submit is attempted", () => {
    expect(showEvidenceError(false, false)).toBe(false);
    expect(showEvidenceError(false, true)).toBe(true);
    expect(showEvidenceError(true, false)).toBe(true);
  });

  it("formats sizes for people", () => {
    expect(formatFileSize(512)).toBe("512 bytes");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  it("asks for the document, not a hex digest, when none is chosen", () => {
    expect(acceptanceErrors(base).evidenceSha256).toBe(
      "Choose the signed original so its fingerprint can be recorded.",
    );
    expect(acceptanceErrors({ ...base, method: "e-sign" }).evidenceSha256).toBe(
      "Choose the completed e-sign document so its fingerprint can be recorded.",
    );
  });
});
