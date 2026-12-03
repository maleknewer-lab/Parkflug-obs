"use client";

// "QR scannen" in the driver app: opens the phone camera and reads the QR code of the booking
// confirmation (the manage link) with the browser's BarcodeDetector. Where the browser has no
// BarcodeDetector (e.g. older iPhones) the button is hidden and the driver types the code.
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };

function codeFrom(text: string): string | null {
  const t = text.trim();
  const m = t.match(/\/manage\/([A-Za-z0-9]{9})(?:[/?#]|$)/) ?? t.match(/^([A-Za-z0-9]{9})$/);
  return m ? m[1].toUpperCase() : null;
}

export function QrScanButton() {
  const t = useTranslations("qrScan");
  const [supported, setSupported] = useState(false);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => setSupported(typeof window !== "undefined" && "BarcodeDetector" in window && !!navigator.mediaDevices), []);

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null;
    let stop = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        const Ctor = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
        const det = new Ctor({ formats: ["qr_code"] });
        while (!stop) {
          const found = await det.detect(v).catch(() => []);
          const code = found.map((f) => codeFrom(f.rawValue)).find(Boolean);
          if (code) {
            window.location.href = `/driver/${code}`;
            return;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        setMsg(t("noCamera"));
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, t]);

  if (!supported) return null;
  return (
    <>
      <button type="button" className="btn soft" onClick={() => { setMsg(""); setOpen(!open); }}>{open ? t("close") : t("scan")}</button>
      {open && (
        <div className="qr-scan">
          <video ref={video} playsInline muted />
          {msg && <div className="banner warn">{msg}</div>}
        </div>
      )}
    </>
  );
}
