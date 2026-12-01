-- Temporary bans (/ban duration:7d): one row per scheduled unban. The sweep
-- unbans once "unbanAt" passes and sets "done"; /unban and a new /ban of the
-- same user also set it. Done rows are pruned by the retention sweep.

-- CreateTable
CREATE TABLE "TempBan" (
    "id" TEXT NOT NULL,
    "userId" VARCHAR NOT NULL,
    "guildId" VARCHAR NOT NULL,
    "unbanAt" TIMESTAMPTZ(6) NOT NULL,
    "moderatorId" VARCHAR NOT NULL,
    "reason" VARCHAR,
    "moderationActionId" VARCHAR,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TempBan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TempBan_done_unbanAt_idx" ON "TempBan"("done", "unbanAt");

-- CreateIndex
CREATE INDEX "TempBan_userId_guildId_idx" ON "TempBan"("userId", "guildId");

-- No column statistics, like every other table (see 20261125050000_no_column_statistics).
ALTER TABLE "TempBan" ALTER COLUMN "id" SET STATISTICS 0;
ALTER TABLE "TempBan" ALTER COLUMN "userId" SET STATISTICS 0;
ALTER TABLE "TempBan" ALTER COLUMN "guildId" SET STATISTICS 0;
ALTER TABLE "TempBan" ALTER COLUMN "unbanAt" SET STATISTICS 0;
ALTER TABLE "TempBan" ALTER COLUMN "moderatorId" SET STATISTICS 0;
ALTER TABLE "TempBan" ALTER COLUMN "reason" SET STATISTICS 0;
ALTER TABLE "TempBan" ALTER COLUMN "moderationActionId" SET STATISTICS 0;
ALTER TABLE "TempBan" ALTER COLUMN "done" SET STATISTICS 0;
ALTER TABLE "TempBan" ALTER COLUMN "createdAt" SET STATISTICS 0;
