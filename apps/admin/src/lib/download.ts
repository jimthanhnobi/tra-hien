/** Hands a file the server built to the browser. */
export function saveBlob(blob: Blob, fileName: string) {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** The .xlsx name the server gave; anything unusual falls back to a plain name. */
export function xlsxFileName(header: string | null | undefined, fallback: string): string {
  const name = /filename="?([^";\s]+)"?/i.exec(header ?? "")?.[1] ?? "";
  return /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.xlsx$/.test(name) ? name : fallback;
}
