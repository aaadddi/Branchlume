-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "InsightKind" ADD VALUE 'why';
ALTER TYPE "InsightKind" ADD VALUE 'impact';

-- CreateTable
CREATE TABLE "commit_files" (
    "id" TEXT NOT NULL,
    "repo_id" TEXT NOT NULL,
    "sha" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "additions" INTEGER NOT NULL DEFAULT 0,
    "deletions" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "commit_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "commit_files_repo_id_path_idx" ON "commit_files"("repo_id", "path");

-- CreateIndex
CREATE UNIQUE INDEX "commit_files_repo_id_sha_path_key" ON "commit_files"("repo_id", "sha", "path");

-- AddForeignKey
ALTER TABLE "commit_files" ADD CONSTRAINT "commit_files_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
