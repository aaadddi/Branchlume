-- AlterTable
ALTER TABLE "pull_requests" ADD COLUMN     "body" TEXT;

-- CreateTable
CREATE TABLE "pull_request_reviews" (
    "id" TEXT NOT NULL,
    "pull_request_id" TEXT NOT NULL,
    "author_login" TEXT,
    "state" TEXT NOT NULL,
    "body" TEXT,
    "submitted_at" TIMESTAMP(3),

    CONSTRAINT "pull_request_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pull_request_reviews_pull_request_id_idx" ON "pull_request_reviews"("pull_request_id");

-- AddForeignKey
ALTER TABLE "pull_request_reviews" ADD CONSTRAINT "pull_request_reviews_pull_request_id_fkey" FOREIGN KEY ("pull_request_id") REFERENCES "pull_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
