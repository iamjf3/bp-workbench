-- One packaging request per part per proposal, covering every BOM's quantity, instead of one
-- per BOM line. Existing requests are kept: each takes its line's proposal, part and revision.

ALTER TABLE "PackagingRequest"
ADD COLUMN     "basis" TEXT NOT NULL DEFAULT 'DIMENSIONS',
ADD COLUMN     "dimensionUnit" TEXT NOT NULL DEFAULT 'IN',
ADD COLUMN     "dimensionsSource" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "followUps" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "length" DECIMAL(12,3),
ADD COLUMN     "partNumber" TEXT,
ADD COLUMN     "proposalId" TEXT,
ADD COLUMN     "pushbackNote" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "revision" TEXT,
ADD COLUMN     "tierPrices" JSONB,
ADD COLUMN     "width" DECIMAL(12,3);

UPDATE "PackagingRequest" r
SET "proposalId" = b."proposalId",
    "partNumber" = i."partNumber",
    "revision" = i."revision",
    "dimensionUnit" = CASE WHEN r."heightUnit" = 'CM' THEN 'CM' ELSE 'IN' END,
    "tierPrices" = CASE WHEN r."unitPrice" IS NULL THEN NULL
      ELSE jsonb_build_array(jsonb_build_object('quantity', i."quantity"::text, 'unitPrice', r."unitPrice"::text)) END
FROM "BomItem" i JOIN "Bom" b ON b."id" = i."bomId"
WHERE i."id" = r."bomItemId";

-- Where two BOMs of one proposal both had a request for the same part, keep the latest.
DELETE FROM "PackagingRequest" r
USING "PackagingRequest" newer
WHERE r."proposalId" = newer."proposalId" AND r."partNumber" = newer."partNumber"
  AND r."revision" = newer."revision"
  AND (r."updatedAt", r."id") < (newer."updatedAt", newer."id");

ALTER TABLE "PackagingRequest" DROP CONSTRAINT "PackagingRequest_bomItemId_fkey";
DROP INDEX "PackagingRequest_bomItemId_key";
ALTER TABLE "PackagingRequest" DROP COLUMN "bomItemId",
DROP COLUMN "heightUnit",
DROP COLUMN "unitPrice",
ALTER COLUMN "partNumber" SET NOT NULL,
ALTER COLUMN "proposalId" SET NOT NULL,
ALTER COLUMN "revision" SET NOT NULL,
ALTER COLUMN "height" DROP NOT NULL,
ALTER COLUMN "weight" DROP NOT NULL,
ALTER COLUMN "weightUnit" SET DEFAULT 'LB';

CREATE UNIQUE INDEX "PackagingRequest_proposalId_partNumber_revision_key" ON "PackagingRequest"("proposalId", "partNumber", "revision");

ALTER TABLE "PackagingRequest" ADD CONSTRAINT "PackagingRequest_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
