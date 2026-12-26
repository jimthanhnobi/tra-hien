"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import {
  Gift,
  KeyRound,
  Loader2,
  MapPin,
  MessageSquarePlus,
  Save,
  ShieldAlert,
  ShieldCheck,
  UserCheck
} from "lucide-react";
import { isConcurrencyConflict } from "../../lib/api";
import { useRefusal } from "../../lib/use-refusal";
import {
  CustomersApi,
  customerCampaignsKey,
  customerDetailKey,
  customerOrdersKey,
  customerTagsKey,
  customersRootKey,
  type CustomerCampaignHistoryItem,
  type CustomerDetail,
  type CustomerOrderSummary
} from "../../lib/customers-api";
import {
  campaignKindLabel,
  campaignStatusLabel,
  recipientStatusLabel,
  trackingChannelLabel
} from "../../lib/marketing-api";
import {
  acquisitionSourceLabels,
  acquisitionSources,
  buildCorrectIdentityPayload,
  buildPatchCustomerPayload,
  consentChannelLabels,
  consentPurposeLabels,
  consentSourceLabels,
  consentStatusLabels,
  contactStatusLabels,
  customerGroupLabels,
  customerGroups,
  customerOrigins,
  formatInt,
  formatVnDate,
  formatVnDateTime,
  formatVnd,
  interestSourceLabels,
  interestTypeLabels,
  isImmutableCustomer,
  isUuid,
  orderPaymentStatusLabels,
  orderStatusLabels,
  originLabels,
  paymentMethodLabels,
  priceBandLabels,
  salesChannelLabels,
  toLocalPhone,
  writableContactStatuses,
  type CorrectIdentityDraft,
  type CorrectIdentityErrors,
  type CustomerAcquisitionSource,
  type CustomerFormErrors,
  type CustomerGroup,
  type CustomerOrigin,
  type CustomerPermissions,
  type PatchCustomerDraft,
  type WritableContactStatus
} from "../../lib/customers-forms";
import { useProductNavigationGuard } from "../products/product-navigation";
import { authKey, useAdmin } from "../providers";
import { RouteLoadingSkeleton } from "../shell/route-loading-skeleton";
import {
  Alert,
  Badge,
  Button,
  CAMPAIGN_STATUS_BADGE,
  CheckboxField,
  CopyableText,
  DataTable,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
  Modal,
  ORDER_STATUS_BADGE,
  PAYMENT_STATUS_BADGE,
  PageHeader,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardFooter,
  SectionCardHeader,
  SegmentedTabs,
  Select,
  StatusBadge,
  Textarea,
  buttonClassName,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SegmentedTabItem,
  type SelectOption
} from "../ui/index";
import { CustomerAddressesPanel } from "./customer-addresses-panel";
import {
  ContactStatusBadge,
  CustomerGroupBadge,
  DuplicatePhoneLink,
  QuickContactStrip,
  TagChip
} from "./customer-badges";
import { CustomerInteractionsPanel } from "./customer-interactions-panel";
import { ConsentModal, CustomerPrivacyCard, type ConsentChoice } from "./customer-privacy-actions";

type DetailTab =
  | "overview"
  | "addresses"
  | "interactions"
  | "orders"
  | "campaigns"
  | "preferences";

const GROUP_OPTIONS: readonly SelectOption[] = customerGroups.map((g) => ({
  value: g,
  label: customerGroupLabels[g]
}));

const WRITABLE_STATUS_OPTIONS: readonly SelectOption[] = writableContactStatuses.map((s) => ({
  value: s,
  label: contactStatusLabels[s]
}));

const ORIGIN_OPTIONS: readonly SelectOption[] = customerOrigins.map((o) => ({
  value: o,
  label: originLabels[o]
}));

const SOURCE_OPTIONS: readonly SelectOption[] = acquisitionSources.map((s) => ({
  value: s,
  label: acquisitionSourceLabels[s]
}));

