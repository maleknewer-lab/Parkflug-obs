import { PrismaClient } from "@prisma/client";
import { isLocal } from "./env";

// Local runs only: clear the rate-limit table so repeated test runs from the same address are not blocked.
// Against staging nothing is touched (the tests stay below the limits there; see docs/test-plan.md).
export default async function globalSetup() {
  if (!isLocal() || !process.env.DATABASE_URL) return;
  const db = new PrismaClient();
  try {
    await db.rateLimit.deleteMany({});
  } finally {
    await db.$disconnect();
  }
}
