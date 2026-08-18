import { NextResponse } from "next/server";
import { verifyAndDispatchWebhook } from "@/lib/github-webhooks";

export async function POST(request: Request) {
  try {
    // Signature verification needs the exact raw bytes GitHub signed —
    // verifyAndDispatchWebhook reads them via request.text() itself, so
    // nothing here parses the body first.
    await verifyAndDispatchWebhook(request);
    return NextResponse.json({ ok: true });
  } catch (err) {
    // A bad signature surfaces with `.status = 400` (see
    // @octokit/webhooks' verifyAndReceive) — anything else is a bug in one
    // of our own handlers. GitHub retries either way, which is safe since
    // every handler is an upsert/updateMany.
    const status = err && typeof err === "object" && "status" in err ? Number((err as { status: unknown }).status) : 500;
    console.error("[github/webhooks] failed:", err);
    return NextResponse.json({ error: "webhook processing failed" }, { status: Number.isFinite(status) ? status : 500 });
  }
}
