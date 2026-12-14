-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimeEntry_project_idx" ON "TimeEntry"("project");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimeEntry_source_createdAt_idx" ON "TimeEntry"("source", "createdAt");
