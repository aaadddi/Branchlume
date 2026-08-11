-- AlterEnum
ALTER TYPE "EventType" ADD VALUE 'release_tag';

-- CreateTable
CREATE TABLE "branches" (
    "id" TEXT NOT NULL,
    "repo_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "merge_sha" TEXT,
    "first_commit_at" TIMESTAMP(3) NOT NULL,
    "last_commit_at" TIMESTAMP(3) NOT NULL,
    "commit_count" INTEGER NOT NULL DEFAULT 0,
    "is_major" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "branches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "branches_repo_id_is_major_idx" ON "branches"("repo_id", "is_major");

-- CreateIndex
CREATE UNIQUE INDEX "branches_repo_id_name_key" ON "branches"("repo_id", "name");

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

