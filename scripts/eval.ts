// Runs the golden set and prints what failed.
//
//   npm run eval                       -- every case, default model
//   npm run eval -- --only=why         -- one kind, or an id substring
//   npm run eval -- --model=gemini-2.5-pro
//   npm run eval -- --candidates       -- thumbs-down verdicts waiting to become cases
//
// Exits non-zero on any failure so this can gate a prompt change in CI without
// anyone reading the output.
import { runGoldenSet, candidatesFromFeedback, type CaseResult } from "../src/lib/evals/runner.ts";

const arg = (name: string) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.split("=").slice(1).join("=");
};

if (process.argv.includes("--candidates")) {
  const rows = await candidatesFromFeedback();
  if (rows.length === 0) {
    console.log("No thumbs-down feedback yet — nothing waiting to become a case.");
  } else {
    console.log(`${rows.length} unhelpful insight${rows.length === 1 ? "" : "s"} to turn into cases:\n`);
    for (const r of rows) {
      console.log(`  ${r.kind}  ${r.repo}  ${r.subjectKey.slice(0, 24)}`);
      console.log(`    model: ${r.model}`);
      console.log(`    said:  ${r.note ?? "(no note left)"}\n`);
    }
  }
  process.exit(0);
}

const model = arg("model");
const only = arg("only");

console.log(`Golden set${only ? ` (${only})` : ""}${model ? ` on ${model}` : ""}\n`);

const results = await runGoldenSet({ only, model });

const line = (r: CaseResult) => {
  const mark = r.status === "pass" ? "PASS" : r.status === "fail" ? "FAIL" : "ERR ";
  return `${mark}  ${r.case.id}  ${(r.ms / 1000).toFixed(1)}s`;
};

for (const r of results) {
  console.log(line(r));
  if (r.status === "error") {
    console.log(`      ${r.error}`);
  }
  for (const f of r.failures) {
    console.log(`      ${f.assertion}: ${f.detail}`);
  }
  // The case's own reason for existing, printed only when it fails — that is
  // the moment someone needs to know why anyone cared.
  if (r.status !== "pass") {
    console.log(`      why this case exists: ${r.case.why}`);
    if (r.text) console.log(`      got: ${r.text.slice(0, 240)}${r.text.length > 240 ? "…" : ""}`);
    console.log("");
  }
}

const passed = results.filter((r) => r.status === "pass").length;
const failed = results.filter((r) => r.status === "fail").length;
const errored = results.filter((r) => r.status === "error").length;
console.log(`\n${passed} passed, ${failed} failed, ${errored} errored, of ${results.length}`);

// Errors are not failures — a case that could not run says nothing about the
// prompt. They still exit non-zero, because a suite that silently stopped
// measuring is worse than one that fails.
process.exit(failed + errored > 0 ? 1 : 0);
