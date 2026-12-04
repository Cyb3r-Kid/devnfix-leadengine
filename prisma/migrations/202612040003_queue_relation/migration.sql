-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SendJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "campaignRevision" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "detail" TEXT NOT NULL DEFAULT '',
    "nextAttemptAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SendJob_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SendJob_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "EmailDraft" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_SendJob" ("attempts", "campaignId", "campaignRevision", "createdAt", "detail", "digest", "draftId", "id", "nextAttemptAt", "revision", "status", "updatedAt") SELECT "attempts", "campaignId", "campaignRevision", "createdAt", "detail", "digest", "draftId", "id", "nextAttemptAt", "revision", "status", "updatedAt" FROM "SendJob";
DROP TABLE "SendJob";
ALTER TABLE "new_SendJob" RENAME TO "SendJob";
CREATE INDEX "SendJob_status_nextAttemptAt_idx" ON "SendJob"("status", "nextAttemptAt");
CREATE UNIQUE INDEX "SendJob_draftId_revision_key" ON "SendJob"("draftId", "revision");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
