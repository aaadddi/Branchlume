-- CreateIndex
CREATE UNIQUE INDEX "events_repo_id_sha_type_branch_key" ON "events"("repo_id", "sha", "type", "branch");