export function CustomerDetailScreen({ id, perms }: { id: string; perms: CustomerPermissions }) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new CustomersApi(admin), [admin]);
  const toast = useToast();

  const [tab, setTab] = useState<DetailTab>("overview");
  const [conflictStale, setConflictStale] = useState(false);
  const [issuedReferralCode, setIssuedReferralCode] = useState<string | null>(null);
  const [identityModalOpen, setIdentityModalOpen] = useState(false);

  const detailQuery = useQuery({
    queryKey: customerDetailKey(id),
    queryFn: ({ signal }) => api.getCustomer(id, signal),
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });
  const refusal = useRefusal(detailQuery, id);

  const issueReferralMutation = useMutation({
    mutationFn: () => api.issueReferralCode(id),
    onSuccess: (result) => {
      setIssuedReferralCode(result.code);
      toast.success(
        result.created
          ? "Đã cấp mã giới thiệu mới cho khách hàng"
          : "Khách hàng đã có mã giới thiệu",
        result.code
      );
    }
  });

  async function refreshAll(toastMessage?: string, forgetOthers = false) {
    setConflictStale(false);
    if (toastMessage) {
      toast.success(toastMessage);
    }
    if (forgetOthers) {
      // Orders, the dashboard, campaigns and more keep this customer's name or phone for a while after they close.
      queries.removeQueries({ type: "inactive", predicate: (query) => query.queryKey[0] !== authKey[0] });
    }
    await queries.invalidateQueries({ queryKey: customersRootKey });
    await detailQuery.refetch();
  }

  if (detailQuery.isPending) {
    return <RouteLoadingSkeleton variant="detail" />;
  }

  // A failed background refresh keeps the profile and whatever staff are typing in it.
  if (refusal || !detailQuery.data) {
    return (
      <div className="min-w-0 space-y-4">
        <PageHeader
          backHref="/customers"
          backLabel="Quay lại danh sách khách hàng"
          title="Không thể tải hồ sơ khách hàng"
        />
        <SectionCard>
          <SectionCardBody className="space-y-3">
            <FormErrorBanner error={refusal ?? detailQuery.error} />
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="md" onClick={() => void detailQuery.refetch()}>
                Thử tải lại
              </Button>
              <Link
                href="/customers"
                className={buttonClassName({ variant: "ghost", size: "md" })}
              >
                Về danh sách khách hàng
              </Link>
            </div>
          </SectionCardBody>
        </SectionCard>
      </div>
    );
  }

  const detail = detailQuery.data;
  const immutable = isImmutableCustomer(detail);
  const canEdit = perms.canWrite && !immutable;
  const accountVerified = Boolean(
    detail.accountSummary.phoneVerifiedAt && detail.accountSummary.historyUnlockedAt
  );

  const tabItems: SegmentedTabItem[] = [
    { value: "overview", label: "Hồ sơ" },
    { value: "addresses", label: "Địa chỉ", count: detail.addresses.length },
    { value: "interactions", label: "Tương tác" },
    {
      value: "orders",
      label: "Đơn hàng",
      count: Number(detail.stats.deliveredOrdersCount ?? 0)
    },
    { value: "campaigns", label: "Chiến dịch" },
    { value: "preferences", label: "Sở thích & Consent" }
  ];

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        backHref="/customers"
        backLabel="Quay lại danh sách khách hàng"
        title={detail.fullName}
        badge={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <CopyableText
              variant="code-badge"
              size="xs"
              value={detail.code}
              label="mã khách hàng"
            />
            <CustomerGroupBadge group={detail.customerGroup} isVip={detail.isVip} />
            <ContactStatusBadge status={detail.contactStatus} />
          </span>
        }
        meta={
          <>
            <span>Tạo hồ sơ: {formatVnDateTime(detail.createdAt)}</span>
            <span>·</span>
            <span>Nguồn: {originLabels[detail.origin] ?? detail.origin}</span>
            {detail.stats.hadLegacyPurchase && (
              <>
                <span>·</span>
                <span>Khách đã mua trước hệ thống</span>
              </>
            )}
          </>
        }
        actions={
          !immutable ? (
            <>
              {perms.canCorrectPhone && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => setIdentityModalOpen(true)}
                >
                  <KeyRound size={15} aria-hidden="true" />
                  <span>Đính chính danh tính</span>
                </Button>
              )}
              {perms.canWriteMarketing && (
                <Button
                  variant="outline"
                  size="md"
                  disabled={issueReferralMutation.isPending}
                  onClick={() => issueReferralMutation.mutate()}
                >
                  {issueReferralMutation.isPending ? (
                    <Loader2 size={15} aria-hidden="true" className="animate-spin" />
                  ) : (
                    <Gift size={15} aria-hidden="true" />
                  )}
                  <span>
                    {issueReferralMutation.isPending ? "Đang cấp mã…" : "Cấp mã giới thiệu"}
                  </span>
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      {conflictStale && (
        <Alert
          tone="warn"
          role="alert"
          title="Dữ liệu khách hàng vừa được người khác cập nhật"
          description="Tải bản mới nhất trước khi tiếp tục lưu để tránh ghi đè thay đổi."
          action={
            <Button variant="outline" size="sm" onClick={() => void refreshAll()}>
              Tải bản mới nhất
            </Button>
          }
        />
      )}

      {issueReferralMutation.isError && (
        <FormErrorBanner error={issueReferralMutation.error} />
      )}

      {immutable && (
        <Alert
          tone="warn"
          role="status"
          icon={<ShieldAlert size={17} aria-hidden="true" />}
          title={
            detail.contactStatus === "erased"
              ? "Hồ sơ đã được xóa dữ liệu (ẩn danh hóa)"
              : "Hồ sơ đã được gộp vào hồ sơ khác"
          }
          description={
            detail.contactStatus === "erased"
              ? `Ẩn danh hóa${detail.erasedAt ? ` lúc ${formatVnDateTime(detail.erasedAt)}` : ""}. Mọi thao tác chỉnh sửa đã bị khóa.`
              : "Mọi thao tác chỉnh sửa đã bị khóa."
          }
          action={
            detail.mergedIntoCustomerId && isUuid(detail.mergedIntoCustomerId) ? (
              <Link
                className={buttonClassName({ variant: "outline", size: "sm" })}
                href={`/customers/${detail.mergedIntoCustomerId}`}
              >
                Mở hồ sơ đích
              </Link>
            ) : undefined
          }
        />
      )}

      {detailQuery.isError && (
        <Alert
          tone="warn"
          role="status"
          title="Chưa cập nhật được hồ sơ"
          description="Thông tin đang hiện có thể đã cũ. Hãy chép lại nội dung đang nhập trước khi tải lại hồ sơ."
          action={
            <Button variant="outline" size="sm" onClick={() => void detailQuery.refetch()}>
              Tải lại hồ sơ
            </Button>
          }
        />
      )}

      <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* Main column */}
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedTabs
              items={tabItems}
              value={tab}
              onChange={(next) => setTab(next as DetailTab)}
              ariaLabel="Các mục hồ sơ khách hàng 360 độ"
            />
          </div>

          <div className="min-w-0">
            {tab === "overview" && (
              <div className="min-w-0 space-y-4">
                {detail.accountSummary.hasAccount && (
                  <CustomerAccountVerificationCard
                    key={`account-verify-${detail.rowVersion}-${detail.accountSummary.phoneVerifiedAt ?? ""}-${detail.accountSummary.historyUnlockedAt ?? ""}`}
                    api={api}
                    detail={detail}
                    canEdit={canEdit}
                    onSaved={(msg) => refreshAll(msg)}
                    onConflict={() => setConflictStale(true)}
                  />
                )}
                <CustomerOverviewForm
                  key={`overview-${detail.rowVersion}`}
                  api={api}
                  detail={detail}
                  canEdit={canEdit}
                  onSaved={(msg) => refreshAll(msg)}
                  onConflict={() => setConflictStale(true)}
                />
                <CustomerTagsCard
                  key={`tags-${detail.rowVersion}`}
                  api={api}
                  detail={detail}
                  canEdit={canEdit && perms.canManageTags}
                  onSaved={(msg) => refreshAll(msg)}
                  onConflict={() => setConflictStale(true)}
                />
              </div>
            )}

            {tab === "addresses" && (
              <CustomerAddressesPanel
                customerId={detail.id}
                customerFullName={detail.fullName}
                customerPhoneE164={detail.phoneE164}
                rowVersion={detail.rowVersion}
                addresses={detail.addresses}
                canEdit={canEdit && perms.canManageAddresses}
                onMutated={() => refreshAll()}
                onConflict={() => setConflictStale(true)}
              />
            )}

            {tab === "interactions" && (
              <CustomerInteractionsPanel
                customerId={detail.id}
                canEdit={canEdit}
                onMutated={() => refreshAll()}
              />
            )}

            {tab === "orders" && <CustomerOrdersTab api={api} customerId={detail.id} />}

            {tab === "campaigns" && <CustomerCampaignsTab api={api} customerId={detail.id} />}

            {tab === "preferences" && (
              <CustomerPreferencesTab
                api={api}
                detail={detail}
                canEdit={canEdit}
                onDone={(msg) => refreshAll(msg)}
              />
            )}
          </div>
        </div>

        {/* Sticky right rail */}
        <aside
          aria-label="Tóm tắt khách hàng và thao tác nhanh"
          className="min-w-0 space-y-4 xl:sticky xl:top-[calc(var(--topbar-height)+16px)] xl:self-start"
        >
          {/* Card 1: LTV & Order summary */}
          <SectionCard>
            <SectionCardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--fg)]">
                Tóm tắt giá trị (LTV)
              </h2>
              {detail.stats.hadLegacyPurchase && <Badge tone="neu">Khách cũ</Badge>}
            </SectionCardHeader>
            <SectionCardBody className="space-y-3">
              <div className="rounded-[var(--radius)] border border-[var(--primary-border)] bg-[var(--primary-soft)]/50 px-3.5 py-3">
                <p className="text-xs font-medium text-[var(--primary-ink)]">
                  Tổng chi tiêu (LTV)
                </p>
                <p className="mt-0.5 text-[22px] font-bold leading-7 tracking-[-0.02em] text-[var(--primary-ink)] tabular-nums">
                  {formatVnd(detail.stats.lifetimeValueVnd)}
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--canvas)] p-2.5">
                  <dt className="text-[var(--muted)]">Đơn giao thành công</dt>
                  <dd className="mt-0.5 text-[15px] font-semibold text-[var(--fg)] tabular-nums">
                    {formatInt(detail.stats.deliveredOrdersCount)}
                  </dd>
                </div>
                <div className="rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--canvas)] p-2.5">
                  <dt className="text-[var(--muted)]">Lần mua gần nhất</dt>
                  <dd className="mt-0.5 text-[13px] font-semibold text-[var(--fg)] tabular-nums">
                    {formatVnDate(detail.stats.lastDeliveredAt)}
                  </dd>
                </div>
              </dl>

              <dl className="space-y-1.5 border-t border-[var(--border-soft)] pt-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Đơn đầu tiên</dt>
                  <dd className="font-medium text-[var(--fg-2)] tabular-nums">
                    {formatVnDate(detail.stats.firstDeliveredAt)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Liên hệ gần nhất</dt>
                  <dd className="font-medium text-[var(--fg-2)] tabular-nums">
                    {formatVnDateTime(detail.stats.lastContactedAt)}
                  </dd>
                </div>
              </dl>
            </SectionCardBody>
          </SectionCard>

          {/* Card 2: Quick Contact & Actions */}
          <SectionCard>
            <SectionCardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--fg)]">
                Liên hệ nhanh &amp; Copy
              </h2>
            </SectionCardHeader>
            <SectionCardBody className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <CopyableText
                  variant="inline-hover"
                  value={detail.fullName}
                  label="tên khách hàng"
                  textClassName="text-[13.5px] font-semibold text-[var(--fg)]"
                />
              </div>

              <QuickContactStrip
                phoneE164={detail.phoneE164}
                zaloName={detail.zaloName}
                email={detail.email}
              />

              {issuedReferralCode && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--primary-border)] bg-[var(--ok-bg)]/70 px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ok-fg)]">
                    <Gift size={13} aria-hidden="true" />
                    <span>Mã giới thiệu</span>
                  </span>
                  <CopyableText
                    variant="code-badge"
                    size="xs"
                    tone="primary"
                    value={issuedReferralCode}
                    label="mã giới thiệu"
                  />
                </div>
              )}

              {canEdit && (
                <div className="flex flex-wrap gap-2 border-t border-[var(--border-soft)] pt-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setTab("interactions")}
                  >
                    <MessageSquarePlus size={13} aria-hidden="true" />
                    <span>Tương tác</span>
                  </Button>
                  {perms.canManageAddresses && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setTab("addresses")}
                    >
                      <MapPin size={13} aria-hidden="true" />
                      <span>Địa chỉ ({detail.addresses.length})</span>
                    </Button>
                  )}
                </div>
              )}
            </SectionCardBody>
          </SectionCard>

          {/* Card 3: Web account & metadata */}
          <SectionCard>
            <SectionCardHeader>
              <h2 className="text-[14px] font-semibold text-[var(--fg)]">
                Tài khoản web &amp; Hồ sơ
              </h2>
            </SectionCardHeader>
            <SectionCardBody className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                {detail.accountSummary.hasAccount ? (
                  <>
                    <Badge tone="ok">
                      <UserCheck size={12} aria-hidden="true" />
                      <span>Web ({detail.accountSummary.status ?? "active"})</span>
                    </Badge>
                    {accountVerified ? (
                      <Badge tone="ok">
                        <ShieldCheck size={12} aria-hidden="true" />
                        <span>Đã xác minh SĐT</span>
                      </Badge>
                    ) : (
                      <Badge tone="warn">Chưa xác minh SĐT</Badge>
                    )}
                  </>
                ) : (
                  <Badge tone="neu">Chưa có tài khoản web</Badge>
                )}
              </div>

              {detail.accountSummary.hasAccount && detail.accountSummary.lastLoginAt && (
                <p className="text-[var(--muted)] tabular-nums">
                  Đăng nhập gần nhất: {formatVnDateTime(detail.accountSummary.lastLoginAt)}
                </p>
              )}

              <dl className="space-y-1.5 border-t border-[var(--border-soft)] pt-2.5">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Nguồn tạo</dt>
                  <dd className="font-medium text-[var(--fg-2)]">
                    {originLabels[detail.origin] ?? detail.origin}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Nguồn tiếp cận</dt>
                  <dd className="font-medium text-[var(--fg-2)]">
                    {acquisitionSourceLabels[detail.acquisitionSource] ?? detail.acquisitionSource}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Cập nhật gần nhất</dt>
                  <dd className="font-medium text-[var(--fg-2)] tabular-nums">
                    {formatVnDateTime(detail.updatedAt)}
                  </dd>
                </div>
                {detail.referredByCustomerId && isUuid(detail.referredByCustomerId) && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--muted)]">Người giới thiệu</dt>
                    <dd>
                      <Link
                        className="font-medium text-[var(--primary)] hover:underline"
                        href={`/customers/${detail.referredByCustomerId}`}
                      >
                        Xem hồ sơ
                      </Link>
                    </dd>
                  </div>
                )}
              </dl>

              {detail.tags.length > 0 && (
                <div className="space-y-1.5 border-t border-[var(--border-soft)] pt-2.5">
                  <p className="font-medium text-[var(--muted)]">Nhãn đã gắn</p>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.tags.map((tag) => (
                      <TagChip key={tag.id} tag={tag} />
                    ))}
                  </div>
                </div>
              )}
            </SectionCardBody>
          </SectionCard>

          <CustomerPrivacyCard api={api} detail={detail} perms={perms} onDone={refreshAll} />
        </aside>
      </div>

      {perms.canCorrectPhone && !immutable && (
        <CorrectIdentityModal
          key={`identity-modal-${detail.rowVersion}-${identityModalOpen ? "open" : "closed"}`}
          open={identityModalOpen}
          onOpenChange={setIdentityModalOpen}
          api={api}
          detail={detail}
          canCorrectOwnerIdentity={perms.canCorrectOwnerIdentity}
          onSaved={async (msg) => {
            setIdentityModalOpen(false);
            await refreshAll(msg);
          }}
          onConflict={() => setConflictStale(true)}
        />
      )}
    </div>
  );
}

