-- CreateTable
CREATE TABLE "insight_feedback" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "insight_id" TEXT NOT NULL,
    "helpful" BOOLEAN NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "insight_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "insight_feedback_insight_id_idx" ON "insight_feedback"("insight_id");

-- CreateIndex
CREATE UNIQUE INDEX "insight_feedback_user_id_insight_id_key" ON "insight_feedback"("user_id", "insight_id");

-- AddForeignKey
ALTER TABLE "insight_feedback" ADD CONSTRAINT "insight_feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insight_feedback" ADD CONSTRAINT "insight_feedback_insight_id_fkey" FOREIGN KEY ("insight_id") REFERENCES "insights"("id") ON DELETE CASCADE ON UPDATE CASCADE;
