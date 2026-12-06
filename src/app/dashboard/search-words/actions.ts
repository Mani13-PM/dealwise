"use server";

import { revalidatePath } from "next/cache";
import { deleteSynonym, PimError, saveSynonym } from "@/lib/pim";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";

export interface SearchWordFormState {
  errors: string[];
  saved?: string;
}

const field = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

export async function saveSearchWordAction(_prev: SearchWordFormState, formData: FormData): Promise<SearchWordFormState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  try {
    const row = await saveSynonym(getDb(), merchant.id, { term: field(formData, "term"), expandsTo: field(formData, "expandsTo") });
    revalidatePath("/dashboard/search-words");
    return { errors: [], saved: row.term };
  } catch (error) {
    if (error instanceof PimError) return { errors: error.issues };
    throw error;
  }
}

export async function deleteSearchWordAction(formData: FormData): Promise<void> {
  await requireSession();
  const merchant = await getDemoMerchant();
  await deleteSynonym(getDb(), merchant.id, field(formData, "id"));
  revalidatePath("/dashboard/search-words");
}
