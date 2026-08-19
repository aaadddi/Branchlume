-- CreateEnum
CREATE TYPE "AuthorKind" AS ENUM ('human', 'agent', 'bot');

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "agent_name" TEXT,
ADD COLUMN     "author_kind" "AuthorKind",
ADD COLUMN     "committer_login" TEXT,
ADD COLUMN     "message_body" TEXT;

-- CreateIndex
CREATE INDEX "events_repo_id_author_kind_idx" ON "events"("repo_id", "author_kind");
