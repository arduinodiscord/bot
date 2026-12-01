-- Governance of learned scam keywords (additive).
-- ScamKeywordBlock: words managers blocked; never learned or matched again.
-- ScamKeywordSource: which keywords one "Confirm scam" taught, keyed by the
-- confirmed images' content ids, so "Not spam" on that image can undo it.
CREATE TABLE "ScamKeywordBlock" (
    "keyword" VARCHAR NOT NULL,
    "addedBy" VARCHAR NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScamKeywordBlock_pkey" PRIMARY KEY ("keyword")
);

CREATE TABLE "ScamKeywordSource" (
    "id" SERIAL NOT NULL,
    "contentIds" VARCHAR[],
    "keywords" VARCHAR[],
    "addedBy" VARCHAR NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScamKeywordSource_pkey" PRIMARY KEY ("id")
);

-- No column statistics (see 20261125050000_no_column_statistics).
ALTER TABLE "ScamKeywordBlock" ALTER COLUMN "keyword" SET STATISTICS 0;
ALTER TABLE "ScamKeywordBlock" ALTER COLUMN "addedBy" SET STATISTICS 0;
ALTER TABLE "ScamKeywordBlock" ALTER COLUMN "createdAt" SET STATISTICS 0;
ALTER TABLE "ScamKeywordSource" ALTER COLUMN "id" SET STATISTICS 0;
ALTER TABLE "ScamKeywordSource" ALTER COLUMN "contentIds" SET STATISTICS 0;
ALTER TABLE "ScamKeywordSource" ALTER COLUMN "keywords" SET STATISTICS 0;
ALTER TABLE "ScamKeywordSource" ALTER COLUMN "addedBy" SET STATISTICS 0;
ALTER TABLE "ScamKeywordSource" ALTER COLUMN "createdAt" SET STATISTICS 0;
