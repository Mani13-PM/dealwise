import Link from "next/link";

export default function ShopNotFound() {
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <h1 className="m-0 font-[family-name:var(--font-display)] text-4xl font-normal">We couldn&apos;t find that</h1>
      <p className="m-0 text-[#4A433D]">This piece or page isn&apos;t in our shop. It may have sold out or never existed.</p>
      <Link href="/" className="font-semibold text-[#7A1F2B]">
        Back to the shop
      </Link>
    </div>
  );
}
