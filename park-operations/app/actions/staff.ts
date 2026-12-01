"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { endShift } from "@/lib/shifts";
import { appBaseUrl } from "@/lib/app-url";
import { sendStaffLink } from "@/lib/notifications/server";
import { createStaffSchema, generatePassword, MIN_PASSWORD_LENGTH } from "@/lib/staff";
import { inviteLink, newToken, TOKEN_HOURS, type TokenPurpose } from "@/lib/staff-token";

export type StaffState = { error?: string; ok?: string; email?: string; password?: string; link?: string };

const ROLE_LABEL = { admin: "Admin", dispo: "Büro / Disposition", fahrer: "Fahrer" } as const;

/**
 * New one-time link (older open links of the user stop working) and the e-mail with it. If the e-mail
 * cannot be sent, the link is returned ONCE so the admin can pass it on (e.g. by WhatsApp).
 */
async function issueLink(
  user: { id: string; name: string; email: string; role: keyof typeof ROLE_LABEL },
  purpose: TokenPurpose,
  adminId: string,
): Promise<{ sent: boolean; link: string; reason?: string }> {
  const base = await appBaseUrl();
  if (!base) return { sent: false, link: "", reason: "PUBLIC_APP_URL fehlt" };
  const now = new Date();
  const t = newToken(purpose, now);
  await db.$transaction([
    db.userToken.updateMany({ where: { userId: user.id, usedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } }),
    db.userToken.create({ data: { userId: user.id, purpose, tokenHash: t.tokenHash, expiresAt: t.expiresAt, createdById: adminId } }),
  ]);
  await db.activityLog.create({
    data: { userId: adminId, entity: "User", entityId: user.id, action: purpose === "invite" ? "staff_invite" : "password_link", changes: { email: { from: null, to: user.email } } },
  });
  const link = inviteLink(base, t.token);
  const r = await sendStaffLink({ user, purpose, link, hours: TOKEN_HOURS[purpose], role: ROLE_LABEL[user.role], adminId });
  return { sent: r.status === "sent", link, reason: r.reason };
}

/** Admin only (checked on the server). Creates a login; the password is returned ONCE. */
export async function createStaffAction(_prev: StaffState, formData: FormData): Promise<StaffState> {
  const me = await requireRole("admin");
  const parsed = createStaffSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    role: formData.get("role"),
    password: formData.get("password") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, email, role } = parsed.data;
  if (await db.user.findUnique({ where: { email } })) return { error: "Diese E-Mail existiert bereits." };

  // Default: invitation by e-mail (the employee sets the password). A typed password = no invitation.
  const invite = formData.get("access") !== "password" && !parsed.data.password;
  const password = parsed.data.password || generatePassword();
  const user = await db.user.create({
    data: { name, email, role: role as "admin" | "dispo" | "fahrer", passwordHash: await bcrypt.hash(password, 12) },
    select: { id: true, name: true, email: true, role: true },
  });
  revalidatePath("/admin/staff");
  if (!invite) return { ok: "Benutzer angelegt. Passwort jetzt notieren – es wird nur einmal angezeigt.", email, password };
  const r = await issueLink(user, "invite", me.id);
  if (r.sent) return { ok: `Einladung an ${email} gesendet (Link gilt ${TOKEN_HOURS.invite} Stunden).` };
  return {
    error: `Benutzer angelegt, aber die E-Mail ging nicht raus: ${r.reason ?? "unbekannter Fehler"}.`,
    ...(r.link ? { ok: "Diesen Link dem Mitarbeiter selbst schicken (nur einmal sichtbar):", email, link: r.link } : {}),
  };
}

export async function resetPasswordAction(_prev: StaffState, formData: FormData): Promise<StaffState> {
  await requireRole("admin");
  const id = String(formData.get("id") ?? "");
  const custom = String(formData.get("password") ?? "").trim();
  if (custom && custom.length < MIN_PASSWORD_LENGTH) return { error: `Passwort: mindestens ${MIN_PASSWORD_LENGTH} Zeichen.` };
  const user = await db.user.findUnique({ where: { id } });
  if (!user) return { error: "Benutzer nicht gefunden." };
  const password = custom || generatePassword();
  await db.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(password, 12) } });
  return { ok: "Neues Passwort gesetzt. Nur einmal sichtbar.", email: user.email, password };
}

/** Admin sends the employee a link to set a new password themselves (instead of a one-time password). */
export async function sendPasswordLinkAction(_prev: StaffState, formData: FormData): Promise<StaffState> {
  const me = await requireRole("admin");
  const id = String(formData.get("id") ?? "");
  const user = await db.user.findUnique({ where: { id }, select: { id: true, name: true, email: true, role: true, active: true } });
  if (!user) return { error: "Benutzer nicht gefunden." };
  if (!user.active) return { error: "Der Zugang ist gesperrt – zuerst entsperren." };
  const r = await issueLink(user, "reset", me.id);
  if (r.sent) return { ok: `Link zum Passwort setzen an ${user.email} gesendet (gilt ${TOKEN_HOURS.reset} Stunden).` };
  return {
    error: `E-Mail ging nicht raus: ${r.reason ?? "unbekannter Fehler"}.`,
    ...(r.link ? { ok: "Diesen Link dem Mitarbeiter selbst schicken (nur einmal sichtbar):", email: user.email, link: r.link } : {}),
  };
}

export async function setActiveAction(formData: FormData) {
  const me = await requireRole("admin");
  const id = String(formData.get("id") ?? "");
  const active = formData.get("active") === "true";
  if (id === me.id) return; // admin cannot lock himself out
  await db.user.update({ where: { id }, data: { active } });
  if (!active) await endShift(id); // deactivation ends an open shift (CLAUDE.md)
  revalidatePath("/admin/staff");
}

/** Admin changes another employee's role (never their own, so the last admin cannot lock himself out). */
export async function setRoleAction(formData: FormData) {
  const me = await requireRole("admin");
  const id = String(formData.get("id") ?? "");
  const role = String(formData.get("role") ?? "");
  if (id === me.id || !["admin", "dispo", "fahrer"].includes(role)) return;
  const user = await db.user.findUnique({ where: { id }, select: { role: true } });
  if (!user || user.role === role) return;
  await db.user.update({ where: { id }, data: { role: role as "admin" | "dispo" | "fahrer" } });
  await db.activityLog.create({
    data: { userId: me.id, entity: "User", entityId: id, action: "role_change", changes: { role: { from: user.role, to: role } } },
  });
  revalidatePath("/admin/staff");
}
