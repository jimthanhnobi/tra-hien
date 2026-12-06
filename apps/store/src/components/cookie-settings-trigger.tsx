"use client";

import { useAnalyticsConsent } from "@/components/analytics-consent-provider";

export function CookieSettingsTrigger() {
  const { openPreferences } = useAnalyticsConsent();

  return (
    <button
      type="button"
      onClick={openPreferences}
      data-testid="footer-cookie-settings"
      className="rounded border border-[#DFD6C8] bg-white px-2.5 py-1 font-medium text-[#1C1917] hover:border-[#7C2D12] hover:text-[#7C2D12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C2D12]"
    >
      Cài đặt cookie
    </button>
  );
}
