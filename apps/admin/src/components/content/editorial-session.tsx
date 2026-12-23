"use client";

import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
  type RefObject
} from "react";
import { useMutation } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { ApiError } from "../../lib/api";
import { useProductNavigationGuard } from "../products/product-navigation";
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

/** Lets the content tabs ask the open editor first; switching a tab unmounts the editor without a link click. */
export const EditorLeaveContext = createContext<RefObject<((action: () => void) => void) | null> | null>(null);

/** Asks before unsaved changes are lost, whether staff follow a link, go back, reload, or press "Đóng". */
export function useUnsavedChanges(dirty: boolean, busy: boolean, onClose?: () => void) {
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const tabGuardRef = useContext(EditorLeaveContext);
  useProductNavigationGuard(dirty, busy);
  // Also asks while a save is on its way: it can still fail, and then the text would be gone.
  const request = useCallback(
    (action: () => void) => {
      if (dirty) setLeave(() => action);
      else action();
    },
    [dirty]
  );
  useEffect(() => {
    if (!tabGuardRef) return;
    tabGuardRef.current = request;
    return () => {
      tabGuardRef.current = null;
    };
  }, [request, tabGuardRef]);
  return {
    close: () => request(() => onClose?.()),
    dialog: (
      <ConfirmDialog
        open={leave !== null}
        onOpenChange={(open) => {
          if (!open) setLeave(null);
        }}
        title="Đóng và bỏ thay đổi chưa lưu?"
        description={
          busy
            ? "Hệ thống đang lưu. Nếu lưu không thành công, nội dung này sẽ bị mất khi bạn đóng lúc này."
            : "Nội dung chưa lưu sẽ bị mất nếu bạn đóng lúc này."
        }
        confirmLabel="Bỏ thay đổi"
        cancelLabel="Soạn tiếp"
        tone="danger"
        onConfirm={() => {
          setLeave(null);
          leave?.();
        }}
      />
    )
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
