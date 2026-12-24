"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Combine, Download, ShieldAlert, ShieldOff } from "lucide-react";
import { ApiError, isConcurrencyConflict } from "../../lib/api";
import {
  CustomersApi,
  customerDetailKey,
  type CustomerDetail,
  type EraseCustomerRequest,
  type PutCustomerConsentRequest
} from "../../lib/customers-api";
import { isLostAnswer, readableError } from "../../lib/lost-answer";
import { useShown } from "../../lib/use-shown";
import {
  consentChannelLabels,
  consentChannels,
  consentPurposeLabels,
  consentPurposes,
  dataRequestChannelLabels,
  eraseBlockers,
  formatInt,
  formatPhoneDisplay,
  formatVnd,
  isImmutableCustomer,
  validateReasonText,
  type CustomerPermissions
} from "../../lib/customers-forms";
import { CustomerLookup } from "../orders/customer-lookup";
import {
  Alert,
  Button,
  ConfirmDialog,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
  Modal,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Select,
  Textarea,
  useToast
} from "../ui/index";

const EVIDENCE_LIMITS = [3, 1000] as const;
const REASON_LIMITS = [3, 500] as const;

interface ActionProps {
  api: CustomersApi;
  detail: CustomerDetail;
  /**
   * Reads the profile again; with a message, also tells staff what was done.
   * `forgetOthers` drops what other screens still hold, for an action that removes or moves personal data.
   */
  onDone: (message?: string, forgetOthers?: boolean) => Promise<void>;
}

export function CustomerPrivacyCard({ api, detail, perms, onDone }: ActionProps & { perms: CustomerPermissions }) {
  const [open, setOpen] = useState<"export" | "merge" | "erase" | null>(null);
  if (isImmutableCustomer(detail) || !(perms.canExport || perms.canMerge || perms.canErase)) return null;
  const close = () => setOpen(null);
  return (
    <SectionCard>
      <SectionCardHeader>
        <h2 className="text-[14px] font-semibold text-[var(--fg)]">Dữ liệu cá nhân</h2>
      </SectionCardHeader>
      <SectionCardBody className="space-y-2">
        {perms.canExport && (
          <Button variant="outline" size="md" className="w-full justify-start" onClick={() => setOpen("export")}>
            <Download size={15} aria-hidden="true" />
            <span>Xuất dữ liệu của khách</span>
          </Button>
        )}
        {perms.canMerge && (
          <Button variant="outline" size="md" className="w-full justify-start" onClick={() => setOpen("merge")}>
            <Combine size={15} aria-hidden="true" />
            <span>Gộp hồ sơ trùng vào đây</span>
          </Button>
        )}
        {perms.canErase && (
          <Button variant="danger" size="md" className="w-full justify-start" onClick={() => setOpen("erase")}>
            <ShieldOff size={15} aria-hidden="true" />
            <span>Xóa dữ liệu cá nhân</span>
          </Button>
        )}
        <p className="text-xs text-[var(--muted)]">Mọi thao tác ở đây đều được ghi vào nhật ký.</p>
      </SectionCardBody>
      {perms.canExport && <ExportDialog open={open === "export"} onClose={close} api={api} detail={detail} />}
      {open === "merge" && perms.canMerge && <MergeModal onClose={close} api={api} detail={detail} onDone={onDone} />}
      {open === "erase" && perms.canErase && <EraseModal onClose={close} api={api} detail={detail} onDone={onDone} />}
    </SectionCard>
  );
}

