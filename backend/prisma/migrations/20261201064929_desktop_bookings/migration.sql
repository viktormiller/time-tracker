-- CreateTable
CREATE TABLE "DesktopBooking" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "projectId" TEXT,
    "day" DATE NOT NULL,
    "timezone" TEXT NOT NULL,
    "amountRule" TEXT,
    "durationMs" BIGINT NOT NULL,
    "description" TEXT NOT NULL,
    "firstStart" TIMESTAMPTZ(6),
    "approvedAt" TIMESTAMPTZ(6) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "timeEntryId" UUID,
    "change" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMPTZ(6),

    CONSTRAINT "DesktopBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DesktopClaim" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "sessionVersion" INTEGER NOT NULL,
    "ms" BIGINT NOT NULL,

    CONSTRAINT "DesktopClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DesktopClaimPiece" (
    "id" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "start" TIMESTAMPTZ(6) NOT NULL,
    "end" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "DesktopClaimPiece_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DesktopBooking_timeEntryId_key" ON "DesktopBooking"("timeEntryId");

-- CreateIndex
CREATE UNIQUE INDEX "DesktopBooking_change_key" ON "DesktopBooking"("change");

-- CreateIndex
CREATE INDEX "DesktopBooking_deviceId_idx" ON "DesktopBooking"("deviceId");

-- CreateIndex
CREATE INDEX "DesktopClaim_sessionId_idx" ON "DesktopClaim"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "DesktopClaim_bookingId_sessionId_key" ON "DesktopClaim"("bookingId", "sessionId");

-- CreateIndex
CREATE INDEX "DesktopClaimPiece_claimId_idx" ON "DesktopClaimPiece"("claimId");

-- AddForeignKey
ALTER TABLE "DesktopBooking" ADD CONSTRAINT "DesktopBooking_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DesktopBooking" ADD CONSTRAINT "DesktopBooking_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DesktopBooking" ADD CONSTRAINT "DesktopBooking_timeEntryId_fkey" FOREIGN KEY ("timeEntryId") REFERENCES "TimeEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DesktopClaim" ADD CONSTRAINT "DesktopClaim_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "DesktopBooking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DesktopClaim" ADD CONSTRAINT "DesktopClaim_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "DesktopSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DesktopClaimPiece" ADD CONSTRAINT "DesktopClaimPiece_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "DesktopClaim"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
