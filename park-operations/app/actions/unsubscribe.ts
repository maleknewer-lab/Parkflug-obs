"use server";

// Customer objects to advertising e-mails (signed link). Stored as Customer.emailOptOutAt; logged.
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { readUnsubscribeToken } from "@/lib/notifications/unsubscribe";
import { hitClient } from "@/lib/security/rate-limit";

export async function unsubscribeAction(fd: FormData) {
  const token = String(fd.get("token") ?? "");
  if (!(await hitClient("unsubscribe"))) redirect(`/unsubscribe/${encodeURIComponent(token)}`);
  const id = readUnsubscribeToken(token, process.env.AUTH_SECRET);
  if (!id) redirect(`/unsubscribe/${encodeURIComponent(token)}`);
  const won = await db.customer.updateMany({ where: { id, emailOptOutAt: null }, data: { emailOptOutAt: new Date() } });
  if (won.count > 0) {
    await db.activityLog.create({
      data: { userId: null, entity: "Customer", entityId: id, action: "email_opt_out", changes: { via: { from: null, to: "unsubscribe_link" } } },
    });
  }
  redirect(`/unsubscribe/${token}?done=1`);
}
