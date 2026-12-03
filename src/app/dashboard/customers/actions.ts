"use server";

import { revalidatePath } from "next/cache";
import { CrmError, updateCustomer } from "@/lib/crm";
import { parseCustomerForm } from "@/lib/crm/customer-form";
import { getDb, getDemoMerchant } from "@/server/db";
import { requireSession } from "@/server/session";

export interface CustomerFormState {
  errors: string[];
  saved?: boolean;
}

export async function saveCustomerAction(_prev: CustomerFormState, formData: FormData): Promise<CustomerFormState> {
  await requireSession();
  const merchant = await getDemoMerchant();
  const id = String(formData.get("id") ?? "");
  try {
    await updateCustomer(getDb(), merchant.id, id, parseCustomerForm(formData));
  } catch (error) {
    if (error instanceof CrmError) return { errors: error.issues };
    throw error;
  }
  revalidatePath("/dashboard/customers");
  revalidatePath(`/dashboard/customers/${id}`);
  return { errors: [], saved: true };
}