function CustomerAccountVerificationCard({
  api,
  detail,
  canEdit,
  onSaved,
  onConflict
}: {
  api: CustomersApi;
  detail: CustomerDetail;
  canEdit: boolean;
  onSaved: (message: string) => Promise<void>;
  onConflict: () => void;
}) {
  const { accountSummary } = detail;
  const isVerified = Boolean(accountSummary.phoneVerifiedAt && accountSummary.historyUnlockedAt);
  const canVerify = canEdit && accountSummary.status === "active" && !isVerified;

  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const [serverError, setServerError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canVerify || busy.current) return;
    setServerError(undefined);
    const trimmed = note.trim();
    if (trimmed.length < 3 || trimmed.length > 500) {
      setNoteError("Ghi chú xác minh SĐT cần từ 3 đến 500 ký tự.");
      return;
    }

    setNoteError("");
    busy.current = true;
    setPending(true);
    try {
      await api.verifyAccountPhone(detail.id, { note: trimmed, rowVersion: detail.rowVersion });
      setNote("");
      await onSaved("Đã xác minh SĐT tài khoản và mở lịch sử đơn hàng cũ.");
    } catch (error) {
      if (isConcurrencyConflict(error)) onConflict();
      setServerError(error);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <SectionCard aria-labelledby="customer-web-account-heading">
      <SectionCardHeader>
        <div className="min-w-0">
          <h2 id="customer-web-account-heading" className="text-[15px] font-semibold text-[var(--fg)]">
            Tài khoản web &amp; mở lịch sử đơn cũ
          </h2>
          <p className="text-xs text-[var(--muted)]">
            Theo BR-IAM-04: tài khoản mới đăng ký trùng SĐT khách cũ chỉ xem được đơn hàng và địa chỉ tạo sau khi đăng ký cho tới khi cửa hàng xác minh SĐT.
          </p>
        </div>
        <Badge tone={isVerified ? "ok" : "warn"} showDot>
          {isVerified ? "Đã xác minh SĐT" : "Chưa xác minh SĐT"}
        </Badge>
      </SectionCardHeader>

      <SectionCardBody className="space-y-4">
        <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--canvas)] p-2.5">
            <dt className="text-[var(--muted)]">Trạng thái tài khoản</dt>
            <dd className="mt-0.5 font-semibold text-[var(--fg)]">
              {accountSummary.status ?? "Chưa xác định"}
            </dd>
          </div>
          <div className="rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--canvas)] p-2.5">
            <dt className="text-[var(--muted)]">Xác minh SĐT</dt>
            <dd className="mt-0.5 font-medium text-[var(--fg-2)] tabular-nums">
              {accountSummary.phoneVerifiedAt
                ? formatVnDateTime(accountSummary.phoneVerifiedAt)
                : "Chưa xác minh"}
            </dd>
          </div>
          <div className="rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--canvas)] p-2.5">
            <dt className="text-[var(--muted)]">Mở khóa lịch sử cũ</dt>
            <dd className="mt-0.5 font-medium text-[var(--fg-2)] tabular-nums">
              {accountSummary.historyUnlockedAt
                ? formatVnDateTime(accountSummary.historyUnlockedAt)
                : "Chưa mở khóa"}
            </dd>
          </div>
          <div className="rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--canvas)] p-2.5">
            <dt className="text-[var(--muted)]">Xác minh Email</dt>
            <dd className="mt-0.5 font-medium text-[var(--fg-2)] tabular-nums">
              {accountSummary.emailVerifiedAt
                ? formatVnDateTime(accountSummary.emailVerifiedAt)
                : "Chưa xác minh"}
            </dd>
          </div>
        </dl>

        <FormErrorBanner error={serverError} />

        {canVerify && (
          <form
            className="space-y-3 border-t border-[var(--border-soft)] pt-3"
            onSubmit={(event) => void handleSubmit(event)}
            noValidate
          >
            <FormField
              id="verify-account-phone-note"
              label="Ghi chú xác minh SĐT"
              required
              error={noteError || undefined}
            >
              <Textarea
                id="verify-account-phone-note"
                rows={2}
                maxLength={500}
                required
                disabled={pending}
                invalid={Boolean(noteError)}
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  if (noteError) setNoteError("");
                }}
                placeholder="Ví dụ: Đã gọi điện/nhắn Zalo xác minh đúng chủ số điện thoại (3–500 ký tự)…"
              />
            </FormField>

            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="md" disabled={pending}>
                {pending ? (
                  <Loader2 size={15} aria-hidden="true" className="animate-spin" />
                ) : (
                  <ShieldCheck size={15} aria-hidden="true" />
                )}
                <span>{pending ? "Đang xác minh…" : "Xác minh SĐT mở lịch sử"}</span>
              </Button>
            </div>
          </form>
        )}
      </SectionCardBody>
    </SectionCard>
  );
}

