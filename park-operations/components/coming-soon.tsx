import { useTranslations } from "next-intl";

export function ComingSoon({ title, phase, note }: { title: string; phase: string; note?: string }) {
  const t = useTranslations("comingSoon");
  return (
    <div className="page">
      <div>
        <h1 style={{ margin: 0 }}>{title}</h1>
        <p className="muted" style={{ margin: "4px 0 0" }}>{note ?? t("note")}</p>
      </div>
      <div className="card pad">
        <b>{phase}</b>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          {t.rich("layout", { code: (c) => <code>{c}</code> })}
        </p>
      </div>
    </div>
  );
}
