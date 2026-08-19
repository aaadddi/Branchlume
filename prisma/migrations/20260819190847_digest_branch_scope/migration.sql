-- AlterTable
ALTER TABLE "digests" ADD COLUMN     "branch" TEXT;

-- DropIndex
DROP INDEX "digests_repo_id_window_start_window_end_key";

-- CreateIndex
CREATE UNIQUE INDEX "digests_repo_id_branch_window_start_window_end_key" ON "digests"("repo_id", "branch", "window_start", "window_end");
