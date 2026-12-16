"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { MAX_VOICE_SECONDS } from "@/lib/orders/upload-rules";

const PREFERRED = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

// Records with MediaRecorder (max 2 minutes), with a file upload fallback.
// Calls onDone with the finished blob; the parent uploads it.
export function VoiceRecorder({ disabled, onDone }: { disabled?: boolean; onDone: (blob: Blob) => void }) {
  const t = useTranslations("Orders");
  const [supported, setSupported] = useState<boolean | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [denied, setDenied] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Feature detection runs after mount (browser only).
    const ok = typeof window !== "undefined" && "MediaRecorder" in window && !!navigator.mediaDevices?.getUserMedia;
    const id = requestAnimationFrame(() => setSupported(ok));
    return () => {
      cancelAnimationFrame(id);
      if (timer.current) clearInterval(timer.current);
      recorder.current?.stream.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  async function start() {
    setDenied(false);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setDenied(true);
      return;
    }
    const mimeType = PREFERRED.find((m) => MediaRecorder.isTypeSupported(m));
    const rec = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined);
    chunks.current = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.current.push(e.data);
    };
    rec.onstop = () => {
      stream.getTracks().forEach((tr) => tr.stop());
      if (timer.current) clearInterval(timer.current);
      setRecording(false);
      const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" });
      if (blob.size > 0) onDone(blob);
    };
    recorder.current = rec;
    rec.start(1000);
    setSeconds(0);
    setRecording(true);
    timer.current = setInterval(() => {
      setSeconds((s) => {
        if (s + 1 >= MAX_VOICE_SECONDS && rec.state === "recording") rec.stop();
        return s + 1;
      });
    }, 1000);
  }

  const stop = () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {supported && !recording && (
          <Button type="button" variant="secondary" size="lg" disabled={disabled} onClick={start}>
            ● {t("record")}
          </Button>
        )}
        {recording && (
          <>
            <Button type="button" variant="destructive" size="lg" onClick={stop}>■ {t("stop")}</Button>
            <span role="status" className="text-sm tabular-nums text-wine">{t("recording", { seconds, max: MAX_VOICE_SECONDS })}</span>
          </>
        )}
        <Button type="button" variant="outline" size="lg" disabled={disabled || recording} onClick={() => fileInput.current?.click()}>
          {t("uploadVoice")}
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept="audio/*"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onDone(f);
          }}
        />
      </div>
      {supported === false && <p className="text-sm text-muted-foreground">{t("voiceNotSupported")}</p>}
      {denied && <p role="alert" className="text-sm text-destructive">{t("micDenied")}</p>}
    </div>
  );
}
