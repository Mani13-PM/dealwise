"use server";

import { revalidatePath } from "next/cache";
import { deleteSecret, saveSecret, SECRET_KINDS, SecretError, testConnection, type ConnectionResult, type SecretKind } from "@/lib/settings";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";

/**
 * The Settings page's actions (DW-15). The pasted key goes straight to
 * saveSecret, which encrypts it; it is never returned, echoed or logged.
 */

export interface KeyFormState {
  errors: string[];
  saved?: boolean;
}

export interface TestState {
  result?: ConnectionResult;
}

const PAGE = "/dashboard/settings";
const text = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};
const kindOf = (formData: FormData): SecretKind | null => {
  const kind = text(formData, "kind");
  return (SECRET_KINDS as readonly string[]).includes(kind) ? (kind as SecretKind) : null;
};

export async function saveKeyAction(_prev: KeyFormState, formData: FormData): Promise<KeyFormState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  const kind = kindOf(formData);
  if (!kind) return { errors: ["Unknown key type."] };
  try {
    await saveSecret(getDb(), merchant.id, kind, text(formData, "value"));
  } catch (error) {
    if (error instanceof SecretError) return { errors: error.issues };
    throw error;
  }
  revalidatePath(PAGE);
  return { errors: [], saved: true };
}

/** Removes the saved key; the server's environment value, if any, applies again. */
export async function removeKeyAction(formData: FormData): Promise<void> {
  await requireSession();
  const merchant = await getDemoMerchant();
  const kind = kindOf(formData);
  if (kind) await deleteSecret(getDb(), merchant.id, kind);
  revalidatePath(PAGE);
}

export async function testConnectionAction(_prev: TestState, formData: FormData): Promise<TestState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  const target = text(formData, "target");
  if (target !== "stripe" && target !== "whatsapp") return { result: { ok: false, message: "Unknown connection." } };
  return { result: await testConnection(getDb(), merchant.id, target) };
}
