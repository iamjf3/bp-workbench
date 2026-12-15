-- DropForeignKey
ALTER TABLE "Proposal" DROP CONSTRAINT "Proposal_contractId_fkey";

-- DropIndex
DROP INDEX "Proposal_number_key";

-- AlterTable
ALTER TABLE "Proposal" ADD COLUMN     "category" TEXT NOT NULL DEFAULT 'production',
ADD COLUMN     "completedDate" DATE,
ADD COLUMN     "kickoffDate" DATE,
ADD COLUMN     "partNumber" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "tracker" JSONB NOT NULL DEFAULT '{}',
ALTER COLUMN "name" SET DEFAULT '',
ALTER COLUMN "customer" SET DEFAULT '',
ALTER COLUMN "contractId" DROP NOT NULL,
ALTER COLUMN "materialDueDate" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "agreementId" TEXT;

-- CreateTable
CREATE TABLE "TrackerRecord" (
    "collection" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "TrackerRecord_pkey" PRIMARY KEY ("collection","id")
);

-- CreateIndex
CREATE INDEX "Proposal_number_idx" ON "Proposal"("number");

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Existing proposals join the tracker with the dates already on record.
UPDATE "Proposal" SET "kickoffDate" = ("createdAt" AT TIME ZONE 'UTC')::date;
UPDATE "Proposal" SET "completedDate" = ("updatedAt" AT TIME ZONE 'UTC')::date WHERE "status" = 'COMPLETE';
