import { and, asc, desc, eq, gt, ne } from "drizzle-orm";
import { ArrowRight, Phone, Printer, Repeat2 } from "lucide-react";
import Link from "@/components/ui/smart-link";
import { notFound } from "next/navigation";
import { WhatsAppIcon } from "@/components/brand/social-icons";
import { StatusBadge } from "@/components/admin/status-badge";
import { OrderTotals } from "@/components/store/order-summary";
import { db } from "@/db";
import { blockedCustomers, drivers, orderItems, orders, orderStatusHistory } from "@/db/schema";
import { ar } from "@/i18n/ar";
import { formatDateTime } from "@/lib/dates";
import { postponeBounds, postponedLabel } from "@/lib/postpone";
import { formatTND } from "@/lib/money";
import { whatsappLink } from "@/lib/tunisia";
import { maystroStatusLabel } from "@/lib/maystro";
import { getCommunes, maystroEnabled, syncOrderFromMaystro } from "@/server/maystro";
import { CustomerDetails } from "./customer-form";
import { DeliveryPanel } from "./delivery-panel";
import { StatusForm } from "./status-form";
import { BlockForm } from "./block-form";
import { ItemsForm } from "./items-form";
import { requireAdmin } from "@/server/auth";

export default async function OrderDetailPage({ params }: PageProps<"/admin/orders/[id]">) {
  // Every admin page re-checks the session against the database: the layout does not re-run on
  // client-side navigation, so a disabled or signed-out admin must be stopped here too.
  await requireAdmin();
  const { id } = await params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId)) notFound();
  const load = async () => (await db.select().from(orders).where(eq(orders.id, orderId)).limit(1))[0];
  let order = await load();
  if (!order) notFound();
  // A parcel still on its way: re-read it from Maystro first when its status is over 2 minutes
  // old, so the page (and the order status that follows Maystro) is current. Waits 4 s at most.
  const stale = !order.maystroSyncedAt || Date.now() - order.maystroSyncedAt.getTime() > 2 * 60_000;
  if (maystroEnabled() && order.maystroState === "sent" && order.status !== "delivered" && order.status !== "cancelled" && stale) {
    await Promise.race([syncOrderFromMaystro(order.id), new Promise((resolve) => setTimeout(resolve, 4000))]);
    order = (await load()) ?? order;
  }
  const [items, history, allDrivers, samePhone, sameDevice, blocks] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, orderId)),
    db.select().from(orderStatusHistory).where(eq(orderStatusHistory.orderId, orderId)).orderBy(asc(orderStatusHistory.createdAt), asc(orderStatusHistory.id)),
    db.select({ id: drivers.id, name: drivers.name, active: drivers.active }).from(drivers).orderBy(asc(drivers.id)),
    // The customer's other orders (same phone): ordered twice by mistake, or a returning customer.
    db
      .select({ id: orders.id, reference: orders.reference, status: orders.status, total: orders.total, createdAt: orders.createdAt })
      .from(orders)
      .where(and(eq(orders.phone, order.phone), ne(orders.id, order.id)))
      .orderBy(desc(orders.createdAt))
      .limit(10),
    // Other orders from the same connection under other numbers (store orders only): many names
    // and numbers from one place in a short time is how fake orders look.
    order.ipHash
      ? db
          .select({ id: orders.id, reference: orders.reference, status: orders.status, firstName: orders.firstName, lastName: orders.lastName, createdAt: orders.createdAt })
          .from(orders)
          .where(and(eq(orders.ipHash, order.ipHash), ne(orders.id, order.id), ne(orders.phone, order.phone)))
          .orderBy(desc(orders.createdAt))
          .limit(20)
      : Promise.resolve([]),
    // Is the connection this order came from blocked (and until when)?
    order.ipHash
      ? db
          .select({ expiresAt: blockedCustomers.expiresAt })
          .from(blockedCustomers)
          .where(and(eq(blockedCustomers.kind, "ip"), eq(blockedCustomers.value, order.ipHash), gt(blockedCustomers.expiresAt, new Date())))
          .limit(1)
      : Promise.resolve([]),
  ]);

  // The customer's details can be corrected until the order is confirmed (and never once at Maystro).
  const editable = (order.status === "new" || order.status === "postponed") && order.maystroState !== "sent";
  const communes = editable ? await getCommunes() : null;

  // A new order (not confirmed yet, the customer didn't answer): the sale message. Its prices are written out: update them when the sale ends.
  const waText =
    order.status === "new"
      ? [
          `السلام عليكم${order.firstName ? ` ${order.firstName}` : ""} 👋`,
          "معاك مشكاة. عملت طلب على لعبة سبيلي وحاولنا نكلموك باش نأكدوه، أما ما لحقناكش.",
          "مازلت تحب تاخذها؟",
          "",
          "وزيد خبر باهي: توّا سبيلي في تخفيض، وطلبك يتحسب بالسوم الجديد 🎉",
          "• لعبة وحدة: 48 د.ت عوض 59",
          "• زوز ألعاب: 90 د.ت عوض 118",
          "• 3 ألعاب: 120 د.ت عوض 177",
          "",
          "التوصيل 8 د.ت لكل الولايات، وتخلّص كي توصلك.",
          "جاوبنا بـ «نعم» وقلّنا وقتاش يناسبك نكلموك، ونبعثوهالك في أقرب وقت.",
        ].join("\n")
      : `السلام عليكم ${order.firstName}، معك مشكاة بخصوص طلبك رقم ${order.reference} (${formatTND(order.total)}).`;

  return (
    <div className="space-y-6">
      <Link href="/admin" className="inline-flex min-h-10 items-center gap-1 text-sm font-medium text-muted hover:text-ink">
        <ArrowRight aria-hidden className="size-4" />
        كل الطلبات
      </Link>

      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 dir="ltr" className="text-end font-sans text-3xl font-bold tabular">
            {order.reference}
          </h1>
          <p className="mt-1 text-muted">{formatDateTime(order.createdAt)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {order.status === "postponed" && order.postponedUntil ? (
            <span className="inline-flex items-center rounded-full bg-[#fdd0a8] px-2.5 py-0.5 text-sm font-medium text-[#6b3000]">{postponedLabel(order.postponedUntil)}</span>
          ) : null}
          {order.onWayAt && order.status !== "delivered" && order.status !== "cancelled" ? (
            <span className="inline-flex items-center rounded-full bg-[#bfd3f5] px-2.5 py-0.5 text-sm font-medium text-[#173777]">
              الموزّع في الطريق ({formatDateTime(order.onWayAt)})
            </span>
          ) : null}
          {order.noAnswerCount > 0 && order.noAnswerAt ? (
            <span className="inline-flex items-center rounded-full bg-[#fdeb9c] px-2.5 py-0.5 text-sm font-medium text-[#5c4700]" title={formatDateTime(order.noAnswerAt)}>
              الموزّع: ما يهزش ×{order.noAnswerCount} (آخر مرّة {formatDateTime(order.noAnswerAt)})
            </span>
          ) : null}
          <StatusBadge status={order.status} />
          <a
            href={`/admin/print/${order.id}`}
            target="_blank"
            rel="noopener"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-[var(--radius-md)] border border-ink px-3 text-sm font-medium hover:bg-ink hover:text-paper"
          >
            <Printer aria-hidden className="size-4" />
            طباعة
          </a>
        </div>
      </header>

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <section aria-labelledby="customer-title" className="rounded-[var(--radius-lg)] bg-paper p-6 shadow-[var(--shadow-soft)]">
            <h2 id="customer-title" className="font-sans text-lg font-bold">
              الزبون والتوصيل
            </h2>
            {samePhone.length > 0 ? (
              <div role="note" className="mt-4 rounded-[var(--radius-md)] border border-[#f7b1b1] bg-[#fdeaea] p-4">
                <p className="flex items-center gap-2 font-semibold text-[#7a1616]">
                  <Repeat2 aria-hidden className="size-5" />
                  حريف مكرّر: نفس الرقم في {samePhone.length === 1 ? "طلب آخر" : `${samePhone.length} طلبات أخرى`}
                </p>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {samePhone.map((o) => (
                    <li key={o.id} className="flex flex-wrap items-center gap-2">
                      <Link href={`/admin/orders/${o.id}`} dir="ltr" className="font-semibold tabular underline underline-offset-4">
                        {o.reference}
                      </Link>
                      <span className="text-muted">{formatDateTime(o.createdAt)}</span>
                      <span className="tabular">{formatTND(o.total)}</span>
                      <StatusBadge status={o.status} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <CustomerDetails
              orderId={order.id}
              customer={{
                firstName: order.firstName,
                lastName: order.lastName,
                phone: order.phone,
                governorate: order.governorate,
                city: order.city,
                communeId: order.communeId,
                address: order.address,
                note: order.note,
              }}
              editable={editable}
              communes={communes}
            />
            <div className="mt-5 flex flex-wrap gap-2">
              <a
                href={`tel:+216${order.phone}`}
                className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] border border-ink px-4 font-medium hover:bg-ink hover:text-paper"
              >
                <Phone aria-hidden className="size-4" />
                اتصال
              </a>
              <a
                href={whatsappLink(order.phone, waText)}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] bg-[#1f8f4e] px-4 font-medium text-paper hover:bg-[#187540]"
              >
                <WhatsAppIcon className="size-4" />
                واتساب
              </a>
            </div>
            {sameDevice.length > 0 ? (
              <div role="note" className="mt-4 rounded-[var(--radius-md)] border border-[#f7b1b1] bg-[#fdeaea] p-4">
                <p className="font-semibold text-[#7a1616]">
                  نفس الجهاز بعث {sameDevice.length === 1 ? "طلب آخر" : `${sameDevice.length} طلبات أخرى`} بأسماء وأرقام أخرى
                </p>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {sameDevice.map((o) => (
                    <li key={o.id} className="flex flex-wrap items-center gap-2">
                      <Link href={`/admin/orders/${o.id}`} dir="ltr" className="font-semibold tabular underline underline-offset-4">
                        {o.reference}
                      </Link>
                      <span>{`${o.firstName} ${o.lastName}`.trim()}</span>
                      <span className="text-muted">{formatDateTime(o.createdAt)}</span>
                      <StatusBadge status={o.status} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {blocks[0]?.expiresAt ? (
              <p className="mt-4 rounded-[var(--radius-md)] bg-[#fdeaea] px-4 py-2.5 text-sm font-semibold text-[#7a1616]">
                الجهاز الي جا منو هذا الطلب محظور حتى {formatDateTime(blocks[0].expiresAt)}: ما ينجمش يطلب من السيت.
              </p>
            ) : null}
            {order.ipHash ? <BlockForm orderId={order.id} blocked={blocks.length > 0} /> : null}
          </section>

          <section aria-labelledby="items-title" className="rounded-[var(--radius-lg)] bg-paper p-6 shadow-[var(--shadow-soft)]">
            <h2 id="items-title" className="font-sans text-lg font-bold">
              المنتجات
            </h2>
            <table className="mt-4 w-full">
              <thead className="text-sm text-muted">
                <tr className="border-b border-line">
                  <th scope="col" className="pb-2 text-start font-medium">المنتج</th>
                  <th scope="col" className="pb-2 text-start font-medium">الكمية</th>
                  <th scope="col" className="pb-2 text-start font-medium">سعر القطعة</th>
                  <th scope="col" className="pb-2 text-end font-medium">المجموع</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {items.map((i) => (
                  <tr key={i.id} className="border-b border-line">
                    <td className="py-3 font-medium">{i.productName}</td>
                    <td className="py-3">{i.quantity}</td>
                    <td className="py-3">{formatTND(i.unitPrice)}</td>
                    <td className="py-3 text-end">
                      {formatTND(i.lineTotal)}
                      {i.lineTotal < i.unitPrice * i.quantity ? <span className="block text-xs text-muted">بعرض الكمية</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 sm:ms-auto sm:max-w-xs">
              <OrderTotals subtotal={order.subtotal} deliveryFee={order.deliveryFee} total={order.total} />
            </div>
            <ItemsForm
              key={`${order.updatedAt.getTime()}`}
              orderId={order.id}
              items={items.map((i) => ({ id: i.id, productName: i.productName, quantity: i.quantity, lineTotal: i.lineTotal }))}
              deliveryFee={order.deliveryFee}
              sentToMaystro={order.maystroState === "sent"}
            />
            <p className="mt-4 text-sm text-muted">طريقة الدفع: {ar.checkout.paymentCod}</p>
          </section>
        </div>

        <div className="space-y-6">
          <section aria-labelledby="status-title" className="rounded-[var(--radius-lg)] bg-paper p-6 shadow-[var(--shadow-soft)]">
            <h2 id="status-title" className="font-sans text-lg font-bold">
              حالة الطلب
            </h2>
            <StatusForm orderId={order.id} current={order.status} postponedUntil={order.postponedUntil} dayBounds={postponeBounds()} />
            {/* Confirmed and about to leave: the delivery note for the parcel (10 × 15 cm thermal printer). */}
            {order.status === "confirmed" || order.status === "preparing" ? (
              <a
                href={`/admin/print/${order.id}`}
                target="_blank"
                rel="noopener"
                className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[var(--radius-md)] bg-ink px-5 font-bold text-paper hover:bg-ink/85"
              >
                <Printer aria-hidden className="size-5" />
                طباعة بون ليفريزون
              </a>
            ) : null}
          </section>

          <section aria-labelledby="delivery-title" className="rounded-[var(--radius-lg)] bg-paper p-6 shadow-[var(--shadow-soft)]">
            <h2 id="delivery-title" className="font-sans text-lg font-bold">
              التوصيل
            </h2>
            <DeliveryPanel
              orderId={order.id}
              carrier={order.carrier}
              confirmed={order.status === "confirmed"}
              cancelled={order.status === "cancelled"}
              drivers={allDrivers.filter((d) => d.active).map(({ id, name }) => ({ id, name }))}
              driver={allDrivers.find((d) => d.id === order.driverId) ?? null}
              maystro={{
                enabled: maystroEnabled(),
                state: order.maystroState,
                tracking: order.maystroTracking,
                statusLabel: maystroStatusLabel(order.maystroStatus),
                error: order.maystroError,
                syncedAt: order.maystroSyncedAt ? formatDateTime(order.maystroSyncedAt) : null,
              }}
            />
          </section>

          <section aria-labelledby="history-title" className="rounded-[var(--radius-lg)] bg-paper p-6 shadow-[var(--shadow-soft)]">
            <h2 id="history-title" className="font-sans text-lg font-bold">
              سجل الحالات
            </h2>
            <ol className="mt-4 space-y-3 border-s-2 border-line ps-4">
              {history.map((h) => (
                <li key={h.id}>
                  <StatusBadge status={h.toStatus as typeof order.status} />
                  <p className="mt-1 text-sm text-muted">
                    {formatDateTime(h.createdAt)} · {h.adminName || "—"}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}
