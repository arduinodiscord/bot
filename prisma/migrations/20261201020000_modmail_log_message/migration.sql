-- Modmail: remember the transcript message posted to the log channel on
-- close, so the retention sweep can delete it (with the staff thread) when
-- the ticket's data is deleted.

-- AlterTable
ALTER TABLE "ModmailTicket" ADD COLUMN     "logChannelId" VARCHAR,
ADD COLUMN     "logMessageId" VARCHAR;

-- No column statistics (see 20261125050000_no_column_statistics).
ALTER TABLE "ModmailTicket" ALTER COLUMN "logChannelId" SET STATISTICS 0;
ALTER TABLE "ModmailTicket" ALTER COLUMN "logMessageId" SET STATISTICS 0;
