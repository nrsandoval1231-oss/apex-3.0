import { describe, expect, it } from "vitest";
import { captureInquiryTouch, createInquiryTouch } from "./inquiry-attribution";

describe("inquiry attribution", () => {
  it("captures supported campaign and click identifiers without unrelated query fields", () => {
    const touch = createInquiryTouch(
      "https://apex.test/?utm_source=instagram&utm_medium=paid&fbclid=fb&igshid=ig&gclid=g&gbraid=gb&wbraid=wb&secret=private",
      "https://instagram.com/",
    );
    expect(touch.attribution).toEqual({
      utm_source: "instagram",
      utm_medium: "paid",
      fbclid: "fb",
      igshid: "ig",
      gclid: "g",
      gbraid: "gb",
      wbraid: "wb",
      referrer: "https://instagram.com/",
    });
  });
  it("retains the original landing and campaign across navigation", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const first = captureInquiryTouch(
      storage,
      "https://apex.test/?utm_campaign=spring",
      "https://google.com/",
    );
    expect(
      captureInquiryTouch(
        storage,
        "https://apex.test/contact?utm_campaign=later",
        "",
      ),
    ).toEqual(first);
  });
  it("bounds external values and continues when storage is unavailable", () => {
    const storage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    const touch = captureInquiryTouch(
      storage,
      `https://apex.test/?utm_term=${"x".repeat(3000)}`,
      "r".repeat(3000),
    );
    expect(touch.landingPage).toHaveLength(2048);
    expect(touch.attribution.utm_term).toHaveLength(500);
    expect(touch.attribution.referrer).toHaveLength(2048);
  });
  it("replaces malformed saved state and drops unsupported saved fields", () => {
    const storage = {
      getItem: () =>
        JSON.stringify({
          landingPage: "https://apex.test/",
          attribution: { utm_source: "facebook", tenantId: "bad" },
        }),
      setItem: () => {},
    };
    expect(
      captureInquiryTouch(storage, "https://apex.test/contact", "").attribution,
    ).toEqual({ utm_source: "facebook" });
    expect(
      captureInquiryTouch(
        { ...storage, getItem: () => "broken" },
        "https://apex.test/contact",
        "",
      ).landingPage,
    ).toBe("https://apex.test/contact");
  });
});
