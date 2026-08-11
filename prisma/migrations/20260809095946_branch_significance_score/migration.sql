-- DropIndex
DROP INDEX "branches_repo_id_is_major_idx";

-- AlterTable
ALTER TABLE "branches" DROP COLUMN "first_commit_at",
DROP COLUMN "is_major",
DROP COLUMN "last_commit_at",
DROP COLUMN "merge_sha",
ADD COLUMN     "base_sha" TEXT,
ADD COLUMN     "color" TEXT NOT NULL,
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "head_sha" TEXT,
ADD COLUMN     "merged_at" TIMESTAMP(3),
ADD COLUMN     "significance_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "unique_authors" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "branches_repo_id_significance_score_idx" ON "branches"("repo_id", "significance_score");

