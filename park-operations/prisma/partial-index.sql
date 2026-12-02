-- One base price table (seasonId IS NULL) per rate. Prisma cannot express this in schema.prisma.
-- Idempotent: runs on every deploy right after `prisma db push`.
CREATE UNIQUE INDEX IF NOT EXISTS "PriceTable_rateId_base_key"
ON "PriceTable"("rateId") WHERE "seasonId" IS NULL;

-- Phase 8: a portal booking number exists only once per channel (duplicates are refused on import / entry).
CREATE UNIQUE INDEX IF NOT EXISTS "Booking_channelId_externalRef_key"
ON "Booking"("channelId", "externalRef") WHERE "channelId" IS NOT NULL AND "externalRef" IS NOT NULL;
