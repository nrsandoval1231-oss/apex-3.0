// Display wording for an opportunity's activity history. Display only: the immutable
// activity records keep their raw field names and ids.

const FIELD_LABELS: Readonly<Record<string, string>> = {
  nextFollowUp: "Follow-up",
  ownerId: "Owner",
  customerId: "Customer",
  propertyId: "Project site",
  serviceInterest: "Service interest",
  stage: "Stage",
  division: "Division",
  source: "Source",
  qualification: "Qualification",
  consultationDate: "Consultation",
  details: "Details",
  name: "Name",
  email: "Email",
  phone: "Phone",
};

/** "nextFollowUp" reads "Follow-up"; anything unknown is spaced and capitalized. */
export function activityFieldLabel(key: string): string {
  const known = FIELD_LABELS[key];
  if (known) return known;
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase();
  return spaced.replace(/^./, (c) => c.toUpperCase());
}

/** What the viewer is already allowed to see, used to turn ids into names. */
export interface ActivityNames {
  readonly users: readonly { id: string; name: string }[];
  readonly customers: readonly { id: string; name: string }[];
  readonly properties: readonly { id: string; name: string }[];
}

/**
 * The name for an id-valued field, or null when the field holds no id. An id with no
 * name the viewer can see is described in words, never printed.
 */
export function activityReference(
  key: string,
  entry: unknown,
  names: ActivityNames,
): string | null {
  if (key !== "ownerId" && key !== "customerId" && key !== "propertyId")
    return null;
  if (entry === null || entry === undefined || entry === "")
    return key === "ownerId" ? "Unassigned" : "None";
  const list =
    key === "ownerId"
      ? names.users
      : key === "customerId"
        ? names.customers
        : names.properties;
  const found = list.find((candidate) => candidate.id === entry)?.name;
  if (found) return found;
  return key === "ownerId"
    ? "Former workspace user"
    : key === "customerId"
      ? "A linked customer"
      : "A linked site";
}
