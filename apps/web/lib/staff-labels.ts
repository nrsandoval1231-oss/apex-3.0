// Picker labels for staff. Two people can share a display name; when they do, each
// option gets the email (or a short id suffix when there is none) so they can be told apart.

type StaffLike = { id: string; name: string; email?: string | null };

const key = (name: string) => name.trim().toLowerCase();

/** Same people, with `name` made unique within the list only where names collide. */
export function disambiguateStaff<T extends StaffLike>(
  users: readonly T[],
): T[] {
  const counts = new Map<string, number>();
  for (const user of users)
    counts.set(key(user.name), (counts.get(key(user.name)) ?? 0) + 1);
  return users.map((user) => {
    if ((counts.get(key(user.name)) ?? 0) < 2) return user;
    const email = user.email?.trim();
    const suffix = email
      ? email
      : `#${user.id.replaceAll("-", "").slice(0, 4)}`;
    return { ...user, name: `${user.name.trim()} (${suffix})` };
  });
}
