"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { createRepeatGate } from "../../lib/goods-list";

/** A label held in front of the camera counts again only after this long out of sight. */
const REPEAT_MS = 1500;
const FULL_WIDTH = 800;

/** Reads labels one after another until it is taken off the screen. */
export function QrCamera({ onCode, onError, paused }: {
  onCode: (value: string) => void;
  onError: (message: string) => void;
  /** The picture stays, but no label is reported until this ends. */
  paused: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const reportCode = useEffectEvent(onCode);
  const reportError = useEffectEvent(onError);
  const isPaused = useEffectEvent(() => paused);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let active = true;
    let stream: MediaStream | undefined;
    let videoTrack: MediaStreamTrack | undefined;
    let timer: number | undefined;
    const accept = createRepeatGate(REPEAT_MS);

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
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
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
        let closeUp = false;
        const scan = () => {
          if (!active) return;
          try {
            const { videoWidth, videoHeight } = preview;
            if (videoWidth && videoHeight && preview.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
              // In turns the whole picture, and its middle at full sharpness for a small label.
              const side = Math.round(Math.min(videoWidth, videoHeight) * 0.75);
              const [width, height] = closeUp ? [side, side] : [videoWidth, videoHeight];
              canvas.width = Math.min(width, FULL_WIDTH);
              canvas.height = Math.max(1, Math.round(canvas.width * height / width));
              context.drawImage(preview, (videoWidth - width) / 2, (videoHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
              closeUp = !closeUp;
              const frame = context.getImageData(0, 0, canvas.width, canvas.height);
              const code = decode(frame.data, frame.width, frame.height, { inversionAttempts: "dontInvert" })?.data;
              if (code && accept(code, performance.now(), isPaused())) reportCode(code);
            }
            timer = window.setTimeout(scan, 120);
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

  return <video ref={videoRef} autoPlay playsInline muted aria-label="Khung quét QR trực tiếp"
    className="block max-h-[46dvh] w-full rounded-[var(--radius)] bg-[var(--canvas)] object-contain" />;
}
