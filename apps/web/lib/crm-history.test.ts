import { describe, expect, it } from "vitest";
import { activityFieldLabel, activityReference } from "./crm-history";

const names = {
  users: [{ id: "u-1", name: "Mia Manager" }],
  customers: [{ id: "c-1", name: "Rivera Family" }],
  properties: [{ id: "p-1", name: "Home · 1 Fictional Way" }],
};

describe("opportunity history wording", () => {
  it("labels fields the way staff say them", () => {
    expect(activityFieldLabel("nextFollowUp")).toBe("Follow-up");
    expect(activityFieldLabel("ownerId")).toBe("Owner");
    expect(activityFieldLabel("customerId")).toBe("Customer");
    expect(activityFieldLabel("propertyId")).toBe("Project site");
    expect(activityFieldLabel("consultationDate")).toBe("Consultation");
    expect(activityFieldLabel("serviceInterest")).toBe("Service interest");
  });

  it("spaces and capitalizes a field it has no special wording for", () => {
    expect(activityFieldLabel("someNewField")).toBe("Some new field");
    expect(activityFieldLabel("lead_score")).toBe("Lead score");
  });

  it("shows names for owner, customer and site", () => {
    expect(activityReference("ownerId", "u-1", names)).toBe("Mia Manager");
    expect(activityReference("customerId", "c-1", names)).toBe("Rivera Family");
    expect(activityReference("propertyId", "p-1", names)).toBe(
      "Home · 1 Fictional Way",
    );
  });

  it("never prints an id the viewer has no name for", () => {
    expect(activityReference("ownerId", "gone", names)).toBe(
      "Former workspace user",
    );
    expect(activityReference("customerId", "c-other", names)).toBe(
      "A linked customer",
    );
    expect(activityReference("propertyId", "p-other", names)).toBe(
      "A linked site",
    );
  });

  it("says so when a link was cleared and ignores other fields", () => {
    expect(activityReference("ownerId", null, names)).toBe("Unassigned");
    expect(activityReference("customerId", null, names)).toBe("None");
    expect(activityReference("stage", "won", names)).toBeNull();
  });
});
