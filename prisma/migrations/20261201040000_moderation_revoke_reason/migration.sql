-- /delwarn's optional reason is kept on the revoked warning and shown in
-- /warnings next to who revoked it and when. Additive and nullable: older
-- revoked rows simply have no reason.
ALTER TABLE "ModerationAction" ADD COLUMN "revokeReason" VARCHAR;

-- No column statistics, like every other column (see 20261125050000_no_column_statistics).
ALTER TABLE "ModerationAction" ALTER COLUMN "revokeReason" SET STATISTICS 0;
