import Link from "next/link";
import { closeDayAction, handoverAction } from "@/app/actions/cash";
import { allowedBrandIds } from "@/lib/booking/auth";
import { allowedDay, closingMath, summarizeDay } from "@/lib/cash/day";
import { loadCashDay, loadRegisters } from "@/lib/cash/server";
import { cashScope } from "@/lib/permissions";
import { berlinDateKey } from "@/lib/pricing/dates";
import { formatEuro } from "@/lib/rates/form";
import { requirePath } from "@/lib/session";
import { berlinDayRange, shiftDay } from "@/lib/transfers/day";
import { dayLabel, timeOf } from "@/components/transfers";

// Tageskasse, as in docs/ui-html/kasse.html. One register per company (legal entity). Scope per role
// (lib/permissions cashScope): admin any day + closing history, Büro today, Fahrer only own cash today.

export const dynamic = "force-dynamic";

const SOURCE = { PARTNER_PORTAL: "Partnerportal", XPARK: "X-Park", WEBSITE: "Website", PHONE: "Telefon" } as const;
const eur = (c: number) => `${formatEuro(c)} €`;
const dateDe = (d: Date) => new Intl.DateTimeFormat("de-DE", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);

export default async function CashPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePath("/admin/cash");
  const sp = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
  const scope = cashScope(me.role);
  const own = scope === "own-today";
  const office = me.role !== "fahrer";
  const now = new Date();
  const today = berlinDateKey(now);
  const asked = berlinDayRange(first(sp.day)) ? first(sp.day) : null;
  const day = allowedDay(scope, asked, today);
  const range = berlinDayRange(day)!;

  const registers = await loadRegisters(await allowedBrandIds(me.id));
  const register = registers.find((r) => r.key === first(sp.register)) ?? registers[0];
  if (!register) {
    return <div className="page"><div className="banner warn">Keine Marke freigegeben.</div></div>;
  }

  const data = await loadCashDay(register, range, own ? me.id : null);
  const sum = summarizeDay(
    data.entries.map((e) => ({ kind: e.kind, method: e.method, amountCents: e.amountCents, userId: e.userId, userName: e.user.name })),
    data.online,
    data.partner.map((b) => ({ ...b, channel: b.channel?.name ?? null })),
  );
  const mine = sum.employees.find((e) => e.userId === me.id);
  const closingsShown = scope === "any-day" ? data.closings : data.closings.filter((c) => c.date.toISOString().slice(0, 10) === today);
  const preview = closingMath(register.openingFloatCents, sum.cashCents, 0);

  const href = (p: { day?: string; register?: string }) => {
    const q = new URLSearchParams();
    const d = p.day ?? day;
    if (d !== today) q.set("day", d);
    const r = p.register ?? register.key;
    if (registers.length > 1) q.set("register", r);
    const s = q.toString();
    return `/admin/cash${s ? `?${s}` : ""}`;
  };

  // All movements of the day in time order (cash/EC, handovers, online, partner)
  type Line = { at: Date; kind: string; chip: string; code?: string; id?: string; who: string; by: string; cents: number };
  const lines: Line[] = [
    ...data.entries.map((e) => ({
      at: e.createdAt,
      kind: e.kind === "HANDOVER" ? "Übergabe" : e.method === "CASH" ? "Bar" : "EC",
      chip: e.kind === "HANDOVER" ? "" : e.method === "CASH" ? "warn" : "info",
      code: e.booking?.code,
      id: e.booking?.id,
      who: e.booking ? `${e.booking.customer.firstName} ${e.booking.customer.lastName}` : "an das Büro",
      by: e.user.name,
      cents: e.amountCents,
    })),
    ...data.online.map((p) => ({
      at: p.paidAt!,
      kind: "Online",
      chip: "ok",
      code: p.booking.code,
      id: p.booking.id,
      who: `${p.booking.customer.firstName} ${p.booking.customer.lastName}`,
      by: p.refundedCents > 0 ? `Stripe · erstattet ${eur(p.refundedCents)}` : "Stripe",
      cents: p.amountCents,
    })),
    ...data.partner.map((b) => ({
      at: b.arrivalAt,
      kind: "Partner",
      chip: "",
      code: b.code,
      id: b.id,
      who: `${b.customer.firstName} ${b.customer.lastName}`,
      by: (b.channel?.name ?? SOURCE[b.source]) + (b.externalRef ? ` · ${b.externalRef}` : ""),
      cents: b.priceCents,
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  const saved = first(sp.saved);
  const error = first(sp.error);

  return (
    <div className="page">
      <div className="ph">
        <div>
          <h1>Tageskasse{own ? " · meine Kasse" : ""}</h1>
          <p>{dayLabel(range.start)}{registers.length > 1 ? ` · ${register.name}` : ""}</p>
        </div>
        <div className="ph-tools">
          {scope === "any-day" && (
            <>
              <Link aria-label="Vorheriger Tag" className="iconbtn" href={href({ day: shiftDay(day, -1) })}>‹</Link>
              <form method="get" className="ph-tools">
                {registers.length > 1 && <input type="hidden" name="register" value={register.key} />}
                <input aria-label="Datum" className="inp" name="day" type="date" max={today} defaultValue={day} />
                <button className="btn soft sm" type="submit">Anzeigen</button>
              </form>
              {day < today && <Link aria-label="Nächster Tag" className="iconbtn" href={href({ day: shiftDay(day, 1) })}>›</Link>}
            </>
          )}
          {registers.length > 1 && (
            <div className="seg">
              {registers.map((r) => (
                <Link key={r.key} className={r.key === register.key ? "on" : ""} href={href({ register: r.key })}>{r.name}</Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {saved && <div className="banner" role="status">✓ {saved}</div>}
      {error && <div className="banner warn" role="alert">{error}</div>}

      {own ? (
        <div className="kgrid">
          <div className="card kpi hero"><span className="l">Bar kassiert</span><span className="v num">{eur(mine?.cashCents ?? 0)}</span><span className="s">{mine?.payments ?? 0} Zahlungen heute</span></div>
          <div className="card kpi"><span className="l">EC-Karte</span><span className="v num">{eur(mine?.ecCents ?? 0)}</span><span className="s">über Kartenterminal</span></div>
          <div className="card kpi"><span className="l">An Büro übergeben</span><span className="v num">{eur(mine?.handedOverCents ?? 0)}</span><span className="s">heute</span></div>
          <div className="card kpi"><span className="l">Noch bei mir</span><span className="v num">{eur(mine?.holdingCents ?? 0)}</span><span className="s">Bargeld</span></div>
        </div>
      ) : (
        <div className="kgrid">
          <div className="card kpi hero"><span className="l">Einnahmen gesamt</span><span className="v num">{eur(sum.totalCents)}</span><span className="s">{sum.payments} Zahlungen</span></div>
          <div className="card kpi"><span className="l">Bar</span><span className="v num">{eur(sum.cashCents)}</span><span className="s">in der Kasse</span></div>
          <div className="card kpi"><span className="l">EC-Karte</span><span className="v num">{eur(sum.ecCents)}</span><span className="s">über Kartenterminal</span></div>
          <div className="card kpi"><span className="l">Online (Stripe)</span><span className="v num">{eur(sum.onlineCents)}</span><span className="s">{sum.onlineRefundedCents > 0 ? `davon erstattet ${eur(sum.onlineRefundedCents)}` : "Auszahlung aufs Bankkonto"}</span></div>
          <div className="card kpi"><span className="l">Partner</span><span className="v num">{eur(sum.partnerCents)}</span><span className="s">{sum.partnerCommissionCents > 0 ? `Provision −${eur(sum.partnerCommissionCents)} · ` : ""}monatliche Abrechnung</span></div>
        </div>
      )}

      {day === today && (mine?.holdingCents ?? 0) > 0 && (
        <form action={handoverAction} className="card pad">
          <div className="sec-t">Bargeld an das Büro übergeben</div>
          <input type="hidden" name="register" value={register.key} />
          <div className="kgrid align-end">
            <label className="field">
              Betrag
              <input className="inp mono" name="amount" inputMode="decimal" defaultValue={formatEuro(mine!.holdingCents)} />
            </label>
            <button className="btn" type="submit">Übergabe speichern</button>
          </div>
        </form>
      )}

      {!own && (
        <div className="cols">
          <div className="card pad">
            <div className="sec-t">Bar &amp; EC pro Mitarbeiter</div>
            <div className="scroll">
              <table className="tbl">
                <thead><tr><th>Mitarbeiter</th><th>Zahlungen</th><th className="r">Bar</th><th className="r">EC</th><th className="r">Übergeben</th><th className="r">Noch bei MA</th></tr></thead>
                <tbody>
                  {sum.employees.length === 0 && <tr><td colSpan={6} className="muted">Heute noch keine Bar- oder EC-Zahlungen.</td></tr>}
                  {sum.employees.map((e) => (
                    <tr key={e.userId}>
                      <td><b>{e.name}</b></td>
                      <td className="num">{e.payments}</td>
                      <td className="num r">{eur(e.cashCents)}</td>
                      <td className="num r">{eur(e.ecCents)}</td>
                      <td className="num r">{eur(e.handedOverCents)}</td>
                      <td className="num r">{eur(e.holdingCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card pad">
            <div className="sec-t">Partner (Anreise heute)</div>
            <div className="scroll">
              <table className="tbl">
                <thead><tr><th>Partner</th><th>Buchungen</th><th className="r">Betrag</th><th className="r">Provision</th></tr></thead>
                <tbody>
                  {sum.partnerBySource.length === 0 && <tr><td colSpan={4} className="muted">Keine Partnerbuchungen.</td></tr>}
                  {sum.partnerBySource.map((p) => (
                    <tr key={p.source}>
                      <td><b>{SOURCE[p.source as keyof typeof SOURCE] ?? p.source}</b></td>
                      <td className="num">{p.bookings}</td>
                      <td className="num r">{eur(p.cents)}</td>
                      <td className="num r">{p.commissionCents ? `−${eur(p.commissionCents)}` : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {office && (
        <form action={closeDayAction} className="card pad">
          <div className="sec-t">Kassenabschluss</div>
          <input type="hidden" name="register" value={register.key} />
          <input type="hidden" name="day" value={day} />
          <div className="kgrid align-end">
            <div>
              <div className="meta">Soll in der Kasse</div>
              <b className="num big-num">{eur(preview.expectedCents)}</b>
              <div className="meta">{eur(register.openingFloatCents)} Wechselgeld + {eur(sum.cashCents)} Bar</div>
            </div>
            <label className="field">
              Wechselgeld
              <input className="inp mono" name="float" inputMode="decimal" defaultValue={formatEuro(register.openingFloatCents)} />
            </label>
            <label className="field">
              Gezählt (Bargeld)
              <input className="inp mono" name="counted" inputMode="decimal" placeholder={formatEuro(preview.expectedCents)} required />
            </label>
            <label className="field">
              Notiz (optional)
              <input className="inp" name="note" maxLength={300} />
            </label>
            <button className="btn" type="submit">Kasse abschließen</button>
          </div>
          <p className="meta">Ein Abschluss kann nicht geändert werden. Eine Korrektur ist ein neuer Abschluss.</p>
        </form>
      )}

      <div className="card scroll">
        <div className="pad head"><div className="sec-t flush">{own ? "Meine Zahlungen" : "Alle Zahlungen"} <span className="chip">{lines.length}</span></div></div>
        <table className="tbl">
          <thead><tr><th>Zeit</th><th>Art</th><th>Buchung</th>{!own && <th>Von</th>}<th className="r">Betrag</th></tr></thead>
          <tbody>
            {lines.length === 0 && <tr><td colSpan={own ? 4 : 5} className="muted">Keine Zahlungen an diesem Tag.</td></tr>}
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="mono">{timeOf(l.at)}</td>
                <td><span className={`chip ${l.chip}`}>{l.kind}</span></td>
                <td>
                  {l.code ? (office && l.id ? <Link className="code" href={`/admin/bookings/${l.id}`}>{l.code}</Link> : <span className="code">{l.code}</span>) : null}
                  <div className="meta">{l.who}</div>
                </td>
                {!own && <td>{l.by}</td>}
                <td className={`num r${l.kind === "Übergabe" ? " muted" : ""}`}>{l.kind === "Übergabe" ? `(${eur(l.cents)})` : eur(l.cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {office && (
        <div className="card scroll">
          <div className="pad head"><div className="sec-t flush">{scope === "any-day" ? "Letzte Kassenabschlüsse" : "Abschlüsse heute"}</div></div>
          <table className="tbl">
            <thead><tr><th>Tag</th><th>Von</th><th className="r">Soll</th><th className="r">Gezählt</th><th className="r">Differenz</th></tr></thead>
            <tbody>
              {closingsShown.length === 0 && <tr><td colSpan={5} className="muted">Noch kein Abschluss.</td></tr>}
              {closingsShown.map((c) => (
                <tr key={c.id}>
                  <td className="mono">{dateDe(c.date)}</td>
                  <td>{c.user.name} · {timeOf(c.createdAt)}{c.note ? <div className="meta">{c.note}</div> : null}</td>
                  <td className="num r">{eur(c.expectedCents)}</td>
                  <td className="num r">{eur(c.countedCents)}</td>
                  <td className={`num r ${c.differenceCents === 0 ? "diff0" : "diffx"}`}>{eur(c.differenceCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
