import type { Metadata } from "next";
import Link from "next/link";

import { STORE_LIST } from "@/lib/stores";

export const metadata: Metadata = {
  title: "كيف يعمل الموقع",
  description: "مصدر الأسعار، وكيف تُحدَّد علامة السعر الأرخص، وإفصاح التسويق بالعمولة.",
};

export default function AboutPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10">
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

        <section className="rounded-2xl border surface p-5">
          <h2 className="text-base font-bold">من أين تأتي الأسعار؟</h2>
          <p className="mt-2 text-muted">
            من صفحات المتاجر نفسها. يظهر السعر عندما يعيده المتجر فعلياً، وإن لم يُجلب بعد تبقى
            الخانة فارغة — لا نعرض أسعاراً تقديرية.
          </p>
          <p className="mt-2 text-muted">
            السعر النهائي هو المعروض في صفحة المنتج لدى المتجر، وزر الشراء ينقلك إليها مباشرة.
          </p>
        </section>

        <section className="rounded-2xl border surface p-5">
          <h2 className="text-base font-bold">كيف نحدد «السعر الأرخص»؟</h2>
          <p className="mt-2 text-muted">
            العلامة تذهب إلى أرخص عرض متوفر بالمواصفات المطلوبة تماماً. العروض بسعة مختلفة أو
            بحالة مجددة تبقى ظاهرة، لكنها لا تدخل المقارنة ولا تحصل على العلامة — وكذلك ما نفدت
            كميته.
          </p>
        </section>

        <section className="rounded-2xl border surface p-5">
          <h2 className="text-base font-bold">لماذا لا تختلط النتائج؟</h2>
          <p className="mt-2 text-muted">
            عند البحث عن «ايفون 16» تظهر الهواتف فقط — لا جرابات ولا شواحن ولا واقيات شاشة.
            الإكسسوارات مفصولة تماماً عن الأجهزة، ولا تظهر إلا إذا طلبتها صراحة (مثل «جراب
            ايفون» أو «شاحن»).
          </p>
        </section>

        <section className="rounded-2xl border surface p-5">
          <h2 className="text-base font-bold">إفصاح التسويق بالعمولة</h2>
          <p className="mt-2 text-muted">
            الروابط الخارجية روابط تسويق بالعمولة. عند الشراء عبرها قد نحصل على عمولة من المتجر
            دون أي تكلفة إضافية عليك، وهذا لا يؤثر على ترتيب العروض: الترتيب يعتمد على السعر
            الإجمالي فقط.
          </p>
        </section>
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
