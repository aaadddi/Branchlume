<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# After a migration, restart the dev server and the worker

`prisma migrate dev` regenerates the Prisma client on disk, but neither
long-running process picks it up:

- **`next dev`** caches the generated client. Routes touching anything new —
  most visibly a new enum value — fail with `PrismaClientValidationError:
  Invalid value for argument ... Expected <EnumName>` and return a 500 with an
  empty body. Restart it and clear `.next`.
- **`npm run worker`** loads source at start (Node type-stripping, no build
  step and no hot reload), so it keeps running the code it booted with. A job
  can succeed against stale logic long after the file changed.

```
rm -rf .next && npm run dev     # in one terminal
npm run worker                  # in another
```

The trap is that **standalone scripts are not affected** — `node --env-file=.env
scripts/whatever.ts` loads the fresh client every time. So the same query passes
in a script and 500s in a route, which reads like an access or data problem
rather than a stale process. If a route 500s with an empty body right after a
migration, this is why; the real error is in `.next/dev/logs/next-development.log`.

# Worker-reachable modules need `.ts` import extensions

Anything the standalone worker can reach — directly or transitively — must use
relative imports **with** the `.ts` extension (`./redis.ts`, not `./redis`) and
must not use `@/` aliases. Next resolves both; plain `node` resolves neither,
and the failure is `ERR_MODULE_NOT_FOUND` at worker boot rather than anywhere
near the edit. `lib/queue.ts` and `lib/commit-detail.ts` both carry a comment
saying so, the second because it became worker-reachable long after it was
written.
