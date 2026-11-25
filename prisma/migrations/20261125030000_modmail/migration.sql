-- Modmail: members DM the bot; each conversation is a ticket with a staff
-- thread. Full transcripts are stored in ModmailMessage. Closed tickets (and,
-- by cascade, their messages) are pruned after MODMAIL_RETENTION_DAYS
-- (default 365); expired blocks are pruned too.

-- CreateEnum
CREATE TYPE "ModmailTicketStatus" AS ENUM ('open', 'closed');

-- CreateEnum
CREATE TYPE "ModmailDirection" AS ENUM ('user', 'staff', 'note', 'system');

-- CreateTable
CREATE TABLE "ModmailTicket" (
    "id" TEXT NOT NULL,
    "userId" VARCHAR NOT NULL,
    "threadId" VARCHAR NOT NULL,
    "status" "ModmailTicketStatus" NOT NULL DEFAULT 'open',
    "openedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedBy" VARCHAR NOT NULL,
    "closedAt" TIMESTAMPTZ(6),
    "closedBy" VARCHAR,
    "closeReason" VARCHAR,
    "scheduledCloseAt" TIMESTAMPTZ(6),
    "scheduledCloseBy" VARCHAR,
    "scheduledCloseReason" VARCHAR,
    "scheduledCloseSilent" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ModmailTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModmailMessage" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "discordMessageId" VARCHAR,
    "threadMessageId" VARCHAR,
    "authorId" VARCHAR NOT NULL,
    "authorName" VARCHAR,
    "direction" "ModmailDirection" NOT NULL,
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "content" TEXT NOT NULL,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editedAt" TIMESTAMPTZ(6),

    CONSTRAINT "ModmailMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModmailBlock" (
    "userId" VARCHAR NOT NULL,
    "blockedBy" VARCHAR NOT NULL,
    "reason" VARCHAR,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(6),

    CONSTRAINT "ModmailBlock_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "ModmailSnippet" (
    "name" VARCHAR NOT NULL,
    "content" TEXT NOT NULL,
    "createdBy" VARCHAR NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ModmailSnippet_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE UNIQUE INDEX "ModmailTicket_threadId_key" ON "ModmailTicket"("threadId");

-- CreateIndex
CREATE INDEX "ModmailTicket_userId_status_idx" ON "ModmailTicket"("userId", "status");

-- CreateIndex
CREATE INDEX "ModmailTicket_status_scheduledCloseAt_idx" ON "ModmailTicket"("status", "scheduledCloseAt");

-- CreateIndex
CREATE INDEX "ModmailTicket_status_closedAt_idx" ON "ModmailTicket"("status", "closedAt");

-- CreateIndex
CREATE INDEX "ModmailMessage_ticketId_createdAt_idx" ON "ModmailMessage"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "ModmailMessage_discordMessageId_idx" ON "ModmailMessage"("discordMessageId");

-- AddForeignKey
ALTER TABLE "ModmailMessage" ADD CONSTRAINT "ModmailMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "ModmailTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
