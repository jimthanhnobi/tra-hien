"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../lib/api";
import { mayHaveArrived, systemRootKey, type SystemApi } from "../../lib/system-api";
import { ConfirmDialog, useToast } from "../ui/index";

export interface ResendTarget {
  readonly messageId: string;
  /** What will run again, in the words of the list. */
  readonly label: string;
  /** A notification leaves the shop; other work only runs inside the system. */
  readonly isNotification: boolean;
  readonly error: string | null;
}

/** One confirmed resend at a time. Whatever the answer, the lists are read again and show the real state. */
export function useResend(api: SystemApi) {
  const queries = useQueryClient();
  const toast = useToast();
  const [target, setTarget] = useState<ResendTarget | null>(null);
  const sending = useRef(false);

  const resend = useMutation({
    mutationFn: (item: ResendTarget) => api.retry(item.messageId),
    // Offline, fail at once instead of waiting and sending itself later.
    networkMode: "always",
    onSuccess: (_, item) =>
      toast.success(
        item.isNotification ? "Đã xếp hàng gửi lại" : "Đã xếp hàng chạy lại",
        "Hệ thống làm trong ít phút. Làm mới danh sách để xem kết quả."
      ),
    onError: error => {
      if (error instanceof ApiError && error.status === 409) {
        toast.info("Mục này không cần gửi lại nữa", "Nó đã được xếp hàng hoặc đã làm xong. Danh sách đã được tải lại.");
      } else if (error instanceof ApiError && error.status < 500) {
        toast.error("Không gửi lại được", error.message);
      } else {
        toast.warning(
          "Chưa biết lệnh gửi lại đã tới máy chủ chưa",
          "Danh sách đang được tải lại. Chỉ bấm lại nếu mục này vẫn báo lỗi."
        );
      }
    },
    onSettled: () => {
      sending.current = false;
      setTarget(null);
      void queries.invalidateQueries({ queryKey: systemRootKey });
    }
  });

  const action = target?.isNotification ? "Gửi lại" : "Chạy lại";
  const dialog = (
    <ConfirmDialog
      open={target !== null}
      onOpenChange={open => {
        if (!open && !sending.current) setTarget(null);
      }}
      title={`${action}: ${target?.label ?? ""}?`}
      description={
        <>
          {target?.isNotification
            ? "Thông báo sẽ được gửi thêm một lần tới đúng nơi nhận cũ."
            : "Hệ thống sẽ thử làm lại việc này."}
          {mayHaveArrived(target?.error) && target?.isNotification && (
            <strong className="mt-2 block font-semibold text-[var(--warn-fg)]">
              Lần trước bị mất kết nối khi đang gửi, nên có thể người nhận đã nhận được. Gửi lại có thể thành hai tin.
            </strong>
          )}
        </>
      }
      confirmLabel={action}
      busy={resend.isPending}
      onConfirm={() => {
        if (!target || sending.current) return;
        sending.current = true;
        resend.mutate(target);
      }}
    />
  );

  return { ask: setTarget, dialog, busy: resend.isPending };
}
