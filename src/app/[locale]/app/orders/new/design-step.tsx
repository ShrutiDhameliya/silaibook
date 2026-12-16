"use client";

import { useTranslations } from "next-intl";
import { textareaClass } from "@/components/form-styles";
import type { MediaType } from "@/lib/orders/upload-rules";
import type { ValidationKey } from "@/lib/validation/boutique";
import { cn } from "@/lib/utils";
import type { UploadItem } from "../media-uploads";
import { PhotoPicker } from "../photo-picker";
import { VoiceRecorder } from "../voice-recorder";

export function DesignStep(props: {
  items: UploadItem[];
  onAdd: (type: MediaType, file: Blob) => void;
  onRemove: (localId: string) => void;
  notes: string;
  onNotes: (v: string) => void;
  errors: Record<string, ValidationKey>;
}) {
  const t = useTranslations("Orders");
  const v = useTranslations("Validation");
  const photos = (type: "cloth" | "design") =>
    props.items.filter((i) => i.type === type).map((i) => ({ key: i.localId, src: i.previewUrl ?? null, status: i.status, error: i.error }));
  const voice = props.items.find((i) => i.type === "voice");
  const photoCount = props.items.filter((i) => i.type !== "voice" && i.status !== "error").length;

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">{t("photoHint")}</p>
      {props.errors.media && <p role="alert" className="text-sm text-destructive">{v(props.errors.media)}</p>}
      <PhotoPicker type="cloth" label={t("clothPhotos")} photos={photos("cloth")} disabled={photoCount >= 10} onPick={(ty, fs) => fs.forEach((f) => props.onAdd(ty, f))} onRemove={props.onRemove} />
      <PhotoPicker type="design" label={t("designPhotos")} photos={photos("design")} disabled={photoCount >= 10} onPick={(ty, fs) => fs.forEach((f) => props.onAdd(ty, f))} onRemove={props.onRemove} />

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("voiceNote")}</legend>
        {voice ? (
          <div className="flex flex-wrap items-center gap-2">
            {voice.previewUrl && <audio controls src={voice.previewUrl} className="h-11 max-w-full" />}
            {voice.status === "uploading" && <span className="text-sm text-muted-foreground">{t("uploading")}</span>}
            {voice.status === "error" && <span role="alert" className="text-sm text-destructive">{v(voice.error ?? "uploadFailed")}</span>}
            <button type="button" onClick={() => props.onRemove(voice.localId)} disabled={voice.status === "uploading"} className="min-h-11 rounded-lg px-3 text-sm underline">
              {t("reRecord")}
            </button>
          </div>
        ) : (
          <VoiceRecorder onDone={(blob) => props.onAdd("voice", blob)} />
        )}
      </fieldset>

      <div>
        <label htmlFor="design-notes" className="text-sm font-medium">{t("designNotes")}</label>
        <textarea id="design-notes" rows={3} maxLength={4000} className={cn(textareaClass, "mt-1")} value={props.notes} onChange={(e) => props.onNotes(e.target.value)} />
        {props.errors.notes && <p className="mt-1 text-sm text-destructive">{v(props.errors.notes)}</p>}
      </div>
    </div>
  );
}
