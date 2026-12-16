"use client";

import { useActionState, useCallback, useRef, useState, useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { Garment } from "@/lib/measurements/garments";
import {
  createOrder,
  discardUpload,
  latestMeasurementsForOrder,
  quickCreateMeasurement,
  type CustomerOption,
  type LatestMeasurement,
  type OrderFormState,
} from "@/lib/orders/actions";
import { addDays, type PaymentMethod } from "@/lib/orders/status";
import type { MediaType } from "@/lib/orders/upload-rules";
import type { ValidationKey } from "@/lib/validation/boutique";
import { useMediaUploads } from "../media-uploads";
import { CustomerStep } from "./customer-step";
import { DesignStep } from "./design-step";
import { MeasurementStep, emptyNewValues, type MeasurementChoice, type NewValues } from "./measurement-step";
import { MoneyStep } from "./money-step";

const STEPS = ["customer", "garment", "design", "money"] as const;
// Which step shows a server field error.
const STEP_OF: Record<string, number> = { customerId: 0, garment: 1, measurementId: 1, media: 2, notes: 2, dueDate: 3, trialDate: 3, total: 3, advance: 3, method: 3 };

// Owner only (the page checks can(role, "order.create")). Four steps; files
// upload as soon as they are picked, so "Create order" is a single call.
export function OrderWizard({ boutiqueId, today }: { boutiqueId: string; today: string }) {
  const t = useTranslations("Orders");
  const v = useTranslations("Validation");
  const format = useFormatter();
  const [step, setStep] = useState(0);
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const [garment, setGarment] = useState<Garment | null>(null);
  const [latest, setLatest] = useState<LatestMeasurement[] | null>(null);
  const [choice, setChoice] = useState<MeasurementChoice>("none");
  const [newValues, setNewValues] = useState<NewValues>({});
  const [measurementId, setMeasurementId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [dueDate, setDueDate] = useState(addDays(today, 7));
  const [trialDate, setTrialDate] = useState("");
  const [total, setTotal] = useState("");
  const [advance, setAdvance] = useState("");
  const [method, setMethod] = useState<PaymentMethod | null>("cash");
  const [errors, setErrors] = useState<Record<string, ValidationKey>>({});
  const [busy, startBusy] = useTransition();
  const [state, formAction, submitting] = useActionState<OrderFormState, FormData>(createOrder, {});

  // The order id is picked on first use (in an event, not during render).
  const orderId = useRef<string | null>(null);
  const getOrderId = useCallback(() => (orderId.current ??= crypto.randomUUID()), []);
  const uploads = useMediaUploads({ boutiqueId, getOrderId });

  const dateLabel = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });

  const pickCustomer = (c: CustomerOption | null) => {
    setCustomer(c);
    setLatest(null);
    setMeasurementId(null);
    if (c) startBusy(async () => setLatest(await latestMeasurementsForOrder(c.id)));
  };

  const pickGarment = (g: Garment) => {
    setGarment(g);
    setNewValues(emptyNewValues(g));
    setChoice(latest?.some((m) => m.garment === g) ? "latest" : "none");
    setMeasurementId(null);
  };

  const removeUpload = (localId: string) => {
    const item = uploads.items.find((i) => i.localId === localId);
    uploads.drop(localId);
    if (item?.status === "done" && item.path) void discardUpload(item.path);
  };

  function next() {
    setErrors({});
    if (step === 0) {
      if (!customer) return setErrors({ customerId: "customerRequired" });
      return setStep(1);
    }
    if (step === 1) {
      if (!garment) return setErrors({ garment: "garmentInvalid" });
      if (choice === "latest") {
        setMeasurementId(latest?.find((m) => m.garment === garment)?.id ?? null);
        return setStep(2);
      }
      if (choice === "none") {
        setMeasurementId(null);
        return setStep(2);
      }
      return startBusy(async () => {
        const values = garment === "other" ? { custom: newValues.custom ?? [] } : newValues;
        const r = await quickCreateMeasurement(customer!.id, garment, values);
        if (!r.ok) return setErrors(r.fieldErrors ?? { _form: "invalidReference" });
        setMeasurementId(r.id);
        setStep(2);
      });
    }
    if (step === 2) {
      if (uploads.items.some((i) => i.status === "uploading")) return;
      if (!uploads.items.some((i) => i.type !== "voice" && i.status === "done")) return setErrors({ media: "photoRequired" });
      return setStep(3);
    }
  }

  function submit() {
    const payload = {
      id: getOrderId(),
      customerId: customer?.id ?? "",
      garment,
      measurementId,
      notes,
      dueDate,
      trialDate,
      total,
      advance,
      method: advance.trim() ? method : null,
      media: uploads.items.filter((i) => i.status === "done" && i.path).map((i) => ({ type: i.type as MediaType, path: i.path! })),
    };
    const fd = new FormData();
    fd.set("payload", JSON.stringify(payload));
    startBusy(() => formAction(fd));
  }

  // Server errors: shown on their step, and listed on the last step with a
  // button to go back to the step concerned.
  const serverErrors = state.fieldErrors ?? {};
  const shownErrors = { ...serverErrors, ...errors };
  const earlierErrorSteps = [...new Set(Object.keys(serverErrors).map((k) => STEP_OF[k] ?? 3))].filter((s) => s < step).sort();

  const pending = busy || submitting;
  return (
    <div className="space-y-4 pb-24">
      <ol className="flex gap-1" aria-label={t("stepOf", { step: step + 1, total: STEPS.length })}>
        {STEPS.map((s, i) => (
          <li key={s} className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-primary" : "bg-muted"}`} aria-current={i === step ? "step" : undefined} />
        ))}
      </ol>
      <p className="text-sm text-muted-foreground">{t("stepOf", { step: step + 1, total: STEPS.length })}</p>
      <h2 className="text-xl">{t(`steps.${STEPS[step]}`)}</h2>

      {state.error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${state.error}`)}</p>}
      {shownErrors.customerId && step === 0 && <p role="alert" className="text-sm text-destructive">{v(shownErrors.customerId)}</p>}
      {earlierErrorSteps.length > 0 && (
        <div role="alert" className="space-y-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          <p>{t("fixEarlierSteps")}</p>
          <div className="flex flex-wrap gap-2">
            {earlierErrorSteps.map((s) => (
              <Button key={s} type="button" variant="outline" size="lg" onClick={() => setStep(s)}>
                {t(`steps.${STEPS[s]}`)}
              </Button>
            ))}
          </div>
        </div>
      )}

      {step === 0 && <CustomerStep value={customer} onChange={pickCustomer} />}
      {step === 1 && (
        <MeasurementStep
          garment={garment}
          onGarment={pickGarment}
          latest={latest}
          choice={choice}
          onChoice={setChoice}
          values={newValues}
          onValues={setNewValues}
          errors={shownErrors}
          dateLabel={dateLabel}
        />
      )}
      {step === 2 && <DesignStep items={uploads.items} onAdd={(ty, f) => void uploads.add(ty, f)} onRemove={removeUpload} notes={notes} onNotes={setNotes} errors={shownErrors} />}
      {step === 3 && (
        <MoneyStep
          today={today}
          dueDate={dueDate}
          onDueDate={setDueDate}
          trialDate={trialDate}
          onTrialDate={setTrialDate}
          total={total}
          onTotal={setTotal}
          advance={advance}
          onAdvance={setAdvance}
          method={method}
          onMethod={setMethod}
          errors={shownErrors}
        />
      )}

      {/* Sticky actions within thumb reach on phones. */}
      <div className="fixed inset-x-0 bottom-0 z-10 border-t bg-card/95 p-3 backdrop-blur">
        <div className="mx-auto flex max-w-2xl gap-2">
          {step > 0 && (
            <Button type="button" variant="outline" size="lg" className="flex-1" disabled={pending} onClick={() => setStep(step - 1)}>
              {t("back")}
            </Button>
          )}
          {step < 3 ? (
            <Button type="button" size="lg" className="flex-1" disabled={pending || (step === 2 && uploads.items.some((i) => i.status === "uploading"))} onClick={next} aria-busy={pending}>
              {step === 2 && uploads.items.some((i) => i.status === "uploading") ? t("uploading") : t("next")}
            </Button>
          ) : (
            <Button type="button" size="lg" className="flex-1" disabled={pending} onClick={submit} aria-busy={pending}>
              {pending ? t("creating") : t("create")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
