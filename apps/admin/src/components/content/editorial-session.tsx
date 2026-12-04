"use client";

import { Fragment, useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { ApiError } from "../../lib/api";
import { FormError } from "../ui";

export function EditorialSession<T>({ latest, version, children }: {
  latest: T | undefined;
  version: (row: T) => string;
  children: (opened: T | undefined, newer: boolean, acknowledge: (row: T) => void) => ReactNode;
}) {
  const [opened, setOpened] = useState(latest);
  const [revision, setRevision] = useState(0);
  const newer = opened !== undefined && latest !== undefined && version(opened) !== version(latest);
  return <Fragment key={revision}>{children(opened, newer, row => {
    setOpened(row);
    setRevision(current => current + 1);
  })}</Fragment>;
}

export function versionConflict(error: unknown) {
  return error instanceof ApiError && error.status === 409 && error.code === "concurrency_conflict";
}

export function useEditorialReload(loadLatest: () => Promise<void>, dirty: boolean) {
  const reload = useMutation({ mutationFn: loadLatest });
  return {
    pending: reload.isPending, error: reload.error,
    start: () => {
      if (!dirty || window.confirm("Nạp bản mới và bỏ các thay đổi chưa lưu?")) reload.mutate();
    }
  };
}

export function EditorialWarning({ reload, busy }: {
  reload: ReturnType<typeof useEditorialReload>; busy: boolean;
}) {
  return <div className="catalog-actions">
    <p role="alert">Nội dung đã thay đổi trên máy chủ. Hãy nạp và xem lại phiên bản mới trước khi tiếp tục.</p>
    <button type="button" className="button secondary" disabled={busy} onClick={reload.start}>Nạp và xem bản mới</button>
    {reload.error && <FormError error={reload.error} />}
  </div>;
}
