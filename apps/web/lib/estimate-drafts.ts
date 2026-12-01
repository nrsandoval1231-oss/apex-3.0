// Unsaved estimate edits kept in this browser tab's sessionStorage, so an expired session
// does not lose typing. Keys carry the user, tenant, opportunity and estimate version, and
// everything is cleared on save, discard and sign-out. Storage can be unavailable (private
// windows, blocked site data): every call swallows that and the builder works without it.
const PREFIX = "apex-estimate-draft:";

export const savedDraftKey = (parts: {
  userId: string;
  tenantId: string;
  opportunityId: string;
  version: number | null;
}) =>
  `${PREFIX}${parts.userId}|${parts.tenantId}|${parts.opportunityId}|${parts.version ?? "new"}`;

export function readSavedDraft(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writeSavedDraft(key: string, json: string) {
  try {
    window.sessionStorage.setItem(key, json);
  } catch {
    // Not available: the unsaved-changes warnings still protect the work.
  }
}
export function clearSavedDraft(key: string) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Not available.
  }
}
export function clearAllSavedDrafts() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (key?.startsWith(PREFIX)) keys.push(key);
    }
    for (const key of keys) window.sessionStorage.removeItem(key);
  } catch {
    // Not available.
  }
}

/** Edits kept for this user, tenant and opportunity, under any estimate version. */
export function findKeptDrafts(parts: {
  userId: string;
  tenantId: string;
  opportunityId: string;
}): { key: string; version: string; json: string }[] {
  const prefix = `${PREFIX}${parts.userId}|${parts.tenantId}|${parts.opportunityId}|`;
  const found: { key: string; version: string; json: string }[] = [];
  try {
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      const json = key?.startsWith(prefix)
        ? window.sessionStorage.getItem(key)
        : null;
      if (key && json)
        found.push({ key, version: key.slice(prefix.length), json });
    }
  } catch {
    // Not available.
  }
  return found;
}

/** Another person's kept edits never stay in a tab that someone else now uses. */
export function dropOtherUsersDrafts(userId: string) {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (key?.startsWith(PREFIX) && !key.startsWith(`${PREFIX}${userId}|`))
        keys.push(key);
    }
    for (const key of keys) window.sessionStorage.removeItem(key);
  } catch {
    // Not available.
  }
}
