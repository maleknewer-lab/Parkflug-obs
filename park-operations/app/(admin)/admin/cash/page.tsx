import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { serverText } from "@/lib/server-text";
import { closeDayAction, handoverAction } from "@/app/actions/cash";
import { allowedBrandIds } from "@/lib/booking/auth";
import { allowedDay, closingMath, summarizeDay } from "@/lib/cash/day";
import { loadCashDay, loadRegisters } from "@/lib/cash/server";
import { cashScope } from "@/lib/permissions";
import { berlinDateKey } from "@/lib/pricing/dates";
import { requirePath } from "@/lib/session";
import { berlinDayRange, shiftDay } from "@/lib/transfers/day";
import { dayLabel, timeOf } from "@/components/transfers";
import { ServerText } from "@/components/server-text";
import { formatInputAmount, formatMoney, intlLocale } from "@/lib/i18n";

// Tageskasse, as in docs/ui-html/kasse.html. One register per company (legal entity). Scope per role
// (lib/permissions cashScope): admin any day + closing history, Büro today, Fahrer only own cash today.

export const dynamic = "force-dynamic";

const SOURCES = ["PARTNER_PORTAL", "XPARK", "WEBSITE", "PHONE"] as const;
const dateDe = (d: Date, locale: string) => new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);

