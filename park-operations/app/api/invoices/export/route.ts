// Monthly export for the tax advisor (admin only): GET /api/invoices/export?month=YYYY-MM[&company=<id>]
// → ZIP with every invoice PDF of the month in folders per company and status, plus rechnungen.csv and a
// short read-me. The export is logged (ActivityLog entity "InvoiceExport").
import type { Prisma } from "@prisma/client";
import { zipSync, strToU8 } from "fflate";
import { allowedBrandIds } from "@/lib/booking/auth";
import { db } from "@/lib/db";
import { invoiceStatus, type InvoiceStatus } from "@/lib/invoices";
import { exportCsv, exportFileName, exportReadme, zipPath, type ExportRow } from "@/lib/invoices/export";
import { baseInvoiceWhere, monthLabel, parseInvoiceListParams } from "@/lib/invoices/list";
import { renderInvoicePdf } from "@/lib/invoices/pdf";
import { logoForInvoice } from "@/lib/invoices/logo";
import { requireApiRole } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_INVOICES = 5000;

export async function GET(req: Request) {
  const me = await requireApiRole("admin");
  if (me instanceof Response) return me;
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month ?? "")) return new Response("Bitte einen Monat wählen (month=YYYY-MM)", { status: 400 });
  const f = parseInvoiceListParams({ month: sp.month, company: sp.company }, new Date());

  const company = f.companyId ? await db.company.findUnique({ where: { id: f.companyId }, select: { invoicePrefix: true } }) : null;
  if (f.companyId && !company) return new Response("Firma nicht gefunden", { status: 404 });

  const where = baseInvoiceWhere(f, await allowedBrandIds(me.id));
  const count = await db.invoice.count({ where });
  if (count > MAX_INVOICES) return new Response(`Zu viele Rechnungen (${count}) – bitte nach Firma filtern`, { status: 413 });

  const invoices = await db.invoice.findMany({
    where,
    orderBy: [{ companyId: "asc" }, { seq: "asc" }],
    include: {
      storno: { select: { id: true } },
      originalInvoice: { select: { number: true } },
      company: { select: { name: true, invoicePrefix: true } },
      brand: { select: { name: true } },
      booking: { select: { code: true, paymentMethod: true } },
    },
  });

  const files: Record<string, Uint8Array> = {};
  const rows: ExportRow[] = [];
  const counts: Record<InvoiceStatus, number> = { paid: 0, open: 0, cancelled: 0, storno: 0 };
  for (const inv of invoices) {
    const status = invoiceStatus({ ...inv, hasStorno: inv.storno !== null });
    counts[status] += 1;
    const pdf = await renderInvoicePdf({ ...inv, originalNumber: inv.originalInvoice?.number ?? null }, { logoPng: await logoForInvoice(inv) });
    files[zipPath(inv.company.invoicePrefix ?? "", status, inv.number)] = pdf;
    const buyer = (inv.buyer ?? {}) as { name?: string; vatId?: string | null };
    const service = (inv.service ?? {}) as { arrivalAt?: string; departureAt?: string };
    rows.push({
      number: inv.number,
      kind: inv.kind,
      status,
      issuedAt: inv.issuedAt,
      paidAt: inv.paidAt,
      companyName: inv.company.name,
      brandName: inv.brand.name,
      bookingCode: inv.booking.code,
      buyerName: buyer.name ?? "",
      buyerVatId: buyer.vatId ?? null,
      serviceFrom: service.arrivalAt ? new Date(service.arrivalAt) : null,
      serviceTo: service.departureAt ? new Date(service.departureAt) : null,
      netCents: inv.netCents,
      vatRateBp: inv.vatRateBp,
      vatCents: inv.vatCents,
      grossCents: inv.grossCents,
      paymentMethod: inv.booking.paymentMethod,
      originalNumber: inv.originalInvoice?.number ?? null,
      reason: inv.reason,
    });
  }
  const now = new Date();
  files["rechnungen.csv"] = strToU8(exportCsv(rows));
  files["LIESMICH.txt"] = strToU8(exportReadme(monthLabel(f.month), counts, now));
  const zip = zipSync(files, { level: 6, mtime: now });

  await db.activityLog.create({
    data: {
      userId: me.id,
      entity: "InvoiceExport",
      entityId: f.month,
      action: "export",
      changes: { month: { from: null, to: f.month }, companyId: { from: null, to: f.companyId }, invoices: { from: null, to: invoices.length } } as unknown as Prisma.InputJsonObject,
    },
  });

  return new Response(Buffer.from(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${exportFileName(f.month, company?.invoicePrefix ?? null)}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
