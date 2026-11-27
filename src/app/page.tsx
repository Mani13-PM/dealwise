import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-4 px-6 py-24">
      <h1 className="text-3xl font-semibold tracking-tight">ExportQuote</h1>
      <p className="text-lg text-muted-foreground">From overseas enquiry to paid sample order, for small manufacturers selling abroad.</p>
      <div>
        <Link href="/dashboard" className={buttonVariants({ size: "lg" })}>
          Open the exporter dashboard
        </Link>
      </div>
    </main>
  );
}
