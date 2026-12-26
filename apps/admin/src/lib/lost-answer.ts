import { ApiError } from "./api";

/** The request may have been carried out: no answer, or a server that failed while answering. */
export const isLostAnswer = (error: unknown) => !(error instanceof ApiError) || error.status >= 500;

export const OFFLINE_MESSAGE = "Không thể kết nối. Vui lòng kiểm tra mạng và thử lại.";

/** Keeps the browser's own English network messages off the screen. */
export const readableError = (error: unknown) =>
  !error || error instanceof ApiError ? error : new Error(OFFLINE_MESSAGE);
