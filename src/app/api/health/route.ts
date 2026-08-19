import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/redis";

/**
 * For an orchestrator (Fly/Railway/Vercel) or uptime check to detect a dead
 * Postgres/Redis connection — there was no way to do this at all before.
 * Only covers the Next.js app's own connections; the standalone worker
 * (scripts/worker.ts) has no HTTP listener of its own, so it isn't checked
 * here and would need its own mechanism if that becomes worth building.
 */
export async function GET() {
  const [dbOk, redisOk] = await Promise.all([
    prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
    redis.ping().then(() => true).catch(() => false),
  ]);

  const healthy = dbOk && redisOk;
  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", db: dbOk, redis: redisOk },
    { status: healthy ? 200 : 503 }
  );
}
