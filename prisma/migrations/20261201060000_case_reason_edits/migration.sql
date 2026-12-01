-- /reason edits a case's reason. The reason before the latest edit is kept
-- with who edited it and when. The mod-action log message is remembered so
-- the edit can update the logged embed. All columns are additive and nullable.
ALTER TABLE "ModerationAction" ADD COLUMN "previousReason" VARCHAR;
ALTER TABLE "ModerationAction" ADD COLUMN "reasonEditedBy" VARCHAR;
ALTER TABLE "ModerationAction" ADD COLUMN "reasonEditedAt" TIMESTAMPTZ(6);
ALTER TABLE "ModerationAction" ADD COLUMN "logChannelId" VARCHAR;
ALTER TABLE "ModerationAction" ADD COLUMN "logMessageId" VARCHAR;

-- No column statistics, like every other column (see 20261125050000_no_column_statistics).
ALTER TABLE "ModerationAction" ALTER COLUMN "previousReason" SET STATISTICS 0;
ALTER TABLE "ModerationAction" ALTER COLUMN "reasonEditedBy" SET STATISTICS 0;
ALTER TABLE "ModerationAction" ALTER COLUMN "reasonEditedAt" SET STATISTICS 0;
ALTER TABLE "ModerationAction" ALTER COLUMN "logChannelId" SET STATISTICS 0;
ALTER TABLE "ModerationAction" ALTER COLUMN "logMessageId" SET STATISTICS 0;
