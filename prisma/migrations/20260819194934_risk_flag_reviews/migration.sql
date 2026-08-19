-- CreateTable
CREATE TABLE "risk_flag_reviews" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "digest_id" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "reviewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_flag_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "risk_flag_reviews_user_id_digest_id_rule_key" ON "risk_flag_reviews"("user_id", "digest_id", "rule");

-- AddForeignKey
ALTER TABLE "risk_flag_reviews" ADD CONSTRAINT "risk_flag_reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_flag_reviews" ADD CONSTRAINT "risk_flag_reviews_digest_id_fkey" FOREIGN KEY ("digest_id") REFERENCES "digests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
