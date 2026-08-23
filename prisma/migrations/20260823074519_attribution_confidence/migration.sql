-- CreateEnum
CREATE TYPE "AttributionConfidence" AS ENUM ('verified', 'inferred');

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "attribution_confidence" "AttributionConfidence";
