import type { Metadata } from "next";
import Link from "next/link";

import { JsonLd } from "@/components/JsonLd";
import { SITE_URL } from "@/lib/seo";
import { STORE_LIST } from "@/lib/stores";

export const metadata: Metadata = {
  title: "كيف يعمل الموقع",
  description:
    "من أين تأتي الأسعار، وكيف تُحدَّد علامة أرخص سعر عند مقارنة الأسعار بين المتاجر، وإفصاح التسويق بالعمولة.",
  alternates: { canonical: "/about" },
};

/**
 * The four questions this page already answered, now in one array.
 *
 * They were four hand-written `<section>` blocks, and the `FAQPage` markup
 * below would have been a fifth copy of the same prose. Structured data that
 * does not match the page it is on is a policy violation *and* the exact
 * two-copies-of-one-rule defect this codebase keeps recording — the split
 * price grids, `isComparableOffer` — so the page and the markup read from the
 * same source and cannot drift.
 *
 * The store list above stays hand-written: it is a grid of chips, not a
 * question, and forcing it into this shape to save a `<section>` would be the
 * abstraction earning nothing.
 */
const FAQ: Array<{ q: string; a: string[] }> = [
  {
    q: "من أين تأتي الأسعار؟",
    a: [
      "من صفحات المتاجر نفسها. يظهر السعر عندما يعيده المتجر فعلياً، وإن لم يُجلب بعد تبقى الخانة فارغة — لا نعرض أسعاراً تقديرية.",
      "السعر النهائي هو المعروض في صفحة المنتج لدى المتجر، وزر الشراء ينقلك إليها مباشرة.",
    ],
  },
  {
    q: "كيف نحدد «السعر الأرخص»؟",
    a: [
      "العلامة تذهب إلى أرخص عرض متوفر بالمواصفات المطلوبة تماماً. العروض بسعة مختلفة أو بحالة مجددة تبقى ظاهرة، لكنها لا تدخل المقارنة ولا تحصل على العلامة — وكذلك ما نفدت كميته.",
    ],
  },
  {
    q: "لماذا لا تختلط النتائج؟",
    a: [
      "عند البحث عن «ايفون 16» تظهر الهواتف فقط — لا جرابات ولا شواحن ولا واقيات شاشة. الإكسسوارات مفصولة تماماً عن الأجهزة، ولا تظهر إلا إذا طلبتها صراحة (مثل «جراب ايفون» أو «شاحن»).",
    ],
  },
  {
    q: "إفصاح التسويق بالعمولة",
    a: [
      "الروابط الخارجية روابط تسويق بالعمولة. عند الشراء عبرها قد نحصل على عمولة من المتجر دون أي تكلفة إضافية عليك، وهذا لا يؤثر على ترتيب العروض: الترتيب يعتمد على السعر الإجمالي فقط.",
    ],
  },
];

const faqLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "@id": `${SITE_URL}/about#faq`,
  mainEntity: FAQ.map(({ q, a }) => ({
    "@type": "Question",
    name: q,
    acceptedAnswer: { "@type": "Answer", text: a.join(" ") },
  })),
};

export default function AboutPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10">
      <JsonLd data={faqLd} />
      <h1 className="text-2xl font-extrabold">كيف يعمل الموقع</h1>

      <div className="mt-8 space-y-6 text-sm leading-relaxed">
        <section className="rounded-2xl border surface p-5">
          <h2 className="text-base font-bold">المتاجر التي نقارن بينها</h2>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {STORE_LIST.map((store) => (
              <li
                key={store.id}
                className="flex items-center gap-2.5 rounded-xl bg-[var(--surface-muted)] p-3"
              >
                <span
                  aria-hidden
                  className="grid h-7 w-7 place-items-center rounded-lg text-[10px] font-bold uppercase"
                  style={{ backgroundColor: store.color, color: store.onColor }}
                >
                  {store.initials}
                </span>
                <span className="font-bold">{store.nameAr}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-muted">
            كل منتج يعرض المتاجر الأربعة دائماً. إذا كان المتجر لا يبيع المنتج تظهر كلمة «غير
            متوفر» بدلاً من إخفاء المتجر، حتى تعرف أن الفراغ حقيقي وليس نقصاً في البيانات.
          </p>
        </section>

        {FAQ.map(({ q, a }) => (
          <section key={q} className="rounded-2xl border surface p-5">
            <h2 className="text-base font-bold">{q}</h2>
            {a.map((paragraph) => (
              <p key={paragraph} className="mt-2 text-muted">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
      </div>

      <Link
        href="/"
        className="mt-8 inline-block rounded-xl bg-brand-700 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-brand-800"
      >
        ابدأ البحث
      </Link>
    </div>
  );
}
