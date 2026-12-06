-- Additive only: archived orders leave the active admin Orders list; no order data is changed or removed.
ALTER TABLE "Order" ADD COLUMN "archivedAt" TIMESTAMP(3);

CREATE INDEX "Order_archivedAt_createdAt_idx" ON "Order"("archivedAt", "createdAt");
