import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../../test-database.config";
import { db } from "@/server/db";

// On Cloudflare Workers the server talks to PostgreSQL through Prisma's pg driver adapter
// (src/server/db.ts). It sends times without a zone, so the database must read them as UTC.
const url = new URL(requireTestDatabaseUrl());
url.searchParams.delete("schema");
const workersDriver = new PrismaClient({
  adapter: new PrismaPg({ connectionString: url.toString() }),
});

afterAll(async () => {
  await workersDriver.$disconnect();
});

describe("the Workers database driver", () => {
  it("connects in UTC", async () => {
    const [row] = await workersDriver.$queryRaw<
      { zone: string }[]
    >`select current_setting('TimeZone') as zone`;
    expect(row.zone).toBe("UTC");
  });

  it("stores the same moments the Node server reads", async () => {
    const expiresAt = new Date("2031-03-04T05:06:07.890Z");
    const email = `driver-${randomUUID()}@example.invalid`;
    const user = await db.user.create({
      data: { email, name: "Driver check", role: "ANALYST", passwordHash: "not-a-login" },
    });
    try {
      const before = Date.now();
      const created = await workersDriver.session.create({
        data: { userId: user.id, tokenHash: `driver-${randomUUID()}`, expiresAt },
      });
      const stored = await db.session.findUniqueOrThrow({ where: { id: created.id } });
      expect(stored.expiresAt.toISOString()).toBe(expiresAt.toISOString());
      expect(Math.abs(stored.createdAt.getTime() - before)).toBeLessThan(60_000);
    } finally {
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
