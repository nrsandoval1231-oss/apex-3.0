import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearAllSavedDrafts,
  clearSavedDraft,
  readSavedDraft,
  savedDraftKey,
  writeSavedDraft,
} from "./estimate-drafts";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe("unsaved estimate edits kept in the tab", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { sessionStorage: fakeStorage() });
  });
  afterEach(() => vi.unstubAllGlobals());
  const parts = {
    userId: "user-1",
    tenantId: "tenant-1",
    opportunityId: "opp-1",
    version: 3 as number | null,
  };

  it("is keyed by user, tenant, opportunity and version, and read back only for the same key", () => {
    const key = savedDraftKey(parts);
    writeSavedDraft(key, '{"a":1}');
    expect(readSavedDraft(key)).toBe('{"a":1}');
    for (const other of [
      { ...parts, userId: "user-2" },
      { ...parts, tenantId: "tenant-2" },
      { ...parts, opportunityId: "opp-2" },
      { ...parts, version: 4 },
      { ...parts, version: null },
    ])
      expect(readSavedDraft(savedDraftKey(other))).toBeNull();
  });

  it("clears one key on save or discard, and every estimate key on sign-out only", () => {
    const first = savedDraftKey(parts);
    const second = savedDraftKey({ ...parts, opportunityId: "opp-2" });
    writeSavedDraft(first, "1");
    writeSavedDraft(second, "2");
    window.sessionStorage.setItem("unrelated", "keep");
    clearSavedDraft(first);
    expect(readSavedDraft(first)).toBeNull();
    expect(readSavedDraft(second)).toBe("2");
    clearAllSavedDrafts();
    expect(readSavedDraft(second)).toBeNull();
    expect(window.sessionStorage.getItem("unrelated")).toBe("keep");
  });

  it("works without storage", () => {
    vi.stubGlobal("window", {
      get sessionStorage(): never {
        throw new Error("blocked");
      },
    });
    expect(() => writeSavedDraft("k", "v")).not.toThrow();
    expect(readSavedDraft("k")).toBeNull();
    expect(() => clearSavedDraft("k")).not.toThrow();
    expect(() => clearAllSavedDrafts()).not.toThrow();
  });
});
