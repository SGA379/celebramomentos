-- Additive only: promotional-email consent (separate from orders and accounts) and its history. No existing table or row is changed.
-- CreateEnum
CREATE TYPE "MarketingStatus" AS ENUM ('SUBSCRIBED', 'UNSUBSCRIBED');

-- CreateTable
CREATE TABLE "MarketingConsent" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "status" "MarketingStatus" NOT NULL,
    "unsubscribeToken" TEXT NOT NULL,
    "consentedAt" TIMESTAMP(3),
    "unsubscribedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingConsentEvent" (
    "id" TEXT NOT NULL,
    "consentId" TEXT NOT NULL,
    "action" "MarketingStatus" NOT NULL,
    "source" TEXT NOT NULL,
    "statement" TEXT,
    "orderNumber" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingConsentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MarketingConsent_email_key" ON "MarketingConsent"("email");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingConsent_unsubscribeToken_key" ON "MarketingConsent"("unsubscribeToken");

-- CreateIndex
CREATE INDEX "MarketingConsent_status_idx" ON "MarketingConsent"("status");

-- CreateIndex
CREATE INDEX "MarketingConsentEvent_consentId_createdAt_idx" ON "MarketingConsentEvent"("consentId", "createdAt");

-- AddForeignKey
ALTER TABLE "MarketingConsentEvent" ADD CONSTRAINT "MarketingConsentEvent_consentId_fkey" FOREIGN KEY ("consentId") REFERENCES "MarketingConsent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

