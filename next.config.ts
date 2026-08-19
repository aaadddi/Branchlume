import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Emits .next/standalone — a self-contained server plus only the traced
  // subset of node_modules, so the Docker runtime stage doesn't ship the full
  // dependency tree. See Dockerfile.
  output: "standalone",

  // Prisma's query engine is a native .node binary loaded through a runtime
  // path lookup rather than a static import, so Next's file tracer can't see
  // it and leaves it out of the standalone bundle — the server then dies on
  // its first query. (Same root cause as the Turbopack "dynamic engine-path
  // resolution" warnings noted in the README.) Force it in for every route.
  outputFileTracingIncludes: {
    "/*": ["src/generated/prisma/**/*"],
  },
};

export default nextConfig;
