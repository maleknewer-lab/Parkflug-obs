"use server";

// Public: an employee sets a password with the one-time link from the invitation / password e-mail.
// The token is checked again here, used atomically (a second submit cannot reuse it), rate-limited.

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { hitClient, TOO_MANY } from "@/lib/security/rate-limit";
import { checkNewPassword, hashToken, looksLikeToken, TOKEN_STATE_TEXT, tokenState } from "@/lib/staff-token";

export type SetPasswordState = { error?: string };

export async function setPasswordWithTokenAction(_prev: SetPasswordState, fd: FormData): Promise<SetPasswordState> {
  if (!(await hitClient("staffToken"))) return { error: TOO_MANY };
  const token = String(fd.get("token") ?? "");
  const password = String(fd.get("password") ?? "");
  const bad = checkNewPassword(password, String(fd.get("confirm") ?? ""));
  if (bad) return { error: bad };
  if (!looksLikeToken(token)) return { error: "Dieser Link ist ungültig." };

  const row = await db.userToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: { select: { id: true, active: true } } } });
  if (!row) return { error: "Dieser Link ist ungültig." };
  const st = tokenState(row);
  if (st !== "ok") return { error: TOKEN_STATE_TEXT[st] };

  const hash = await bcrypt.hash(password, 12);
  const now = new Date();
  const done = await db.$transaction(async (tx) => {
    const won = await tx.userToken.updateMany({ where: { id: row.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
    if (won.count === 0) return false;
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash: hash } });
    // every other open link of this user stops working
    await tx.userToken.updateMany({ where: { userId: row.userId, usedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
    await tx.activityLog.create({
      data: { userId: row.userId, entity: "User", entityId: row.userId, action: "password_set", changes: { via: { from: null, to: row.purpose } } },
    });
    return true;
  });
  if (!done) return { error: TOKEN_STATE_TEXT.used };
  redirect("/login?set=1");
}
