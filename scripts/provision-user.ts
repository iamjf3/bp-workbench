import { createPrisma } from "@/server/db";

/**
 * Adds a person to the team list from the command line, for the first manager or a script.
 * Managers can also add people on the People page. Nobody has a password: people choose
 * themselves, or arrive through single sign-on by this email (see IDENTITY_MODE).
 *
 *   --email     their work email; single sign-on matches on it
 *   --name      their name as the team sees it
 *   --role      ANALYST or MANAGER: what they may do
 *   --team-role their function, which picks their view; default "B&P"
 */
async function main() {
  const args = process.argv.slice(2);
  const allowed = new Set(["--email", "--name", "--role", "--team-role"]);
  for (let index = 0; index < args.length; index += 2)
    if (!allowed.has(args[index]))
      throw new Error("Supported options: --email --name --role --team-role.");
  const option = (name: string) => {
    const index = args.indexOf(name);
    return index < 0 ? "" : args[index + 1] || "";
  };
  const email = option("--email").trim().toLowerCase();
  const name = option("--name").trim();
  const role = option("--role").toUpperCase();
  const teamRoleName = option("--team-role").trim() || "B&P";
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    !name ||
    name.length > 120 ||
    !["ANALYST", "MANAGER"].includes(role)
  )
    throw new Error("Provide a valid --email, --name, and --role ANALYST or MANAGER.");
  const db = createPrisma(process.env.DATABASE_URL || "");
  try {
    const teamRole = await db.teamRole.findFirst({ where: { name: teamRoleName, active: true } });
    if (!teamRole) throw new Error(`There is no active team role named "${teamRoleName}".`);
    if (await db.user.findUnique({ where: { email } }))
      throw new Error("Someone with that email is already on the team. Nothing changed.");
    await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email, name, role: role as "ANALYST" | "MANAGER", teamRoleId: teamRole.id },
      });
      await tx.auditEntry.create({
        data: {
          userId: user.id,
          action: "USER_PROVISIONED",
          entityType: "User",
          entityId: user.id,
          reason: "Added from the command line",
          after: { email, name, role, teamRole: teamRole.name },
        },
      });
    });
    console.log(`Added ${name} (${teamRole.name}, ${role}). No business records were created.`);
  } finally {
    await db.$disconnect();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Adding the person failed.");
  process.exitCode = 1;
});
