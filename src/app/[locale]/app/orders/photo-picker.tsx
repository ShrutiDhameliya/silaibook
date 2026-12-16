"use client";

import { useId, useRef } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { MediaType } from "@/lib/orders/upload-rules";
import { cn } from "@/lib/utils";
import type { UploadItem } from "./media-uploads";

export type ShownPhoto = { key: string; src: string | null; status: UploadItem["status"]; error?: UploadItem["error"] };

// Camera (capture) and gallery buttons, plus thumbnails with status and remove.
export function PhotoPicker({
  type,
  label,
  photos,
  disabled,
  onPick,
  onRemove,
}: {
  type: Exclude<MediaType, "voice">;
  label: string;
  photos: ShownPhoto[];
  disabled?: boolean;
  onPick: (type: Exclude<MediaType, "voice">, files: File[]) => void;
  onRemove: (key: string) => void;
}) {
  const t = useTranslations("Orders");
  const v = useTranslations("Validation");
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const id = useId();

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length) onPick(type, files);
  };

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="lg" disabled={disabled} onClick={() => camera.current?.click()}>
          {t("takePhoto")}
        </Button>
        <Button type="button" variant="outline" size="lg" disabled={disabled} onClick={() => gallery.current?.click()}>
          {t("choosePhoto")}
        </Button>
        <input ref={camera} id={`${id}-camera`} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} onChange={pick} />
        <input ref={gallery} id={`${id}-gallery`} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1} onChange={pick} />
      </div>
      {photos.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {photos.map((p, i) => (
            <li key={p.key} className="relative overflow-hidden rounded-lg border bg-muted">
              {p.src ? (
                // eslint-disable-next-line @next/next/no-img-element -- signed / local URLs; next/image would cache private photos
                <img src={p.src} alt={t("photoAlt", { n: i + 1 })} className={cn("aspect-square w-full object-cover", p.status === "uploading" && "opacity-50")} />
              ) : (
                <div className="aspect-square w-full" />
              )}
              {p.status === "uploading" && (
                <span className="absolute inset-x-0 bottom-0 bg-ink/70 px-1 py-0.5 text-center text-xs text-cream">{t("uploading")}</span>
              )}
              {p.status === "error" && (
                <span role="alert" className="absolute inset-x-0 bottom-0 bg-destructive px-1 py-0.5 text-center text-xs text-white">
                  {v(p.error ?? "uploadFailed")}
                </span>
              )}
              <button
                type="button"
                onClick={() => onRemove(p.key)}
                disabled={p.status === "uploading"}
                aria-label={t("removePhoto", { n: i + 1 })}
                className="absolute top-1 right-1 flex size-11 items-center justify-center rounded-full bg-ink/70 text-lg text-cream disabled:opacity-40"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
