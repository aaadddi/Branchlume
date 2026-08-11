-- CreateEnum
CREATE TYPE "EventType" AS ENUM ('commit', 'merge', 'branch_created', 'pr_merged');

-- CreateEnum
CREATE TYPE "Granularity" AS ENUM ('day', 'week', 'month');

-- CreateTable
CREATE TABLE "repos" (
    "id" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_private" BOOLEAN NOT NULL DEFAULT false,
    "installation_id" TEXT,
    "last_synced_cursor" TEXT,
    "last_synced_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "repos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "events" (
    "id" TEXT NOT NULL,
    "repo_id" TEXT NOT NULL,
    "type" "EventType" NOT NULL,
    "sha" TEXT,
    "parent_shas" TEXT[],
    "author_login" TEXT,
    "author_name" TEXT,
    "author_email" TEXT,
    "branch" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "message_summary" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "authors" (
    "id" TEXT NOT NULL,
    "repo_id" TEXT NOT NULL,
    "login" TEXT,
    "email" TEXT,
    "name" TEXT,

    CONSTRAINT "authors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aggregates" (
    "repo_id" TEXT NOT NULL,
    "bucket_start" DATE NOT NULL,
    "granularity" "Granularity" NOT NULL,
    "commit_count" INTEGER NOT NULL DEFAULT 0,
    "merge_count" INTEGER NOT NULL DEFAULT 0,
    "unique_authors" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "aggregates_pkey" PRIMARY KEY ("repo_id","bucket_start","granularity")
);

-- CreateIndex
CREATE UNIQUE INDEX "repos_owner_name_key" ON "repos"("owner", "name");

-- CreateIndex
CREATE INDEX "events_repo_id_timestamp_idx" ON "events"("repo_id", "timestamp");

-- CreateIndex
CREATE INDEX "events_repo_id_author_login_idx" ON "events"("repo_id", "author_login");

-- CreateIndex
CREATE UNIQUE INDEX "authors_repo_id_login_key" ON "authors"("repo_id", "login");

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "authors" ADD CONSTRAINT "authors_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregates" ADD CONSTRAINT "aggregates_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
