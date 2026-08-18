-- CreateEnum
CREATE TYPE "PRState" AS ENUM ('open', 'closed', 'merged');

-- CreateEnum
CREATE TYPE "CheckStatus" AS ENUM ('success', 'failure', 'pending');

-- CreateTable
CREATE TABLE "pull_requests" (
    "id" TEXT NOT NULL,
    "repo_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "author_login" TEXT,
    "state" "PRState" NOT NULL,
    "is_draft" BOOLEAN NOT NULL DEFAULT false,
    "head_ref_name" TEXT NOT NULL,
    "base_ref_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "closed_at" TIMESTAMP(3),
    "merged_at" TIMESTAMP(3),
    "additions" INTEGER NOT NULL DEFAULT 0,
    "deletions" INTEGER NOT NULL DEFAULT 0,
    "changed_files" INTEGER NOT NULL DEFAULT 0,
    "comment_count" INTEGER NOT NULL DEFAULT 0,
    "review_decision" TEXT,
    "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "check_status" "CheckStatus",
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pull_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pull_requests_repo_id_state_idx" ON "pull_requests"("repo_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "pull_requests_repo_id_number_key" ON "pull_requests"("repo_id", "number");

-- AddForeignKey
ALTER TABLE "pull_requests" ADD CONSTRAINT "pull_requests_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
