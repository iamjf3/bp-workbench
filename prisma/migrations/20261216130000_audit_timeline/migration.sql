-- AlterTable
ALTER TABLE "Bom" ADD COLUMN     "goalMethod" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "sourceMethod" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "BomItem" ADD COLUMN     "analysisMethod" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "analysisNote" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "justificationReference" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "sourcingBasis" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Proposal" ADD COLUMN     "pricingAsOf" DATE,
ADD COLUMN     "solicitationReference" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "submissionReference" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "submittedOn" DATE;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "issuedDate" DATE,
ADD COLUMN     "priorReasonablenessReference" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "supplierReceivedOn" DATE;

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN     "exclusionCheckedOn" DATE,
ADD COLUMN     "exclusionReference" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "exclusionResult" TEXT NOT NULL DEFAULT 'NOT_CHECKED';
