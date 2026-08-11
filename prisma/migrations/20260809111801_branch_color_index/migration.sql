-- AlterTable
ALTER TABLE "branches" DROP COLUMN "color",
ADD COLUMN     "base_ref_name" TEXT,
ADD COLUMN     "color_index" INTEGER NOT NULL DEFAULT 0;

