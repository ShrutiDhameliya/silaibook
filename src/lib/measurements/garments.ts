// Garment types and their fields (approved in the Phase 2 plan).
// Values are inches, 0.25 steps, 1 to 80. Labels are message keys:
// Garments.<garment> and Fields.<field> in messages/*.json.
// Note: kurti and gown use the same neck keys as blouse (front_neck,
// back_neck), labelled "Front neck depth" / "Back neck depth".

export const FIELDS = [
  "length",
  "bust",
  "upper_bust",
  "chest",
  "waist",
  "hip",
  "shoulder",
  "sleeve_length",
  "sleeve_round",
  "armhole",
  "front_neck",
  "back_neck",
  "slit",
  "thigh",
  "knee",
  "calf",
  "bottom",
  "collar",
  "cuff",
] as const;
export type Field = (typeof FIELDS)[number];

export const GARMENT_FIELDS = {
  blouse: ["length", "bust", "upper_bust", "waist", "shoulder", "sleeve_length", "sleeve_round", "armhole", "front_neck", "back_neck"],
  kurti: ["length", "chest", "waist", "hip", "shoulder", "sleeve_length", "sleeve_round", "armhole", "front_neck", "back_neck", "slit"],
  salwar: ["length", "waist", "hip", "thigh", "knee", "calf", "bottom"],
  lehenga: ["length", "waist", "hip"],
  gown: ["length", "chest", "waist", "hip", "shoulder", "sleeve_length", "armhole", "front_neck", "back_neck"],
  mens_shirt: ["length", "chest", "waist", "shoulder", "sleeve_length", "collar", "cuff"],
  mens_pant: ["length", "waist", "hip", "thigh", "knee", "bottom"],
} as const satisfies Record<string, readonly Field[]>;

export type StandardGarment = keyof typeof GARMENT_FIELDS;
export const GARMENTS = [...(Object.keys(GARMENT_FIELDS) as StandardGarment[]), "other"] as const;
export type Garment = (typeof GARMENTS)[number];

export const MIN_INCHES = 1;
export const MAX_INCHES = 80;
export const STEP_INCHES = 0.25;
export const MAX_CUSTOM_ITEMS = 15;

export function isGarment(v: unknown): v is Garment {
  return typeof v === "string" && (GARMENTS as readonly string[]).includes(v);
}

export function fieldsFor(garment: StandardGarment): readonly Field[] {
  return GARMENT_FIELDS[garment];
}
