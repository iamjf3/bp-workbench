-- People choose who they are (or arrive through single sign-on); passwords are no longer stored.
-- Each person also gets a team role, which picks their view. Everyone starts as B&P.

CREATE TABLE "TeamRole" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "view" TEXT NOT NULL DEFAULT 'bp',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamRole_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TeamRole_name_key" ON "TeamRole"("name");

INSERT INTO "TeamRole" ("id", "name", "view", "order") VALUES ('bp', 'B&P', 'bp', 0);

ALTER TABLE "User" DROP COLUMN "passwordHash",
ADD COLUMN     "teamRoleId" TEXT NOT NULL DEFAULT 'bp';

ALTER TABLE "User" ADD CONSTRAINT "User_teamRoleId_fkey" FOREIGN KEY ("teamRoleId") REFERENCES "TeamRole"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP TABLE "LoginThrottle";
