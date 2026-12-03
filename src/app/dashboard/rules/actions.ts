"use server";

import { revalidatePath } from "next/cache";
import { RulesError, saveSalesPolicy } from "@/lib/rules";
import { parseSalesPolicyForm } from "@/lib/rules/policy-form";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";

export interface RulesFormState {
  errors: string[];
  saved?: boolean;
}

export async function saveRulesAction(_prev: RulesFormState, formData: FormData): Promise<RulesFormState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  const parsed = parseSalesPolicyForm(formData);
  if (!parsed.input) return { errors: parsed.errors };
  try {
    await saveSalesPolicy(getDb(), merchant.id, parsed.input);
  } catch (error) {
    if (error instanceof RulesError) return { errors: error.issues };
    throw error;
  }
  revalidatePath("/dashboard/rules");
  return { errors: [], saved: true };
}
