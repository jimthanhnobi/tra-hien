"use client";

import { useEffect } from "react";
import { onCLS, onFCP, onINP, onLCP, onTTFB, type Metric } from "web-vitals";
import { buildWebVitalPayload, sendWebVital } from "@/lib/analytics/vitals";

/**
 * BR-SEO-88 / GAP-P316-01:
 * Captures real Core Web Vitals (LCP, INP, CLS, TTFB, FCP) and posts sanitized,
 * zero-PII samples to POST /api/v1/store/vitals with credentials: "omit".
 * Runs independently of GA4 analytics consent (tp_consent).
 */
export function WebVitalsReporter() {
  useEffect(() => {
    const report = (metric: Metric) => {
      if (typeof window === "undefined") return;
      const payload = buildWebVitalPayload({
        name: metric.name,
        value: metric.value,
        pathname: window.location.pathname,
        viewportWidth: window.innerWidth
      });
      if (!payload) return;
      void sendWebVital(payload);
    };

    onLCP(report);
    onINP(report);
    onCLS(report);
    onTTFB(report);
    onFCP(report);
  }, []);

  return null;
}
