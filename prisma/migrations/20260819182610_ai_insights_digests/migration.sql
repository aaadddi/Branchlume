-- CreateEnum
CREATE TYPE "InsightKind" AS ENUM ('digest');

-- CreateEnum
CREATE TYPE "DigestStatus" AS ENUM ('pending', 'ready', 'failed', 'empty');

-- AlterTable
ALTER TABLE "repos" ADD COLUMN     "ai_enabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "insights" (
    "id" TEXT NOT NULL,
    "repo_id" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_key" TEXT NOT NULL,
    "kind" "InsightKind" NOT NULL,
    "prompt_version" INTEGER NOT NULL,
    "model" TEXT NOT NULL,
    "input_hash" TEXT NOT NULL,
    "body" JSONB NOT NULL,
    "tokens_in" INTEGER NOT NULL DEFAULT 0,
    "tokens_out" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "insights_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "digests" (
    "id" TEXT NOT NULL,
    "repo_id" TEXT NOT NULL,
    "window_start" TIMESTAMP(3) NOT NULL,
    "window_end" TIMESTAMP(3) NOT NULL,
    "status" "DigestStatus" NOT NULL DEFAULT 'pending',
    "insight_id" TEXT,
    "error" TEXT,
    "commit_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "digests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repo_reads" (
    "user_id" TEXT NOT NULL,
    "repo_id" TEXT NOT NULL,
    "last_read_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "repo_reads_pkey" PRIMARY KEY ("user_id","repo_id")
);

-- CreateIndex
CREATE INDEX "insights_repo_id_created_at_idx" ON "insights"("repo_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "insights_repo_id_subject_type_subject_key_kind_prompt_versi_key" ON "insights"("repo_id", "subject_type", "subject_key", "kind", "prompt_version");

-- CreateIndex
CREATE INDEX "digests_repo_id_window_end_idx" ON "digests"("repo_id", "window_end");

-- CreateIndex
CREATE UNIQUE INDEX "digests_repo_id_window_start_window_end_key" ON "digests"("repo_id", "window_start", "window_end");

-- AddForeignKey
ALTER TABLE "insights" ADD CONSTRAINT "insights_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "digests" ADD CONSTRAINT "digests_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "digests" ADD CONSTRAINT "digests_insight_id_fkey" FOREIGN KEY ("insight_id") REFERENCES "insights"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repo_reads" ADD CONSTRAINT "repo_reads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repo_reads" ADD CONSTRAINT "repo_reads_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
