-- Staff-curated automod text-rule lists (banned words, website denylist,
-- allowed invite codes). Only the list entries are stored, never message text.
CREATE TABLE "AutomodFilter" (
    "id" SERIAL NOT NULL,
    "type" VARCHAR NOT NULL,
    "value" VARCHAR NOT NULL,
    "matchMode" VARCHAR NOT NULL DEFAULT 'word',
    "addedBy" VARCHAR NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomodFilter_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AutomodFilter_type_value_key" ON "AutomodFilter"("type", "value");
