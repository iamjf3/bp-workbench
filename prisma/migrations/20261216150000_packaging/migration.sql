-- AlterTable
ALTER TABLE "Proposal" ADD COLUMN     "packagingRequired" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "PackagingRequest" (
    "id" TEXT NOT NULL,
    "bomItemId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "height" DECIMAL(12,3) NOT NULL,
    "heightUnit" TEXT NOT NULL,
    "weight" DECIMAL(12,3) NOT NULL,
    "weightUnit" TEXT NOT NULL,
    "standard" TEXT NOT NULL,
    "responseDueDate" DATE NOT NULL,
    "requestedValidThrough" DATE NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "exportedAt" TIMESTAMPTZ(3),
    "unitPrice" DECIMAL(20,6),
    "setupCharge" DECIMAL(20,2),
    "currency" TEXT,
    "leadTimeDays" INTEGER,
    "quoteValidThrough" DATE,
    "quoteReference" TEXT NOT NULL DEFAULT '',
    "quotedAt" TIMESTAMPTZ(3),
    "quotedById" TEXT,
    "createdById" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PackagingRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PackagingRequest_bomItemId_key" ON "PackagingRequest"("bomItemId");

-- CreateIndex
CREATE INDEX "PackagingRequest_supplierId_status_idx" ON "PackagingRequest"("supplierId", "status");

-- AddForeignKey
ALTER TABLE "PackagingRequest" ADD CONSTRAINT "PackagingRequest_bomItemId_fkey" FOREIGN KEY ("bomItemId") REFERENCES "BomItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PackagingRequest" ADD CONSTRAINT "PackagingRequest_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

