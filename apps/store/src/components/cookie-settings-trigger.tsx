"use client";

import { useAnalyticsConsent } from "@/components/analytics-consent-provider";

export function CookieSettingsTrigger() {
  const { openPreferences } = useAnalyticsConsent();

  return (
    <button
      type="button"
      onClick={openPreferences}
      data-testid="footer-cookie-settings"
      className="rounded-[4px] border border-[#DFDCD4] bg-white px-3 py-1 text-xs font-medium text-[#5A5853] transition-colors hover:border-[#3B1F11] hover:text-[#232220] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
    >
      Cài đặt cookie
    </button>
  );
}
