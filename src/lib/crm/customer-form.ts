import type { CustomerUpdate } from "./service";

/** Converts the customer editor's FormData into an update. Validation happens in `updateCustomer`. */
export function parseCustomerForm(form: Pick<FormData, "get">): CustomerUpdate {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const list = (name: string) =>
    text(name)
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
  return {
    type: text("type") as CustomerUpdate["type"],
    notes: text("notes"),
    preferences: { sizes: list("sizes"), colours: list("colours"), styles: list("styles"), occasions: list("occasions") },
  };
}
