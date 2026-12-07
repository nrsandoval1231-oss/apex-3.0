import { describe, expect, it } from "vitest";
import { disambiguateStaff } from "./staff-labels";

describe("disambiguateStaff", () => {
  it("leaves unique names alone", () => {
    const users = [
      { id: "1", name: "Mia", email: "mia@example.com" },
      { id: "2", name: "Lee", email: "lee@example.com" },
    ];
    expect(disambiguateStaff(users)).toEqual(users);
  });

  it("appends the email when two people share a name", () => {
    const result = disambiguateStaff([
      { id: "1", name: "Nick Sandoval", email: "a@example.com" },
      { id: "2", name: "nick sandoval ", email: "b@example.com" },
      { id: "3", name: "Mia", email: "m@example.com" },
    ]);
    expect(result.map((user) => user.name)).toEqual([
      "Nick Sandoval (a@example.com)",
      "nick sandoval (b@example.com)",
      "Mia",
    ]);
    expect(result.map((user) => user.id)).toEqual(["1", "2", "3"]);
  });

  it("falls back to a short id suffix without an email", () => {
    const result = disambiguateStaff([
      { id: "abcd1234-0000", name: "Sam" },
      { id: "wxyz9876-0000", name: "Sam" },
    ]);
    expect(result.map((user) => user.name)).toEqual([
      "Sam (#abcd)",
      "Sam (#wxyz)",
    ]);
  });
});
