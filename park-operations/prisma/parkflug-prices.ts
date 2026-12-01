// ParkFlug price lists given by Fawaz on 2026-12-01 (full price for the whole stay, euro).
// Winter 01.11–31.03 = base list; summer 01.04–31.10 (≈ winter + 20 %, rounded to whole euros).
// After 30 days: outdoor +3 €/day, garage +5 €/day (summer +20 %: 3,60 € / 6,00 €).
// Used by prisma/seed-parkflug-prices.ts; afterwards every price is edited in the admin only.
const OUT_WINTER = [15, 19, 23, 27, 31, 35, 39, 42, 45, 48, 51, 54, 57, 59, 62, 65, 68, 71, 74, 77, 80, 83, 86, 89, 92, 95, 98, 101, 104, 107];
const OUT_SUMMER = [18, 23, 28, 32, 37, 42, 47, 50, 54, 58, 61, 65, 68, 71, 74, 78, 82, 85, 89, 92, 96, 100, 103, 107, 110, 114, 118, 121, 125, 128];
const GAR_WINTER = [25, 33, 41, 49, 57, 66, 75, 84, 92, 101, 109, 118, 126, 135, 140, 145, 150, 155, 160, 165, 170, 175, 180, 185, 190, 195, 200, 205, 210, 215];
const GAR_SUMMER = [30, 40, 49, 59, 68, 79, 90, 101, 110, 121, 131, 142, 151, 162, 168, 174, 180, 186, 192, 198, 204, 210, 216, 222, 228, 234, 240, 246, 252, 258];

const cents = (euros: number[]) => euros.map((e) => Math.round(e * 100));

export const PARKFLUG_PRICES = {
  OUTDOOR: {
    winter: { dayPriceCents: cents(OUT_WINTER), extraDayCents: 300 },
    summer: { dayPriceCents: cents(OUT_SUMMER), extraDayCents: 360 },
  },
  GARAGE: {
    winter: { dayPriceCents: cents(GAR_WINTER), extraDayCents: 500 },
    summer: { dayPriceCents: cents(GAR_SUMMER), extraDayCents: 600 },
  },
} as const;

export const PARKFLUG_SEASONS = [
  // priority: both cover the whole year without overlap; summer listed first
  { name: "Sommersaison", color: "#c0894a", priority: 2, start: "2026-04-01", end: "2026-10-31", table: "summer" as const },
  { name: "Wintersaison", color: "#4f7fb8", priority: 1, start: "2026-11-01", end: "2027-03-31", table: "winter" as const },
];
