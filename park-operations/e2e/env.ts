// Where the tests run and which logins they use. Values come from the environment only.
export const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
export const isLocal = () => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(baseURL);

export type Role = "admin" | "dispo" | "fahrer";

// Local default = the fake seed users (prisma/seed.ts) with SEED_PASSWORD from .env.
export function login(role: Role): { email: string; password: string } | null {
  const key = role.toUpperCase();
  const email = process.env[`E2E_${key}_EMAIL`] ?? (isLocal() ? `${role}@example.test` : undefined);
  const password = process.env[`E2E_${key}_PASSWORD`] ?? (isLocal() ? process.env.SEED_PASSWORD : undefined);
  return email && password ? { email, password } : null;
}

export const brandSlug = process.env.E2E_BRAND ?? "parkflug";
export const otherBrandSlug = process.env.E2E_OTHER_BRAND ?? "dus-valet";
