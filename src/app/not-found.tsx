import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-24 text-center">
      <p className="ltr-nums text-sm font-bold tracking-widest text-brand-500">404</p>
      <h1 className="mt-2 text-2xl font-extrabold tracking-tight">الصفحة غير موجودة</h1>
      <p className="mt-2 text-sm text-muted">
        هذه الصفحة غير متاحة. جرّب البحث عن منتج بدلاً من ذلك.
      </p>
      <Link
        href="/"
        className="mt-6 inline-block rounded-xl bg-brand-700 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-brand-800"
      >
        الذهاب إلى البحث
      </Link>
    </div>
  );
}
