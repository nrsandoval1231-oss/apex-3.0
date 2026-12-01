import { describe, expect, it } from "vitest";
import type { EstimateConfirmationKey } from "../../../packages/domain/src/estimate-draft";
import {
  confirmToSend,
  dropSent,
  lostTicks,
  lostTicksMessage,
  untickAll,
  untickUnsaved,
} from "./estimate-confirm";

const on = (...keys: EstimateConfirmationKey[]) => ({
  ...untickAll(),
  ...Object.fromEntries(keys.map((key) => [key, true])),
});

describe("estimate confirmation ticks", () => {
  it("sends the ticked keys that are still on, in a stable order", () => {
    const ticked = new Set<EstimateConfirmationKey>(["materials", "prices"]);
    expect(confirmToSend(ticked, on("prices", "materials", "terms"))).toEqual([
      "prices",
      "materials",
    ]);
    // A tick that an edit cleared is not sent even if it is still in the set.
    expect(confirmToSend(ticked, on("materials"))).toEqual(["materials"]);
    // A key that is on but was never ticked by hand (it came from the saved copy) is not sent.
    expect(confirmToSend(new Set(), on("prices"))).toEqual([]);
  });

  it("re-ticking after an edit sends the key even though the saved copy had it on", () => {
    // saved: prices on. An edit clears it (removed from the set), the person ticks again.
    const ticked = new Set<EstimateConfirmationKey>();
    ticked.add("prices");
    expect(confirmToSend(ticked, on("prices"))).toEqual(["prices"]);
  });

  it("after a save drops only what that save sent", () => {
    const ticked = new Set<EstimateConfirmationKey>(["prices"]);
    const sent = confirmToSend(ticked, on("prices"));
    ticked.add("materials"); // ticked while the save was in flight
    dropSent(ticked, sent);
    expect([...ticked]).toEqual(["materials"]);
  });

  it("a failed save leaves the set alone", () => {
    const ticked = new Set<EstimateConfirmationKey>(["prices"]);
    confirmToSend(ticked, on("prices"));
    expect([...ticked]).toEqual(["prices"]);
  });

  it("finds ticks the stored copy lost and names them", () => {
    expect(lostTicks(on("prices", "terms"), on("terms"))).toEqual(["prices"]);
    expect(lostTicks(on("terms"), on("terms", "prices"))).toEqual([]);
    expect(lostTicksMessage(["prices"])).toContain("prices confirmation,");
    expect(lostTicksMessage(["prices", "terms"])).toContain(
      "prices and fee terms confirmations",
    );
    expect(lostTicksMessage(["prices"])).toContain("nothing was generated");
  });

  it("restored edits keep only ticks the saved copy already had; older edits keep none", () => {
    expect(untickUnsaved(on("prices", "terms"), on("terms"))).toEqual(
      on("terms"),
    );
    expect(untickUnsaved(on(), on("prices"))).toEqual(on());
    expect(Object.values(untickAll()).some(Boolean)).toBe(false);
  });
});