function CustomerOverviewForm({
  api,
  detail,
  canEdit,
  onSaved,
  onConflict
}: {
  api: CustomersApi;
  detail: CustomerDetail;
  canEdit: boolean;
  onSaved: (message: string) => Promise<void>;
  onConflict: () => void;
}) {
  const toast = useToast();
  const initial: PatchCustomerDraft = {
    fullName: detail.fullName,
    zaloName: detail.zaloName ?? "",
    email: detail.email ?? "",
    customerGroup: detail.customerGroup,
    isVip: detail.isVip,
    contactStatus: detail.contactStatus === "do_not_contact" ? "do_not_contact" : "active",
    noteSummary: detail.noteSummary ?? ""
  };

  const [draft, setDraft] = useState<PatchCustomerDraft>(initial);
  const [fieldErrors, setFieldErrors] = useState<CustomerFormErrors>({});
  const [serverError, setServerError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  const dirty = canEdit && JSON.stringify(draft) !== JSON.stringify(initial);
  useProductNavigationGuard(dirty, pending);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canEdit || busy.current) return;
    setServerError(undefined);
    const { payload, errors } = buildPatchCustomerPayload(detail, draft);
    if (errors || !payload) {
      setFieldErrors(errors ?? {});
      return;
    }
    const changed = Object.keys(payload).some((k) => k !== "rowVersion");
    if (!changed) {
      toast.info("Chưa có thay đổi nào để lưu");
      return;
    }
    setFieldErrors({});
    busy.current = true;
    setPending(true);
    try {
      await api.patchCustomer(detail.id, payload);
      await onSaved("Đã lưu thay đổi hồ sơ khách hàng.");
    } catch (error) {
      if (isConcurrencyConflict(error)) onConflict();
      setServerError(error);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <SectionCard>
      <SectionCardHeader>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">
            Thông tin hồ sơ khách hàng
          </h2>
          <p className="text-xs text-[var(--muted)]">
            {canEdit
              ? "Chỉnh sửa thông tin liên hệ, phân nhóm và ghi chú tóm tắt rồi bấm Lưu thay đổi."
              : "Chế độ chỉ đọc theo quyền hiện tại hoặc trạng thái hồ sơ."}
          </p>
        </div>
        {dirty && <Badge tone="warn">Có thay đổi chưa lưu</Badge>}
      </SectionCardHeader>

      <form onSubmit={(event) => void handleSubmit(event)} noValidate>
        <SectionCardBody className="space-y-4">
          <FormErrorBanner error={serverError} />

          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              id="edit-full-name"
              label="Họ tên khách hàng"
              required
              error={fieldErrors.fullName}
            >
              <Input
                id="edit-full-name"
                type="text"
                maxLength={150}
                disabled={!canEdit || pending}
                invalid={Boolean(fieldErrors.fullName)}
                value={draft.fullName}
                onChange={(e) => setDraft((prev) => ({ ...prev, fullName: e.target.value }))}
              />
            </FormField>

            <FormField id="edit-zalo-name" label="Tên Zalo" error={fieldErrors.zaloName}>
              <Input
                id="edit-zalo-name"
                type="text"
                maxLength={150}
                disabled={!canEdit || pending}
                invalid={Boolean(fieldErrors.zaloName)}
                value={draft.zaloName}
                onChange={(e) => setDraft((prev) => ({ ...prev, zaloName: e.target.value }))}
              />
            </FormField>

            <FormField id="edit-email" label="Email" error={fieldErrors.email}>
              <Input
                id="edit-email"
                type="email"
                maxLength={254}
                disabled={!canEdit || pending}
                invalid={Boolean(fieldErrors.email)}
                value={draft.email}
                onChange={(e) => setDraft((prev) => ({ ...prev, email: e.target.value }))}
              />
            </FormField>

            <FormField id="edit-group" label="Nhóm khách hàng">
              <Select
                id="edit-group"
                searchable={false}
                disabled={!canEdit || pending}
                ariaLabel="Nhóm khách hàng"
                value={draft.customerGroup}
                options={GROUP_OPTIONS}
                onValueChange={(next) =>
                  setDraft((prev) => ({ ...prev, customerGroup: next as CustomerGroup }))
                }
              />
            </FormField>

            <FormField id="edit-contact-status" label="Trạng thái liên hệ">
              {detail.contactStatus === "erased" ? (
                <Input
                  id="edit-contact-status"
                  type="text"
                  disabled
                  value={contactStatusLabels.erased}
                />
              ) : (
                <Select
                  id="edit-contact-status"
                  searchable={false}
                  disabled={!canEdit || pending}
                  ariaLabel="Trạng thái liên hệ"
                  value={draft.contactStatus}
                  options={WRITABLE_STATUS_OPTIONS}
                  onValueChange={(next) =>
                    setDraft((prev) => ({
                      ...prev,
                      contactStatus: next as WritableContactStatus
                    }))
                  }
                />
              )}
            </FormField>

            <div className="flex items-end pb-1">
              <CheckboxField
                id="edit-is-vip"
                label="Khách hàng VIP"
                description="Đánh dấu ưu tiên chăm sóc."
                checked={draft.isVip}
                disabled={!canEdit || pending}
                onChange={(checked) => setDraft((prev) => ({ ...prev, isVip: checked }))}
              />
            </div>
          </div>

          <FormField
            id="edit-note-summary"
            label="Ghi chú tóm tắt"
            error={fieldErrors.noteSummary}
          >
            <Textarea
              id="edit-note-summary"
              rows={3}
              maxLength={2000}
              disabled={!canEdit || pending}
              invalid={Boolean(fieldErrors.noteSummary)}
              value={draft.noteSummary}
              onChange={(e) => setDraft((prev) => ({ ...prev, noteSummary: e.target.value }))}
            />
          </FormField>
        </SectionCardBody>

        {canEdit && (
          <SectionCardFooter>
            <span className="text-xs text-[var(--muted)]">
              {dirty ? "Nhấn Lưu để cập nhật hồ sơ khách hàng." : "Hồ sơ đang đồng bộ."}
            </span>
            <Button type="submit" variant="primary" size="md" disabled={pending || !dirty}>
              {pending ? (
                <Loader2 size={14} aria-hidden="true" className="animate-spin" />
              ) : (
                <Save size={14} aria-hidden="true" />
              )}
              <span>{pending ? "Đang lưu…" : "Lưu thay đổi hồ sơ"}</span>
            </Button>
          </SectionCardFooter>
        )}
      </form>
    </SectionCard>
  );
}

