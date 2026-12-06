import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Billing page's server actions (DW-12) with the session, database,
 * Stripe gateway and billing service replaced by fakes. The billing rules are
 * tested against PGlite in billing.integration.test.ts; these prove the glue:
 * the session is checked first, a billing refusal becomes a message, a Stripe
 * failure is reported (never turned into mock behaviour), and a started plan
 * redirects to Stripe Checkout.
 */

const m = vi.hoisted(() => {
  const log: string[] = [];
  return {
    log,
    requireSession: vi.fn(async () => {
      log.push("session");
    }),
    getDemoMerchant: vi.fn(async () => ({ id: "merchant-1" })),
    db: { fake: "db" },
    gateway: { fake: "billing-gateway" },
    revalidatePath: vi.fn(),
    redirect: vi.fn((url: string) => {
      throw new Error(`REDIRECT ${url}`);
    }),
    origin: "https://dash.example" as string | null,
    startPlan: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ url: "https://checkout.stripe.com/c/pay/cs_test_1" })),
    advanceDemoClock: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ status: "advanced", frozenTime: 1 })),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: m.redirect }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(m.origin ? { origin: m.origin } : {}) }));
vi.mock("@/server/session", () => ({ requireSession: m.requireSession }));
vi.mock("@/server/db", () => ({ getDb: () => m.db, getDemoMerchant: m.getDemoMerchant }));
vi.mock("@/lib/stripe", () => ({ billingGateway: () => m.gateway, billingInterval: () => "day" }));
vi.mock("@/lib/stripe/billing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stripe/billing")>()),
  startPlan: m.startPlan,
  advanceDemoClock: m.advanceDemoClock,
}));

const { BillingError } = await import("@/lib/stripe/billing");
const { advanceClockAction, startPlanAction } = await import("./actions");

beforeEach(() => {
  vi.resetAllMocks();
  m.log.length = 0;
  m.origin = "https://dash.example";
  m.requireSession.mockImplementation(async () => {
    m.log.push("session");
  });
  m.getDemoMerchant.mockImplementation(async () => ({ id: "merchant-1" }));
  m.redirect.mockImplementation((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  });
  m.startPlan.mockImplementation(async () => ({ url: "https://checkout.stripe.com/c/pay/cs_test_1" }));
  m.advanceDemoClock.mockImplementation(async () => ({ status: "advanced", frozenTime: 1 }));
  vi.unstubAllEnvs();
});

describe("startPlanAction", () => {
  it("checks the session, starts the plan for the demo shop and redirects to Stripe Checkout", async () => {
    vi.stubEnv("APP_BASE_URL", " https://shop.example ");
    await expect(startPlanAction()).rejects.toThrow("REDIRECT https://checkout.stripe.com/c/pay/cs_test_1");
    expect(m.log[0]).toBe("session");
    expect(m.startPlan).toHaveBeenCalledWith(m.db, "merchant-1", m.gateway, { appBaseUrl: "https://shop.example", interval: "day" });
  });

  it("uses the request origin without APP_BASE_URL, then localhost", async () => {
    vi.stubEnv("APP_BASE_URL", "");
    await expect(startPlanAction()).rejects.toThrow(/REDIRECT/);
    expect(m.startPlan.mock.calls[0][3]).toMatchObject({ appBaseUrl: "https://dash.example" });
    m.origin = null;
    await expect(startPlanAction()).rejects.toThrow(/REDIRECT/);
    expect(m.startPlan.mock.calls[1][3]).toMatchObject({ appBaseUrl: "http://localhost:3000" });
  });

  it("shows a billing refusal and reports a Stripe failure without redirecting", async () => {
    m.startPlan.mockRejectedValueOnce(new BillingError("already_on_plan", "This shop already has a Dealwise plan."));
    expect(await startPlanAction()).toEqual({ errors: ["This shop already has a Dealwise plan."] });
    m.startPlan.mockRejectedValueOnce(new Error("api_connection_error"));
    expect(await startPlanAction()).toEqual({ errors: [expect.stringMatching(/Stripe didn't accept/)] });
    expect(m.redirect).not.toHaveBeenCalled();
  });

  it("does nothing without a seller session", async () => {
    m.requireSession.mockRejectedValueOnce(new Error("REDIRECT /login"));
    await expect(startPlanAction()).rejects.toThrow("REDIRECT /login");
    expect(m.startPlan).not.toHaveBeenCalled();
  });
});

describe("advanceClockAction", () => {
  it("advances the clock and refreshes the page", async () => {
    expect(await advanceClockAction()).toEqual({ errors: [], message: expect.stringMatching(/Moved the clock/) });
    expect(m.log[0]).toBe("session");
    expect(m.advanceDemoClock).toHaveBeenCalledWith(m.db, "merchant-1", m.gateway);
    expect(m.revalidatePath).toHaveBeenCalledWith("/dashboard/billing");
  });

  it("says when the clock is still moving, and reports refusals and Stripe failures", async () => {
    m.advanceDemoClock.mockResolvedValueOnce({ status: "advancing" });
    expect(await advanceClockAction()).toEqual({ errors: [], message: expect.stringMatching(/still moving/) });
    m.advanceDemoClock.mockRejectedValueOnce(new BillingError("no_clock", "This plan has no demo clock."));
    expect(await advanceClockAction()).toEqual({ errors: ["This plan has no demo clock."] });
    m.advanceDemoClock.mockRejectedValueOnce(new Error("boom"));
    expect(await advanceClockAction()).toEqual({ errors: [expect.stringMatching(/Stripe didn't accept/)] });
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it("does nothing without a seller session", async () => {
    m.requireSession.mockRejectedValueOnce(new Error("REDIRECT /login"));
    await expect(advanceClockAction()).rejects.toThrow("REDIRECT /login");
    expect(m.advanceDemoClock).not.toHaveBeenCalled();
  });
});
