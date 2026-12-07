import { describe, expect, it } from "vitest";
import {
  eventsForVersion,
  customerComments,
  eventLabel,
  eventMessage,
  shortReference,
} from "./proposal-history";

describe("proposal history wording", () => {
  it("labels events in plain language", () => {
    expect(eventLabel("acknowledge")).toBe("Customer acknowledged");
    expect(eventLabel("customer-review")).toBe("Customer opened the proposal");
    expect(eventLabel("comment")).toBe("Customer comment");
    expect(eventLabel("access-revoked")).toBe("Customer access revoked");
    expect(eventLabel("contract-executed")).toBe(
      "Contract signed by the customer",
    );
    expect(eventLabel("some-new-event")).toBe("some new event");
  });

  it("shows the first eight characters of the hash", () => {
    expect(shortReference("edd6acf1" + "0".repeat(56))).toBe("Ref edd6acf1");
  });

  it("reads the homeowner's message only from customer message events", () => {
    const base = { id: "1", createdAt: "2026-12-01T00:00:00Z" };
    expect(
      eventMessage({
        ...base,
        eventType: "comment",
        payload: { message: " Can we add a spa? " },
      }),
    ).toBe("Can we add a spa?");
    expect(
      eventMessage({
        ...base,
        eventType: "approved",
        payload: { message: "x" },
      }),
    ).toBe("");
    expect(
      eventMessage({ ...base, eventType: "decline", payload: { message: 4 } }),
    ).toBe("");
  });

  it("lists comments from every version, newest first, keeping markup as text", () => {
    const events = [
      {
        id: "a",
        eventType: "change-request",
        versionId: "v1",
        createdAt: "2026-12-02T00:00:00Z",
        payload: { message: "<b>Smaller</b>" },
      },
      {
        id: "b",
        eventType: "comment",
        versionId: "v2",
        createdAt: "2026-12-03T00:00:00Z",
        payload: { message: "Other version" },
      },
      {
        id: "c",
        eventType: "acknowledge",
        versionId: "v1",
        createdAt: "2026-12-04T00:00:00Z",
        payload: {},
      },
    ];
    const found = customerComments(events, [
      { id: "v1", version: 1 },
      { id: "v2", version: 2 },
    ]);
    expect(found.map((event) => [event.id, event.versionNumber])).toEqual([
      ["b", 2],
      ["a", 1],
    ]);
    expect(found[1].message).toBe("<b>Smaller</b>");
  });

  it("keeps only the selected version's history", () => {
    const base = { eventType: "approved", createdAt: "2026-12-01T00:00:00Z" };
    const events = [
      { ...base, id: "a", versionId: "v1" },
      { ...base, id: "b", versionId: "v2" },
      { ...base, id: "c", versionId: null },
    ];
    expect(eventsForVersion(events, "v1").map((e) => e.id)).toEqual(["a", "c"]);
  });
});
