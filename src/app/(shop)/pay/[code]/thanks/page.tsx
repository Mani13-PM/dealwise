import { notFound } from "next/navigation";
import { stripeMode } from "@/lib/stripe";
import { PayStatus } from "../pay-status";

export const metadata = { title: "Order status · Saffron Thread" };

export default async function ThanksPage({ params }: PageProps<"/pay/[code]/thanks">) {
  const { code } = await params;
  if (!/^[A-Z2-7]{12}$/.test(code)) notFound();
  return <PayStatus code={code} mockMode={stripeMode() === "mock"} />;
}
