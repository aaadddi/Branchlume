-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Backfill existing rows with the value the column actually means. Without
-- this every already-synced branch would carry the migration's own timestamp
-- and the timeline would order by "when we ran this migration" until the next
-- sync rewrote each row.
UPDATE "branches" SET "last_activity_at" = COALESCE("merged_at", "created_at");

-- CreateIndex
CREATE INDEX "branches_repo_id_last_activity_at_idx" ON "branches"("repo_id", "last_activity_at");
