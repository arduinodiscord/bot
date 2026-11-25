-- Moderation commands (/warn, /delwarn, ...) write to ModerationAction.
-- A revoked warning keeps its row for auditability and is marked instead of
-- deleted: revokedAt/revokedBy record when and by whom. Rows are still pruned
-- by the 1-year retention sweep like every other moderation action.
ALTER TABLE "ModerationAction" ADD COLUMN "revokedAt" TIMESTAMPTZ(6);
ALTER TABLE "ModerationAction" ADD COLUMN "revokedBy" VARCHAR;

-- /warnings and warn escalation look up one user's history, newest first.
CREATE INDEX "ModerationAction_targetId_time_idx" ON "ModerationAction"("targetId", "time");
