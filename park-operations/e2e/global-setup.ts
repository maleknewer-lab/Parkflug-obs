import { PrismaClient } from "@prisma/client";
import { brandSlug, isLocal } from "./env";

// Local runs only (nothing is touched on staging):
// - clear the rate-limit table so repeated runs from the same address are not blocked;
// - give the test brand a fake company with an invoice prefix, so invoices can be issued (P2 tests).
//   On staging the real company must already be set up in Firmen; the invoice tests skip otherwise.
export default async function globalSetup() {
  if (!isLocal() || !process.env.DATABASE_URL) return;
  const db = new PrismaClient();
  try {
    await db.rateLimit.deleteMany({});
    const brand = await db.brand.findUnique({ where: { slug: brandSlug }, select: { id: true, companyId: true } });
    if (brand && !brand.companyId) {
      const company = await db.company.upsert({
        where: { invoicePrefix: "TE" },
        update: {},
        create: { name: "TEST Parkgesellschaft GmbH", address: "Teststraße 1, 40474 Düsseldorf", taxNo: "000/000/0000", invoicePrefix: "TE" },
      });
      await db.brand.update({ where: { id: brand.id }, data: { companyId: company.id } });
    }
  } finally {
    await db.$disconnect();
  }
}
