export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text || typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function" &&
    window.isSecureContext
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (HTTP local, iframe, focus trap)
    }
  }

  const activeElement =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(
    (el) => el.getAttribute("aria-hidden") !== "true" && !el.hasAttribute("inert")
  );
  const mountContainer =
    dialogs.length > 0 ? dialogs[dialogs.length - 1] : document.body;

  if (!mountContainer) {
    return false;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute("readonly", "");
  textarea.tabIndex = -1;
  textarea.setAttribute("aria-hidden", "true");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.width = "1px";
  textarea.style.height = "1px";
  textarea.style.padding = "0";
  textarea.style.margin = "0";
  textarea.style.border = "0";
  textarea.style.fontSize = "12pt";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";

  mountContainer.appendChild(textarea);

  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    return Boolean(ok);
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (activeElement && activeElement.isConnected) {
      try {
        activeElement.focus({ preventScroll: true });
      } catch {
        // Ignore focus restoration failure on non-focusable elements
      }
    }
  }
}
