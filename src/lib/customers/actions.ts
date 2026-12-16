"use server";

import { io } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getMembership, type Membership } from "@/lib/auth";
import { can, type Permission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ValidationKey } from "@/lib/validation/boutique";
import { customerSchema } from "./schema";

// Message keys under Customers.errors and Validation. Actions never translate
// (next/root-params is not available in Server Actions).
export type CustomerErrorKey = "forbidden" | "notFound" | "hasOrders" | "invalid" | "generic";
export type CustomerFormState = {
  error?: CustomerErrorKey;
  fieldErrors?: Partial<Record<"name" | "notes" | "phone", ValidationKey>>;
};

const uuid = z.uuid();

// Server Actions are public endpoints: re-check the session and the role here.
async function authorize(permission: Permission): Promise<Membership | null> {
  await io(); // session read follows (see src/lib/auth.ts)
  const m = await getMembership();
  if (!m) redirect("/login");
  return can(m.role, permission) ? m : null;
}

function readForm(formData: FormData) {
  return customerSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    notes: String(formData.get("notes") ?? ""),
    phone: String(formData.get("phone") ?? ""),
  });
}

function fieldErrors(error: z.ZodError): CustomerFormState["fieldErrors"] {
  const f = z.flattenError(error).fieldErrors as Record<string, string[] | undefined>;
  return {
    name: f.name?.[0] as ValidationKey | undefined,
    notes: f.notes?.[0] as ValidationKey | undefined,
    phone: f.phone?.[0] as ValidationKey | undefined,
  };
}

function mapDbError(error: { code?: string; message?: string }): CustomerFormState {
  if (error.code === "23505" && error.message?.includes("customer_contacts_boutique_id_phone_key")) {
    return { fieldErrors: { phone: "phoneTaken" } };
  }
  if (error.code === "42501") return { error: "forbidden" };
  if (error.code === "P0002") return { error: "notFound" };
  if (error.code === "23514") return { error: "invalid" };
  console.error("customer action failed", { code: error.code, message: error.message });
  return { error: "generic" };
}

export async function createCustomer(_prev: CustomerFormState, formData: FormData): Promise<CustomerFormState> {
  const m = await authorize("customer.create");
  if (!m) return { error: "forbidden" };
  const parsed = readForm(formData);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const db = await createClient();
  const { data, error } = await db.rpc("create_customer", {
    p_name: parsed.data.name,
    p_notes: parsed.data.notes || null,
    p_phone: parsed.data.phone || null,
  });
  if (error) return mapDbError(error);
  redirect(`/app/customers/${data as string}`);
}

export async function updateCustomer(id: string, _prev: CustomerFormState, formData: FormData): Promise<CustomerFormState> {
  const m = await authorize("customer.edit");
  if (!m) return { error: "forbidden" };
  if (!uuid.safeParse(id).success) return { error: "notFound" };
  const parsed = readForm(formData);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const db = await createClient();
  const { error } = await db.rpc("update_customer", {
    p_id: id,
    p_name: parsed.data.name,
    p_notes: parsed.data.notes || null,
    p_phone: parsed.data.phone || null,
  });
  if (error) return mapDbError(error);
  redirect(`/app/customers/${id}`);
}

export async function deleteCustomer(id: string, _prev: CustomerFormState, _formData: FormData): Promise<CustomerFormState> {
  void _formData;
  const m = await authorize("customer.delete");
  if (!m) return { error: "forbidden" };
  if (!uuid.safeParse(id).success) return { error: "notFound" };

  const db = await createClient();
  // RLS (0008) deletes only the owner's customers without orders; otherwise 0 rows.
  const { data, error } = await db.from("customers").delete().eq("id", id).eq("boutique_id", m.boutique.id).select("id");
  if (error) return mapDbError(error);
  if (!data || data.length === 0) {
    const { count } = await db.from("orders").select("id", { count: "exact", head: true }).eq("customer_id", id);
    return { error: count && count > 0 ? "hasOrders" : "notFound" };
  }
  redirect("/app/customers");
}
