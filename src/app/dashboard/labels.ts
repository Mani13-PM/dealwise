/** Words the seller sees for stored states (DW-14). */
export const STAGE_LABELS = { new: "New", qualifying: "Qualifying", qualified: "Qualified", quoted: "Quoted", won: "Won", lost: "Lost" } as const;
export const CHANNEL_LABELS = { web: "Web chat", whatsapp: "WhatsApp" } as const;
export const ORDER_STATUS_LABELS = {
  cart: "Bag",
  pending_payment: "Awaiting payment",
  paid: "Paid",
  refunded: "Refunded",
  payment_failed: "Payment failed",
  expired: "Expired",
  cancelled: "Cancelled",
} as const;
export const FLAG_LABELS: Record<string, string> = { oversold: "Oversold", double_payment: "Paid twice" };

export const dateTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
