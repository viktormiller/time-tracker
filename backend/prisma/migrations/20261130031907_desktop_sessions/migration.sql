-- CreateSequence (change numbers of desktop sessions, taken under pg_advisory_xact_lock so they commit in order)
CREATE SEQUENCE "desktop_change_seq" AS BIGINT START WITH 1 INCREMENT BY 1 NO CYCLE;

-- CreateTable
CREATE TABLE "DesktopSession" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "change" BIGINT NOT NULL,
    "state" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "actorKind" TEXT NOT NULL,
    "projectId" TEXT,
    "startedAt" TIMESTAMPTZ(6) NOT NULL,
    "stoppedAt" TIMESTAMPTZ(6),
    "totalMs" BIGINT NOT NULL,
    "asOf" TIMESTAMPTZ(6) NOT NULL,
    "payload" JSONB NOT NULL,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "DesktopSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DesktopSessionVersion" (
    "sessionId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "asOf" TIMESTAMPTZ(6) NOT NULL,
    "receivedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "change" BIGINT,

    CONSTRAINT "DesktopSessionVersion_pkey" PRIMARY KEY ("sessionId","version")
);

-- CreateIndex
CREATE UNIQUE INDEX "DesktopSession_change_key" ON "DesktopSession"("change");

-- CreateIndex
CREATE INDEX "DesktopSession_deviceId_idx" ON "DesktopSession"("deviceId");

-- CreateIndex
CREATE UNIQUE INDEX "DesktopSessionVersion_change_key" ON "DesktopSessionVersion"("change");

-- AddForeignKey
ALTER TABLE "DesktopSession" ADD CONSTRAINT "DesktopSession_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DesktopSessionVersion" ADD CONSTRAINT "DesktopSessionVersion_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "DesktopSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
