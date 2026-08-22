-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "contributor_logins" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "pull_requests" ADD COLUMN     "merged_by_login" TEXT,
ADD COLUMN     "reviewers" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "repos" ADD COLUMN     "pr_backfill_cursor" TEXT,
ADD COLUMN     "pr_backfill_done" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "pr_snapshot_backfill_done" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "pr_snapshot_cursor" TEXT;

-- CreateIndex
CREATE INDEX "branches_repo_id_created_at_idx" ON "branches"("repo_id", "created_at");
