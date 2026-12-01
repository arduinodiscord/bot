-- Modmail: at most one open ticket per user. The bot already serialises
-- opening per user; this partial unique index is the database backstop
-- against a duplicate (e.g. two bot processes racing). Declared in
-- schema.prisma with the partialIndexes preview feature.

-- CreateIndex
CREATE UNIQUE INDEX "ModmailTicket_userId_open_key" ON "ModmailTicket"("userId") WHERE ("status" = 'open');
