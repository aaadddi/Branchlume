-- DropForeignKey
ALTER TABLE "aggregates" DROP CONSTRAINT "aggregates_repo_id_fkey";

-- DropForeignKey
ALTER TABLE "authors" DROP CONSTRAINT "authors_repo_id_fkey";

-- DropForeignKey
ALTER TABLE "branches" DROP CONSTRAINT "branches_repo_id_fkey";

-- DropForeignKey
ALTER TABLE "events" DROP CONSTRAINT "events_repo_id_fkey";

-- AlterTable
ALTER TABLE "repos" ADD COLUMN     "archived_at" TIMESTAMP(3);

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "authors" ADD CONSTRAINT "authors_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregates" ADD CONSTRAINT "aggregates_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_repo_id_fkey" FOREIGN KEY ("repo_id") REFERENCES "repos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
