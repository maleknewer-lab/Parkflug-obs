import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { LOCALE_COOKIE, toLocale, type Locale } from "@/lib/i18n";

// next-intl without locale URLs. Language = the logged-in employee's saved language (User.locale, set in
// "Mein Konto" or with the DE/EN switch, follows the login to every device), else the visitor's cookie
// (set by the switch on the booking pages), else German.
async function staffLocale(): Promise<Locale | null> {
  try {
    const session = await auth();
    if (!session?.user?.id) return null;
    const u = await db.user.findUnique({ where: { id: session.user.id }, select: { locale: true, active: true } });
    return u?.active ? toLocale(u.locale) : null;
  } catch {
    return null; // no session / database problem → fall back to the cookie
  }
}

export default getRequestConfig(async () => {
  const locale = (await staffLocale()) ?? toLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  return {
    locale,
    messages: (await import(`../messages/${locale}.json`)).default,
    timeZone: "Europe/Berlin",
  };
});
