import { and, count, desc, eq, inArray, like, or, sql, type SQL } from "drizzle-orm";
import { ChevronLeft, ChevronRight, Clock, Motorbike, Plus, Repeat2, Search } from "lucide-react";
import Image from "next/image";
import { Fragment } from "react";
import Link from "@/components/ui/smart-link";
import { BULK_FORM, BulkOrdersBar } from "@/components/admin/bulk-orders";
import { CopyButton } from "@/components/admin/copy-button";
import { STATUS_STYLES, StatusBadge } from "@/components/admin/status-badge";
import { db } from "@/db";
import { drivers, ORDER_STATUSES, orders, products, type Order, type OrderStatus } from "@/db/schema";
import { ar } from "@/i18n/ar";
import { formatDateTime } from "@/lib/dates";
import { ageLabel, daysOld, isOldNew, OLD_AFTER_DAYS } from "@/lib/order-age";
import { postponedLabel } from "@/lib/postpone";
import { formatTND } from "@/lib/money";
import { carrierById } from "@/lib/carriers";
import { cn } from "@/lib/site";
import { formatTunisianPhone } from "@/lib/tunisia";
import { deleteSelectedOrders } from "@/app/admin/actions";
import { requireAdmin } from "@/server/auth";
import { syncStaleMaystroOrders } from "@/server/maystro";
import { arrivedAt } from "@/server/order-sort";

const PAGE_SIZE = 25;

