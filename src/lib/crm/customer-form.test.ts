import { describe, expect, it } from "vitest";
import { parseCustomerForm } from "./customer-form";

const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(entries)) data.set(k, v);
  return data;
};

describe("DW-04 customer form", () => {
  it("turns comma lists into preferences and keeps notes", () => {
    expect(parseCustomerForm(form({ type: "repeat", notes: " Likes pastels ", sizes: "M, L,", colours: "Pink, Blush", styles: "", occasions: "Sangeet" }))).toEqual({
      type: "repeat",
      notes: "Likes pastels",
      preferences: { sizes: ["M", "L"], colours: ["Pink", "Blush"], styles: [], occasions: ["Sangeet"] },
    });
  });

  it("falls back to an invalid type so validation can report it", () => {
    expect(parseCustomerForm(form({ type: "vip" })).type).toBe("vip");
  });
});
