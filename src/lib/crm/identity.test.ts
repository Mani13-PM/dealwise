import { describe, expect, it } from "vitest";
import { isFictionalEmail, isFictionalPhone, maskPhone, normaliseEmail, normalisePhone } from "./identity";

describe("DW-04 identity helpers", () => {
  it("normalises emails", () => {
    expect(normaliseEmail("  Priya.Shah@Mail.Example ")).toBe("priya.shah@mail.example");
    expect(normaliseEmail("not an email")).toBeNull();
    expect(normaliseEmail("")).toBeNull();
  });

  it("normalises phone numbers to E.164", () => {
    expect(normalisePhone("+1 (201) 555-0143")).toBe("+12015550143");
    expect(normalisePhone("12015550143")).toBe("+12015550143");
    expect(normalisePhone("whatsapp:+447700900321")).toBe("+447700900321");
    expect(normalisePhone("12")).toBeNull();
    expect(normalisePhone("+0123456789")).toBeNull();
    expect(normalisePhone("call me")).toBeNull();
  });

  it("masks a phone number to its last four digits", () => {
    expect(maskPhone("+12015550143")).toBe("+•••••••0143");
    expect(maskPhone(null)).toBe("");
  });

  it("recognises fictional demo contact details", () => {
    expect(isFictionalEmail("priya.shah@mail.example")).toBe(true);
    expect(isFictionalEmail("someone@gmail.com")).toBe(false);
    expect(isFictionalPhone("+12015550143")).toBe(true); // 555-01xx
    expect(isFictionalPhone("+447700900321")).toBe(true); // Ofcom drama range
    expect(isFictionalPhone("+12025551234")).toBe(false);
  });
});
