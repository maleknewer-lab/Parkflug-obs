import NextAuth from "next-auth";
import { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { authConfig } from "@/auth.config";
import { db } from "@/lib/db";
import { startShift } from "@/lib/shifts";
import { clientOf, hit, limitReached } from "@/lib/security/rate-limit";

const credentialsSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(1).max(200),
});

/** Too many failed logins (S1): the login form shows its own message for this code. */
export class TooManyLogins extends CredentialsSignin {
  code = "too_many";
}

// Compared when the e-mail is unknown, so response time does not reveal which e-mails exist.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      async authorize(raw, request) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;
        const email = parsed.data.email.trim().toLowerCase();

        // S1: failed logins are limited per client and per e-mail (lib/security/rate-limit-rules.ts).
        // The e-mail is only stored as a salted hash in the counter, never logged.
        const client = clientOf(request);
        if ((await limitReached("loginClient", client)) || (await limitReached("loginEmail", email))) {
          throw new TooManyLogins();
        }

        const user = await db.user.findUnique({ where: { email } });
        const ok = await bcrypt.compare(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);
        if (!user || !ok || !user.active) {
          // deactivated logins cannot sign in either; every failure counts
          await Promise.all([hit("loginClient", client), hit("loginEmail", email)]);
          return null;
        }

        return { id: user.id, name: user.name, email: user.email, role: user.role };
      },
    }),
  ],
  events: {
    // The shift starts automatically at login.
    async signIn({ user }) {
      if (user?.id) await startShift(user.id);
    },
  },
});
