/** Two letters for a person's avatar, the same on every screen: "Ann Lee" is AL, "Ann" is AN. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/);
  const last = words.length > 1 ? words[words.length - 1] : "";
  return `${words[0][0] ?? ""}${last[0] ?? words[0][1] ?? ""}`.toUpperCase();
}
