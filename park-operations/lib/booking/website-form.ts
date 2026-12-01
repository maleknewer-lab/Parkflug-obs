// Booking form for the brand's own website (e.g. the WordPress home page of parkflug.de): a small HTML
// form (no script, no iframe) that opens our booking page /book/<slug> with the travel dates filled in.
// Query parameters: arr=YYYY-MM-DD, arrTime=HH:MM, dep=YYYY-MM-DD, depTime=HH:MM. Pure, unit-tested.

export type Prefill = { arrDate: string; arrTime: string; depDate: string; depTime: string };

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Dates from the URL, or the defaults. Invalid values or a return before the arrival are ignored. */
export function parsePrefill(sp: Record<string, string | string[] | undefined>, defaults: Prefill, today: string): Prefill {
  const one = (k: string) => {
    const v = sp[k];
    return typeof v === "string" ? v.trim() : "";
  };
  const arrDate = DATE.test(one("arr")) && one("arr") >= today ? one("arr") : null;
  const depDate = DATE.test(one("dep")) ? one("dep") : null;
  const out: Prefill = { ...defaults };
  if (arrDate) out.arrDate = arrDate;
  if (depDate && depDate >= out.arrDate) out.depDate = depDate;
  else if (arrDate && out.depDate < arrDate) out.depDate = arrDate;
  if (TIME.test(one("arrTime"))) out.arrTime = one("arrTime");
  if (TIME.test(one("depTime"))) out.depTime = one("depTime");
  return out;
}

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** HTML to paste into a WordPress "Custom HTML" block. Inline styles only, so it works in any theme. */
export function websiteFormSnippet(bookUrl: string, accent = "#2f4a7d"): string {
  const label = "display:flex;flex-direction:column;gap:4px;font-size:14px;flex:1 1 140px";
  const input = "padding:10px;border:1px solid #c9ced6;border-radius:8px;font-size:16px;font-family:inherit";
  return `<form action="${attr(bookUrl)}" method="get" style="display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;max-width:760px">
  <label style="${label}">Anreise
    <input type="date" name="arr" required style="${input}">
  </label>
  <label style="${label}">Uhrzeit
    <input type="time" name="arrTime" value="06:30" style="${input}">
  </label>
  <label style="${label}">Rückkehr
    <input type="date" name="dep" required style="${input}">
  </label>
  <label style="${label}">Uhrzeit
    <input type="time" name="depTime" value="18:00" style="${input}">
  </label>
  <button type="submit" style="flex:1 1 100%;padding:12px 16px;border:0;border-radius:8px;background:${attr(accent)};color:#fff;font-size:16px;cursor:pointer">Preis berechnen &amp; buchen</button>
</form>`;
}
