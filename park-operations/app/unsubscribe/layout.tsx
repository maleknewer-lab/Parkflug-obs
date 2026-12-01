import "@/app/book/public.css";

// Public shell (same neutral theme as the booking pages).
export default function UnsubscribeLayout({ children }: { children: React.ReactNode }) {
  return <div className="pub">{children}</div>;
}
