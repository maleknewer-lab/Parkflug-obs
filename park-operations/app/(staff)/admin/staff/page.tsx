import { setActiveAction, setRoleAction } from "@/app/actions/staff";
import { attendanceSummary, dayCell, hoursByUser, type ShiftRow } from "@/lib/attendance";
import { db } from "@/lib/db";
import { canAccess, NAV_ITEMS, ROLES } from "@/lib/permissions";
import { berlinDateKey } from "@/lib/pricing/dates";
import { formatEuro } from "@/lib/rates/form";
import { requireRole } from "@/lib/session";
import { berlinDayRange, shiftDay } from "@/lib/transfers/day";
import { CreateStaffForm, PasswordLinkForm, ResetPasswordForm } from "./forms";

// Mitarbeiter & Rechte (admin only), as in docs/ui-html/mitarbeiter.html: who is on duty, who worked
// today, who did not come, hours; per employee role, today's shift, check-ins/outs, cash today, hours
// over 7 days, lock/unlock and password reset; 7-day attendance grid; "Wer darf was?" built from the
// same rule table the server enforces (lib/permissions). Invitation by e-mail: Phase 6 (decided 2026-11-29).

export const dynamic = "force-dynamic";

const time = (d: Date) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(d);
const dayHead = (d: Date) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "short", day: "2-digit", month: "2-digit" }).format(d);
const hours = (h: number) => h.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ROLE_NAME = { admin: "Admin", dispo: "Büro / Disposition", fahrer: "Fahrer" } as const;

export default async function StaffPage() {
  const me = await requireRole("admin");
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
          <h1>Mitarbeiter &amp; Rechte</h1>
          <p>{users.filter((u) => u.active).length} Zugänge · Anmeldung per eigener E-Mail</p>
        </div>
      </div>

      <div className="kpis">
        <div className="card kpi hero"><span className="l">Jetzt im Dienst</span><span className="v num">{sum.onDuty.length}</span><span className="s">{list(sum.onDuty)}</span></div>
        <div className="card kpi"><span className="l">Heute gearbeitet</span><span className="v num">{sum.workedToday.length}</span><span className="s">{list(sum.workedToday)}</span></div>
        <div className="card kpi"><span className="l">Heute nicht da</span><span className={`v num${sum.absentToday.length ? " v-red" : ""}`}>{sum.absentToday.length}</span><span className="s">{list(sum.absentToday)}</span></div>
        <div className="card kpi"><span className="l">Stunden 7 Tage</span><span className="v num">{hours(sum.weekHours)}</span><span className="s">alle Mitarbeiter</span></div>
      </div>

      <details className="card pad">
        <summary className="btn go">+ Mitarbeiter</summary>
        <div className="details-body">
          <div className="sec-t">Neuen Mitarbeiter anlegen</div>
          <CreateStaffForm />
          <div className="meta">Mit „Einladung per E-Mail“ bekommt der Mitarbeiter einen Link (72 Stunden gültig) und legt sein Passwort selbst fest. Kommt keine E-Mail an, wird der Link hier einmal angezeigt.</div>
        </div>
      </details>

      <div className="card scroll">
        <table className="tbl">
          <thead>
            <tr><th>Mitarbeiter</th><th>Rolle</th><th>Heute</th><th>Check-in / -out</th><th className="r">Kasse heute</th><th className="r">Std. 7 Tage</th><th>Zugang</th></tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const st = sum.status.get(u.id);
              return (
                <tr key={u.id} className={u.active ? "" : "row-off"}>
                  <td>
                    <div className="who-row">
                      <span className={`dot ${st?.kind === "on_duty" ? "on" : st?.kind === "worked" ? "done" : ""}`}></span>
                      <div><b>{u.name}</b>{u.id === me.id && <span className="meta"> (du)</span>}<div className="meta">{u.email}</div></div>
                    </div>
                  </td>
                  <td>
                    {u.id === me.id ? (
                      ROLE_NAME[u.role]
                    ) : (
                      <form action={setRoleAction} className="inline-form">
                        <input type="hidden" name="id" value={u.id} />
                        <select className="inp sm" name="role" defaultValue={u.role} aria-label={`Rolle von ${u.name}`}>
                          {ROLES.map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}
                        </select>
                        <button className="btn soft sm" type="submit">OK</button>
                      </form>
                    )}
                  </td>
                  <td>
                    {!u.active ? <span className="chip">gesperrt</span>
                      : st?.kind === "on_duty" ? <span className="chip ok"><i></i>Im Dienst seit {time(st.since)}</span>
                      : st?.kind === "worked" ? <span className="chip">Heute {time(st.from)}–{time(st.to)}</span>
                      : <span className="muted">–</span>}
                  </td>
                  <td className="num">{count(u.id, "check_in")} / {count(u.id, "check_out")}</td>
                  <td className="num r">{formatEuro(cashOf(u.id))} €</td>
                  <td className="num r">{hours(weekHours.get(u.id) ?? 0)}</td>
                  <td>
                    <details>
                      <summary className="btn soft sm">Zugang</summary>
                      <div className="details-body">
                        {u.active && <PasswordLinkForm id={u.id} />}
                        <ResetPasswordForm id={u.id} />
                        {u.id !== me.id && (
                          <form action={setActiveAction}>
                            <input type="hidden" name="id" value={u.id} />
                            <input type="hidden" name="active" value={String(!u.active)} />
                            <button className={`btn sm ${u.active ? "stop" : ""}`} type="submit">{u.active ? "Sperren (beendet Schicht)" : "Entsperren"}</button>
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
        <div className="pad head"><div className="sec-t flush">Anwesenheit letzte 7 Tage</div></div>
        <table className="tbl">
          <thead><tr><th>Mitarbeiter</th>{days.map((d) => <th key={d.start.toISOString()}>{dayHead(d.start)}</th>)}</tr></thead>
          <tbody>
            {users.filter((u) => u.active).map((u) => (
              <tr key={u.id}>
                <td><b>{u.name}</b></td>
                {days.map((d) => {
                  const c = dayCell(rows.filter((s) => s.userId === u.id), d, now);
                  return (
                    <td key={d.start.toISOString()}>
                      {c ? (
                        <div className="att"><span className="mono">{time(c.first)}–{c.last ? time(c.last) : "jetzt"}</span><span className="meta">{hours(c.hours)} Std.</span></div>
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
        <div className="pad head"><div className="sec-t flush">Wer darf was?</div></div>
        <table className="tbl permtbl">
          <thead><tr><th>Bereich</th>{ROLES.map((r) => <th key={r}>{ROLE_NAME[r]}</th>)}</tr></thead>
          <tbody>
            {NAV_ITEMS.map((i) => (
              <tr key={i.key}>
                <td>{i.label}</td>
                {ROLES.map((r) => (
                  <td key={r}>{canAccess(r, i.href) && (!i.roles || i.roles.includes(r)) ? <span className="chip ok">✓</span> : <span className="muted">–</span>}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="meta pad">Gesamtumsatz, Rechnungen, Preise und Mitarbeiter sieht nur der Admin. Die Tageskasse sehen Büro nur für heute und Fahrer nur die eigene.</div>
      </div>
    </div>
  );
}
