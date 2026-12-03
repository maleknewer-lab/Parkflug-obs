"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { LOCALE_COOKIE, isLocale } from "@/lib/i18n";

/** DE/EN switch (public pages, staff top bar, "Mein Konto"). Staff: also saved on the user. */
export async function setLocaleAction(fd: FormData) {
  const locale = fd.get("locale");
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const session = await auth().catch(() => null);
  if (session?.user?.id) await db.user.update({ where: { id: session.user.id }, data: { locale } }).catch(() => {});
  revalidatePath("/", "layout");
}