function CustomerTagsCard({
  api,
  detail,
  canEdit,
  onSaved,
  onConflict
}: {
  api: CustomersApi;
  detail: CustomerDetail;
  canEdit: boolean;
  onSaved: (message: string) => Promise<void>;
  onConflict: () => void;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() => detail.tags.map((t) => t.id));
  const [serverError, setServerError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  // GAP-P202-02 = B (`IMPLEMENTED_BUT_NOT_CONFIRMED` per ADR-P2-01):
  // Only query `GET /api/v1/admin/tags` when `canEdit` (`customers.write` + mutable customer).
  // `customers.read`-only users view `detail.tags` cleanly with 0 calls to `GET admin/tags`.
  const allTagsQuery = useQuery({
    queryKey: customerTagsKey,
    queryFn: ({ signal }) => api.listTags(signal),
    enabled: canEdit,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  function toggleTag(tagId: string) {
    setSelectedIds((prev) =>
      prev.includes(tagId) ? prev.filter((item) => item !== tagId) : [...prev, tagId]
    );
  }

  async function handleSaveTags() {
    if (!canEdit || busy.current) return;
    setServerError(undefined);
    busy.current = true;
    setPending(true);
    try {
      await api.putCustomerTags(detail.id, { tagIds: selectedIds, rowVersion: detail.rowVersion });
      await onSaved("Đã cập nhật nhãn khách hàng.");
    } catch (error) {
      if (isConcurrencyConflict(error)) onConflict();
      setServerError(error);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <SectionCard>
      <SectionCardHeader>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">Nhãn khách hàng</h2>
          <p className="text-xs text-[var(--muted)]">
            {canEdit
              ? "Chọn hoặc bỏ chọn nhãn cho khách hàng này rồi bấm Lưu nhãn."
              : "Hiển thị nhãn đã gắn theo quyền xem hồ sơ."}
          </p>
        </div>
        {canEdit && (
          <Link
            className={buttonClassName({ variant: "outline", size: "sm" })}
            href="/customers/tags"
          >
            Quản lý danh mục nhãn
          </Link>
        )}
      </SectionCardHeader>

      <SectionCardBody className="space-y-3">
        <FormErrorBanner error={serverError} />

        {!canEdit ? (
          detail.tags.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">Khách hàng chưa được gắn nhãn nào.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {detail.tags.map((tag) => (
                <TagChip key={tag.id} tag={tag} />
              ))}
            </div>
          )
        ) : allTagsQuery.isPending ? (
          <InlineLoading label="Đang tải danh mục nhãn…" className="py-4" />
        ) : allTagsQuery.isError ? (
          <FormErrorBanner
            error={allTagsQuery.error}
            onReload={() => void allTagsQuery.refetch()}
          />
        ) : (allTagsQuery.data?.length ?? 0) === 0 ? (
          <p className="text-xs text-[var(--muted)]">
            Chưa có nhãn nào trong danh mục.{" "}
            <Link className="font-medium text-[var(--primary)] hover:underline" href="/customers/tags">
              Tạo nhãn mới
            </Link>
          </p>
        ) : (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Chọn nhãn gắn cho khách hàng">
            {(allTagsQuery.data ?? []).map((tag) => {
              const checked = selectedIds.includes(tag.id);
              return (
                <label
                  key={tag.id}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius)] border px-2.5 py-1.5 transition-colors ${
                    checked
                      ? "border-[var(--primary)] bg-[var(--primary-soft)]/50"
                      : "border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--canvas)]"
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={pending}
                    checked={checked}
                    onChange={() => toggleTag(tag.id)}
                    className="h-3.5 w-3.5 rounded border-[var(--border)] accent-[#208368]"
                  />
                  <TagChip tag={tag} />
                </label>
              );
            })}
          </div>
        )}
      </SectionCardBody>

      {canEdit && (allTagsQuery.data?.length ?? 0) > 0 && (
        <SectionCardFooter>
          <span className="text-xs text-[var(--muted)]">
            Đã chọn {selectedIds.length} nhãn
          </span>
          <Button
            variant="primary"
            size="sm"
            disabled={pending}
            onClick={() => void handleSaveTags()}
          >
            {pending && <Loader2 size={13} aria-hidden="true" className="animate-spin" />}
            <span>{pending ? "Đang lưu nhãn…" : "Lưu nhãn khách hàng"}</span>
          </Button>
        </SectionCardFooter>
      )}
    </SectionCard>
  );
}

