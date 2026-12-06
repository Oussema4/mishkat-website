"use client";

import { useActionState, useState } from "react";
import { adminInput, FormMessage, keepValuesOnSubmit, SubmitButton } from "@/components/admin/form-bits";
import { formatTNDInput, parseTND } from "@/lib/admin-format";
import { bundleTotal } from "@/lib/pricing";
import { formatTND } from "@/lib/money";
import { cn } from "@/lib/site";
import { GOVERNORATES } from "@/lib/tunisia";
import { createAdminOrder, type FormState } from "@/app/admin/actions";
import type { Bundle } from "@/db/schema";

type Product = { id: number; name: string; price: number; bundles: Bundle[]; stock: number };

/**
 * An order taken by message or phone, typed in by the admin: the customer's details, how many of
 * each product, and if agreed a special price; the delivery fee can change too (free delivery…).
 */
export function NewOrderForm({ products, deliveryFee }: { products: Product[]; deliveryFee: number }) {
  const [state, action, saving] = useActionState<FormState, FormData>(createAdminOrder, {});
  // One key per filled-in form: a double click makes one order, not two.
  const [key] = useState(() => `admin-${crypto.randomUUID()}`);
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries(products.map((p, i) => [p.id, i === 0 ? "1" : "0"])));
  const [price, setPrice] = useState<Record<number, string>>({});
  const [fee, setFee] = useState(formatTNDInput(deliveryFee));

  const lineTotal = (p: Product) => {
    const q = Number(qty[p.id] || 0);
    if (!q) return 0;
    const special = price[p.id]?.trim() ? parseTND(price[p.id]) : null;
    return special ?? bundleTotal(p.price, q, p.bundles);
  };
  const subtotal = products.reduce((n, p) => n + lineTotal(p), 0);
  const grand = subtotal + (parseTND(fee) ?? 0);
  const label = "mb-1 block text-sm text-muted";

  return (
    <form onSubmit={keepValuesOnSubmit(action)} className="space-y-6">
      <input type="hidden" name="key" value={key} />
      <section className="rounded-[var(--radius-lg)] bg-paper p-6 shadow-[var(--shadow-soft)]">
        <h2 className="font-sans text-lg font-bold">الحريف</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className={label}>الاسم واللقب</span>
            <input name="fullName" required minLength={2} maxLength={120} className={adminInput} />
          </label>
          <label className="block">
            <span className={label}>الهاتف</span>
            <input name="phone" required inputMode="tel" dir="ltr" maxLength={20} placeholder="92 123 456" className={cn(adminInput, "text-end tabular")} />
          </label>
          <label className="block">
            <span className={label}>الولاية</span>
            <select name="governorate" defaultValue="" required className={adminInput}>
              <option value="" disabled>
                — اختار —
              </option>
              {GOVERNORATES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={label}>العنوان</span>
            <input name="address" required minLength={2} maxLength={300} className={adminInput} />
          </label>
          <label className="block sm:col-span-2">
            <span className={label}>ملاحظة (اختياري)</span>
            <textarea name="note" rows={2} maxLength={500} placeholder="مثلًا: بعثلنا على إنستغرام، يحب التوصيل بعد العصر…" className={cn(adminInput, "resize-y")} />
          </label>
        </div>
      </section>

      <section className="rounded-[var(--radius-lg)] bg-paper p-6 shadow-[var(--shadow-soft)]">
        <h2 className="font-sans text-lg font-bold">الطلب</h2>
        <div className="mt-4 space-y-4">
          {products.map((p) => (
            <fieldset key={p.id} className="grid gap-3 sm:grid-cols-[1fr_7rem_10rem] sm:items-end">
              <legend className="sr-only">{p.name}</legend>
              <input type="hidden" name="productId" value={p.id} />
              <p className="font-medium">
                {p.name}
                <span className="block text-sm text-muted">
                  {formatTND(p.price)} للوحدة · الستوك {p.stock}
                </span>
              </p>
              <label className="block text-sm">
                <span className={label}>الكمية</span>
                <input
                  name={`qty-${p.id}`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={200}
                  value={qty[p.id] ?? "0"}
                  onChange={(e) => setQty((all) => ({ ...all, [p.id]: e.target.value }))}
                  className={cn(adminInput, "tabular")}
                />
              </label>
              <label className="block text-sm">
                <span className={label}>سوم خاص (اختياري)</span>
                <input
                  name={`price-${p.id}`}
                  inputMode="decimal"
                  placeholder={formatTNDInput(bundleTotal(p.price, Number(qty[p.id] || 0), p.bundles))}
                  value={price[p.id] ?? ""}
                  onChange={(e) => setPrice((all) => ({ ...all, [p.id]: e.target.value }))}
                  className={cn(adminInput, "tabular")}
                />
              </label>
            </fieldset>
          ))}
          <label className="block max-w-[10rem] text-sm">
            <span className={label}>التوصيل (د.ت)</span>
            <input name="deliveryFee" inputMode="decimal" required value={fee} onChange={(e) => setFee(e.target.value)} className={cn(adminInput, "tabular")} />
          </label>
          <p className="text-lg">
            الحريف يخلّص: <b className="tabular">{formatTND(grand)}</b>
          </p>
        </div>
      </section>

      <FormMessage state={state} />
      <SubmitButton pending={saving}>اعمل الطلب</SubmitButton>
    </form>
  );
}
