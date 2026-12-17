-- Existing rules keep their project. A direct client rule never implies a project.
BEGIN;

ALTER TABLE "ImportMapping"
    ADD COLUMN "clientId" TEXT,
    ALTER COLUMN "projectId" DROP NOT NULL,
    ADD CONSTRAINT "ImportMapping_one_target" CHECK (num_nonnulls("projectId", "clientId") = 1),
    ADD CONSTRAINT "ImportMapping_clientId_fkey" FOREIGN KEY ("clientId")
      REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "ImportMapping_clientId_idx" ON "ImportMapping"("clientId");

COMMIT;