function CorrectIdentityModal({
  open,
  onOpenChange,
  api,
  detail,
  canCorrectOwnerIdentity,
  onSaved,
  onConflict
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api: CustomersApi;
  detail: CustomerDetail;
  canCorrectOwnerIdentity: boolean;
  onSaved: (message: string) => Promise<void>;
  onConflict: () => void;
}) {
  const [draft, setDraft] = useState<CorrectIdentityDraft>({
    phone: toLocalPhone(detail.phoneE164) ?? "",
    origin: detail.origin,
    acquisitionSource: detail.acquisitionSource,
    hadLegacyPurchase: detail.stats.hadLegacyPurchase,
    reason: ""
  });
  const [fieldErrors, setFieldErrors] = useState<CorrectIdentityErrors>({});
  const [serverError, setServerError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    setServerError(undefined);

    const { payload, errors } = buildCorrectIdentityPayload(
      detail,
      draft,
      canCorrectOwnerIdentity
    );
    if (errors || !payload) {
      setFieldErrors(errors ?? {});
      return;
    }
    setFieldErrors({});
    busy.current = true;
    setPending(true);
    try {
      await api.correctIdentity(detail.id, payload);
      await onSaved("Đã đính chính danh tính khách hàng và ghi nhật ký kiểm tra.");
    } catch (error) {
      if (isConcurrencyConflict(error)) onConflict();
      setServerError(error);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!pending) onOpenChange(nextOpen);
      }}
      size="lg"
      title="Đính chính danh tính khách hàng"
      subtitle="Theo BR-CRM-04: sửa/xóa SĐT yêu cầu quyền customers.write; sửa nguồn tạo, nguồn tiếp cận và lịch sử mua cũ chỉ dành cho chủ cửa hàng (Owner)."
      footer={
        <>
          <Button
            variant="outline"
            size="md"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form="correct-identity-form"
            variant="primary"
            size="md"
            disabled={pending}
          >
            {pending ? (
              <Loader2 size={14} aria-hidden="true" className="animate-spin" />
            ) : (
              <ShieldCheck size={15} aria-hidden="true" />
            )}
            <span>{pending ? "Đang đính chính…" : "Lưu đính chính danh tính"}</span>
          </Button>
        </>
      }
    >
      <form
        id="correct-identity-form"
        onSubmit={(event) => void handleSubmit(event)}
        noValidate
        className="min-w-0 space-y-4"
      >
        {detail.accountSummary.hasAccount && (
          <Alert tone="warn" role="status">
            Khách hàng đã có tài khoản web — thao tác đổi hoặc xóa SĐT sẽ bị hệ thống từ chối (
            <code className="font-mono text-[12px]">account_exists</code>).
          </Alert>
        )}

        <FormErrorBanner error={serverError} />
        <DuplicatePhoneLink error={serverError} />
        {fieldErrors.target && (
          <Alert tone="bad" role="alert">
            {fieldErrors.target}
          </Alert>
        )}

        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            id="identity-phone"
            label="Số điện thoại di động VN"
            error={fieldErrors.phone}
            className="sm:col-span-2"
          >
            <Input
              id="identity-phone"
              type="tel"
              maxLength={30}
              disabled={pending}
              invalid={Boolean(fieldErrors.phone)}
              value={draft.phone}
              onChange={(e) => setDraft((prev) => ({ ...prev, phone: e.target.value }))}
              placeholder="Nhập SĐT mới hoặc xóa trống (nếu có tên Zalo)"
            />
          </FormField>

          {canCorrectOwnerIdentity && (
            <>
              <FormField id="identity-origin" label="Nguồn tạo hồ sơ (Owner)">
                <Select
                  id="identity-origin"
                  searchable={false}
                  disabled={pending}
                  ariaLabel="Nguồn tạo hồ sơ"
                  value={draft.origin}
                  options={ORIGIN_OPTIONS}
                  onValueChange={(next) =>
                    setDraft((prev) => ({ ...prev, origin: next as CustomerOrigin }))
                  }
                />
              </FormField>

              <FormField id="identity-source" label="Nguồn tiếp cận (Owner)">
                <Select
                  id="identity-source"
                  searchable="auto"
                  disabled={pending}
                  ariaLabel="Nguồn tiếp cận"
                  value={draft.acquisitionSource}
                  options={SOURCE_OPTIONS}
                  onValueChange={(next) =>
                    setDraft((prev) => ({
                      ...prev,
                      acquisitionSource: next as CustomerAcquisitionSource
                    }))
                  }
                />
              </FormField>

              <div className="sm:col-span-2">
                <CheckboxField
                  id="identity-legacy-purchase"
                  label="Đã từng mua hàng trước hệ thống (hadLegacyPurchase)"
                  checked={draft.hadLegacyPurchase}
                  disabled={pending}
                  onChange={(checked) =>
                    setDraft((prev) => ({ ...prev, hadLegacyPurchase: checked }))
                  }
                />
              </div>
            </>
          )}
        </div>

        <FormField
          id="identity-reason"
          label="Lý do đính chính"
          required
          error={fieldErrors.reason}
        >
          <Textarea
            id="identity-reason"
            rows={2}
            maxLength={500}
            required
            disabled={pending}
            invalid={Boolean(fieldErrors.reason)}
            value={draft.reason}
            onChange={(e) => setDraft((prev) => ({ ...prev, reason: e.target.value }))}
            placeholder="Ghi rõ lý do đổi SĐT hoặc nguồn khách (tối thiểu 3 ký tự)…"
          />
        </FormField>
      </form>
    </Modal>
  );
}

