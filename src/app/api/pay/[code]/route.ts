import { and, eq } from "drizzle-orm";
import { getDb, getDemoMerchant } from "@/server/db";
import { orders } from "@/lib/db/schema";

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[A-Z2-7]{12}$/.test(code)) return Response.json({ status: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const merchant = await getDemoMerchant();
  const db = getDb();
  const [order] = await db.select().from(orders).where(and(eq(orders.merchantId, merchant.id), eq(orders.payCode, code)));
  if (!order) return Response.json({ status: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const status: "paid" | "expired" | "pending_payment" | "unavailable" = order.status === "paid"
    ? "paid"
    : order.status === "expired" || order.status === "cancelled" || (order.payExpiresAt && order.payExpiresAt <= new Date())
      ? "expired"
      : order.status === "pending_payment"
        ? "pending_payment"
        : "unavailable";
  if (status === "expired" && order.status !== "expired") {
    await db.update(orders).set({ status: "expired", updatedAt: new Date() }).where(and(eq(orders.merchantId, merchant.id), eq(orders.id, order.id), eq(orders.status, "pending_payment")));
  }
  return Response.json({ status }, { headers: { "Cache-Control": "no-store" } });
}
