import { getLocale, getTranslations } from "next-intl/server";
import { setActiveAction, setRoleAction } from "@/app/actions/staff";
import { attendanceSummary, dayCell, hoursByUser, type ShiftRow } from "@/lib/attendance";
import { db } from "@/lib/db";
import { canAccess, NAV_ITEMS, ROLES } from "@/lib/permissions";
import { berlinDateKey } from "@/lib/pricing/dates";
import { requireRole } from "@/lib/session";
import { berlinDayRange, shiftDay } from "@/lib/transfers/day";
import { CreateStaffForm, PasswordLinkForm, ResetPasswordForm } from "./forms";
import { formatMoney, intlLocale } from "@/lib/i18n";

// Mitarbeiter & Rechte (admin only), as in docs/ui-html/mitarbeiter.html: who is on duty, who worked
// today, who did not come, hours; per employee role, today's shift, check-ins/outs, cash today, hours
// over 7 days, lock/unlock and password reset; 7-day attendance grid; "Wer darf was?" built from the
// same rule table the server enforces (lib/permissions). Invitation by e-mail: Phase 6 (decided 2026-11-29).

export const dynamic = "force-dynamic";

const time = (d: Date) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(d);
const dayHead = (d: Date, locale: string) => new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "Europe/Berlin", weekday: "short", day: "2-digit", month: "2-digit" }).format(d);
const hours = (h: number, locale: string) => h.toLocaleString(intlLocale(locale), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export default async function StaffPage() {
  const locale = await getLocale();
  const me = await requireRole("admin");
  const [t, tr] = await Promise.all([getTranslations("adminStaff"), getTranslations()]);
  const roleName = (r: string) => tr(`roles.${r}`);
  const now = new Date();
  const todayKey = berlinDateKey(now);
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(todayKey, i - 6)).map((k) => berlinDayRange(k)!);
  const today = days[6];
  const week = { start: days[0].start, end: today.end };

  const [users, shifts, logs, cash] = await Promise.all([
    db.user.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }], select: { id: true, name: true, email: true, role: true, active: true } }),
    db.shift.findMany({ where: { OR: [{ endedAt: null }, { endedAt: { gte: week.start } }], startedAt: { lt: week.end } } }),
    db.activityLog.groupBy({ by: ["userId", "action"], where: { action: { in: ["check_in", "check_out"] }, createdAt: { gte: today.start, lt: today.end } }, _count: true }),
    db.cashEntry.groupBy({ by: ["userId"], where: { kind: "PAYMENT", createdAt: { gte: today.start, lt: today.end } }, _sum: { amountCents: true } }),
  ]);
  const rows: ShiftRow[] = shifts.map((s) => ({ userId: s.userId, startedAt: s.startedAt, endedAt: s.endedAt }));
  const sum = attendanceSummary(users, rows, today, week, now);
  const weekHours = hoursByUser(rows, week, now);
  const count = (u: string, a: string) => logs.find((l) => l.userId === u && l.action === a)?._count ?? 0;
  const cashOf = (u: string) => cash.find((c) => c.userId === u)?._sum.amountCents ?? 0;
  const list = (names: string[]) => (names.length ? names.join(", ") : "–");

  return (
    <div className="page">
      <div className="ph">
        <div>
          <h1>{tr("nav.mitarbeiter")}</h1>
          <p>{t("subtitle", { n: users.filter((u) => u.active).length })}</p>
        </div>
      </div>

      <div className="kpis">
        <div className="card kpi hero"><span className="l">{t("onDuty")}</span><span className="v num">{sum.onDuty.length}</span><span className="s">{list(sum.onDuty)}</span></div>
        <div className="card kpi"><span className="l">{t("workedToday")}</span><span className="v num">{sum.workedToday.length}</span><span className="s">{list(sum.workedToday)}</span></div>
        <div className="card kpi"><span className="l">{t("absentToday")}</span><span className={`v num${sum.absentToday.length ? " v-red" : ""}`}>{sum.absentToday.length}</span><span className="s">{list(sum.absentToday)}</span></div>
        <div className="card kpi"><span className="l">{t("hours7")}</span><span className="v num">{hours(sum.weekHours, locale)}</span><span className="s">{t("allStaff")}</span></div>
      </div>

      <details className="card pad">
        <summary className="btn go">{t("addStaff")}</summary>
        <div className="details-body">
          <div className="sec-t">{t("createTitle")}</div>
          <CreateStaffForm />
          <div className="meta">{t("inviteHint")}</div>
        </div>
      </details>

      <div className="card scroll">
        <table className="tbl">
          <thead>
            <tr><th>{t("colStaff")}</th><th>{t("colRole")}</th><th>{t("colToday")}</th><th>{t("colCheckInOut")}</th><th className="r">{t("colCash")}</th><th className="r">{t("colHours")}</th><th>{t("colAccess")}</th></tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const st = sum.status.get(u.id);
              return (
                <tr key={u.id} className={u.active ? "" : "row-off"}>
                  <td>
                    <div className="who-row">
                      <span className={`dot ${st?.kind === "on_duty" ? "on" : st?.kind === "worked" ? "done" : ""}`}></span>
                      <div><b>{u.name}</b>{u.id === me.id && <span className="meta"> {t("you")}</span>}<div className="meta">{u.email}</div></div>
                    </div>
                  </td>
                  <td>
                    {u.id === me.id ? (
                      roleName(u.role)
                    ) : (
                      <form action={setRoleAction} className="inline-form">
                        <input type="hidden" name="id" value={u.id} />
                        <select className="inp sm" name="role" defaultValue={u.role} aria-label={t("roleOf", { name: u.name })}>
                          {ROLES.map((r) => <option key={r} value={r}>{roleName(r)}</option>)}
                        </select>
                        <button className="btn soft sm" type="submit">{t("ok")}</button>
                      </form>
                    )}
                  </td>
                  <td>
                    {!u.active ? <span className="chip">{t("locked")}</span>
                      : st?.kind === "on_duty" ? <span className="chip ok"><i></i>{t("onDutySince", { time: time(st.since) })}</span>
                      : st?.kind === "worked" ? <span className="chip">{t("todayFromTo", { from: time(st.from), to: time(st.to) })}</span>
                      : <span className="muted">–</span>}
                  </td>
                  <td className="num">{count(u.id, "check_in")} / {count(u.id, "check_out")}</td>
                  <td className="num r">{formatMoney(cashOf(u.id), locale)}</td>
                  <td className="num r">{hours(weekHours.get(u.id) ?? 0, locale)}</td>
                  <td>
                    <details>
                      <summary className="btn soft sm">{t("colAccess")}</summary>
                      <div className="details-body">
                        {u.active && <PasswordLinkForm id={u.id} />}
                        <ResetPasswordForm id={u.id} />
                        {u.id !== me.id && (
                          <form action={setActiveAction}>
                            <input type="hidden" name="id" value={u.id} />
                            <input type="hidden" name="active" value={String(!u.active)} />
                            <button className={`btn sm ${u.active ? "stop" : ""}`} type="submit">{u.active ? t("lock") : t("unlock")}</button>
                          </form>
                        )}
                      </div>
                    </details>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="card scroll">
        <div className="pad head"><div className="sec-t flush">{t("attendanceTitle")}</div></div>
        <table className="tbl">
          <thead><tr><th>{t("colStaff")}</th>{days.map((d) => <th key={d.start.toISOString()}>{dayHead(d.start, locale)}</th>)}</tr></thead>
          <tbody>
            {users.filter((u) => u.active).map((u) => (
              <tr key={u.id}>
                <td><b>{u.name}</b></td>
                {days.map((d) => {
                  const c = dayCell(rows.filter((s) => s.userId === u.id), d, now);
                  return (
                    <td key={d.start.toISOString()}>
                      {c ? (
                        <div className="att"><span className="mono">{time(c.first)}–{c.last ? time(c.last) : t("now")}</span><span className="meta">{t("hoursShort", { h: hours(c.hours, locale) })}</span></div>
                      ) : <span className="muted">–</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card scroll">
        <div className="pad head"><div className="sec-t flush">{t("permTitle")}</div></div>
        <table className="tbl permtbl">
          <thead><tr><th>{t("colArea")}</th>{ROLES.map((r) => <th key={r}>{roleName(r)}</th>)}</tr></thead>
          <tbody>
            {NAV_ITEMS.map((i) => (
              <tr key={i.key}>
                <td>{tr(`nav.${i.key}`)}</td>
                {ROLES.map((r) => (
                  <td key={r}>{canAccess(r, i.href) && (!i.roles || i.roles.includes(r)) ? <span className="chip ok">✓</span> : <span className="muted">–</span>}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="meta pad">{t("permNote")}</div>
      </div>
    </div>
  );
}
