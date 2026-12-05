import { and, eq, sql } from "drizzle-orm";
import { hashKey, hit } from "@/lib/agent/limits";
import { linkCustomer } from "@/lib/conversations";
import { findCustomerByVerifiedIdentity, normaliseEmail } from "@/lib/crm";
import type { Db } from "@/lib/db/client";
import { buyerAccounts, conversations, customers } from "@/lib/db/schema";
import { DEMO_CUSTOMERS } from "@/lib/demo/customers";
import type { Executor } from "@/lib/pim/service";
import { newVisitorId } from "@/lib/storefront/visitor";
import { dummyHash, hashPassword, verifyPassword } from "./password";
import { verifyBuyerToken } from "./session";

/**
 * Buyer accounts: sign up, sign in, and the session that tells the shop who
 * a website visitor is. A signed-in session is the only way a website chat
 * gets linked to customer history; nothing typed in chat does that.
 */

export type BuyerAccount = typeof buyerAccounts.$inferSelect;

export interface BuyerSession {
  accountId: string;
  customerId: string;
  name: string;
  email: string;
}

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;
export const NAME_MAX = 100;
export const SIGN_IN_LIMIT = { count: 5, windowSeconds: 15 * 60 };

const MESSAGES = {
  invalid_email: "Enter a valid email address.",
  invalid_name: `Enter your name (up to ${NAME_MAX} characters).`,
  weak_password: `Use a password of ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`,
  account_exists: "There's already an account for this email. Sign in instead.",
  bad_credentials: "That email and password don't match an account.",
  too_many_attempts: "Too many sign-in attempts. Please wait 15 minutes and try again.",
} as const;

export type BuyerErrorCode = keyof typeof MESSAGES;

export class BuyerError extends Error {
  constructor(public readonly code: BuyerErrorCode) {
    super(MESSAGES[code]);
    this.name = "BuyerError";
  }
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export async function signUp(db: Db, merchantId: string, input: { name: string; email: string; password: string }): Promise<BuyerAccount> {
  const name = input.name.trim();
  if (!name || name.length > NAME_MAX) throw new BuyerError("invalid_name");
  const email = normaliseEmail(input.email);
  if (!email) throw new BuyerError("invalid_email");
  if (input.password.length < PASSWORD_MIN || input.password.length > PASSWORD_MAX) throw new BuyerError("weak_password");

  const [taken] = await db.select({ id: buyerAccounts.id }).from(buyerAccounts).where(and(eq(buyerAccounts.merchantId, merchantId), eq(buyerAccounts.email, email)));
  if (taken) throw new BuyerError("account_exists");
  const passwordHash = await hashPassword(input.password);

  try {
    return await db.transaction(async (tx) => {
      // G2: an email that already belongs to a customer gets a fresh, empty
      // record with no email on it, so signing up never reveals that history.
      const existing = await findCustomerByVerifiedIdentity(tx, merchantId, { email });
      const [customer] = await tx
        .insert(customers)
        .values({ merchantId, name, email: existing ? null : email, type: "new" })
        .returning({ id: customers.id });
      const [account] = await tx.insert(buyerAccounts).values({ merchantId, email, passwordHash, name, customerId: customer.id }).returning();
      return account;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new BuyerError("account_exists");
    throw error;
  }
}

/** Checks a sign-in. Unknown emails and wrong passwords take the same time and get the same error. */
export async function signIn(db: Db, merchantId: string, input: { email: string; password: string }, ip: string): Promise<BuyerAccount> {
  const email = normaliseEmail(input.email) ?? input.email.trim().toLowerCase();
  if (!(await hit(db, `signin:${hashKey(ip)}:${hashKey(email)}`, SIGN_IN_LIMIT))) throw new BuyerError("too_many_attempts");

  const [account] = await db.select().from(buyerAccounts).where(and(eq(buyerAccounts.merchantId, merchantId), eq(buyerAccounts.email, email)));
  const ok = await verifyPassword(input.password.slice(0, PASSWORD_MAX), account?.passwordHash ?? (await dummyHash()));
  if (!account || !ok) throw new BuyerError("bad_credentials");

  await db.update(buyerAccounts).set({ lastSignInAt: new Date() }).where(eq(buyerAccounts.id, account.id));
  return account;
}

/** The signed-in buyer for a cookie value, or null for a guest (missing, tampered, expired or revoked cookie). */
export async function readBuyerSession(db: Executor, merchantId: string, token: string | undefined | null, secret: string): Promise<BuyerSession | null> {
  const payload = verifyBuyerToken(token, secret);
  if (!payload) return null;
  const [account] = await db.select().from(buyerAccounts).where(and(eq(buyerAccounts.merchantId, merchantId), eq(buyerAccounts.id, payload.accountId)));
  if (!account || account.sessionVersion !== payload.version) return null;
  return { accountId: account.id, customerId: account.customerId, name: account.name, email: account.email };
}

/**
 * Called when a buyer signs in on a browser. A guest chat on this browser is
 * linked to the buyer's own customer record. If the chat already belongs to
 * someone else, returns a new visitor id so the buyer starts a new chat.
 */
export async function attachBuyerToVisitor(db: Executor, merchantId: string, visitorId: string | null, customerId: string): Promise<string | null> {
  if (!visitorId) return null;
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.merchantId, merchantId), eq(conversations.channel, "web"), eq(conversations.externalId, visitorId)));
  if (!conversation) return null;
  if (!conversation.customerId) {
    await linkCustomer(db, merchantId, conversation.id, customerId);
    return null;
  }
  return conversation.customerId === customerId ? null : newVisitorId();
}

/**
 * Gives each fictional demo customer with an email a sign-in, using
 * DEMO_BUYER_PASSWORD. Without a password, demo sign-in stays off. Returns
 * the number of accounts seeded.
 */
export async function seedDemoBuyers(db: Db, merchantId: string, password: string | undefined): Promise<number> {
  if (!password) return 0;
  if (password.length < PASSWORD_MIN) throw new Error(`DEMO_BUYER_PASSWORD must be at least ${PASSWORD_MIN} characters`);
  let seeded = 0;
  for (const demo of DEMO_CUSTOMERS) {
    const customer = await findCustomerByVerifiedIdentity(db, merchantId, { email: demo.email });
    if (!customer?.fictional) continue;
    const passwordHash = await hashPassword(password);
    await db
      .insert(buyerAccounts)
      .values({ merchantId, email: customer.email!, passwordHash, name: customer.name, customerId: customer.id, fictional: true })
      .onConflictDoUpdate({
        target: [buyerAccounts.merchantId, buyerAccounts.email],
        set: { passwordHash, name: customer.name, customerId: customer.id, fictional: true, updatedAt: new Date(), sessionVersion: sql`${buyerAccounts.sessionVersion}` },
      });
    seeded++;
  }
  return seeded;
}
