import { useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ApiError } from "./api";

/**
 * The answer that refused this record (403) or said it is gone (404). It holds until the record loads again:
 * a later attempt that only fails to connect must not bring the old data back on screen.
 */
export function useRefusal(query: Pick<UseQueryResult, "error" | "isSuccess">, id: string): ApiError | null {
  const [held, setHeld] = useState<{ id: string; error: ApiError } | null>(null);
  const now =
    query.error instanceof ApiError && (query.error.status === 403 || query.error.status === 404) ? query.error : null;
  if (now && (held?.id !== id || held.error !== now)) setHeld({ id, error: now });
  else if (!now && held && (query.isSuccess || held.id !== id)) setHeld(null);
  return now ?? (held?.id === id && !query.isSuccess ? held.error : null);
}
