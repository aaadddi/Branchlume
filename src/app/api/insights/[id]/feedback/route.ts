import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";

/**
 * Record (or change) this user's verdict on one insight.
 *
 * Upsert rather than insert: a verdict is a current opinion, not an event log,
 * and someone who thumbs-down then reconsiders should end with one row saying
 * what they now think. Changing your mind is not a second data point.
 *
 * Access is checked against the insight's repo, not just the session — an
 * insight id is a uuid, but guessing one should not let anyone attach text to
 * a repository they cannot read.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/insights/[id]/feedback">) {
  const { id: insightId } = await ctx.params;

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const insight = await prisma.insight.findUnique({
    where: { id: insightId },
    select: { id: true, repo: { select: { id: true, isPrivate: true } } },
  });
  if (!insight) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!(await userCanReadRepo(insight.repo, userId))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const body = (await request.json().catch(() => ({}))) as { helpful?: boolean; note?: string };
  if (typeof body.helpful !== "boolean") {
    return NextResponse.json({ error: "helpful is required" }, { status: 400 });
  }
  // Capped, and only kept for a thumbs-down. A note attached to praise is not
  // something the golden set has any use for.
  const note = body.helpful ? null : (body.note ?? "").trim().slice(0, 500) || null;

  const data = { helpful: body.helpful, note };
  await prisma.insightFeedback.upsert({
    where: { userId_insightId: { userId, insightId } },
    create: { userId, insightId, ...data },
    update: data,
  });

  return NextResponse.json({ ok: true, helpful: body.helpful });
}

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/insights/[id]/feedback">) {
  const { id: insightId } = await ctx.params;
  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!userId) return NextResponse.json({ helpful: null });

  const row = await prisma.insightFeedback.findUnique({
    where: { userId_insightId: { userId, insightId } },
    select: { helpful: true, note: true },
  });
  return NextResponse.json({ helpful: row?.helpful ?? null, note: row?.note ?? null });
}
