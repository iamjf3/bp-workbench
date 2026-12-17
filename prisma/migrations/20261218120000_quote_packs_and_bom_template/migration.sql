-- Pack pricing, tariffs and the one-time charges listed in the standard BOM template.
ALTER TABLE "Quote" ADD COLUMN "packQuantity" INTEGER,
ADD COLUMN "packCost" DECIMAL(20,6),
ADD COLUMN "tariffEach" DECIMAL(20,6) NOT NULL DEFAULT 0,
ADD COLUMN "base" DECIMAL(20,4) NOT NULL DEFAULT 0,
ADD COLUMN "pcb" DECIMAL(20,4) NOT NULL DEFAULT 0,
ADD COLUMN "solder" DECIMAL(20,4) NOT NULL DEFAULT 0,
ADD COLUMN "stencils" DECIMAL(20,4) NOT NULL DEFAULT 0,
ADD COLUMN "waveRouter" DECIMAL(20,4) NOT NULL DEFAULT 0,
ADD COLUMN "pallet" DECIMAL(20,4) NOT NULL DEFAULT 0;

-- The supplier's exceptions or notes for a BOM line.
ALTER TABLE "BomItem" ADD COLUMN "exceptionsNote" TEXT NOT NULL DEFAULT '';
