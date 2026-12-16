-- CreateEnum
CREATE TYPE "BusinessSize" AS ENUM ('SMALL', 'OTHER_THAN_SMALL', 'UNKNOWN');

-- AlterTable
ALTER TABLE "Bom" ADD COLUMN     "proposalAmount" DECIMAL(20,2);

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN     "businessSize" "BusinessSize" NOT NULL DEFAULT 'UNKNOWN',
ADD COLUMN     "naics" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "socioeconomic" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "statusSource" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "statusVerifiedOn" DATE,
ADD COLUMN     "uei" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "CommodityGroup" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "codes" JSONB NOT NULL DEFAULT '[]',
    "position" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CommodityGroup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CommodityGroup_name_key" ON "CommodityGroup"("name");