export default async function CashPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const locale = await getLocale();
  const eur = (c: number) => formatMoney(c, locale);
  const me = await requirePath("/admin/cash");
  const t = await getTranslations("adminCash");
  const srcLabel = (s: string) => ((SOURCES as readonly string[]).includes(s) ? t(`source_${s}`) : s);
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
    return <div className="page"><div className="banner warn">{t("noBrand")}</div></div>;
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
  type Line = { at: Date; kind: "handover" | "cash" | "ec" | "online" | "partner"; chip: string; code?: string; id?: string; who: string; by: string; cents: number };
  const lines: Line[] = [
    ...data.entries.map((e) => ({
      at: e.createdAt,
      kind: e.kind === "HANDOVER" ? ("handover" as const) : e.method === "CASH" ? ("cash" as const) : ("ec" as const),
      chip: e.kind === "HANDOVER" ? "" : e.method === "CASH" ? "warn" : "info",
      code: e.booking?.code,
      id: e.booking?.id,
      who: e.booking ? `${e.booking.customer.firstName} ${e.booking.customer.lastName}` : t("toOffice"),
      by: e.user.name,
      cents: e.amountCents,
    })),
    ...data.online.map((p) => ({
      at: p.paidAt!,
      kind: "online" as const,
      chip: "ok",
      code: p.booking.code,
      id: p.booking.id,
      who: `${p.booking.customer.firstName} ${p.booking.customer.lastName}`,
      by: p.refundedCents > 0 ? t("stripeRefunded", { amount: eur(p.refundedCents) }) : "Stripe",
      cents: p.amountCents,
    })),
    ...data.partner.map((b) => ({
      at: b.arrivalAt,
      kind: "partner" as const,
      chip: "",
      code: b.code,
      id: b.id,
      who: `${b.customer.firstName} ${b.customer.lastName}`,
      by: (b.channel?.name ?? srcLabel(b.source)) + (b.externalRef ? ` · ${b.externalRef}` : ""),
      cents: b.priceCents,
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  const saved = first(sp.saved);
  const error = first(sp.error);

  return (
    <div className="page">
      <div className="ph">
        <div>
          <h1>{t("title")}{own ? t("titleOwn") : ""}</h1>
          <p>{dayLabel(range.start, locale)}{registers.length > 1 ? ` · ${serverText(register.name, locale)}` : ""}</p>
        </div>
        <div className="ph-tools">
          {scope === "any-day" && (
            <>
              <Link aria-label={t("prevDay")} className="iconbtn" href={href({ day: shiftDay(day, -1) })}>‹</Link>
              <form method="get" className="ph-tools">
                {registers.length > 1 && <input type="hidden" name="register" value={register.key} />}
                <input aria-label={t("date")} className="inp" name="day" type="date" max={today} defaultValue={day} />
                <button className="btn soft sm" type="submit">{t("show")}</button>
              </form>
              {day < today && <Link aria-label={t("nextDay")} className="iconbtn" href={href({ day: shiftDay(day, 1) })}>›</Link>}
            </>
          )}
          {registers.length > 1 && (
            <div className="seg">
              {registers.map((r) => (
                <Link key={r.key} className={r.key === register.key ? "on" : ""} href={href({ register: r.key })}>{serverText(r.name, locale)}</Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {saved && <div className="banner" role="status">✓ <ServerText text={saved} /></div>}
      {error && <div className="banner warn" role="alert"><ServerText text={error} /></div>}

      {own ? (
        <div className="kgrid">
          <div className="card kpi hero"><span className="l">{t("cashCollected")}</span><span className="v num">{eur(mine?.cashCents ?? 0)}</span><span className="s">{t("paymentsToday", { n: mine?.payments ?? 0 })}</span></div>
          <div className="card kpi"><span className="l">{t("ecCard")}</span><span className="v num">{eur(mine?.ecCents ?? 0)}</span><span className="s">{t("viaTerminal")}</span></div>
          <div className="card kpi"><span className="l">{t("handedToOffice")}</span><span className="v num">{eur(mine?.handedOverCents ?? 0)}</span><span className="s">{t("today")}</span></div>
          <div className="card kpi"><span className="l">{t("stillWithMe")}</span><span className="v num">{eur(mine?.holdingCents ?? 0)}</span><span className="s">{t("cashMoney")}</span></div>
        </div>
      ) : (
        <div className="kgrid">
          <div className="card kpi hero"><span className="l">{t("totalIncome")}</span><span className="v num">{eur(sum.totalCents)}</span><span className="s">{t("payments", { n: sum.payments })}</span></div>
          <div className="card kpi"><span className="l">{t("cash")}</span><span className="v num">{eur(sum.cashCents)}</span><span className="s">{t("inRegister")}</span></div>
          <div className="card kpi"><span className="l">{t("ecCard")}</span><span className="v num">{eur(sum.ecCents)}</span><span className="s">{t("viaTerminal")}</span></div>
          <div className="card kpi"><span className="l">{t("online")}</span><span className="v num">{eur(sum.onlineCents)}</span><span className="s">{sum.onlineRefundedCents > 0 ? t("ofWhichRefunded", { amount: eur(sum.onlineRefundedCents) }) : t("payoutToBank")}</span></div>
          <div className="card kpi"><span className="l">{t("partner")}</span><span className="v num">{eur(sum.partnerCents)}</span><span className="s">{sum.partnerCommissionCents > 0 ? t("commissionPrefix", { amount: eur(sum.partnerCommissionCents) }) : ""}{t("monthlySettlement")}</span></div>
        </div>
      )}

      {day === today && (mine?.holdingCents ?? 0) > 0 && (
        <form action={handoverAction} className="card pad">
          <div className="sec-t">{t("handoverTitle")}</div>
          <input type="hidden" name="register" value={register.key} />
          <div className="kgrid align-end">
            <label className="field">
              {t("amount")}
              <input className="inp mono" name="amount" inputMode="decimal" defaultValue={formatInputAmount(mine!.holdingCents, locale)} />
            </label>
            <button className="btn" type="submit">{t("handoverSave")}</button>
          </div>
        </form>
      )}

      {!own && (
        <div className="cols">
          <div className="card pad">
            <div className="sec-t">{t("perEmployee")}</div>
            <div className="scroll">
              <table className="tbl">
                <thead><tr><th>{t("colEmployee")}</th><th>{t("colPayments")}</th><th className="r">{t("cash")}</th><th className="r">{t("colEc")}</th><th className="r">{t("colHandedOver")}</th><th className="r">{t("colHolding")}</th></tr></thead>
                <tbody>
                  {sum.employees.length === 0 && <tr><td colSpan={6} className="muted">{t("noEmployeePayments")}</td></tr>}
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
            <div className="sec-t">{t("partnerToday")}</div>
            <div className="scroll">
              <table className="tbl">
                <thead><tr><th>{t("partner")}</th><th>{t("colBookings")}</th><th className="r">{t("amount")}</th><th className="r">{t("colCommission")}</th></tr></thead>
                <tbody>
                  {sum.partnerBySource.length === 0 && <tr><td colSpan={4} className="muted">{t("noPartner")}</td></tr>}
                  {sum.partnerBySource.map((p) => (
                    <tr key={p.source}>
                      <td><b>{srcLabel(p.source)}</b></td>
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
          <div className="sec-t">{t("closingTitle")}</div>
          <input type="hidden" name="register" value={register.key} />
          <input type="hidden" name="day" value={day} />
          <div className="kgrid align-end">
            <div>
              <div className="meta">{t("expectedInRegister")}</div>
              <b className="num big-num">{eur(preview.expectedCents)}</b>
              <div className="meta">{t("expectedBreakdown", { float: eur(register.openingFloatCents), cash: eur(sum.cashCents) })}</div>
            </div>
            <label className="field">
              {t("float")}
              <input className="inp mono" name="float" inputMode="decimal" defaultValue={formatInputAmount(register.openingFloatCents, locale)} />
            </label>
            <label className="field">
              {t("counted")}
              <input className="inp mono" name="counted" inputMode="decimal" placeholder={formatInputAmount(preview.expectedCents, locale)} required />
            </label>
            <label className="field">
              {t("note")}
              <input className="inp" name="note" maxLength={300} />
            </label>
            <button className="btn" type="submit">{t("closeRegister")}</button>
          </div>
          <p className="meta">{t("closingHint")}</p>
        </form>
      )}

      <div className="card scroll">
        <div className="pad head"><div className="sec-t flush">{own ? t("myPayments") : t("allPayments")} <span className="chip">{lines.length}</span></div></div>
        <table className="tbl">
          <thead><tr><th>{t("colTime")}</th><th>{t("colKind")}</th><th>{t("colBooking")}</th>{!own && <th>{t("colBy")}</th>}<th className="r">{t("amount")}</th></tr></thead>
          <tbody>
            {lines.length === 0 && <tr><td colSpan={own ? 4 : 5} className="muted">{t("noPayments")}</td></tr>}
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="mono">{timeOf(l.at)}</td>
                <td><span className={`chip ${l.chip}`}>{t(`kind_${l.kind}`)}</span></td>
                <td>
                  {l.code ? (office && l.id ? <Link className="code" href={`/admin/bookings/${l.id}`}>{l.code}</Link> : <span className="code">{l.code}</span>) : null}
                  <div className="meta">{l.who}</div>
                </td>
                {!own && <td>{l.by}</td>}
                <td className={`num r${l.kind === "handover" ? " muted" : ""}`}>{l.kind === "handover" ? `(${eur(l.cents)})` : eur(l.cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {office && (
        <div className="card scroll">
          <div className="pad head"><div className="sec-t flush">{scope === "any-day" ? t("lastClosings") : t("closingsToday")}</div></div>
          <table className="tbl">
            <thead><tr><th>{t("colDay")}</th><th>{t("colBy")}</th><th className="r">{t("colExpected")}</th><th className="r">{t("colCounted")}</th><th className="r">{t("colDifference")}</th></tr></thead>
            <tbody>
              {closingsShown.length === 0 && <tr><td colSpan={5} className="muted">{t("noClosing")}</td></tr>}
              {closingsShown.map((c) => (
                <tr key={c.id}>
                  <td className="mono">{dateDe(c.date, locale)}</td>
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
