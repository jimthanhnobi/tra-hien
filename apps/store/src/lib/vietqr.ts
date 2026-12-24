export async function renderVietQrDataUrl(payload: string): Promise<string> {
  const trimmed = payload.trim();
  if (!trimmed) {
    throw new Error("VietQR payload must not be empty.");
  }
  // BR-SEO-86: only orders waiting for a transfer show a QR, so the library stays out of the first-load JS.
  const { default: QRCode } = await import("qrcode");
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