export default async function OrdersPage({ searchParams }: PageProps<"/admin">) {
  // Every admin page re-checks the session against the database: the layout does not re-run on
  // client-side navigation, so a disabled or signed-out admin must be stopped here too.
  const admin = await requireAdmin();
  // Only the owner may delete orders (test orders, duplicates).
  const canDelete = admin.role === "owner";
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 80) : "";
  const status = ORDER_STATUSES.includes(params.status as OrderStatus) ? (params.status as OrderStatus) : null;
  const page = Math.max(1, Number(params.page) || 1);

  const filters: SQL[] = [];
  if (status) filters.push(eq(orders.status, status));
  if (q) {
    const digits = q.replace(/\D/g, "");
    const term = `%${q}%`;
    filters.push(
      or(
        like(orders.reference, `%${q.toUpperCase()}%`),
        like(sql`${orders.firstName} || ' ' || ${orders.lastName}`, term),
        like(orders.city, term),
        like(orders.address, term),
        digits.length >= 3 ? like(orders.phone, `%${digits.slice(-8)}%`) : undefined,
      )!,
    );
  }
  const where = filters.length ? and(...filters) : undefined;

  // Parcels on their way at Maystro: refresh the stale ones first, so statuses follow Maystro.
  await syncStaleMaystroOrders();

  const [rows, [{ total }], counts, lowStock, driverList] = await Promise.all([
    db
      .select()
      .from(orders)
      .where(where)
      // Newest first; a postponed order comes back on top on its day (arrivedAt).
      .orderBy(desc(arrivedAt()), desc(orders.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(orders).where(where),
    db.select({ status: orders.status, n: count() }).from(orders).groupBy(orders.status),
    db.select({ id: products.id, name: products.name, stock: products.stock }).from(products).where(and(eq(products.status, "active"), sql`${products.stock} <= 5`)),
    db.select({ id: drivers.id, name: drivers.name }).from(drivers),
  ]);
  const driverName = (id: number | null) => driverList.find((d) => d.id === id)?.name ?? null;

  // Same phone on several orders (a customer who ordered twice by mistake, or a returning one).
  const phones = [...new Set(rows.map((o) => o.phone))];
  const phoneCounts = phones.length
    ? await db.select({ phone: orders.phone, n: count() }).from(orders).where(inArray(orders.phone, phones)).groupBy(orders.phone)
    : [];
  const ordersOf = (phone: string) => phoneCounts.find((p) => p.phone === phone)?.n ?? 1;

  // New orders waiting for days are set apart from the fresh ones: a band before the first of them
  // when the list holds only new orders (they are all at its end), and a grey row with its age anywhere.
  const firstOld = status === "new" ? rows.find((o) => isOldNew(o))?.id : undefined;

  const countOf = (s: OrderStatus) => counts.find((c) => c.status === s)?.n ?? 0;
  const allCount = counts.reduce((n, c) => n + c.n, 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const href = (patch: Record<string, string | number | null>) => {
    const sp = new URLSearchParams();
    const merged = { q, status, page: 1, ...patch } as Record<string, string | number | null>;
    for (const [k, v] of Object.entries(merged)) if (v && !(k === "page" && v === 1)) sp.set(k, String(v));
    const s = sp.toString();
    return s ? `/admin?${s}` : "/admin";
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl">الطلبات</h1>
            <Link
              href="/admin/orders/new"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-[var(--radius-md)] bg-ink px-4 text-sm font-medium text-paper hover:bg-ink/85"
            >
              <Plus aria-hidden className="size-4" />
              دخّل طلب
            </Link>
          </div>
          <p className="mt-1 text-muted">
            {countOf("new") > 0 ? (
              <>
                لديك <strong className="text-ink">{newOrdersPhrase(countOf("new"))}</strong> بانتظار التأكيد.
              </>
            ) : (
              "لا توجد طلبات جديدة بانتظار التأكيد."
            )}
          </p>
        </div>
        <form role="search" action="/admin" className="relative w-full sm:w-80">
          <label htmlFor="order-search" className="sr-only">
            ابحث في الطلبات
          </label>
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted" />
          <input
            id="order-search"
            name="q"
            type="search"
            defaultValue={q}
            placeholder="رقم الطلب، الاسم، الهاتف، المدينة"
            className="h-11 w-full rounded-[var(--radius-md)] border border-line bg-paper ps-10 pe-3 outline-none focus:border-ink"
          />
          {status ? <input type="hidden" name="status" value={status} /> : null}
        </form>
      </header>

      {lowStock.length > 0 ? (
        <p role="status" className="rounded-[var(--radius-md)] bg-warning-bg p-4 text-warning">
          تنبيه مخزون:{" "}
          {lowStock.map((p, i) => (
            <span key={p.id}>
              {i > 0 ? "، " : ""}
              <Link href={`/admin/products/${p.id}`} className="font-semibold underline underline-offset-4">
                {p.name}
              </Link>{" "}
              ({p.stock <= 0 ? "نفد" : `بقي ${p.stock}`})
            </span>
          ))}
        </p>
      ) : null}

      <nav aria-label="تصفية حسب الحالة" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        <StatusTab href={href({ status: null })} active={!status} label="الكل" n={allCount} />
        {ORDER_STATUSES.map((s) => (
          <StatusTab key={s} href={href({ status: s })} active={status === s} label={ar.status[s]} n={countOf(s)} tone={STATUS_STYLES[s]} />
        ))}
      </nav>

      {rows.length === 0 ? (
        <div className="rounded-[var(--radius-lg)] bg-paper p-10 text-center text-muted">
          {q || status ? "لا توجد طلبات تطابق البحث." : "لم تصل أي طلبات بعد."}
        </div>
      ) : (
        <div className="space-y-3">
        {canDelete ? <BulkOrdersBar key={rows.map((o) => o.id).join(",")} action={deleteSelectedOrders} /> : null}
        <div className="overflow-hidden rounded-[var(--radius-lg)] bg-paper shadow-[var(--shadow-soft)]">
          {/* Desktop table */}
          <table className="hidden w-full text-start md:table">
            <thead className="border-b border-line bg-mist/60 text-sm text-muted">
              <tr>
                {canDelete ? (
                  <th scope="col" className="w-12 px-4 py-3">
                    <span className="sr-only">تحديد</span>
                  </th>
                ) : null}
                <th scope="col" className="px-4 py-3 text-start font-medium">الطلب</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">الزبون</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">الولاية</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">المجموع</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">التوصيل</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((o) => (
                <Fragment key={o.id}>
                {o.id === firstOld ? (
                  <tr>
                    <td colSpan={canDelete ? 7 : 6} className="p-0">
                      <OldOrdersBand />
                    </td>
                  </tr>
                ) : null}
                <tr className={cn("group relative", isOldNew(o) ? "bg-mist/70 hover:bg-mist" : "hover:bg-mist/50")}>
                  {canDelete ? (
                    <td className="relative z-10 w-12 px-4 py-3">
                      <SelectBox id={o.id} reference={o.reference} />
                    </td>
                  ) : null}
                  <td className="px-4 py-3">
                    <Link href={`/admin/orders/${o.id}`} className="font-semibold tabular after:absolute after:inset-0" dir="ltr">
                      {o.reference}
                    </Link>
                    <div className="text-sm text-muted">{formatDateTime(o.createdAt)}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      {o.firstName} {o.lastName}
                      {ordersOf(o.phone) > 1 ? (
                        <Link href={href({ q: o.phone, status: null })} className="relative z-10 hover:opacity-80">
                          <RepeatBadge n={ordersOf(o.phone)} />
                        </Link>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-0.5">
                      <span dir="ltr" className="whitespace-nowrap text-sm text-muted tabular">
                        {formatTunisianPhone(o.phone)}
                      </span>
                      {/* Above the row's link, like the checkbox */}
                      <CopyButton value={o.phone} label="انسخ رقم الهاتف" className="relative z-10 size-8" />
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {o.governorate}
                    <div className="max-w-56 truncate text-sm text-muted" title={o.address || o.city}>{o.address || o.city}</div>
                  </td>
                  <td className="px-4 py-3 font-semibold tabular">{formatTND(o.total)}</td>
                  <td className="px-4 py-3">
                    <DeliveryTag order={o} driver={driverName(o.driverId)} />
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={o.status} className={isOldNew(o) ? OLD_BADGE : undefined} />
                    {o.status === "postponed" && o.postponedUntil ? (
                      <span className="mt-1 block text-xs font-medium text-[#6b3000]">{postponedLabel(o.postponedUntil)}</span>
                    ) : null}
                    {o.onWayAt && o.status !== "delivered" && o.status !== "cancelled" ? (
                      <span className="mt-1 block text-xs font-medium text-[#173777]">الموزّع في الطريق</span>
                    ) : null}
                    {o.noAnswerCount > 0 && o.status !== "delivered" && o.status !== "cancelled" ? (
                      <span className="mt-1 block text-xs font-medium text-[#8a6a00]">ما يهزش ×{o.noAnswerCount}</span>
                    ) : null}
                    <AgeNote order={o} className="mt-1" />
                  </td>
                </tr>
                </Fragment>
              ))}
            </tbody>
          </table>

          {/* Mobile list */}
          <ul className="divide-y divide-line md:hidden">
            {rows.map((o) => (
              <Fragment key={o.id}>
              {o.id === firstOld ? (
                <li>
                  <OldOrdersBand />
                </li>
              ) : null}
              <li className={cn("flex items-stretch", isOldNew(o) && "bg-mist/70")}>
                {canDelete ? (
                  <div className="flex items-center ps-4">
                    <SelectBox id={o.id} reference={o.reference} />
                  </div>
                ) : null}
                <Link href={`/admin/orders/${o.id}`} className="block flex-1 space-y-1 p-4 active:bg-mist">
                  <div className="flex items-center justify-between gap-3">
                    <span dir="ltr" className="font-semibold tabular">
                      {o.reference}
                    </span>
                    <StatusBadge status={o.status} className={isOldNew(o) ? OLD_BADGE : undefined} />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex flex-wrap items-center gap-2">
                      {o.firstName} {o.lastName} · {o.governorate}
                      {ordersOf(o.phone) > 1 ? <RepeatBadge n={ordersOf(o.phone)} /> : null}
                    </span>
                    <span className="font-semibold tabular">{formatTND(o.total)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-sm text-muted">
                    <span className="flex flex-wrap items-center gap-x-2">
                      {formatDateTime(o.createdAt)}
                      <AgeNote order={o} />
                    </span>
                    <DeliveryTag order={o} driver={driverName(o.driverId)} />
                  </div>
                </Link>
              </li>
              </Fragment>
            ))}
          </ul>
        </div>
        </div>
      )}

      {pages > 1 ? (
        <nav aria-label="الصفحات" className="flex items-center justify-between">
          <PageLink href={href({ page: page - 1 })} disabled={page <= 1} label="السابق" icon="prev" />
          <span className="text-sm text-muted tabular">
            صفحة {page} من {pages}
          </span>
          <PageLink href={href({ page: page + 1 })} disabled={page >= pages} label="التالي" icon="next" />
        </nav>
      ) : null}
    </div>
  );
}

/** "New" in grey: an order that has waited for days no longer shines like today's. */
const OLD_BADGE = "bg-line text-muted";

/** Between the fresh new orders and the ones that have waited for days. */
function OldOrdersBand() {
  return (
    <p className="flex items-center gap-2 border-y-2 border-[#e08a3c] bg-[#fdd0a8] px-4 py-2.5 font-semibold text-[#6b3000]">
      <Clock aria-hidden className="size-5" />
      طلبات قديمة: عندها {OLD_AFTER_DAYS} أيام ولا أكثر
    </p>
  );
}

/** How long a new order has been waiting, once it is old. */
function AgeNote({ order, className }: { order: Pick<Order, "status" | "createdAt">; className?: string }) {
  if (!isOldNew(order)) return null;
  return <span className={cn("block text-xs font-semibold text-[#8f3f00]", className)}>{ageLabel(daysOld(order.createdAt))}</span>;
}

/** The same phone number is on `n` orders. */
function RepeatBadge({ n }: { n: number }) {
  return (
    <span title={`نفس الرقم في ${n} طلبات`} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#f7b1b1] px-2 py-0.5 text-xs font-semibold text-[#7a1616]">
      <Repeat2 aria-hidden className="size-3.5" />
      مكرّر ×{n}
    </span>
  );
}

/** Who delivers the order: Maystro, one of the shop's delivery people, someone else, or not chosen yet. */
function DeliveryTag({ order, driver }: { order: Pick<Order, "carrier" | "maystroState">; driver: string | null }) {
  const pill = "inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-medium";
  if (order.carrier === "maystro" || order.maystroState === "sent") {
    const logo = carrierById("maystro")!.logo!;
    return (
      <Image
        src={logo.src}
        alt="Maystro"
        width={logo.width}
        height={logo.height}
        style={{ backgroundColor: logo.background }}
        className="h-9 w-auto rounded-md px-1"
      />
    );
  }
  // The shop's own delivery people: yellow, with a motorbike.
  if (order.carrier === "manual" && driver) {
    return (
      <span className={cn(pill, "gap-1.5 bg-[#ffc042] text-ink")}>
        <Motorbike aria-hidden className="size-4" strokeWidth={1.75} />
        {driver}
      </span>
    );
  }
  if (order.carrier === "manual") return <span className={cn(pill, "bg-mist text-ink ring-1 ring-line")}>توصيل آخر</span>;
  return <span className="text-sm text-muted">—</span>;
}

function SelectBox({ id, reference }: { id: number; reference: string }) {
  return (
    <input
      type="checkbox"
      name="ids"
      value={id}
      form={BULK_FORM}
      aria-label={`تحديد الطلب ${reference}`}
      className="size-5 cursor-pointer accent-ink"
    />
  );
}

function newOrdersPhrase(n: number) {
  if (n === 1) return "طلب جديد واحد";
  if (n === 2) return "طلبان جديدان";
  if (n <= 10) return `${n} طلبات جديدة`;
  return `${n} طلبًا جديدًا`;
}

/** A status tab wears its status colour (`tone`, as on the badges); the one picked gets a dark ring. "الكل" has none. */
function StatusTab({ href, active, label, n, tone }: { href: string; active: boolean; label: string; n: number; tone?: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-medium transition-[box-shadow]",
        tone
          ? cn(tone, "glass-tab", active && "font-bold")
          : active
            ? "bg-ink text-paper"
            : "bg-paper text-ink hover:bg-line/60",
      )}
    >
      {label}
      <span className={cn("rounded-full px-1.5 text-xs tabular", tone ? "bg-paper/55" : active ? "bg-paper/20" : "bg-mist")}>{n}</span>
    </Link>
  );
}

function PageLink({ href, disabled, label, icon }: { href: string; disabled: boolean; label: string; icon: "prev" | "next" }) {
  const Icon = icon === "prev" ? ChevronRight : ChevronLeft;
  if (disabled) {
    return (
      <span aria-disabled className="inline-flex min-h-11 items-center gap-1 px-3 text-muted/60">
        {icon === "prev" ? <Icon aria-hidden className="size-4" /> : null}
        {label}
        {icon === "next" ? <Icon aria-hidden className="size-4" /> : null}
      </span>
    );
  }
  return (
    <Link href={href} className="inline-flex min-h-11 items-center gap-1 rounded-[var(--radius-md)] bg-paper px-3 font-medium hover:bg-line/60">
      {icon === "prev" ? <Icon aria-hidden className="size-4" /> : null}
      {label}
      {icon === "next" ? <Icon aria-hidden className="size-4" /> : null}
    </Link>
  );
}
