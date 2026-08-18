-- CreateEnum
CREATE TYPE "IssueState" AS ENUM ('open', 'closed');

-- CreateTable
CREATE TABLE "issues" (
    "id" TEXT NOT NULL,
    "repo_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "author_login" TEXT,
    "state" "IssueState" NOT NULL,
    "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "assignees" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "comment_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "closed_at" TIMESTAMP(3),
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "issues_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "issues_repo_id_state_idx" ON "issues"("repo_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "issues_repo_id_number_key" ON "issues"("repo_id", "number");

-- AddForeignKey
ALTER TABLE "issues" ADD CONSTRAINT "issues_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
