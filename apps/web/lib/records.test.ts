import { describe, expect, it } from "vitest";
import { matchesRecordFilter, uniqueSorted } from "./records";

describe("record filters", () => {
  const searchable = [
    "Cedar Ridge",
    "Morgan Lee",
    "Design review",
    "Discovery",
  ];

  it("matches a case-insensitive query against all record context", () => {
    expect(
      matchesRecordFilter(searchable, { query: "mORGAN", status: "" }),
    ).toBe(true);
    expect(
      matchesRecordFilter(searchable, { query: "unknown", status: "" }),
    ).toBe(false);
  });

  it("applies selected status, stage and owner together", () => {
    expect(
      matchesRecordFilter(searchable, {
        query: "",
        status: "Discovery",
        stage: "Discovery",
        owner: "Morgan Lee",
      }),
    ).toBe(true);
    expect(
      matchesRecordFilter(searchable, {
        query: "",
        status: "Active",
        stage: "Discovery",
        owner: "Morgan Lee",
      }),
    ).toBe(false);
  });

  it("trims search and returns stable unique option lists", () => {
    expect(
      matchesRecordFilter(searchable, { query: "  cedar  ", status: "" }),
    ).toBe(true);
    expect(uniqueSorted(["Active", "Discovery", "Active"])).toEqual([
      "Active",
      "Discovery",
    ]);
  });
});
