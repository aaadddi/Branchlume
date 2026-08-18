-- AlterTable
ALTER TABLE "repos" ADD COLUMN     "last_sync_error" TEXT,
ADD COLUMN     "last_sync_failed_at" TIMESTAMP(3);
