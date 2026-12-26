/** Beep and vibration for scanning without looking at the screen. iPhones have no vibration, and sound needs a tap first. */
export interface ScanSignal {
  ok(): void;
  problem(): void;
  close(): void;
}

/** Call it from the tap that opens the camera, or the browser keeps it silent. */
export function openScanSignal(): ScanSignal {
  let context: AudioContext | undefined;
  try { context = new AudioContext(); } catch { /* No sound on this device. */ }
  function beep(frequency: number, start: number, seconds: number) {
    if (!context || context.state === "closed") return;
    const tone = context.createOscillator(), volume = context.createGain();
    tone.frequency.value = frequency;
    const from = context.currentTime + start;
    volume.gain.setValueAtTime(0.18, from);
    volume.gain.exponentialRampToValueAtTime(0.001, from + seconds);
    tone.connect(volume).connect(context.destination);
    tone.start(from);
    tone.stop(from + seconds);
  }
  return {
    ok() { beep(1200, 0, 0.12); navigator.vibrate?.(60); },
    problem() { beep(300, 0, 0.15); beep(300, 0.2, 0.2); navigator.vibrate?.([80, 60, 80]); },
    close() { void context?.close().catch(() => {}); }
  };
}
