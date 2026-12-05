import QRCode from "qrcode";

export async function renderVietQrDataUrl(payload: string): Promise<string> {
  const trimmed = payload.trim();
  if (!trimmed) {
    throw new Error("VietQR payload must not be empty.");
  }
  return QRCode.toDataURL(trimmed, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: 260,
    color: {
      dark: "#1c1917",
      light: "#ffffff"
    }
  });
}
