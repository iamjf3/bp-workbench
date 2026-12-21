-- BOMs share their proposal's number; configurations and revisions are told apart by name.
DROP INDEX "Bom_number_key";
CREATE INDEX "Bom_number_idx" ON "Bom"("number");

ALTER TABLE "BomItem" ADD COLUMN "buyComponents" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Supplier"
  ADD COLUMN "contactName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "extraEmails" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "ccEmails" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "erpId" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "erpSyncedAt" TIMESTAMPTZ(3),
  ADD COLUMN "holdReason" TEXT NOT NULL DEFAULT '';

ALTER TABLE "Rfq" ADD COLUMN "askReturnDate" BOOLEAN NOT NULL DEFAULT false;
