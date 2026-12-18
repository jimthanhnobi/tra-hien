"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Camera, ScanLine } from "lucide-react";
import { maxInventoryQrLength, parseInventoryQr, type InventoryQrTarget } from "../../lib/inventory-qr";
import { Alert, Button, FormField, Input, SectionCard, SectionCardBody } from "../ui/index";

export function InventoryQrScanner({ onTarget, disabled }: {
  onTarget: (target: InventoryQrTarget) => void; disabled: boolean;
}) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);

  const read = useCallback((value: string) => {
    setCameraOpen(false);
    if (disabled) return;
    const target = parseInventoryQr(value, window.location.origin);
    if (!target) {
      setError("Mã không hợp lệ. Hãy quét tem QR điều chỉnh kho của Admin này.");
      return;
    }
    setInput("");
    setError("");
    onTarget(target);
  }, [disabled, onTarget]);

  const cameraFailed = useCallback((message: string) => {
    setError(message);
    setCameraOpen(false);
  }, []);

  return <SectionCard>
    <SectionCardBody className="space-y-3">
      <form className="space-y-2" onSubmit={event => { event.preventDefault(); read(input); }}>
        <FormField id="inventory-qr-input" label="Quét tem QR hoặc dán đường dẫn"
          hint="Đặt con trỏ vào ô để dùng máy quét 2D. Nếu máy không gửi Enter, bấm Mở tem QR.">
          <Input id="inventory-qr-input" type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={disabled}
            maxLength={maxInventoryQrLength + 1} value={input} onChange={event => setInput(event.target.value)} />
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
      {cameraOpen && !disabled && <CameraScanner onCode={read} onError={cameraFailed} />}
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
