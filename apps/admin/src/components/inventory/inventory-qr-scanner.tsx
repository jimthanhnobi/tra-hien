"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Camera, ScanLine } from "lucide-react";
import { ApiError } from "../../lib/api";
import { InventoryApi } from "../../lib/inventory-api";
import type { InventoryQrTarget } from "../../lib/inventory-qr";
import { maxScanLength, readScan, scanProblems } from "../../lib/product-qr";
import { useAdmin } from "../providers";
import { Alert, Button, FormField, Input, SectionCard, SectionCardBody } from "../ui/index";

export function InventoryQrScanner({ onTarget, disabled }: {
  onTarget: (target: InventoryQrTarget) => void; disabled: boolean;
}) {
  const { api } = useAdmin();
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const latest = useRef(0);

  const live = useRef({ disabled, onTarget });
  useEffect(() => { live.current = { disabled, onTarget }; }, [disabled, onTarget]);
  useEffect(() => () => { latest.current = -1; }, []);

  function found(scan: number, target: InventoryQrTarget) {
    // Only the last label counts, and nothing changes while a save is running.
    if (scan !== latest.current || live.current.disabled) return;
    setInput("");
    live.current.onTarget(target);
  }

  async function read(value: string) {
    setCameraOpen(false);
    if (disabled) return;
    const scan = ++latest.current;
    const reading = readScan(value, window.location.origin);
    if (reading.kind !== "qr") {
      setError(reading.kind === "typing" ? scanProblems.typing : scanProblems.foreign);
      return;
    }
    setError("");
    const { variantId, productId } = reading.target;
    if (productId) return found(scan, { variantId, productId });
    // A current label holds the variant only; the server knows its product.
    try {
      const [line] = await new InventoryApi(api).lookup([value.trim()]);
      if (line?.match) found(scan, { variantId, productId: line.match.productId });
      else if (scan === latest.current) setError("Không tìm thấy sản phẩm của tem này.");
    } catch (failure) {
      if (scan === latest.current) setError(failure instanceof ApiError ? failure.message : "Không thể kết nối. Hãy quét lại.");
    }
  }

  const cameraFailed = useCallback((message: string) => {
    setError(message);
    setCameraOpen(false);
  }, []);

  return <SectionCard>
    <SectionCardBody className="space-y-3">
      <form className="space-y-2" onSubmit={event => { event.preventDefault(); void read(input); }}>
        <FormField id="inventory-qr-input" label="Quét tem QR hoặc dán đường dẫn"
          hint="Đặt con trỏ vào ô để dùng máy quét 2D. Nếu máy không gửi Enter, bấm Mở tem QR.">
          <Input id="inventory-qr-input" type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={disabled}
            maxLength={maxScanLength + 1} value={input} onChange={event => setInput(event.target.value)} />
        </FormField>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline" disabled={disabled || !input.trim()}>
            <ScanLine size={16} aria-hidden="true" /> Mở tem QR
          </Button>
          {cameraOpen && !disabled
            ? <Button type="button" variant="outline" onClick={() => setCameraOpen(false)}>Tắt camera</Button>
            : <Button type="button" variant="outline" disabled={disabled} onClick={() => { setError(""); setCameraOpen(true); }}>
              <Camera size={16} aria-hidden="true" /> Quét bằng camera
            </Button>}
        </div>
      </form>
      {error && <Alert tone="bad" role="alert">{error}</Alert>}
      {cameraOpen && !disabled && <CameraScanner onCode={value => void read(value)} onError={cameraFailed} />}
    </SectionCardBody>
  </SectionCard>;
}

function CameraScanner({ onCode, onError }: { onCode: (value: string) => void; onError: (message: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const reportCode = useEffectEvent(onCode);
  const reportError = useEffectEvent(onError);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let active = true;
    let stream: MediaStream | undefined;
    let videoTrack: MediaStreamTrack | undefined;
    let timer: number | undefined;

    function cameraEnded() {
      if (!active) return;
      stop();
      reportError("Camera đã ngắt kết nối. Hãy mở lại camera hoặc dùng máy quét.");
    }

    function stop() {
      active = false;
      window.clearTimeout(timer);
      videoTrack?.removeEventListener("ended", cameraEnded);
      stream?.getTracks().forEach(track => track.stop());
      if (video) video.srcObject = null;
    }

    async function start(preview: HTMLVideoElement) {
      if (typeof navigator.mediaDevices?.getUserMedia !== "function") {
        reportError("Camera cần trình duyệt hỗ trợ và kết nối HTTPS.");
        return;
      }
      try {
        const { default: decode } = await import("jsqr");
        if (!active) return;
        const opened = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 640 } },
          audio: false
        });
        if (!active) {
          opened.getTracks().forEach(track => track.stop());
          return;
        }
        stream = opened;
        videoTrack = opened.getVideoTracks()[0];
        if (!videoTrack || videoTrack.readyState === "ended") {
          cameraEnded();
          return;
        }
        videoTrack.addEventListener("ended", cameraEnded);
        preview.srcObject = opened;
        await preview.play();
        if (!active) return;

        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("Canvas unavailable");
        const scan = () => {
          if (!active) return;
          try {
            const { videoWidth, videoHeight } = preview;
            if (videoWidth && videoHeight && preview.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
              canvas.width = Math.min(videoWidth, 640);
              canvas.height = Math.max(1, Math.round(canvas.width * videoHeight / videoWidth));
              context.drawImage(preview, 0, 0, canvas.width, canvas.height);
              const frame = context.getImageData(0, 0, canvas.width, canvas.height);
              const code = decode(frame.data, frame.width, frame.height, { inversionAttempts: "dontInvert" });
              if (code?.data) {
                stop();
                reportCode(code.data);
                return;
              }
            }
            timer = window.setTimeout(scan, 180);
          } catch {
            stop();
            reportError("Không thể đọc mã từ camera. Hãy thử lại hoặc dùng máy quét.");
          }
        };
        scan();
      } catch {
        if (!active) return;
        stop();
        reportError("Không mở được camera. Kiểm tra quyền camera hoặc dùng máy quét.");
      }
    }

    void start(video);
    return stop;
  }, []);

  return <div>
    <p className="text-sm text-[var(--muted)]">Đưa tem QR vào khung hình.</p>
    <video ref={videoRef} autoPlay playsInline muted width={320} style={{ maxWidth: "100%" }} aria-label="Khung quét QR trực tiếp" />
  </div>;
}
