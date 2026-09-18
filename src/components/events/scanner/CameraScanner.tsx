"use client";

// Camera QR scanning. getUserMedia only, video only (audio: false).
//
// Decoding uses the browser's BarcodeDetector where it exists and jsQR (loaded
// on demand) where it does not — Safari on iPhone has no BarcodeDetector.
// Teardown survives async: a stream that resolves after the component closed is
// stopped instead of attached, so the camera indicator always goes out.
//
// The same code seen again within two seconds is ignored, so one steady scan is
// not counted as a second person. Presenting it again later is a new scan and
// is refused by the journal if it was already admitted.

import { useEffect, useRef, useState } from "react";

type Detector = { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> };

export function CameraScanner({ onText, label = "Scan with camera" }: { onText: (text: string) => void; label?: string }) {
  const [on, setOn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => { onTextRef.current = onText; }, [onText]);

  useEffect(() => {
    if (!on) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let attached: HTMLVideoElement | null = null;
    let frame = 0;
    const last = { text: "", at: 0 };
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    (async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stopped) { media.getTracks().forEach((t) => t.stop()); return; }
        stream = media;
        const element = video.current;
        if (!element) { media.getTracks().forEach((t) => t.stop()); return; }
        attached = element;
        element.srcObject = media;
        await element.play().catch(() => {});

        const Native = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
        const detector: Detector | null = Native ? new Native({ formats: ["qr_code"] }) : null;
        const jsqr = detector ? null : (await import("jsqr")).default;

        const tick = async () => {
          if (stopped || !element.videoWidth) { if (!stopped) frame = window.setTimeout(tick, 200); return; }
          let text: string | null = null;
          if (detector) {
            const found = await detector.detect(element).catch(() => []);
            text = found[0]?.rawValue ?? null;
          } else if (jsqr && context) {
            canvas.width = element.videoWidth;
            canvas.height = element.videoHeight;
            context.drawImage(element, 0, 0);
            const image = context.getImageData(0, 0, canvas.width, canvas.height);
            text = jsqr(image.data, image.width, image.height, { inversionAttempts: "dontInvert" })?.data ?? null;
          }
          const now = Date.now();
          if (text && !(text === last.text && now - last.at < 2000)) {
            last.text = text;
            last.at = now;
            onTextRef.current(text);
          } else if (text) {
            last.at = now;
          }
          if (!stopped) frame = window.setTimeout(tick, 200);
        };
        void tick();
      } catch (error) {
        if (!stopped) setProblem(error instanceof Error ? error.message : "The camera could not be started.");
      }
    })();

    return () => {
      stopped = true;
      window.clearTimeout(frame);
      stream?.getTracks().forEach((t) => t.stop());
      if (attached) attached.srcObject = null;
    };
  }, [on]);

  return (
    <div className="sc-camera">
      <button type="button" className="sc-button sc-button--primary" onClick={() => { setProblem(null); setOn((v) => !v); }}
        data-testid="camera-toggle">
        {on ? "Stop camera" : label}
      </button>
      {problem ? <p className="sc-alert sc-alert--bad">{problem}</p> : null}
      {on ? <video ref={video} className="sc-video" muted playsInline aria-label="Camera preview" /> : null}
    </div>
  );
}
