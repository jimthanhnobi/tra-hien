export function resolveStorePublicBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_STORE_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin + parsed.pathname.replace(/\/+$/, "");
      }
    } catch {
      // Fall back to canonical default below.
    }
  }
  return "https://tratamgiao.vn";
}