function CustomerOrdersTab({ api, customerId }: { api: CustomersApi; customerId: string }) {
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });
  const params = paginationParams(pagination);

  const ordersQuery = useQuery({
    queryKey: [...customerOrdersKey(customerId), params],
    queryFn: ({ signal }) => api.listOrders(customerId, params, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  const getRowContextMenu = useCallback((ord: CustomerOrderSummary) => {
    const items: RowContextMenuItem[] = [
      {
        id: "copy-order-code",
        label: "Sao chép mã đơn hàng",
        hint: ord.code,
        copyValue: ord.code,
        copyLabel: "mã đơn hàng"
      }
    ];
    return { title: `Đơn ${ord.code}`, items };
  }, []);

  const columns = useMemo<ColumnDef<CustomerOrderSummary>[]>(
    () => [
      {
        id: "code",
        header: "Mã đơn & Kênh",
        cell: ({ row: { original: ord } }) => (
          <div className="flex flex-col items-start gap-1">
            <CopyableText
              variant="code-badge"
              size="xs"
              value={ord.code}
              label="mã đơn hàng"
            />
            <span className="text-xs text-[var(--muted)]">
              {salesChannelLabels[ord.salesChannel] ?? ord.salesChannel}
            </span>
          </div>
        )
      },
      {
        id: "placedAt",
        header: "Thời gian",
        cell: ({ row: { original: ord } }) => (
          <div className="flex flex-col gap-0.5 text-xs text-[var(--fg-2)] tabular-nums">
            <span>Đặt: {formatVnDateTime(ord.placedAt)}</span>
            {ord.deliveredAt && (
              <span className="text-[var(--ok-fg)]">Giao: {formatVnDateTime(ord.deliveredAt)}</span>
            )}
            {ord.cancelledAt && (
              <span className="text-[var(--bad-fg)]">Hủy: {formatVnDateTime(ord.cancelledAt)}</span>
            )}
          </div>
        )
      },
      {
        id: "status",
        header: "Trạng thái đơn",
        cell: ({ row: { original: ord } }) => {
          const meta = ORDER_STATUS_BADGE[ord.status] ?? {
            label: orderStatusLabels[ord.status] ?? ord.status,
            tone: "neu" as const
          };
          return <StatusBadge label={meta.label} tone={meta.tone} />;
        }
      },
      {
        id: "payment",
        header: "Thanh toán",
        cell: ({ row: { original: ord } }) => {
          const payMeta = PAYMENT_STATUS_BADGE[ord.paymentStatus] ?? {
            label: orderPaymentStatusLabels[ord.paymentStatus] ?? ord.paymentStatus,
            tone: "neu" as const
          };
          return (
            <div className="flex flex-col items-start gap-1">
              <span className="text-xs font-medium text-[var(--fg)]">
                {paymentMethodLabels[ord.paymentMethod] ?? ord.paymentMethod}
              </span>
              <StatusBadge label={payMeta.label} tone={payMeta.tone} />
            </div>
          );
        }
      },
      {
        id: "total",
        header: "Tổng tiền",
        meta: { align: "right" as const },
        cell: ({ row: { original: ord } }) => (
          <div className="flex flex-col items-end gap-0.5 tabular-nums">
            <strong className="text-[13.5px] font-semibold text-[var(--fg)]">
              {formatVnd(ord.totalVnd)}
            </strong>
            <span className="text-[11.5px] text-[var(--muted)]">
              Hàng: {formatVnd(ord.subtotalVnd)}
              {Number(ord.discountVnd) > 0 ? ` · Giảm: -${formatVnd(ord.discountVnd)}` : ""}
              {Number(ord.shippingFeeVnd) > 0 ? ` · Ship: ${formatVnd(ord.shippingFeeVnd)}` : ""}
            </span>
          </div>
        )
      }
    ],
    []
  );

  return (
    <div className="min-w-0 space-y-3">
      <DataTable<CustomerOrderSummary>
        caption="Danh sách đơn hàng của khách hàng"
        data={ordersQuery.data?.items ?? []}
        columns={columns}
        totalItems={Number(ordersQuery.data?.totalItems ?? 0)}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={ordersQuery.isPending}
        fetching={ordersQuery.isFetching && !ordersQuery.isPending}
        error={ordersQuery.error}
        onRetry={() => void ordersQuery.refetch()}
        onRefresh={() => void ordersQuery.refetch()}
        getRowId={(row) => row.id}
        showRowNumbers={true}
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel="đơn hàng"
        emptyMessage="Khách hàng chưa có đơn hàng nào."
        renderMobileCard={(ord, meta) => {
          const orderMeta = ORDER_STATUS_BADGE[ord.status] ?? {
            label: orderStatusLabels[ord.status] ?? ord.status,
            tone: "neu" as const
          };
          const payMeta = PAYMENT_STATUS_BADGE[ord.paymentStatus] ?? {
            label: orderPaymentStatusLabels[ord.paymentStatus] ?? ord.paymentStatus,
            tone: "neu" as const
          };
          return (
            <div className="min-w-0 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <CopyableText
                    variant="code-badge"
                    size="xs"
                    value={ord.code}
                    label="mã đơn hàng"
                  />
                  <StatusBadge label={orderMeta.label} tone={orderMeta.tone} />
                </div>
                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Sao chép mã đơn ${ord.code}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[var(--muted)]">
                  {salesChannelLabels[ord.salesChannel] ?? ord.salesChannel} ·{" "}
                  {paymentMethodLabels[ord.paymentMethod] ?? ord.paymentMethod}
                </span>
                <StatusBadge label={payMeta.label} tone={payMeta.tone} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-2 text-xs tabular-nums">
                <span className="text-[var(--muted)]">Đặt: {formatVnDateTime(ord.placedAt)}</span>
                <strong className="text-[13.5px] font-semibold text-[var(--fg)]">
                  {formatVnd(ord.totalVnd)}
                </strong>
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}

function CustomerCampaignsTab({ api, customerId }: { api: CustomersApi; customerId: string }) {
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });
  const pageParams = paginationParams(pagination);

  const campaignsQuery = useQuery({
    queryKey: [...customerCampaignsKey(customerId), pageParams.page, pageParams.pageSize],
    queryFn: ({ signal }) => api.listCampaigns(customerId, pageParams, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  const getRowContextMenu = useCallback((item: CustomerCampaignHistoryItem) => {
    const items: RowContextMenuItem[] = [
      {
        id: "copy-campaign-name",
        label: "Sao chép tên chiến dịch",
        copyValue: item.campaignName,
        copyLabel: "tên chiến dịch"
      },
      {
        id: "copy-campaign-code",
        label: "Sao chép mã chiến dịch",
        hint: item.campaignCode,
        copyValue: item.campaignCode,
        copyLabel: "mã chiến dịch"
      },
      {
        id: "copy-tracking-link",
        label: "Sao chép đường dẫn theo dõi",
        hint: `/r/${item.trackingLinkCode}`,
        copyValue: `/r/${item.trackingLinkCode}`,
        copyLabel: "đường dẫn theo dõi"
      }
    ];
    return { title: item.campaignCode, items };
  }, []);

  const columns = useMemo<ColumnDef<CustomerCampaignHistoryItem>[]>(
    () => [
      {
        id: "campaign",
        header: "Chiến dịch",
        cell: ({ row: { original: item } }) => (
          <div className="flex flex-col items-start gap-1">
            <CopyableText
              variant="inline-hover"
              value={item.campaignName}
              label="tên chiến dịch"
              textClassName="font-semibold text-[var(--fg)]"
            />
            <CopyableText
              variant="code-badge"
              size="xs"
              value={item.campaignCode}
              label="mã chiến dịch"
            />
          </div>
        )
      },
      {
        id: "kindChannel",
        header: "Loại / Kênh",
        cell: ({ row: { original: item } }) => (
          <div className="flex flex-col items-start gap-1 text-xs">
            <span className="font-medium text-[var(--fg)]">{campaignKindLabel(item.kind)}</span>
            <Badge tone="neu">{trackingChannelLabel(item.channel)}</Badge>
          </div>
        )
      },
      {
        id: "status",
        header: "Trạng thái gửi",
        cell: ({ row: { original: item } }) => {
          const campMeta = CAMPAIGN_STATUS_BADGE[item.campaignStatus] ?? {
            label: campaignStatusLabel(item.campaignStatus),
            tone: "neu" as const
          };
          return (
            <div className="flex flex-col items-start gap-1">
              <Badge tone={item.recipientStatus === "sent" ? "ok" : "neu"} showDot>
                {recipientStatusLabel(item.recipientStatus)}
              </Badge>
              <span className="text-[11.5px] text-[var(--muted)]">
                Chiến dịch: {campMeta.label}
              </span>
            </div>
          );
        }
      },
      {
        id: "tracking",
        header: "Liên kết & Lượt bấm",
        cell: ({ row: { original: item } }) => (
          <div className="flex flex-col items-start gap-1">
            <CopyableText
              variant="code-badge"
              size="xs"
              value={`/r/${item.trackingLinkCode}`}
              label="liên kết theo dõi"
            />
            <span className="text-xs text-[var(--muted)] tabular-nums">
              {formatInt(item.clickCount)} lượt bấm
            </span>
          </div>
        )
      },
      {
        id: "sentAt",
        header: "Thời điểm gửi",
        cell: ({ row: { original: item } }) => (
          <span className="text-xs text-[var(--fg-2)] tabular-nums">
            {formatVnDateTime(item.sentAt)}
          </span>
        )
      }
    ],
    []
  );

  return (
    <div className="min-w-0 space-y-3">
      <DataTable<CustomerCampaignHistoryItem>
        caption="Danh sách chiến dịch marketing của khách hàng"
        data={campaignsQuery.data?.items ?? []}
        columns={columns}
        totalItems={Number(campaignsQuery.data?.totalItems ?? 0)}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={campaignsQuery.isPending}
        fetching={campaignsQuery.isFetching && !campaignsQuery.isPending}
        error={campaignsQuery.error}
        onRetry={() => void campaignsQuery.refetch()}
        onRefresh={() => void campaignsQuery.refetch()}
        getRowId={(row) => row.recipientId}
        showRowNumbers={true}
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel="chiến dịch"
        emptyMessage="Khách hàng chưa tham gia chiến dịch marketing nào."
        renderMobileCard={(item, meta) => (
          <div className="min-w-0 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <CopyableText
                  variant="inline-hover"
                  value={item.campaignName}
                  label="tên chiến dịch"
                  textClassName="font-semibold text-[var(--fg)]"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <CopyableText
                    variant="code-badge"
                    size="xs"
                    value={item.campaignCode}
                    label="mã chiến dịch"
                  />
                  <Badge tone={item.recipientStatus === "sent" ? "ok" : "neu"} showDot>
                    {recipientStatusLabel(item.recipientStatus)}
                  </Badge>
                </div>
              </div>
              {meta.openContextMenu && (
                <RowContextMenuButton
                  ariaLabel={`Sao chép thông tin chiến dịch ${item.campaignCode}`}
                  onOpen={meta.openContextMenu}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
              <span>{campaignKindLabel(item.kind)}</span>
              <span>·</span>
              <span>{trackingChannelLabel(item.channel)}</span>
              <span>·</span>
              <span className="tabular-nums">{formatInt(item.clickCount)} lượt bấm</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-2 text-xs">
              <CopyableText
                variant="code-badge"
                size="xs"
                value={`/r/${item.trackingLinkCode}`}
                label="liên kết theo dõi"
              />
              <span className="text-[var(--muted)] tabular-nums">
                {formatVnDateTime(item.sentAt)}
              </span>
            </div>
          </div>
        )}
      />
    </div>
  );
}

function CustomerPreferencesTab({
  api,
  detail,
  canEdit,
  onDone
}: {
  api: CustomersApi;
  detail: CustomerDetail;
  canEdit: boolean;
  onDone: (message?: string) => Promise<void>;
}) {
  const [consentForm, setConsentForm] = useState<{ initial?: ConsentChoice } | null>(null);
  return (
    <div className="min-w-0 space-y-4">
      <SectionCard>
        <SectionCardHeader>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[var(--fg)]">
              Sở thích khách hàng (chỉ đọc)
            </h2>
            <p className="text-xs text-[var(--muted)]">
              Hệ thống tự động tổng hợp sở thích từ các đơn hàng đã giao.
            </p>
          </div>
        </SectionCardHeader>

        <SectionCardBody>
          {detail.interests.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">
              Chưa có dữ liệu sở thích nào được ghi nhận cho khách hàng này.
            </p>
          ) : (
            <ul className="space-y-2.5" aria-label="Danh sách sở thích khách hàng">
              {detail.interests.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="ok">
                        {interestTypeLabels[item.interestType] ?? item.interestType}
                      </Badge>
                      <Badge tone="neu">
                        {interestSourceLabels[item.source] ?? item.source}
                      </Badge>
                    </div>
                    <p className="text-[13px] text-[var(--fg)]">
                      {item.priceBand
                        ? (priceBandLabels[item.priceBand] ?? item.priceBand)
                        : item.refId
                          ? `Mã tham chiếu: ${item.refId}`
                          : "Không có mã tham chiếu"}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-0.5 text-xs tabular-nums">
                    <strong className="font-semibold text-[var(--fg)]">
                      Điểm: {formatInt(item.score)}
                    </strong>
                    <span className="text-[var(--muted)]">
                      {formatVnDateTime(item.updatedAt)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCardBody>
      </SectionCard>

      <SectionCard>
        <SectionCardHeader>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[var(--fg)]">
              Đồng ý nhận tin (Consent)
            </h2>
            <p className="text-xs text-[var(--muted)]">
              Khách đồng ý hay đã ngừng nhận tin, theo từng kênh và loại tin.
            </p>
          </div>
          {canEdit && (
            <Button variant="outline" size="sm" onClick={() => setConsentForm({})}>
              Ghi thay đổi
            </Button>
          )}
        </SectionCardHeader>

        <SectionCardBody>
          {detail.consents.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">
              Chưa có bản ghi consent nào cho khách hàng này.
            </p>
          ) : (
            <ul className="space-y-2.5" aria-label="Danh sách consent khách hàng">
              {detail.consents.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={item.status === "granted" ? "ok" : "bad"} showDot>
                        {consentStatusLabels[item.status] ?? item.status}
                      </Badge>
                      <Badge tone="neu">
                        {consentChannelLabels[item.channel] ?? item.channel}
                      </Badge>
                      <Badge tone="neu">
                        {consentSourceLabels[item.source] ?? item.source}
                      </Badge>
                    </div>
                    <p className="text-[13px] text-[var(--fg)]">
                      {consentPurposeLabels[item.purpose] ?? item.purpose}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-[var(--muted)] tabular-nums">
                      Ghi nhận: {formatVnDateTime(item.capturedAt)}
                    </span>
                    {canEdit && item.status === "granted" && (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Ghi khách ngừng nhận: ${consentPurposeLabels[item.purpose] ?? item.purpose} qua ${consentChannelLabels[item.channel] ?? item.channel}`}
                        onClick={() =>
                          setConsentForm({ initial: { channel: item.channel, purpose: item.purpose } as ConsentChoice })
                        }
                      >
                        Ngừng nhận
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCardBody>
      </SectionCard>
      {consentForm && canEdit && (
        <ConsentModal
          api={api}
          detail={detail}
          onDone={onDone}
          initial={consentForm.initial}
          onClose={() => setConsentForm(null)}
        />
      )}
    </div>
  );
}
