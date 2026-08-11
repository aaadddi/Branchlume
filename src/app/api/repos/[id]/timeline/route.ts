import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { granularityForRange, isGranularity } from "@/lib/granularity";

const MAX_COMMIT_ROWS = 5000;

export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/repos/[id]/timeline">
) {
  const { id: repoId } = await ctx.params;
  const repo = await prisma.repo.findUnique({ where: { id: repoId }, select: { id: true, isPrivate: true } });
  if (!repo) {
    return NextResponse.json({ error: "repo not found" }, { status: 404 });
  }
  const session = await auth();
  if (!(await userCanReadRepo(repo, session?.user?.id ?? null))) {
    return NextResponse.json({ error: "repo not found" }, { status: 404 });
  }

  const params = request.nextUrl.searchParams;

  const requestedGranularity = params.get("granularity");
  const fromParam = params.get("from");
  const toParam = params.get("to");

  if (!isGranularity(requestedGranularity)) {
    return NextResponse.json(
      { error: "granularity must be one of: month, week, day, commit" },
      { status: 400 }
    );
  }

  let from: Date | null = null;
  let to: Date | null = null;
  if (fromParam || toParam) {
    if (!fromParam || !toParam) {
      return NextResponse.json(
        { error: "from and to must be provided together" },
        { status: 400 }
      );
    }
    from = new Date(fromParam);
    to = new Date(toParam);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
      return NextResponse.json(
        { error: "from and to must be valid ISO8601 timestamps with from < to" },
        { status: 400 }
      );
    }
  }

  // Backend-enforced contract (backend_spec.md §6): the server decides the
  // served granularity from the range width, not the client's request —
  // this is what stops a `commit` request over a multi-year range.
  let granularity = requestedGranularity;
  let coerced = false;

  if (from && to) {
    const requiredGranularity = granularityForRange(from, to);
    if (requiredGranularity !== requestedGranularity) {
      granularity = requiredGranularity;
      coerced = true;
    }
  } else if (requestedGranularity === "commit") {
    return NextResponse.json(
      { error: "from and to are required for commit granularity" },
      { status: 400 }
    );
  }

  const headers = {
    "X-Granularity": granularity,
    "X-Granularity-Coerced": String(coerced),
  };

  if (granularity === "commit") {
    // from/to are guaranteed set here (validated above).
    const events = await prisma.event.findMany({
      where: {
        repoId,
        type: { in: ["commit", "merge"] },
        timestamp: { gte: from!, lte: to! },
      },
      orderBy: { timestamp: "asc" },
      take: MAX_COMMIT_ROWS,
      select: { sha: true, type: true, authorLogin: true, timestamp: true, messageSummary: true },
    });

    return NextResponse.json(
      events.map((e) => ({
        sha: e.sha,
        type: e.type,
        author_login: e.authorLogin,
        timestamp: e.timestamp,
        message_summary: e.messageSummary,
      })),
      { headers }
    );
  }

  const buckets = await prisma.aggregate.findMany({
    where: {
      repoId,
      granularity,
      ...(from && to ? { bucketStart: { gte: from, lte: to } } : {}),
    },
    orderBy: { bucketStart: "asc" },
    select: { bucketStart: true, commitCount: true, mergeCount: true, uniqueAuthors: true },
  });

  return NextResponse.json(
    buckets.map((b) => ({
      bucket_start: b.bucketStart,
      commit_count: b.commitCount,
      merge_count: b.mergeCount,
      unique_authors: b.uniqueAuthors,
    })),
    { headers }
  );
}
