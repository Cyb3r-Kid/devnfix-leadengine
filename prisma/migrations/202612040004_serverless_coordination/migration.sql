CREATE TABLE "ExecutionLease" ("id" TEXT NOT NULL PRIMARY KEY, "owner" TEXT NOT NULL, "expiresAt" DATETIME NOT NULL);
CREATE TABLE "RateLimitBucket" ("id" TEXT NOT NULL PRIMARY KEY, "count" INTEGER NOT NULL DEFAULT 0, "resetsAt" DATETIME NOT NULL);
CREATE TABLE "BackgroundTask" ("id" TEXT NOT NULL PRIMARY KEY, "kind" TEXT NOT NULL, "payload" TEXT NOT NULL DEFAULT '{}', "status" TEXT NOT NULL DEFAULT 'Queued', "dedupeKey" TEXT, "result" TEXT NOT NULL DEFAULT '', "error" TEXT NOT NULL DEFAULT '', "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL);
CREATE UNIQUE INDEX "BackgroundTask_dedupeKey_key" ON "BackgroundTask"("dedupeKey");
CREATE INDEX "BackgroundTask_status_createdAt_idx" ON "BackgroundTask"("status","createdAt");
