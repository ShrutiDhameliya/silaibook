"use client";

import { useActionState, useCallback, useState, useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { inputClass, linkButtonClass, textareaClass } from "@/components/form-styles";
import { Link } from "@/i18n/navigation";
import { GARMENTS, type Garment } from "@/lib/measurements/garments";
import { addOrderMedia, removeOrderMedia, updateOrder, type OrderErrorKey, type OrderFormState } from "@/lib/orders/actions";
import type { MediaType } from "@/lib/orders/upload-rules";
import { cn } from "@/lib/utils";
import { useMediaUploads } from "../../media-uploads";
import { PhotoPicker, type ShownPhoto } from "../../photo-picker";
import { VoiceRecorder } from "../../voice-recorder";
import { CapacityWarning } from "../../new/money-step";

type Existing = { id: string; type: MediaType; url: string | null };
type MeasurementOption = { id: string; garment: string; createdAt: string };

// Owner only (the page checks can(role, "order.edit")). Photo and voice
// changes are saved immediately; the fields are saved with "Save".
export function EditOrderForm(props: {
  orderId: string;
  boutiqueId: string;
  today: string;
  initial: { garment: string; measurementId: string | null; notes: string; dueDate: string; trialDate: string | null; total: string };
  media: Existing[];
  measurements: MeasurementOption[];
}) {
  const t = useTranslations("Orders");
  const c = useTranslations("Common");
  const g = useTranslations("Garments");
  const v = useTranslations("Validation");
  const format = useFormatter();
  const router = useRouter();
  const [state, formAction, saving] = useActionState<OrderFormState, FormData>(updateOrder.bind(null, props.orderId, { dueDate: props.initial.dueDate, trialDate: props.initial.trialDate }), {});
  const [garment, setGarment] = useState(props.initial.garment);
  const [due, setDue] = useState(props.initial.dueDate);
  const [mediaError, setMediaError] = useState<OrderErrorKey | null>(null);
  const [busy, startBusy] = useTransition();
  const [existing, setExisting] = useState<Existing[]>(props.media);

  const getOrderId = useCallback(() => props.orderId, [props.orderId]);
  const onUploaded = useCallback(
    async (item: { type: MediaType; path: string }) => {
      const r = await addOrderMedia(props.orderId, item.type, item.path);
      if (!r.ok) {
        setMediaError(r.error);
        return null;
      }
      setMediaError(null);
      router.refresh();
      return r.id;
    },
    [props.orderId, router],
  );
  const uploads = useMediaUploads({ boutiqueId: props.boutiqueId, getOrderId, onUploaded });

  const removeExisting = (mediaId: string) =>
    startBusy(async () => {
      const r = await removeOrderMedia(mediaId);
      if (!r.ok) return setMediaError(r.error ?? "generic");
      setMediaError(null);
      setExisting((list) => list.filter((m) => m.id !== mediaId));
      router.refresh();
    });

  const removeAny = (key: string) => {
    const up = uploads.items.find((i) => i.localId === key);
    if (up) {
      if (up.mediaId) removeExisting(up.mediaId);
      uploads.drop(key);
      return;
    }
    removeExisting(key);
  };

  const shown = (type: "cloth" | "design"): ShownPhoto[] => [
    ...existing.filter((m) => m.type === type).map((m) => ({ key: m.id, src: m.url, status: "done" as const })),
    ...uploads.items.filter((i) => i.type === type).map((i) => ({ key: i.localId, src: i.previewUrl ?? null, status: i.status, error: i.error })),
  ];
  const voice = existing.find((m) => m.type === "voice");
  const newVoice = uploads.items.find((i) => i.type === "voice");
  const fe = state.fieldErrors ?? {};
  const options = props.measurements.filter((m) => m.garment === garment || m.id === props.initial.measurementId);

  return (
    <div className="space-y-6">
      <p className="rounded-lg bg-accent p-3 text-sm">{t("editHint")}</p>

      <section className="space-y-4 rounded-xl border bg-card p-4">
        <h2 className="text-lg">{t("photosAndVoice")}</h2>
        {mediaError && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${mediaError}`)}</p>}
        <PhotoPicker type="cloth" label={t("clothPhotos")} photos={shown("cloth")} disabled={busy} onPick={(ty, fs) => fs.forEach((f) => void uploads.add(ty, f))} onRemove={removeAny} />
        <PhotoPicker type="design" label={t("designPhotos")} photos={shown("design")} disabled={busy} onPick={(ty, fs) => fs.forEach((f) => void uploads.add(ty, f))} onRemove={removeAny} />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("voiceNote")}</legend>
          {voice ? (
            <div className="flex flex-wrap items-center gap-2">
              {voice.url && <audio controls preload="none" src={voice.url} className="h-11 max-w-full" />}
              <Button type="button" variant="outline" size="lg" disabled={busy} onClick={() => removeExisting(voice.id)}>{t("remove")}</Button>
            </div>
          ) : newVoice ? (
            <div className="flex flex-wrap items-center gap-2">
              {newVoice.previewUrl && <audio controls src={newVoice.previewUrl} className="h-11 max-w-full" />}
              {newVoice.status === "uploading" && <span className="text-sm">{t("uploading")}</span>}
              {newVoice.status === "error" && <span role="alert" className="text-sm text-destructive">{v(newVoice.error ?? "uploadFailed")}</span>}
              <Button type="button" variant="outline" size="lg" disabled={newVoice.status === "uploading" || busy} onClick={() => removeAny(newVoice.localId)}>{t("remove")}</Button>
            </div>
          ) : (
            <VoiceRecorder disabled={busy} onDone={(blob) => void uploads.add("voice", blob)} />
          )}
        </fieldset>
      </section>

      <form action={formAction} className="space-y-4 rounded-xl border bg-card p-4" noValidate>
        {state.error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${state.error}`)}</p>}
        <div>
          <label htmlFor="garment" className="text-sm font-medium">{t("garmentLabel")}</label>
          <select id="garment" name="garment" className={cn(inputClass, "mt-1")} value={garment} onChange={(e) => setGarment(e.target.value)}>
            {GARMENTS.map((x) => <option key={x} value={x}>{g(x)}</option>)}
          </select>
          {fe.garment && <p className="mt-1 text-sm text-destructive">{v(fe.garment)}</p>}
        </div>
        <div>
          <label htmlFor="measurementId" className="text-sm font-medium">{t("measurement")}</label>
          <select id="measurementId" name="measurementId" className={cn(inputClass, "mt-1")} defaultValue={props.initial.measurementId ?? ""}>
            <option value="">{t("noMeasurement")}</option>
            {options.map((mm) => (
              <option key={mm.id} value={mm.id}>
                {g(mm.garment as Garment)} · {format.dateTime(new Date(mm.createdAt), { dateStyle: "medium" })}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="notes" className="text-sm font-medium">{t("designNotes")}</label>
          <textarea id="notes" name="notes" rows={3} maxLength={4000} className={cn(textareaClass, "mt-1")} defaultValue={props.initial.notes} />
          {fe.notes && <p className="mt-1 text-sm text-destructive">{v(fe.notes)}</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="dueDate" className="text-sm font-medium">{t("dueDate")}</label>
            <input id="dueDate" name="dueDate" type="date" className={cn(inputClass, "mt-1")} value={due} onChange={(e) => setDue(e.target.value)} />
            {due !== props.initial.dueDate && <CapacityWarning date={due} excludeOrderId={props.orderId} />}
            {fe.dueDate && <p className="mt-1 text-sm text-destructive">{v(fe.dueDate)}</p>}
          </div>
          <div>
            <label htmlFor="trialDate" className="text-sm font-medium">{t("trialDate")}</label>
            <input id="trialDate" name="trialDate" type="date" className={cn(inputClass, "mt-1")} defaultValue={props.initial.trialDate ?? ""} />
            {fe.trialDate && <p className="mt-1 text-sm text-destructive">{v(fe.trialDate)}</p>}
          </div>
          <div>
            <label htmlFor="total" className="text-sm font-medium">{t("total")}</label>
            <input id="total" name="total" inputMode="decimal" lang="en" dir="ltr" className={cn(inputClass, "mt-1")} defaultValue={props.initial.total} />
            {fe.total && <p className="mt-1 text-sm text-destructive">{v(fe.total)}</p>}
          </div>
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Link href={`/app/orders/${props.orderId}`} className={cn(linkButtonClass, "border bg-background hover:bg-muted")}>{c("cancel")}</Link>
          <Button type="submit" size="lg" disabled={saving} aria-busy={saving}>{saving ? c("saving") : c("save")}</Button>
        </div>
      </form>
    </div>
  );
}
