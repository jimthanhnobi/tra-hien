"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy, ExternalLink, Mail, MessageCircle, Phone } from "lucide-react";
import type { CustomerTag } from "../../lib/customers-api";
import {
  buildSafeZaloUrl,
  contactStatusLabels,
  customerGroupLabels,
  extractExistingCustomerId,
  formatPhoneDisplay,
  isValidHexColor,
  toLocalPhone,
  type CustomerContactStatus,
  type CustomerGroup
} from "../../lib/customers-forms";
import {
  Alert,
  Badge,
  Button,
  CUSTOMER_CONTACT_STATUS_BADGE,
  CUSTOMER_GROUP_BADGE,
  CopyableText,
  StatusBadge,
  buttonClassName,
  copyTextToClipboard,
  useToast
} from "../ui/index";

export function TagChip({ tag }: { tag: Pick<CustomerTag, "name" | "color"> }) {
  const dotColor = tag.color && isValidHexColor(tag.color) ? tag.color : "#208368";
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-0.5 text-[11.5px] font-medium leading-4 text-[var(--fg-2)]">
      <span
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: dotColor }}
        aria-hidden="true"
      />
      <span className="truncate">{tag.name}</span>
    </span>
  );
}

export function ContactStatusBadge({ status }: { status: CustomerContactStatus | string }) {
  const meta = CUSTOMER_CONTACT_STATUS_BADGE[status] ?? {
    label: contactStatusLabels[status as CustomerContactStatus] ?? status,
    tone: "neu" as const
  };
  return <StatusBadge label={meta.label} tone={meta.tone} />;
}

export function CustomerGroupBadge({
  group,
  isVip
}: {
  group: CustomerGroup | string;
  isVip?: boolean;
}) {
  const meta = CUSTOMER_GROUP_BADGE[group] ?? {
    label: customerGroupLabels[group as CustomerGroup] ?? group,
    tone: "neu" as const
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <StatusBadge label={meta.label} tone={meta.tone} showDot={false} />
      {isVip && <Badge tone="tea">VIP</Badge>}
    </span>
  );
}

export function CopyButton({
  value,
  label,
  ariaLabel,
  toastLabel
}: {
  value: string;
  label: string;
  ariaLabel?: string;
  toastLabel?: string;
}) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  async function handleCopy() {
    const ok = await copyTextToClipboard(value);
    if (!mountedRef.current) return;
    if (ok) {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      setCopied(true);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (mountedRef.current) setCopied(false);
      }, 1800);
      toast.success(`Đã sao chép ${toastLabel ?? label.toLowerCase()}`, value);
    } else {
      toast.error(
        `Không thể sao chép ${toastLabel ?? label.toLowerCase()}`,
        "Trình duyệt chặn truy cập bộ nhớ tạm."
      );
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={copied ? "Đã sao chép" : (ariaLabel ?? label)}
      onClick={() => void handleCopy()}
    >
      {copied ? (
        <Check size={13} aria-hidden="true" className="text-[var(--primary)]" />
      ) : (
        <Copy size={13} aria-hidden="true" />
      )}
      <span>{copied ? "Đã sao chép" : label}</span>
    </Button>
  );
}

export function QuickContactStrip({
  phoneE164,
  zaloName,
  email
}: {
  phoneE164: string | null | undefined;
  zaloName: string | null | undefined;
  email?: string | null | undefined;
}) {
  const localPhone = toLocalPhone(phoneE164);
  const zaloUrl = buildSafeZaloUrl(phoneE164);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Phone size={14} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />
        {localPhone ? (
          <>
            <CopyableText
              variant="code-badge"
              size="sm"
              tone="primary"
              value={localPhone}
              displayText={formatPhoneDisplay(phoneE164)}
              label="số điện thoại"
            />
            {zaloUrl && (
              <a
                className={buttonClassName({ variant: "outline", size: "sm" })}
                href={zaloUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Mở Zalo ${localPhone}`}
              >
                <ExternalLink size={13} aria-hidden="true" />
                <span>Mở Zalo</span>
              </a>
            )}
          </>
        ) : (
          <span className="text-xs text-[var(--muted)]">Chưa có số điện thoại</span>
        )}
      </div>

      {zaloName && (
        <div className="flex min-w-0 items-center gap-2 text-[13px] text-[var(--fg-2)]">
          <MessageCircle size={14} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />
          <span className="shrink-0 text-xs text-[var(--muted)]">Zalo:</span>
          <CopyableText
            variant="inline-hover"
            value={zaloName}
            label="tên Zalo"
            textClassName="font-medium text-[var(--fg)]"
          />
        </div>
      )}

      {email && (
        <div className="flex min-w-0 items-center gap-2 text-[13px] text-[var(--fg-2)]">
          <Mail size={14} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />
          <CopyableText
            variant="code-badge"
            size="xs"
            value={email}
            label="email"
          />
        </div>
      )}
    </div>
  );
}

export function DuplicatePhoneLink({ error }: { error: unknown }) {
  const existingId = extractExistingCustomerId(error);
  if (!existingId) return null;
  return (
    <Alert
      tone="warn"
      role="status"
      title="Số điện thoại đã tồn tại trên hệ thống"
      description="Số điện thoại này đang thuộc một hồ sơ khách hàng khác."
      action={
        <Link
          className={buttonClassName({ variant: "outline", size: "sm" })}
          href={`/customers/${existingId}`}
        >
          Mở hồ sơ khách trùng
        </Link>
      }
    />
  );
}
