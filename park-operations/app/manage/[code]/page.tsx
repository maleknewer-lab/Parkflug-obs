import { notFound, redirect } from "next/navigation";
import { isValidBookingCode, normalizeBookingCode } from "@/lib/booking/code";
import { db } from "@/lib/db";
import { hitClient, TOO_MANY } from "@/lib/security/rate-limit";

// Short link /manage/<code> (for the QR code and e-mails of Phase 6): finds the booking's brand and
// forwards to /book/<slug>/manage/<code>, where the page itself lives. Rate-limited like that page.

export const dynamic = "force-dynamic";

export default async function ManageShortLink({ params }: { params: Promise<{ code: string }> }) {
  const code = normalizeBookingCode((await params).code);
  if (!isValidBookingCode(code)) notFound();
  if (!(await hitClient("manageView"))) return <main><p>{TOO_MANY}</p></main>;
  const booking = await db.booking.findUnique({ where: { code }, select: { brand: { select: { slug: true } } } });
  if (!booking) notFound();
  redirect(`/book/${booking.brand.slug}/manage/${code}`);
}
