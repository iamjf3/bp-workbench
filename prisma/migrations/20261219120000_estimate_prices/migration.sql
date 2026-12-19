-- An estimated price, based on a similar part, for a line with no quote or PO history.
ALTER TYPE "QuoteKind" ADD VALUE IF NOT EXISTS 'ESTIMATE';
