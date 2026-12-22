import { asc, eq } from "drizzle-orm";
import { ArrowRight } from "lucide-react";
import Link from "@/components/ui/smart-link";
import { db } from "@/db";
import { products } from "@/db/schema";
import { requireAdmin } from "@/server/auth";
import { getSettings } from "@/server/settings";
import { NewOrderForm } from "./new-order-form";

export const metadata = { title: "طلب جديد" };

/** An order the shop takes itself (a message on Instagram or WhatsApp, a phone call). */
export default async function NewOrderPage() {
  await requireAdmin();
  const [catalog, settings] = await Promise.all([
    db
      .select({ id: products.id, name: products.name, price: products.price, bundles: products.bundles, stock: products.stock })
      .from(products)
      .where(eq(products.status, "active"))
      .orderBy(asc(products.sortOrder), asc(products.id)),
    getSettings(),
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/admin" className="inline-flex min-h-10 items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowRight aria-hidden className="size-4" />
        الطلبات
      </Link>
      <header>
        <h1 className="text-3xl">طلب جديد</h1>
        <p className="mt-1 text-muted">حريف بعثلك ميساج ولا كلّمك: اكتب الطلب متاعو هوني ويدخل مع الطلبات الكل.</p>
      </header>
      <NewOrderForm products={catalog} deliveryFee={settings.deliveryFee} />
    </div>
  );
}