function ExportDialog({ open, onClose, api, detail }: { open: boolean; onClose: () => void; api: CustomersApi; detail: CustomerDetail }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function run() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      // Held only in this function: not in the query cache, not in browser storage, not in any log.
      const data = await api.exportCustomer(detail.id, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = `khach-hang-${detail.code}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        URL.revokeObjectURL(url);
      }
      toast.success("Đã tải tệp dữ liệu của khách", "Gửi cho đúng khách rồi xóa tệp khỏi máy.");
    } catch (error) {
      if (controller.signal.aborted) return;
      toast.error("Chưa xuất được dữ liệu", error instanceof ApiError ? error.message : "Kiểm tra mạng rồi thử lại.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        onClose();
      }
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={`Xuất dữ liệu của ${detail.fullName}?`}
      description="Tệp JSON có hồ sơ, địa chỉ, đơn hàng, đồng ý nhận tin và lịch sử tương tác của khách này. Chỉ xuất khi chính khách yêu cầu. Lần xuất này được ghi vào nhật ký."
      confirmLabel="Xuất và tải về"
      busy={busy}
      onConfirm={() => void run()}
    />
  );
}

/** Asks for the customer code, so a wrong profile is noticed before it is too late. */
function CodeConfirmField({ id, code, label, value, disabled, onChange }: {
  id: string;
  code: string;
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <FormField id={id} label={label} required hint={`Mã cần gõ: ${code}`}>
      <Input
        id={id}
        autoComplete="off"
        maxLength={40}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormField>
  );
}

const codeMatches = (typed: string, code: string) => typed.trim().toUpperCase() === code.toUpperCase();

function ProfileFacts({ title, detail, children }: { title: string; detail: CustomerDetail; children?: ReactNode }) {
  const facts: [string, string][] = [
    ["Mã khách", detail.code],
    ["SĐT", detail.phoneE164 ? formatPhoneDisplay(detail.phoneE164) : "Chưa có"],
    ["Email", detail.email ?? "Chưa có"],
    ["Đơn đã giao", formatInt(detail.stats.deliveredOrdersCount)],
    ["Tổng chi tiêu", formatVnd(detail.stats.lifetimeValueVnd)],
    ["Địa chỉ", formatInt(detail.addresses.length)],
    ["Tài khoản web", detail.accountSummary.hasAccount ? "Có" : "Không"]
  ];
  return (
    <section
      aria-label={title}
      className="min-w-0 space-y-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] p-3"
    >
      <h3 className="text-xs font-medium text-[var(--muted)]">{title}</h3>
      <p className="break-words text-[14px] font-semibold text-[var(--fg)]">{detail.fullName}</p>
      <dl className="space-y-1 text-xs">
        {facts.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3">
            <dt className="shrink-0 text-[var(--muted)]">{label}</dt>
            <dd className="min-w-0 break-all text-right font-medium text-[var(--fg)]">{value}</dd>
          </div>
        ))}
      </dl>
      {children}
    </section>
  );
}

function MergeModal({ onClose, api, detail, onDone }: ActionProps & { onClose: () => void }) {
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  // After a lost answer nothing may be sent again until both profiles have been read.
  const [unknown, setUnknown] = useState(false);
  const busy = useRef(false);
  const messages = useShown(error || notice || unknown);

  const source = useQuery({
    queryKey: customerDetailKey(sourceId ?? ""),
    queryFn: ({ signal }) => api.getCustomer(sourceId!, signal),
    enabled: sourceId !== null,
    refetchOnWindowFocus: false
  });
  const other = sourceId !== null && source.data?.id === sourceId ? source.data : null;
  const problem = useMemo(() => {
    if (!other) return null;
    if (other.id === detail.id) return "Đây chính là hồ sơ đang mở. Hãy chọn hồ sơ khác.";
    if (other.contactStatus === "erased") return "Hồ sơ này đã xóa dữ liệu nên không gộp được.";
    if (other.mergedIntoCustomerId) return "Hồ sơ này đã được gộp vào hồ sơ khác.";
    if (other.accountSummary.hasAccount && detail.accountSummary.hasAccount) {
      return "Cả hai hồ sơ đều có tài khoản web nên không gộp được.";
    }
    return null;
  }, [other, detail]);

  function choose(id: string | null) {
    setSourceId(id);
    setTyped("");
    setError(undefined);
    setNotice("");
  }

  const doneMessage = (name: string) => `Đã gộp hồ sơ ${name} vào ${detail.fullName}`;

  async function checkOutcome(name: string) {
    const fresh = await source.refetch();
    if (!fresh.isSuccess) {
      setUnknown(true);
      return;
    }
    setUnknown(false);
    if (fresh.data.mergedIntoCustomerId === detail.id) {
      onClose();
      await onDone(doneMessage(name), true);
      return;
    }
    await onDone();
    setTyped("");
    setNotice("Đã kiểm tra lại: hai hồ sơ chưa được gộp. Bạn có thể thử lại.");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || !other || problem || unknown || !codeMatches(typed, other.code)) return;
    busy.current = true;
    setPending(true);
    setError(undefined);
    setNotice("");
    try {
      await api.mergeCustomer(detail.id, {
        mergeCustomerId: other.id,
        rowVersion: detail.rowVersion,
        mergeRowVersion: other.rowVersion
      });
      onClose();
      await onDone(doneMessage(other.fullName), true);
    } catch (failure) {
      if (isLostAnswer(failure)) {
        await checkOutcome(other.fullName);
      } else if (isConcurrencyConflict(failure)) {
        setTyped("");
        setNotice("Một trong hai hồ sơ vừa được sửa. Đã tải bản mới, hãy xem lại trước khi gộp.");
        await Promise.all([source.refetch(), onDone()]);
      } else {
        setError(
          failure instanceof ApiError && failure.code === "account_exists"
            ? new Error("Cả hai hồ sơ đều có tài khoản web nên không gộp được.")
            : failure
        );
        await source.refetch();
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function checkAgain() {
    if (busy.current || !other) return;
    busy.current = true;
    setPending(true);
    try {
      await checkOutcome(other.fullName);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function close() {
    onClose();
    if (unknown) void onDone(undefined, true);
  }

  const ready = other !== null && !problem && !unknown;
  return (
    <Modal
      open
      onOpenChange={(next) => {
        if (!next && !pending) close();
      }}
      size="xl"
      title="Gộp hồ sơ trùng"
      subtitle={`Giữ lại hồ sơ ${detail.fullName} (${detail.code}). Hồ sơ bạn chọn sẽ được gộp vào đây.`}
      footer={
        <>
          <Button variant="outline" size="md" disabled={pending} onClick={close}>
            {unknown ? "Đóng" : "Hủy"}
          </Button>
          {unknown ? (
            <Button variant="primary" size="md" disabled={pending} onClick={() => void checkAgain()}>
              {pending ? "Đang kiểm tra…" : "Kiểm tra lại"}
            </Button>
          ) : (
            <Button
              variant="danger"
              size="md"
              type="submit"
              form="merge-customer-form"
              disabled={pending || !ready || !codeMatches(typed, other.code)}
            >
              {pending ? "Đang gộp…" : "Gộp, không hoàn tác"}
            </Button>
          )}
        </>
      }
    >
      <form id="merge-customer-form" className="min-w-0 space-y-4" noValidate onSubmit={(event) => void submit(event)}>
        <div ref={messages} className="space-y-4 empty:hidden">
          <FormErrorBanner error={error} />
          {notice && <Alert tone="warn" role="status">{notice}</Alert>}
          {unknown && (
            <Alert tone="warn" role="alert" title="Chưa biết đã gộp xong chưa">
              Mất kết nối khi đang gộp. Bấm Kiểm tra lại trước khi làm tiếp.
            </Alert>
          )}
        </div>

        {sourceId === null ? (
          <CustomerLookup
            label="Tìm hồ sơ trùng cần gộp vào"
            name="merge-customer-search"
            select={(item) => choose(item.id)}
          />
        ) : source.isPending ? (
          <InlineLoading label="Đang tải hồ sơ đã chọn…" />
        ) : !other ? (
          <FormErrorBanner error={readableError(source.error)} onReload={() => void source.refetch()} reloadLabel="Thử tải lại" />
        ) : (
          <>
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <ProfileFacts title="Giữ lại" detail={detail} />
              <ProfileFacts title="Gộp vào rồi đóng lại" detail={other}>
                {!unknown && (
                  <Button variant="outline" size="sm" disabled={pending} onClick={() => choose(null)}>
                    Chọn hồ sơ khác
                  </Button>
                )}
              </ProfileFacts>
            </div>
            {problem ? (
              <Alert tone="bad" role="alert">{problem}</Alert>
            ) : (
              <>
                <div className="space-y-1.5 text-[13px] text-[var(--fg-2)]">
                  <p className="font-semibold text-[var(--fg)]">Sau khi gộp:</p>
                  <ul className="list-disc space-y-1 pl-5">
                    <li>
                      Đơn hàng, voucher, địa chỉ, nhãn, sở thích, đồng ý nhận tin và lịch sử tương tác của{" "}
                      <strong>{other.fullName}</strong> chuyển sang <strong>{detail.fullName}</strong>.
                    </li>
                    <li>
                      Hồ sơ <strong>{other.code}</strong> bị đóng và mất số điện thoại. Tên, SĐT và email của hồ sơ giữ lại không
                      đổi. Hãy chép lại số cũ nếu còn cần.
                    </li>
                    {other.accountSummary.hasAccount && <li>Tài khoản web của khách chuyển sang hồ sơ giữ lại. Khách phải đăng nhập lại.</li>}
                    <li>Nếu một trong hai hồ sơ là “Không liên hệ” thì hồ sơ giữ lại cũng thành “Không liên hệ”.</li>
                  </ul>
                  <p className="font-semibold text-[var(--bad-fg)]">Không tách lại được sau khi gộp.</p>
                </div>
                <CodeConfirmField
                  id="merge-confirm-code"
                  label="Gõ mã của hồ sơ sẽ bị đóng để xác nhận"
                  code={other.code}
                  value={typed}
                  disabled={pending || unknown}
                  onChange={setTyped}
                />
              </>
            )}
          </>
        )}
      </form>
    </Modal>
  );
}

const REQUEST_CHANNEL_OPTIONS = Object.entries(dataRequestChannelLabels).map(([value, label]) => ({ value, label }));

function EraseModal({ onClose, api, detail, onDone }: ActionProps & { onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [channel, setChannel] = useState<EraseCustomerRequest["requestChannel"]>("zalo_personal");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const messages = useShown(error || notice || unknown);
  const blockers = eraseBlockers(error);
  const doneMessage = `Đã xóa dữ liệu cá nhân của hồ sơ ${detail.code}`;

  async function checkOutcome() {
    let fresh: CustomerDetail;
    try {
      fresh = await api.getCustomer(detail.id);
    } catch {
      setUnknown(true);
      return;
    }
    setUnknown(false);
    if (fresh.contactStatus === "erased") {
      onClose();
      await onDone(doneMessage, true);
      return;
    }
    await onDone();
    setTyped("");
    setNotice("Đã kiểm tra lại: dữ liệu chưa bị xóa. Bạn có thể thử lại.");
  }

  async function exclusive(work: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await work();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const invalid = validateReasonText(reason, ...REASON_LIMITS);
    setReasonError(invalid);
    if (invalid || unknown || !codeMatches(typed, detail.code)) return;
    void exclusive(async () => {
      setError(undefined);
      setNotice("");
      try {
        await api.eraseCustomer(detail.id, { reason: reason.trim(), requestChannel: channel, rowVersion: detail.rowVersion });
        onClose();
        await onDone(doneMessage, true);
      } catch (failure) {
        if (isLostAnswer(failure)) {
          await checkOutcome();
        } else if (isConcurrencyConflict(failure)) {
          setTyped("");
          setNotice("Hồ sơ vừa được sửa. Đã tải bản mới, hãy xem lại trước khi xóa.");
          await onDone();
        } else {
          setError(failure);
        }
      }
    });
  }

  function close() {
    onClose();
    if (unknown) void onDone(undefined, true);
  }

  return (
    <Modal
      open
      onOpenChange={(next) => {
        if (!next && !pending) close();
      }}
      size="lg"
      title={`Xóa dữ liệu cá nhân của ${detail.fullName}`}
      subtitle="Chỉ làm khi chính khách yêu cầu."
      footer={
        <>
          <Button variant="outline" size="md" disabled={pending} onClick={close}>
            {unknown ? "Đóng" : "Hủy"}
          </Button>
          {unknown ? (
            <Button variant="primary" size="md" disabled={pending} onClick={() => void exclusive(checkOutcome)}>
              {pending ? "Đang kiểm tra…" : "Kiểm tra lại"}
            </Button>
          ) : (
            <Button
              variant="danger"
              size="md"
              type="submit"
              form="erase-customer-form"
              disabled={pending || !codeMatches(typed, detail.code)}
            >
              {pending ? "Đang xóa…" : "Xóa, không hoàn tác"}
            </Button>
          )}
        </>
      }
    >
      <form id="erase-customer-form" className="min-w-0 space-y-4" noValidate onSubmit={submit}>
        <div ref={messages} className="space-y-4 empty:hidden">
          {blockers.length > 0 ? (
            <Alert tone="bad" role="alert" title="Chưa xóa được vì khách còn việc chưa xong">
              <ul className="list-disc pl-5">
                {blockers.map((text) => <li key={text}>{text}</li>)}
              </ul>
            </Alert>
          ) : (
            <FormErrorBanner error={error} />
          )}
          {notice && <Alert tone="warn" role="status">{notice}</Alert>}
          {unknown && (
            <Alert tone="warn" role="alert" title="Chưa biết đã xóa xong chưa">
              Mất kết nối khi đang xóa. Bấm Kiểm tra lại trước khi làm tiếp.
            </Alert>
          )}
        </div>
        <ProfileFacts title="Hồ sơ sẽ bị xóa dữ liệu" detail={detail} />
        <div className="space-y-1.5 text-[13px] text-[var(--fg-2)]">
          <p className="font-semibold text-[var(--fg)]">Hệ thống sẽ:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Xóa tên, SĐT, email, Zalo, ghi chú, địa chỉ, nhãn, sở thích, đồng ý nhận tin và nội dung tương tác.</li>
            <li>Xóa tên, SĐT và địa chỉ trên mọi đơn cũ. Đơn, tiền và báo cáo vẫn còn.</li>
            {detail.accountSummary.hasAccount && <li>Khóa tài khoản web. Khách không đăng nhập được nữa.</li>}
          </ul>
          <p className="font-semibold text-[var(--bad-fg)]">Không lấy lại được dữ liệu sau khi xóa.</p>
        </div>
        <FormField id="erase-channel" label="Khách yêu cầu qua đâu" required>
          <Select
            id="erase-channel"
            searchable={false}
            ariaLabel="Khách yêu cầu qua đâu"
            value={channel}
            options={REQUEST_CHANNEL_OPTIONS}
            disabled={pending || unknown}
            onValueChange={(next) => setChannel(next as EraseCustomerRequest["requestChannel"])}
          />
        </FormField>
        <FormField
          id="erase-reason"
          label="Lý do"
          required
          hint="Không ghi tên hay số điện thoại của khách vào đây."
          error={reasonError ?? undefined}
        >
          <Textarea
            id="erase-reason"
            rows={2}
            maxLength={REASON_LIMITS[1]}
            value={reason}
            invalid={Boolean(reasonError)}
            disabled={pending || unknown}
            onChange={(event) => setReason(event.target.value)}
          />
        </FormField>
        <CodeConfirmField
          id="erase-confirm-code"
          label="Gõ mã khách để xác nhận"
          code={detail.code}
          value={typed}
          disabled={pending || unknown}
          onChange={setTyped}
        />
      </form>
    </Modal>
  );
}

const CHANNEL_OPTIONS = consentChannels.map((value) => ({ value, label: consentChannelLabels[value] ?? value }));
const PURPOSE_OPTIONS = consentPurposes.map((value) => ({ value, label: consentPurposeLabels[value] ?? value }));
const STATUS_OPTIONS = [
  { value: "revoked", label: "Khách không muốn nhận nữa" },
  { value: "granted", label: "Khách đồng ý nhận" }
];

type ConsentFields = PutCustomerConsentRequest;
export type ConsentChoice = Pick<ConsentFields, "channel" | "purpose">;

export function ConsentModal({ onClose, api, detail, onDone, initial }: ActionProps & { onClose: () => void; initial?: ConsentChoice }) {
  const [channel, setChannel] = useState<ConsentFields["channel"]>(initial?.channel ?? "zalo_personal");
  const [purpose, setPurpose] = useState<ConsentFields["purpose"]>(initial?.purpose ?? "marketing_new_products");
  const [status, setStatus] = useState<ConsentFields["status"]>("revoked");
  const [evidence, setEvidence] = useState("");
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const messages = useShown(error || notice);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const invalid = validateReasonText(evidence, ...EVIDENCE_LIMITS);
    setEvidenceError(invalid);
    if (invalid || busy.current) return;
    busy.current = true;
    setPending(true);
    setError(undefined);
    setNotice("");
    const recorded = (from: CustomerDetail) => from.consents.find((item) => item.channel === channel && item.purpose === purpose);
    const saved = async () => {
      onClose();
      await onDone(status === "revoked" ? "Đã ghi khách ngừng nhận tin" : "Đã ghi khách đồng ý nhận tin");
    };
    try {
      await api.putConsent(detail.id, { channel, purpose, status, evidence: evidence.trim(), rowVersion: detail.rowVersion });
      await saved();
    } catch (failure) {
      if (isLostAnswer(failure)) {
        const before = recorded(detail);
        const now = await api.getCustomer(detail.id).then(recorded, () => undefined);
        // The same choice may have been on record already, so only a newer entry shows that this save went through.
        if (now?.status === status && (!before || Date.parse(now.capturedAt) > Date.parse(before.capturedAt))) {
          await saved();
          return;
        }
        setNotice("Mất kết nối nên chưa rõ đã lưu hay chưa. Hãy xem danh sách phía sau rồi bấm Lưu nếu chưa có.");
        await onDone();
      } else if (isConcurrencyConflict(failure)) {
        // Someone else changed the profile, or an earlier save of this form arrived late.
        setNotice("Hồ sơ vừa có thay đổi. Đã tải bản mới. Hãy xem danh sách phía sau rồi bấm Lưu nếu vẫn cần.");
        await onDone();
      } else {
        setError(failure);
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      open
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
      size="lg"
      title="Ghi thay đổi đồng ý nhận tin"
      subtitle={`Khách: ${detail.fullName} (${detail.code})`}
      footer={
        <>
          <Button variant="outline" size="md" disabled={pending} onClick={onClose}>
            Hủy
          </Button>
          <Button variant="primary" size="md" type="submit" form="customer-consent-form" disabled={pending}>
            {pending ? "Đang lưu…" : "Lưu"}
          </Button>
        </>
      }
    >
      <form id="customer-consent-form" className="min-w-0 space-y-4" noValidate onSubmit={(event) => void submit(event)}>
        <div ref={messages} className="space-y-4 empty:hidden">
          <FormErrorBanner error={error} />
          {notice && (
            <Alert tone="warn" role="status" icon={<ShieldAlert size={16} aria-hidden="true" />}>
              {notice}
            </Alert>
          )}
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField id="consent-channel" label="Kênh" required>
            <Select id="consent-channel" searchable={false} ariaLabel="Kênh" value={channel} options={CHANNEL_OPTIONS} disabled={pending} onValueChange={(next) => setChannel(next as ConsentFields["channel"])} />
          </FormField>
          <FormField id="consent-purpose" label="Loại tin" required>
            <Select id="consent-purpose" searchable={false} ariaLabel="Loại tin" value={purpose} options={PURPOSE_OPTIONS} disabled={pending} onValueChange={(next) => setPurpose(next as ConsentFields["purpose"])} />
          </FormField>
        </div>
        <FormField id="consent-status" label="Khách muốn" required>
          <Select id="consent-status" searchable={false} ariaLabel="Khách muốn" value={status} options={STATUS_OPTIONS} disabled={pending} onValueChange={(next) => setStatus(next as ConsentFields["status"])} />
        </FormField>
        <FormField
          id="consent-evidence"
          label="Khách nói khi nào, ở đâu"
          required
          hint="Ví dụ: khách nhắn Zalo ngày 20/12 xin ngừng nhận tin."
          error={evidenceError ?? undefined}
        >
          <Textarea
            id="consent-evidence"
            rows={3}
            maxLength={EVIDENCE_LIMITS[1]}
            value={evidence}
            invalid={Boolean(evidenceError)}
            disabled={pending}
            onChange={(event) => setEvidence(event.target.value)}
          />
        </FormField>
      </form>
    </Modal>
  );
}
