import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/prisma";

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(prisma),
  session: { strategy: "database" },
  // Auth.js derives callback/redirect URLs from the incoming request's `host`
  // header. It auto-trusts that header on platforms it recognizes (Vercel);
  // behind any other reverse proxy — Railway, Fly, nginx — it doesn't, and
  // every OAuth callback fails with an opaque UntrustedHost error. Safe here
  // because the app is only ever reached through the platform's proxy, which
  // sets `host` itself rather than passing through a client-supplied value.
  trustHost: true,
  providers: [
    GitHub({
      clientId: process.env.AUTH_GITHUB_ID,
      clientSecret: process.env.AUTH_GITHUB_SECRET,
      // Public repos only — classic GitHub OAuth has no scope narrower than
      // `repo` for reading private repo content, and `repo` is full
      // read/write to code, issues, PRs, settings, webhooks, deploy keys,
      // and org resources. That consent screen is a trust-killer, so
      // private-repo support is on hold until a GitHub App (which can
      // request read-only, per-repo-selected access) replaces this.
      authorization: { params: { scope: "read:user user:email" } },
    }),
  ],
  callbacks: {
    session({ session, user }) {
      session.user.id = user.id;
      return session;
    },
  },
  events: {
    // On a *repeat* sign-in, Auth.js finds the existing `accounts` row by
    // (provider, providerAccountId) and just creates a new session — it
    // never calls the adapter's linkAccount again, so the fresh access
    // token GitHub just issued is otherwise discarded and the old
    // (possibly revoked/expired) token in the DB is used indefinitely.
    // Write it back here so reconnecting actually refreshes credentials.
    async signIn({ account }) {
      if (!account || account.provider !== "github" || !account.access_token) return;
      await prisma.account.update({
        where: {
          provider_providerAccountId: {
            provider: account.provider,
            providerAccountId: account.providerAccountId,
          },
        },
        data: {
          access_token: account.access_token,
          refresh_token: account.refresh_token,
          expires_at: account.expires_at,
          token_type: account.token_type,
          scope: account.scope,
          id_token: account.id_token,
        },
      });
    },
  },
});
