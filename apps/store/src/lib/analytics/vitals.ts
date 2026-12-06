export type WebVitalMetricName = "LCP" | "INP" | "CLS" | "TTFB" | "FCP";
export type WebVitalDevice = "mobile" | "desktop";

export type WebVitalPayload = {
  metric: WebVitalMetricName;
  value: number;
  path: string;
  device: WebVitalDevice;
};

const ALLOWED_METRICS = new Set<string>(["LCP", "INP", "CLS", "TTFB", "FCP"]);
export const VITALS_ENDPOINT = "/api/v1/store/vitals";
const MOBILE_BREAKPOINT_PX = 768;

export function detectVitalsDevice(viewportWidth: number): WebVitalDevice {
  return Number.isFinite(viewportWidth) && viewportWidth < MOBILE_BREAKPOINT_PX
    ? "mobile"
    : "desktop";
}

/**
 * Strips any query string, fragment, or origin from a URL/pathname so no PII or
 * tracking query parameter can ever be transmitted to POST /api/v1/store/vitals.
 */
export function sanitizeVitalsPath(rawPath: string | null | undefined): string {
  if (!rawPath) return "/";
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/")) return "/";
  const cutIdx = trimmed.search(/[?#]/);
  const pathOnly = (cutIdx >= 0 ? trimmed.slice(0, cutIdx) : trimmed).replace(/[\u0000-\u001f\u007f]/g, "");
  if (!pathOnly.startsWith("/")) return "/";
  return pathOnly.length > 512 ? pathOnly.slice(0, 512) : pathOnly;
}

export function buildWebVitalPayload(input: {
  name: string;
  value: number;
  pathname: string;
  viewportWidth: number;
}): WebVitalPayload | null {
  if (!ALLOWED_METRICS.has(input.name)) return null;
  if (!Number.isFinite(input.value) || input.value < 0) return null;

  const rounded =
    input.name === "CLS"
      ? Math.round(input.value * 10000) / 10000
      : Math.round(input.value * 100) / 100;

  return {
    metric: input.name as WebVitalMetricName,
    value: rounded,
    path: sanitizeVitalsPath(input.pathname),
    device: detectVitalsDevice(input.viewportWidth)
  };
}

export function sendWebVital(
  payload: WebVitalPayload,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  return fetchImpl(VITALS_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: true,
    credentials: "omit"
  })
    .then(() => undefined)
    .catch(() => undefined);
}
