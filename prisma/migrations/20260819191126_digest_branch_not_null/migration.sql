-- Postgres unique indexes treat NULL as distinct from NULL, so a nullable
-- "branch" discriminator would silently stop enforcing uniqueness for every
-- repo-wide digest row. "" is a real, comparable value and closes that gap.
UPDATE "digests" SET "branch" = '' WHERE "branch" IS NULL;
ALTER TABLE "digests" ALTER COLUMN "branch" SET DEFAULT '';
ALTER TABLE "digests" ALTER COLUMN "branch" SET NOT NULL;
