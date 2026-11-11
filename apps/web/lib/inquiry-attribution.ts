export const attributionKeys = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "igshid",
  "gclid",
  "gbraid",
  "wbraid",
] as const;
export type InquiryAttribution = Partial<
  Record<(typeof attributionKeys)[number] | "referrer", string>
>;
export type InquiryTouch = {
  landingPage: string;
  attribution: InquiryAttribution;
};
const storageKey = "apex.inquiry.first-touch.v1";
const bounded = (value: unknown, limit: number) =>
  typeof value === "string" ? value.trim().slice(0, limit) : "";

export function createInquiryTouch(
  href: string,
  referrer: string,
): InquiryTouch {
  const url = new URL(href);
  const attribution: InquiryAttribution = {};
  for (const key of attributionKeys) {
    const value = bounded(url.searchParams.get(key), 500);
    if (value) attribution[key] = value;
  }
  const source = bounded(referrer, 2048);
  if (source) attribution.referrer = source;
  return { landingPage: bounded(href, 2048), attribution };
}

export function captureInquiryTouch(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined,
  href: string,
  referrer: string,
): InquiryTouch {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(storageKey) ?? "null");
    if (
      saved &&
      typeof saved === "object" &&
      "landingPage" in saved &&
      "attribution" in saved &&
      typeof saved.landingPage === "string" &&
      saved.landingPage &&
      saved.attribution &&
      typeof saved.attribution === "object"
    ) {
      const attribution: InquiryAttribution = {};
      for (const key of [...attributionKeys, "referrer"] as const) {
        const value = bounded(
          (saved.attribution as Record<string, unknown>)[key],
          key === "referrer" ? 2048 : 500,
        );
        if (value) attribution[key] = value;
      }
      return { landingPage: bounded(saved.landingPage, 2048), attribution };
    }
  } catch {
    /* Blocked or invalid storage must not prevent an inquiry. */
  }
  const touch = createInquiryTouch(href, referrer);
  try {
    storage?.setItem(storageKey, JSON.stringify(touch));
  } catch {
    /* Storage is optional. */
  }
  return touch;
}

let firstTouch: InquiryTouch | undefined;
export function getBrowserInquiryTouch(): InquiryTouch {
  if (firstTouch) return firstTouch;
  let storage: Storage | undefined;
  try {
    storage = window.sessionStorage;
  } catch {
    /* Storage may be blocked. */
  }
  firstTouch = captureInquiryTouch(
    storage,
    window.location.href,
    document.referrer,
  );
  return firstTouch;
}
