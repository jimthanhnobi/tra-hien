"use client";

import { Fragment, useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { ApiError } from "../../lib/api";
import { Alert, Button, ConfirmDialog, FormErrorBanner } from "../ui/index";

export function EditorialSession<T>({
  latest,
  version,
  children
}: {
  latest: T | undefined;
  version: (row: T) => string;
  children: (opened: T | undefined, newer: boolean, acknowledge: (row: T) => void) => ReactNode;
}) {
  const [opened, setOpened] = useState(latest);
  const [revision, setRevision] = useState(0);
  const newer = opened !== undefined && latest !== undefined && version(opened) !== version(latest);
  return (
    <Fragment key={revision}>
      {children(opened, newer, (row) => {
        setOpened(row);
        setRevision((current) => current + 1);
      })}
    </Fragment>
  );
}

export function versionConflict(error: unknown) {
  return error instanceof ApiError && error.status === 409 && error.code === "concurrency_conflict";
}

export function useEditorialReload(loadLatest: () => Promise<void>, dirty: boolean) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const reload = useMutation({
    mutationFn: loadLatest,
    onSettled: () => {
      setConfirmOpen(false);
    }
  });

  return {
    pending: reload.isPending,
    error: reload.error,
    confirmOpen,
    start: () => {
      if (!dirty) {
        reload.mutate();
        return;
      }
      setConfirmOpen(true);
    },
    confirmReload: () => {
      reload.mutate();
    },
    cancelConfirm: () => {
      if (!reload.isPending) {
        setConfirmOpen(false);
      }
    }
  };
}

export function EditorialWarning({
  reload,
  busy
}: {
  reload: ReturnType<typeof useEditorialReload>;
  busy: boolean;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <Alert
        tone="warn"
        role="alert"
        title="Phát hiện phiên bản mới trên máy chủ"
        action={
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={reload.start}
          >
            <RefreshCw
              size={13}
              aria-hidden="true"
              className={reload.pending ? "animate-spin" : undefined}
            />
            <span>Nạp và xem bản mới</span>
          </Button>
        }
      >
        Nội dung đã thay đổi trên máy chủ. Hãy nạp và xem lại phiên bản mới trước khi tiếp tục.
      </Alert>

      {reload.error && <FormErrorBanner error={reload.error} />}

      <ConfirmDialog
        open={reload.confirmOpen}
        onOpenChange={(open) => {
          if (!open) reload.cancelConfirm();
        }}
        title="Nạp bản mới và bỏ thay đổi chưa lưu?"
        description="Biểu mẫu hiện tại đang có thay đổi chưa lưu. Nếu tiếp tục nạp phiên bản mới nhất từ máy chủ, các chỉnh sửa cục bộ sẽ bị bỏ qua."
        confirmLabel="Nạp và xem bản mới"
        tone="danger"
        busy={reload.pending}
        onConfirm={reload.confirmReload}
      />
    </div>
  );
}
