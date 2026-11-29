-- Deleted discount codes that past orders used are archived (hidden and disabled), not removed.
ALTER TABLE "Discount" ADD COLUMN "archivedAt" TIMESTAMP(3);
