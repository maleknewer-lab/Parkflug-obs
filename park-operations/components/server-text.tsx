import { useLocale } from "next-intl";
import { serverText } from "@/lib/server-text";

// A German message from lib/ or a server action, shown in the reader's language (lib/server-text).
// No "use client": works in server and client components.
export function ServerText({ text }: { text: string | null | undefined }) {
  const locale = useLocale();
  return <>{serverText(text, locale)}</>;
}
