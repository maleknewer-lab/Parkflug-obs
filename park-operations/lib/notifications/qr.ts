// QR code of a booking (the short manage link, see bookingQrText). PNG for e-mails, SVG for web pages.
import QRCode from "qrcode";

export function qrPng(text: string): Promise<Buffer> {
  return QRCode.toBuffer(text, { type: "png", width: 360, margin: 1, errorCorrectionLevel: "M", color: { dark: "#1f2733", light: "#f8f9fa" } });
}

export function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#1f2733", light: "#f8f9fa" } });
}
