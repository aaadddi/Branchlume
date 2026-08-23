import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { userCanReadRepo } from "@/lib/repo-access";
import { askRepo, AskBusyError, AskRateLimitError, MAX_QUESTION_LENGTH } from "@/lib/ask";
import { InsightError } from "@/lib/insights";
import { checkAllowance } from "@/lib/entitlements";

/**
 * The one endpoint in this app that calls a model inline — see the header of
 * lib/ask.ts for why, and for the bounds that pay for it.
 *
 * maxDuration is set because an inline model call is the only request here that
 * can legitimately take more than a moment; without a stated ceiling the
 * platform's default becomes the timeout, which is not a decision anyone made.
 */
export const maxDuration = 45;

export async function POST(request: NextRequest, ctx: RouteContext<"/api/repos/[id]/ask">) {
  const { id: repoId } = await ctx.params;

  const repo = await prisma.repo.findUnique({
    where: { id: repoId },
    select: { id: true, isPrivate: true, aiEnabled: true },
  });
  if (!repo) return NextResponse.json({ error: "not found" }, { status: 404 });

  const session = await auth();
  const userId = session?.user?.id ?? null;
  if (!(await userCanReadRepo(repo, userId))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  // Anonymous visitors can read a public repo's timeline, but they cannot spend
  // tokens on it — there is nobody to meter and nobody to rate-limit.
  if (!userId) return NextResponse.json({ error: "Sign in to ask questions" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { question?: string };
  const question = (body.question ?? "").trim();
  if (!question) return NextResponse.json({ error: "question is required" }, { status: 400 });
  if (question.length > MAX_QUESTION_LENGTH) {
    return NextResponse.json({ error: `Questions are capped at ${MAX_QUESTION_LENGTH} characters` }, { status: 400 });
  }

  const allowance = await checkAllowance(userId, "answer");
  if (!allowance.allowed) {
    return NextResponse.json(
      {
        error:
          allowance.reason === "plan"
            ? "Ask is a Pro feature"
            : `You've used every question in your plan this month (${allowance.used}/${allowance.limit})`,
      },
      { status: 402 }
    );
  }

  try {
    return NextResponse.json(await askRepo({ repoId, userId, question }));
  } catch (err) {
    // 429 for both bounds so a client can back off on either without parsing a
    // message: one is "you're already asking", the other "you're asking too fast".
    if (err instanceof AskBusyError || err instanceof AskRateLimitError) {
      return NextResponse.json({ error: (err as Error).message }, { status: 429 });
    }
    if (err instanceof InsightError) {
      return NextResponse.json({ error: (err as Error).message }, { status: 422 });
    }
    console.error("[ask] failed", err);
    return NextResponse.json({ error: "Could not answer that right now." }, { status: 500 });
  }
}
