// Invoice PDF (admin only, like the Rechnungen menu). GET /api/invoices/<id>/pdf — shown in the browser;
// ?download=1 saves it. Generated from the invoice's stored snapshots (see lib/invoices/pdf.ts).
import { allowedBrandIds, brandAllowed } from "@/lib/booking/auth";
import { db } from "@/lib/db";
import { invoiceFileName, renderInvoicePdf } from "@/lib/invoices/pdf";
import { logoForInvoice } from "@/lib/invoices/logo";
import { requireApiRole } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await requireApiRole("admin");
  if (me instanceof Response) return me;
  const { id } = await params;
  const inv = await db.invoice.findUnique({ where: { id }, include: { originalInvoice: { select: { number: true } } } });
  if (!inv || !brandAllowed(await allowedBrandIds(me.id), inv.brandId)) return new Response("not found", { status: 404 });

  const pdf = await renderInvoicePdf({ ...inv, originalNumber: inv.originalInvoice?.number ?? null }, { logoPng: await logoForInvoice(inv) });
  const download = new URL(req.url).searchParams.get("download") === "1";
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${invoiceFileName(inv.number)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
