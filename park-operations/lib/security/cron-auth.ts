// Cron endpoints are called by a scheduler with `Authorization: Bearer <CRON_SECRET>`.
import { timingSafeEqual } from "node:crypto";

export function cronAuthorized(req: Request): boolean | "unconfigured" {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return "unconfigured";
  const a = Buffer.from(req.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}
