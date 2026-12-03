"use server";

import { AuthError, CredentialsSignin } from "next-auth";
import { auth, signIn, signOut } from "@/auth";
import { endShift } from "@/lib/shifts";

export type LoginState = { error?: string };

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  try {
    await signIn("credentials", {
      email: String(formData.get("email") ?? ""),
      password: String(formData.get("password") ?? ""),
      redirectTo: "/", // "/" sends each role to its own home page
    });
  } catch (e) {
    if (e instanceof CredentialsSignin && e.code === "too_many") return { error: "tooMany" }; // S1
    if (e instanceof AuthError) return { error: "wrong" }; // translated in the login form
    throw e; // the redirect after a successful login is thrown too — must pass through
  }
  return {};
}

/** "Schicht beenden & abmelden". */
export async function logoutAction() {
  const session = await auth();
  if (session?.user?.id) await endShift(session.user.id);
  await signOut({ redirectTo: "/login" });
}

/** "Benutzer wechseln": signs out but keeps the shift running (another employee uses the device). */
export async function switchUserAction() {
  await signOut({ redirectTo: "/login" });
}
