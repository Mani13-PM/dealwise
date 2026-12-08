import { settingsView, type SecretKind, type SecretStatus } from "@/lib/settings";
import { getDb, getDemoMerchant } from "@/server/db";
import { KeyRow, TestButton } from "./key-forms";

export const metadata = { title: "Settings · Dealwise AI Assistant" };

const HINTS: Record<SecretKind, string> = {
  stripe_secret_key: "Starts with sk_test_. Used for buyer Checkout and quote payment links. Live keys are refused.",
  stripe_webhook_secret: "Starts with whsec_. Checks that payment events really come from Stripe.",
  whatsapp_access_token: "A System User token from Meta (tokens from the dashboard expire within a day).",
  whatsapp_app_secret: "From your Meta app's basic settings. Checks that messages really come from Meta.",
  whatsapp_phone_number_id: "The ID of your WhatsApp business number, not the number itself.",
  whatsapp_verify_token: "Any phrase you choose; enter the same one in Meta's webhook settings.",
};

function Rows({ secrets, prefix }: { secrets: SecretStatus[]; prefix: string }) {
  return secrets.filter((s) => s.kind.startsWith(prefix)).map((s) => <KeyRow key={s.kind} status={s} hint={HINTS[s.kind]} />);
}

export default async function SettingsPage() {
  const merchant = await getDemoMerchant();
  const view = await settingsView(getDb(), merchant.id);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Paste your own Stripe and WhatsApp keys. They are encrypted before they are stored, only the last four characters are ever shown, and a key saved here
          is used instead of the server&apos;s. Remove it to go back to the server&apos;s key.
        </p>
      </div>
      {view.encryption === "missing" ? (
        <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
          Keys can&apos;t be saved yet: the server has no SETTINGS_ENCRYPTION_KEY. The server&apos;s own keys still work.
        </p>
      ) : null}
      <section aria-label="Stripe keys" className="flex flex-col gap-3">
        <h2 className="font-semibold">Stripe</h2>
        <p className="text-sm text-muted-foreground">
          {view.stripeMode === "mock" ? "Stripe is in mock mode (STRIPE_MODE=mock): payments are simulated and these keys aren't used until test mode." : "Stripe test mode: payments use these keys."}
        </p>
        <Rows secrets={view.secrets} prefix="stripe_" />
        <TestButton target="stripe" label="Test Stripe connection" />
      </section>
      <section aria-label="WhatsApp keys" className="flex flex-col gap-3">
        <h2 className="font-semibold">WhatsApp</h2>
        <p className="text-sm text-muted-foreground">
          {view.whatsappMode === "mock" ? "WhatsApp is in mock mode (WHATSAPP_MODE=mock): replies go to a test outbox; the app secret and verify token still check webhooks." : "WhatsApp Cloud API mode: replies are sent with these keys."}
        </p>
        <Rows secrets={view.secrets} prefix="whatsapp_" />
        <TestButton target="whatsapp" label="Test WhatsApp connection" />
      </section>
    </div>
  );
}
