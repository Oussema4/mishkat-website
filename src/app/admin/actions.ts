"use server";

/**
 * Dashboard server actions. Every action re-checks the session with requireAdmin():
 * server actions are public HTTP endpoints, so the page-level guard alone is not enough.
 */
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { ADMIN_ROLES, admins, blockedCustomers, categories, checkoutLeads, orderItems, DRIVER_LEDGER_KINDS, driverLedger, drivers, ORDER_STATUSES, orders, orderStatusHistory, productImages, products, reviews, type ProductText } from "@/db/schema";
import { parseBundles, parseFaq, parseLabelValues, parseLines, parseSteps, parseTND, slugify } from "@/lib/admin-format";
import { checkoutSchema, MAX_QTY_PER_ITEM, splitFullName } from "@/lib/validation";
import { findCommune } from "@/lib/maystro";
import { GOVERNORATES, normalizeTunisianPhone } from "@/lib/tunisia";
import { endSession, getCurrentAdmin, getCurrentOwner, hashPassword, requireAdmin, startSession, verifyPassword } from "@/server/auth";
import { changeOrderStatus, createOrder, deleteOrders } from "@/server/order-core";
import { carrierById } from "@/lib/carriers";
import { getCommunes, maystroEnabled, maystroWebhookUrl, registerWebhook, sendOrderToMaystro, syncOrderFromMaystro } from "@/server/maystro";
import { getSettings, saveSettings } from "@/server/settings";
import { hashDriverCode, newDriverCode } from "@/lib/driver-session";
import { dayLabel, parsePostponeDay } from "@/lib/postpone";
import { driverAccount, forgetSequencePlace } from "@/server/driver";
import { clientIp, hit, isBlocked, reset } from "@/server/rate-limit";
import { deleteImage } from "@/server/uploads";
import { IP_BLOCK_DAYS } from "@/server/order-guard";
import { notifyDriverOfOrder } from "@/server/push";
import { markLeadConverted } from "@/server/leads";

export type FormState = {
  ok?: boolean;
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  /** Set when a new product was created and the form uploads its images itself before moving on. */
  productId?: number;
  /** A driver's new sign-in code, shown once. */
  code?: string;
};

/** Store pages and the Meta feed are pre-rendered — refresh them after any catalogue/settings change. The path is the folder's, "(store)" included: without it nothing is refreshed. */
function refreshStore() {
  revalidatePath("/(store)/[lang]", "layout");
  revalidatePath("/datafeed.csv");
}

// ───────────── Auth ─────────────

export type LoginState = { error?: string; email?: string };

// Failed sign-ins, counted in the database (shared by every server instance):
//  - per account: a burst of guesses against one email locks that account for 15 minutes, from any IP;
//  - per IP: one address can't spray a password across many emails.
const LOGIN_WINDOW = 15 * 60 * 1000;
const accountLimit = (email: string) => ({ key: `login:acct:${email}`, max: 8, windowMs: LOGIN_WINDOW });
const ipLimit = (ip: string) => ({ key: `login:ip:${ip}`, max: 30, windowMs: LOGIN_WINDOW });

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 200);
  const password = String(form.get("password") ?? "").slice(0, 200);
  const ip = clientIp(await headers());
  const tooMany = { error: "محاولات كثيرة. انتظر 15 دقيقة ثم أعد المحاولة.", email };
  if ((await isBlocked(db, ipLimit(ip))) || (email && (await isBlocked(db, accountLimit(email))))) return tooMany;

  const [admin] = email ? await db.select().from(admins).where(eq(admins.email, email)).limit(1) : [];
  // Always run bcrypt so response time doesn't reveal whether the email exists.
  const valid = await verifyPassword(password, admin?.passwordHash);

  if (!admin || !admin.active || !valid) {
    await hit(db, ipLimit(ip));
    if (email) await hit(db, accountLimit(email));
    return { error: "البريد الإلكتروني أو كلمة السر غير صحيحة.", email };
  }

  await reset(db, accountLimit(email).key);
  await db.update(admins).set({ lastLoginAt: new Date() }).where(eq(admins.id, admin.id));
  await startSession(admin);
  redirect("/admin");
}

export async function logout() {
  // Bumping the version kills this token everywhere, even if it was copied: deleting the cookie
  // alone would leave it valid until it expires.
  const me = await getCurrentAdmin();
  if (me) {
    await db
      .update(admins)
      .set({ sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() })
      .where(eq(admins.id, me.id));
  }
  await endSession();
  redirect("/admin/login");
}

// ───────────── Orders ─────────────

export async function updateOrderStatus(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const orderId = Number(form.get("orderId"));
  const status = String(form.get("status"));
  if (!Number.isInteger(orderId) || !(ORDER_STATUSES as readonly string[]).includes(status)) {
    return { error: "بيانات غير صالحة." };
  }
  // Postponing needs the day it is put off to (also how the day is changed later).
  const until = status === "postponed" ? parsePostponeDay(form.get("until")) : null;
  if (status === "postponed" && !until) return { error: "اختار النهار اللي تأجّل ليه الطلب (من اليوم لـ 3 شهر)." };
  const result = await changeOrderStatus(db, orderId, status as (typeof ORDER_STATUSES)[number], admin);
  if (!result.ok) return { error: result.message };
  if (until) {
    await db.update(orders).set({ postponedUntil: until, updatedAt: new Date() }).where(eq(orders.id, orderId));
    await forgetSequencePlace(orderId);
  }
  revalidatePath("/admin", "layout");
  revalidatePath("/driver");
  refreshStore();
  return { ok: true, message: until ? `تأجّل الطلب لـ ${dayLabel(until)}.` : "تم تحديث حالة الطلب." };
}

/**
 * Applies the delivery method chosen on the order page. Maystro creates a real parcel there (once);
 * "manual" only records the choice. Maystro is only for orders whose status is "confirmed".
 */
export async function chooseDelivery(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const orderId = Number(form.get("orderId"));
  const carrier = carrierById(String(form.get("carrier")));
  if (!Number.isInteger(orderId) || !carrier) return { error: "اختر طريقة التوصيل." };
  const [order] = await db
    .select({ status: orders.status, maystroState: orders.maystroState, driverId: orders.driverId })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!order) return { error: "الطلب غير موجود." };
  if (order.maystroState === "sent") return { error: "هذا الطلب أُرسل إلى Maystro من قبل." };
  if (order.status === "cancelled") return { error: "الطلب ملغى." };

  // "Another way": optionally one of the shop's own delivery people (0 / empty = someone else).
  let driver: { id: number; name: string } | null = null;
  if (carrier.id === "manual") {
    const driverId = Number(form.get("driverId"));
    if (Number.isInteger(driverId) && driverId > 0) {
      const [found] = await db.select({ id: drivers.id, name: drivers.name, active: drivers.active }).from(drivers).where(eq(drivers.id, driverId)).limit(1);
      if (!found || !found.active) return { error: "اختر موزّعًا من القائمة." };
      driver = found;
    }
  }

  let message: string;
  if (carrier.id === "maystro") {
    if (!maystroEnabled()) return { error: "Maystro غير مربوط (ينقص MAYSTRO_TOKEN)." };
    // A parcel is only created for an order the shop has confirmed with the customer.
    if (order.status !== "confirmed") return { error: "اجعل حالة الطلب «تم تأكيد الطلب» أولًا، ثم أرسله إلى Maystro." };
    const sent = await sendOrderToMaystro(orderId);
    if (!sent.ok) {
      revalidatePath("/admin", "layout");
      return { error: sent.message };
    }
    message = `تم إرسال الطلب إلى Maystro${sent.tracking ? ` (رقم التتبّع ${sent.tracking})` : ""}.`;
  } else {
    message = driver ? `تم الحفظ: التوصيل مع ${driver.name}.` : `تم حفظ طريقة التوصيل: ${carrier.name}.`;
  }
  const driverId = driver?.id ?? null;
  await db
    .update(orders)
    .set({
      carrier: carrier.id,
      driverId,
      // When the delivery person was set (kept if the same one is saved again).
      ...(driverId !== order.driverId ? { driverAssignedAt: driverId ? new Date() : null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(orders.id, orderId));
  // A notification on the driver's phone when the order is newly his (not when saved again).
  if (driverId && driverId !== order.driverId) after(() => notifyDriverOfOrder(driverId, orderId));
  revalidatePath("/admin", "layout");
  revalidatePath("/driver");
  refreshStore();
  return { ok: true, message };
}

export async function refreshFromMaystro(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const orderId = Number(form.get("orderId"));
  if (!Number.isInteger(orderId)) return { error: "بيانات غير صالحة." };
  const synced = await syncOrderFromMaystro(orderId);
  revalidatePath("/admin", "layout");
  refreshStore();
  return synced.ok ? { ok: true, message: "تم تحديث الحالة من Maystro." } : { error: synced.message };
}

export async function connectMaystroWebhook(_prev: FormState): Promise<FormState> {
  await requireAdmin();
  if (!(await getCurrentOwner())) return { error: "ربط Maystro للمالك فقط." };
  const result = await registerWebhook(maystroWebhookUrl());
  return result.ok ? { ok: true, message: result.message } : { error: result.message };
}

// ───────────── Customer details ─────────────

const customerSchema = z.object({
  firstName: z.string().trim().min(2, "اكتب الاسم (حرفان على الأقل).").max(60, "الاسم طويل برشا."),
  lastName: z.string().trim().max(60, "اللقب طويل برشا."),
  governorate: z.enum(GOVERNORATES, { error: "اختر الولاية." }),
  city: z.string().trim().max(80, "المعتمدية طويلة برشا."),
  address: z.string().trim().min(2, "اكتب العنوان.").max(300, "العنوان طويل برشا."),
  note: z.string().trim().max(500, "الملاحظة طويلة برشا."),
});

/**
 * Corrects the customer's details (name, phone, place, note) on an order that is still "new",
 * i.e. before it is confirmed and handed to a courier.
 */
export async function updateOrderCustomer(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const orderId = Number(form.get("orderId"));
  if (!Number.isInteger(orderId)) return { error: "بيانات غير صالحة." };
  const [order] = await db.select({ status: orders.status, maystroState: orders.maystroState }).from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) return { error: "الطلب غير موجود." };
  if ((order.status !== "new" && order.status !== "postponed") || order.maystroState === "sent") {
    return { error: "التعديل ممكن برك كي تكون الحالة «طلب جديد» ولا «مؤجّل»." };
  }

  const text = (name: string) => String(form.get(name) ?? "");
  const parsed = customerSchema.safeParse({
    firstName: text("firstName"),
    lastName: text("lastName"),
    governorate: text("governorate"),
    city: text("city"),
    address: text("address"),
    note: text("note"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة." };
  const phone = normalizeTunisianPhone(text("phone"));
  if (!phone) return { error: "رقم الهاتف غير صحيح (8 أرقام)." };

  // The delegation is optional; when given with Maystro's list loaded, it must be one of the
  // governorate's (its name is the city).
  let { city } = parsed.data;
  let communeId: number | null = null;
  const communes = await getCommunes();
  const picked = Number(form.get("communeId"));
  if (communes) {
    const commune = picked ? findCommune(communes, picked, parsed.data.governorate) : null;
    if (picked && !commune) return { error: "اختر المعتمدية من القائمة." };
    city = commune?.name ?? "";
    communeId = commune?.id ?? null;
  }

  await db
    .update(orders)
    .set({ ...parsed.data, city, communeId, phone, updatedAt: new Date() })
    .where(eq(orders.id, orderId));
  revalidatePath("/admin", "layout");
  return { ok: true, message: "تم حفظ معطيات الحريف." };
}

// ───────────── Unfinished checkouts ─────────────

/** "Handled" on an unfinished checkout (called back, not interested…): it leaves the list. */
export async function dismissLead(form: FormData) {
  await requireAdmin();
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  await db.update(checkoutLeads).set({ dismissed: form.get("undo") !== "1", updatedAt: new Date() }).where(eq(checkoutLeads.id, id));
  revalidatePath("/admin/abandoned");
}

/**
 * The customer was called back and said yes: their unfinished checkout becomes an order ("new",
 * like one from the site) with the details checked on the phone. Same stock and per-phone rules
 * as the site; pressing twice gives the same order (the key comes from the lead).
 */
export async function convertLeadToOrder(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const leadId = Number(form.get("leadId"));
  if (!Number.isInteger(leadId) || leadId <= 0) return { error: "الطلب غير موجود." };
  const [lead] = await db.select({ id: checkoutLeads.id, orderId: checkoutLeads.orderId }).from(checkoutLeads).where(eq(checkoutLeads.id, leadId)).limit(1);
  if (!lead) return { error: "الحريف هذا ما عادش في القائمة." };

  const text = (name: string) => String(form.get(name) ?? "");
  const items = form
    .getAll("productId")
    .map((id) => ({ productId: Number(id), quantity: Number(form.get(`qty-${String(id)}`) || 0) }))
    .filter((i) => Number.isInteger(i.productId) && i.productId > 0 && i.quantity > 0);
  const { firstName, lastName } = splitFullName(text("fullName"));
  const parsed = checkoutSchema.safeParse({
    firstName,
    lastName,
    phone: text("phone"),
    governorate: text("governorate"),
    address: text("address"),
    note: text("note"),
    items,
    idempotencyKey: `lead-order-${String(lead.id).padStart(8, "0")}`,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة." };

  let orderId = lead.orderId;
  if (!orderId) {
    const result = await createOrder(db, parsed.data, (await getSettings()).deliveryFee);
    if (!result.ok) return { error: result.message };
    const [order] = await db.select({ id: orders.id }).from(orders).where(eq(orders.reference, result.reference)).limit(1);
    if (!order) return { error: "صار مشكل، عاود جرّب." };
    orderId = order.id;
    if (!result.duplicate) {
      // The history shows who took the order on the phone, not "the site".
      await db.update(orderStatusHistory).set({ adminName: admin.name }).where(and(eq(orderStatusHistory.orderId, orderId), eq(orderStatusHistory.toStatus, "new")));
    }
    await db.update(checkoutLeads).set({ orderId, updatedAt: new Date() }).where(eq(checkoutLeads.id, lead.id));
  }
  refreshStore();
  revalidatePath("/admin", "layout");
  redirect(`/admin/orders/${orderId}`);
}

/**
 * An order the shop takes itself (message, phone call), typed in from "طلب جديد". Same checks on
 * the customer's details as the store, but up to 200 of a product, an optional special price per
 * product and the delivery fee as agreed. Stock is taken as for any order; nothing goes to Meta.
 */
export async function createAdminOrder(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const text = (name: string) => String(form.get(name) ?? "");
  const key = text("key");
  if (!/^admin-[0-9a-f-]{36}$/.test(key)) return { error: "حدّث الصفحة وعاود." };

  const lines = form
    .getAll("productId")
    .map((id) => {
      const productId = Number(id);
      const raw = text(`price-${String(id)}`).trim();
      return { productId, quantity: Number(text(`qty-${String(id)}`) || 0), price: raw ? parseTND(raw) : undefined };
    })
    .filter((l) => Number.isInteger(l.productId) && l.productId > 0 && l.quantity !== 0);
  if (lines.length === 0) return { error: "اختار قدّاش من لعبة." };
  if (lines.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 200)) return { error: "الكمية لازم تكون بين 1 و 200." };
  if (lines.some((l) => l.price === null)) return { error: "اكتب السوم الخاص بالأرقام (مثلًا 220)، ولا خلّيه فارغ." };
  const deliveryFee = parseTND(text("deliveryFee"));
  if (deliveryFee === null) return { error: "اكتب سوم التوصيل بالأرقام (0 كان بلاش)." };

  const { firstName, lastName } = splitFullName(text("fullName"));
  const customer = checkoutSchema.omit({ items: true }).safeParse({
    firstName,
    lastName,
    phone: text("phone"),
    governorate: text("governorate"),
    address: text("address"),
    note: text("note"),
    idempotencyKey: key,
  });
  if (!customer.success) return { error: customer.error.issues[0]?.message ?? "بيانات غير صالحة." };

  const result = await createOrder(db, { ...customer.data, items: lines.map(({ productId, quantity }) => ({ productId, quantity })) }, deliveryFee);
  if (!result.ok) return { error: result.message };
  const [order] = await db.select({ id: orders.id }).from(orders).where(eq(orders.reference, result.reference)).limit(1);
  if (!order) return { error: "صار مشكل، عاود جرّب." };

  if (!result.duplicate) {
    // The history shows who took the order, not "the site".
    await db.update(orderStatusHistory).set({ adminName: admin.name }).where(and(eq(orderStatusHistory.orderId, order.id), eq(orderStatusHistory.toStatus, "new")));
    // Special prices agreed with the customer replace the catalogue price of those lines.
    const special = lines.filter((l) => typeof l.price === "number");
    if (special.length) {
      const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
      for (const l of special) {
        const item = items.find((i) => i.productId === l.productId);
        if (item) await db.update(orderItems).set({ lineTotal: l.price!, unitPrice: Math.round(l.price! / item.quantity) }).where(eq(orderItems.id, item.id));
      }
      const subtotal = (await db.select({ lineTotal: orderItems.lineTotal }).from(orderItems).where(eq(orderItems.orderId, order.id))).reduce((n, i) => n + i.lineTotal, 0);
      await db.update(orders).set({ subtotal, total: subtotal + deliveryFee, updatedAt: new Date() }).where(eq(orders.id, order.id));
    }
    // Someone who had started the checkout on the site and then wrote instead: no longer "abandoned".
    await markLeadConverted(order.id, customer.data.phone, null);
  }
  refreshStore();
  revalidatePath("/admin", "layout");
  redirect(`/admin/orders/${order.id}`);
}

// ───────────── Delivery people ─────────────

/** Adds a delivery person, or renames / re-numbers one (`id`). */
export async function saveDriver(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const id = Number(form.get("id"));
  const name = String(form.get("name") ?? "").trim().replace(/\s+/g, " ");
  const rawPhone = String(form.get("phone") ?? "").trim();
  if (name.length < 2 || name.length > 40) return { error: "اكتب اسم الموزّع (من 2 إلى 40 حرفًا)." };
  const phone = rawPhone ? normalizeTunisianPhone(rawPhone) : "";
  if (phone === null) return { error: "رقم الهاتف غير صحيح (8 أرقام)." };
  if (Number.isInteger(id) && id > 0) {
    await db.update(drivers).set({ name, phone }).where(eq(drivers.id, id));
  } else {
    await db.insert(drivers).values({ name, phone });
  }
  revalidatePath("/admin", "layout");
  return { ok: true, message: `تم حفظ ${name}.` };
}

/** Stops or resumes offering a delivery person on orders (past orders keep the name). */
export async function setDriverActive(form: FormData) {
  await requireAdmin();
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  await db.update(drivers).set({ active: form.get("active") === "1" }).where(eq(drivers.id, id));
  revalidatePath("/admin", "layout");
}

/**
 * A new sign-in code for the driver app. Shown once; any phone signed in with the old code is
 * signed out (the session version changes).
 */
export async function makeDriverCode(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { error: "الموزّع غير موجود." };
  const code = newDriverCode();
  const updated = await db
    .update(drivers)
    .set({ accessCodeHash: hashDriverCode(code), sessionVersion: sql`${drivers.sessionVersion} + 1` })
    .where(eq(drivers.id, id));
  if (updated.rowsAffected !== 1) return { error: "الموزّع غير موجود." };
  revalidatePath("/admin/maystro", "layout");
  return { ok: true, code, message: "الكود الجديد جاهز. الكود القديم ما عادش يخدم." };
}

/** Takes the driver app away from a driver (lost phone, stopped working): no code, signed out. */
export async function removeDriverCode(form: FormData) {
  await requireAdmin();
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  await db.update(drivers).set({ accessCodeHash: null, sessionVersion: sql`${drivers.sessionVersion} + 1` }).where(eq(drivers.id, id));
  revalidatePath("/admin/maystro", "layout");
}

/** A line in the account with a driver: boxes given or brought back, cash handed in. */
export async function addDriverLedger(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const driverId = Number(form.get("driverId"));
  const kind = String(form.get("kind")) as (typeof DRIVER_LEDGER_KINDS)[number];
  if (!Number.isInteger(driverId) || driverId <= 0 || !DRIVER_LEDGER_KINDS.includes(kind)) return { error: "بيانات غير صالحة." };
  const raw = String(form.get("amount") ?? "").trim();
  let amount: number;
  if (kind === "cashReceived") {
    const m = parseTND(raw);
    if (m === null || m <= 0) return { error: "اكتب المبلغ بالدينار (مثلا 216 ولا 216.500)." };
    amount = m;
  } else {
    amount = Number(raw);
    if (!Number.isInteger(amount) || amount <= 0 || amount > 10000) return { error: "اكتب عدد الباكوات (رقم صحيح)." };
  }
  const note = String(form.get("note") ?? "").trim().slice(0, 200);
  const [driver] = await db.select({ id: drivers.id }).from(drivers).where(eq(drivers.id, driverId)).limit(1);
  if (!driver) return { error: "الموزّع غير موجود." };
  await db.insert(driverLedger).values({ driverId, kind, amount, note, adminName: admin.name });
  revalidatePath("/admin/maystro", "layout");
  revalidatePath("/driver");
  return { ok: true, message: "تسجّل." };
}

/**
 * "I got the money": the driver handed in the price of the orders he delivered and kept the
 * delivery fees. Both are written in the account, so what he holds goes back to zero. The amounts
 * the admin saw must still be the current ones (he may have delivered another order meanwhile).
 */
export async function settleDriverCash(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const driverId = Number(form.get("driverId"));
  if (!Number.isInteger(driverId) || driverId <= 0) return { error: "الموزّع غير موجود." };
  const account = await driverAccount(driverId);
  if (Number(form.get("goods")) !== account.goodsOwed || Number(form.get("delivery")) !== account.deliveryEarned) {
    return { error: "الحسبة تبدّلت (وصّل طلب آخر؟). حدّث الصفحة وعاود." };
  }
  if (account.goodsOwed <= 0 && account.deliveryEarned <= 0) return { error: "ما عندو حتى فلوس." };
  const entries = [
    account.goodsOwed > 0 ? { driverId, kind: "cashReceived" as const, amount: account.goodsOwed, note: "تسلّمت الفلوس", adminName: admin.name } : null,
    account.deliveryEarned > 0 ? { driverId, kind: "deliverySettled" as const, amount: account.deliveryEarned, note: "تسلّمت الفلوس", adminName: admin.name } : null,
  ].filter((e) => e !== null);
  await db.insert(driverLedger).values(entries);
  revalidatePath("/admin/maystro", "layout");
  revalidatePath("/driver");
  return { ok: true, message: "تسجّل: الحساب رجع للصفر." };
}

/** Removes a line typed by mistake. */
export async function deleteDriverLedger(form: FormData) {
  await requireAdmin();
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  await db.delete(driverLedger).where(eq(driverLedger.id, id));
  revalidatePath("/admin/maystro", "layout");
  revalidatePath("/driver");
}

/** Deletes the orders ticked in the list. Owner only: this can't be undone. */
export async function deleteSelectedOrders(form: FormData) {
  await requireAdmin();
  if (!(await getCurrentOwner())) return;
  const ids = form
    .getAll("ids")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, 200);
  if (ids.length === 0) return;
  await deleteOrders(db, ids);
  revalidatePath("/admin", "layout");
  refreshStore();
}

// ───────────── Products ─────────────

/** One language of a product's texts from the form, keeping only the filled fields. */
function readTranslation(form: FormData, lang: "fr" | "en"): Partial<ProductText> {
  const text = (field: string, max: number) => String(form.get(`${lang}.${field}`) ?? "").trim().slice(0, max);
  const out: Partial<ProductText> = {};
  const set = <K extends keyof ProductText>(key: K, value: ProductText[K]) => {
    if (Array.isArray(value) ? value.length > 0 : value) out[key] = value;
  };
  set("name", text("name", 120));
  set("tagline", text("tagline", 160));
  set("shortDescription", text("shortDescription", 400));
  set("description", text("description", 5000));
  set("ageRange", text("ageRange", 80));
  set("players", text("players", 80));
  set("contents", parseLabelValues(text("contents", 5000)));
  set("howToPlay", parseSteps(text("howToPlay", 8000)));
  set("benefits", parseLines(text("benefits", 5000)));
  set("faq", parseFaq(text("faq", 8000)));
  return out;
}

const productSchema = z.object({
  name: z.string().trim().min(1, "اسم المنتج مطلوب").max(120),
  slug: z
    .string()
    .trim()
    .min(1, "الرابط مطلوب")
    .max(60)
    .regex(/^[a-z0-9؀-ۿ-]+$/, "الرابط: أحرف وأرقام وشرطات فقط"),
  tagline: z.string().trim().max(160),
  shortDescription: z.string().trim().max(400),
  description: z.string().trim().max(5000),
  stock: z.coerce.number().int("المخزون رقم صحيح").min(0, "المخزون لا يكون سالبًا").max(100000),
  status: z.enum(["active", "hidden"]),
  categoryId: z.coerce.number().int().optional(),
  ageRange: z.string().trim().max(80),
  players: z.string().trim().max(80),
  sortOrder: z.coerce.number().int().min(0).max(9999),
});

export async function saveProduct(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const id = Number(form.get("id")) || null;
  const raw = Object.fromEntries(form.entries());
  const parsed = productSchema.safeParse({
    ...raw,
    slug: slugify(String(raw.slug || raw.name || "")),
    categoryId: raw.categoryId ? raw.categoryId : undefined,
  });
  const fieldErrors: Record<string, string> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
  }

  const price = parseTND(String(raw.price ?? ""));
  if (price === null || price <= 0) fieldErrors.price = "اكتب سعرًا صحيحًا بالدينار، مثل 48 أو 48.500";
  const compareRaw = String(raw.compareAtPrice ?? "").trim();
  const compareAtPrice = compareRaw ? parseTND(compareRaw) : null;
  if (compareRaw && compareAtPrice === null) fieldErrors.compareAtPrice = "سعر غير صالح";
  if (compareAtPrice !== null && price !== null && compareAtPrice <= price) {
    fieldErrors.compareAtPrice = "السعر قبل التخفيض يجب أن يكون أكبر من السعر الحالي (أو اتركه فارغًا)";
  }

  // Quantity offers: each one a real saving on buying that many pieces one by one.
  const bundles = parseBundles(String(raw.bundles ?? ""));
  if (bundles === null) {
    fieldErrors.bundles = "اكتب كل عرض في سطر بالشكل: العدد = السعر، مثل 2 = 100";
  } else if (bundles.some((b) => !Number.isInteger(b.quantity) || b.quantity < 2 || b.quantity > MAX_QTY_PER_ITEM)) {
    fieldErrors.bundles = `عدد القطع في العرض بين 2 و${MAX_QTY_PER_ITEM}`;
  } else if (new Set(bundles.map((b) => b.quantity)).size !== bundles.length) {
    fieldErrors.bundles = "كل عدد يُكتب مرة واحدة فقط";
  } else if (price !== null && bundles.some((b) => b.price >= price * b.quantity)) {
    fieldErrors.bundles = "سعر العرض يجب أن يكون أقل من سعر نفس العدد بالقطعة";
  }

  if (!parsed.success || Object.keys(fieldErrors).length > 0) {
    return { error: "راجع الحقول المظلّلة.", fieldErrors };
  }

  const data = parsed.data;
  const [clash] = await db
    .select({ id: products.id })
    .from(products)
    .where(id ? and(eq(products.slug, data.slug), ne(products.id, id)) : eq(products.slug, data.slug))
    .limit(1);
  if (clash) return { error: "هذا الرابط مستعمل لمنتج آخر.", fieldErrors: { slug: "الرابط مستعمل" } };

  const values = {
    ...data,
    categoryId: data.categoryId || null,
    price: price!,
    compareAtPrice,
    bundles: bundles!,
    // Only when the form showed the Maystro field (Maystro connected): never wipe the link otherwise.
    ...(form.has("maystroProductId") ? { maystroProductId: String(raw.maystroProductId).trim().slice(0, 64) || null } : {}),
    contents: parseLabelValues(String(raw.contents ?? "")),
    howToPlay: parseSteps(String(raw.howToPlay ?? "")),
    benefits: parseLines(String(raw.benefits ?? "")),
    faq: parseFaq(String(raw.faq ?? "")),
    // French and English texts (fields "fr.name", "en.faq"…); empty ones fall back to Arabic on the site.
    ...(form.has("fr.name") ? { translations: { fr: readTranslation(form, "fr"), en: readTranslation(form, "en") } } : {}),
    featured: raw.featured === "on",
    updatedAt: new Date(),
  };

  let productId = id;
  if (id) {
    await db.update(products).set(values).where(eq(products.id, id));
  } else {
    const [created] = await db.insert(products).values(values).returning({ id: products.id });
    productId = created.id;
  }
  if (values.featured) {
    await db.update(products).set({ featured: false }).where(ne(products.id, productId!));
  }

  revalidatePath("/admin", "layout");
  refreshStore();
  if (!id) {
    // The new-product form uploads the chosen images itself, then opens the product.
    if (form.get("returnId")) return { ok: true, productId: productId!, message: "تمت إضافة المنتج." };
    redirect(`/admin/products/${productId}?created=1`);
  }
  return { ok: true, message: "تم حفظ المنتج." };
}

export async function deleteProductImage(form: FormData) {
  await requireAdmin();
  const imageId = Number(form.get("imageId"));
  const [img] = await db.select().from(productImages).where(eq(productImages.id, imageId)).limit(1);
  if (!img) return;
  await db.delete(productImages).where(eq(productImages.id, imageId));
  await deleteImage(img.url);
  revalidatePath("/admin", "layout");
  refreshStore();
}

export async function moveProductImage(form: FormData) {
  await requireAdmin();
  const imageId = Number(form.get("imageId"));
  const direction = form.get("direction") === "up" ? -1 : 1;
  const [img] = await db.select().from(productImages).where(eq(productImages.id, imageId)).limit(1);
  if (!img) return;
  const siblings = await db
    .select()
    .from(productImages)
    .where(eq(productImages.productId, img.productId))
    .orderBy(asc(productImages.sortOrder), asc(productImages.id));
  const index = siblings.findIndex((s) => s.id === imageId);
  const swap = siblings[index + direction];
  if (!swap) return;
  const reordered = [...siblings];
  [reordered[index], reordered[index + direction]] = [reordered[index + direction], reordered[index]];
  for (const [i, s] of reordered.entries()) {
    await db.update(productImages).set({ sortOrder: i }).where(eq(productImages.id, s.id));
  }
  revalidatePath("/admin", "layout");
  refreshStore();
}

export async function updateImageAlt(form: FormData) {
  await requireAdmin();
  const imageId = Number(form.get("imageId"));
  const alt = String(form.get("alt") ?? "").trim().slice(0, 200);
  await db.update(productImages).set({ alt }).where(eq(productImages.id, imageId));
  refreshStore();
}

export async function createCategory(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const name = String(form.get("name") ?? "").trim();
  if (name.length < 2) return { error: "اكتب اسم التصنيف." };
  const slug = slugify(String(form.get("slug") || name)) || `cat-${Date.now()}`;
  const [exists] = await db.select().from(categories).where(eq(categories.slug, slug)).limit(1);
  if (exists) return { error: "يوجد تصنيف بنفس الرابط." };
  await db.insert(categories).values({ name, slug });
  revalidatePath("/admin", "layout");
  refreshStore();
  return { ok: true, message: "تمت إضافة التصنيف." };
}

// ───────────── Settings ─────────────

export async function saveStoreSettings(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const fee = parseTND(String(form.get("deliveryFee") ?? ""));
  if (fee === null) return { error: "مصاريف التوصيل غير صالحة.", fieldErrors: { deliveryFee: "اكتب مبلغًا مثل 8 أو 7.500" } };

  const whatsappRaw = String(form.get("whatsapp") ?? "").trim();
  let whatsapp = "";
  if (whatsappRaw) {
    const local = normalizeTunisianPhone(whatsappRaw);
    const digits = whatsappRaw.replace(/\D/g, "");
    whatsapp = local ? `216${local}` : digits.length >= 10 && digits.length <= 15 ? digits : "";
    if (!whatsapp) return { error: "رقم واتساب غير صالح.", fieldErrors: { whatsapp: "مثال: 92359349 أو 21692359349" } };
  }

  const url = (key: string) => {
    const v = String(form.get(key) ?? "").trim();
    return v && !/^https?:\/\//.test(v) ? `https://${v}` : v;
  };

  await saveSettings({
    deliveryFee: fee,
    deliveryTime: String(form.get("deliveryTime") ?? "").trim().slice(0, 40),
    whatsapp,
    phone: String(form.get("phone") ?? "").trim().slice(0, 40),
    email: String(form.get("email") ?? "").trim().slice(0, 120),
    instagram: url("instagram"),
    facebook: url("facebook"),
    policyDelivery: String(form.get("policyDelivery") ?? "").slice(0, 6000),
    policyReturns: String(form.get("policyReturns") ?? "").slice(0, 6000),
    faq: parseFaq(String(form.get("faq") ?? "")),
    translations: Object.fromEntries(
      (["fr", "en"] as const).map((lang) => {
        const text = (key: string, max: number) => String(form.get(`${lang}.${key}`) ?? "").trim().slice(0, max);
        return [lang, { deliveryTime: text("deliveryTime", 40), policyDelivery: text("policyDelivery", 6000), policyReturns: text("policyReturns", 6000), faq: parseFaq(text("faq", 12000)) }];
      }),
    ),
  });
  refreshStore();
  return { ok: true, message: "تم حفظ الإعدادات." };
}

// ───────────── Reviews ─────────────

export async function toggleReview(form: FormData) {
  await requireAdmin();
  const id = Number(form.get("id"));
  await db.update(reviews).set({ visible: sql`not ${reviews.visible}` }).where(eq(reviews.id, id));
  revalidatePath("/admin", "layout");
  refreshStore();
}

export async function deleteReview(form: FormData) {
  await requireAdmin();
  const id = Number(form.get("id"));
  const [row] = await db.select().from(reviews).where(eq(reviews.id, id)).limit(1);
  if (!row) return;
  await db.delete(reviews).where(eq(reviews.id, id));
  await deleteImage(row.imageUrl);
  revalidatePath("/admin", "layout");
  refreshStore();
}

// ───────────── Admin accounts ─────────────

const newAdminSchema = z.object({
  name: z.string().trim().min(2, "اكتب الاسم").max(80),
  email: z.email("بريد إلكتروني غير صالح").trim().toLowerCase(),
  password: z.string().min(10, "كلمة السر 10 أحرف على الأقل").max(200),
  role: z.enum(ADMIN_ROLES).default("admin"),
});

const OWNER_ONLY = "إدارة الحسابات للمالك فقط.";

export async function createAdmin(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  // Only an owner manages accounts: one compromised shop admin can't create backdoor accounts or lock others out.
  if (!(await getCurrentOwner())) return { error: OWNER_ONLY };
  const parsed = newAdminSchema.safeParse(Object.fromEntries(form.entries()));
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
    return { error: "راجع الحقول.", fieldErrors };
  }
  const [exists] = await db.select().from(admins).where(eq(admins.email, parsed.data.email)).limit(1);
  if (exists) return { error: "يوجد حساب بهذا البريد.", fieldErrors: { email: "مستعمل" } };
  await db.insert(admins).values({
    name: parsed.data.name,
    email: parsed.data.email,
    passwordHash: await hashPassword(parsed.data.password),
    role: parsed.data.role,
  });
  revalidatePath("/admin", "layout");
  return { ok: true, message: "تم إنشاء الحساب." };
}

export async function setAdminActive(form: FormData) {
  await requireAdmin();
  const me = await getCurrentOwner();
  if (!me) return;
  const id = Number(form.get("id"));
  const active = form.get("active") === "1";
  if (id === me.id && !active) return; // never lock yourself out
  await db
    .update(admins)
    .set({ active, sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(admins.id, id));
  revalidatePath("/admin", "layout");
}

export async function changeOwnPassword(_prev: FormState, form: FormData): Promise<FormState> {
  const me = await getCurrentAdmin();
  if (!me) redirect("/admin/login");
  const current = String(form.get("current") ?? "");
  const next = String(form.get("next") ?? "");
  if (next.length < 10) return { error: "كلمة السر الجديدة 10 أحرف على الأقل.", fieldErrors: { next: "10 أحرف على الأقل" } };
  const [row] = await db.select().from(admins).where(eq(admins.id, me.id)).limit(1);
  if (!row || !(await verifyPassword(current, row.passwordHash))) {
    return { error: "كلمة السر الحالية غير صحيحة.", fieldErrors: { current: "غير صحيحة" } };
  }
  const [updated] = await db
    .update(admins)
    .set({ passwordHash: await hashPassword(next), sessionVersion: sql`${admins.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(admins.id, me.id))
    .returning();
  await startSession(updated); // other devices are signed out, this one stays in
  return { ok: true, message: "تم تغيير كلمة السر." };
}

/**
 * Blocks the connection a store order came from for IP_BLOCK_DAYS days: new orders and started
 * checkouts from it are refused. The phone number is not blocked (fake orders use other people's
 * numbers), and the order itself is left as is.
 */
export async function blockCustomer(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const orderId = Number(form.get("orderId"));
  if (!Number.isInteger(orderId)) return { error: "بيانات غير صالحة." };
  const [order] = await db.select({ ipHash: orders.ipHash }).from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) return { error: "الطلب غير موجود." };
  if (!order.ipHash) return { error: "هذا الطلب ما فيهش جهاز مسجّل (قديم ولا معمول من لوحة التحكم)." };
  const expiresAt = new Date(Date.now() + IP_BLOCK_DAYS * 86_400_000);
  await db
    .insert(blockedCustomers)
    .values({ kind: "ip", value: order.ipHash, orderId, adminName: admin.name, expiresAt })
    .onConflictDoUpdate({
      target: [blockedCustomers.kind, blockedCustomers.value],
      set: { orderId, adminName: admin.name, expiresAt, createdAt: new Date() },
    });
  revalidatePath(`/admin/orders/${orderId}`);
  return { ok: true, message: `تحظر الجهاز ${IP_BLOCK_DAYS} يوم: ما عادش ينجم يطلب من السيت.` };
}

/** Lifts the block on the connection this order came from. */
export async function unblockCustomer(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const orderId = Number(form.get("orderId"));
  if (!Number.isInteger(orderId)) return { error: "بيانات غير صالحة." };
  const [order] = await db.select({ ipHash: orders.ipHash }).from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order?.ipHash) return { error: "الطلب غير موجود." };
  await db.delete(blockedCustomers).where(and(eq(blockedCustomers.kind, "ip"), eq(blockedCustomers.value, order.ipHash)));
  revalidatePath(`/admin/orders/${orderId}`);
  return { ok: true, message: "تنحّى الحظر." };
}

/**
 * Changes an order's quantities and prices (agreed with the customer by phone) and its delivery fee.
 * The order's totals follow, so do the statistics and the driver's account. While the order still
 * holds its stock (not cancelled), the stock moves by the difference in quantity.
 */
export async function updateOrderItems(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const orderId = Number(form.get("orderId"));
  const ids = form.getAll("itemId").map(Number);
  const quantities = form.getAll("quantity").map((v) => Number(v));
  const totals = form.getAll("lineTotal").map((v) => parseTND(String(v)));
  const deliveryFee = parseTND(String(form.get("deliveryFee") ?? ""));
  if (!Number.isInteger(orderId) || ids.length === 0 || ids.length !== quantities.length || ids.length !== totals.length) {
    return { error: "بيانات غير صالحة." };
  }
  if (quantities.some((q) => !Number.isInteger(q) || q < 1 || q > 200)) return { error: "الكمية لازم تكون بين 1 و 200." };
  if (totals.some((t) => t === null) || deliveryFee === null) return { error: "اكتب السوم بالأرقام (مثلًا 220 ولا 7.5)." };

  try {
    await db.transaction(async (tx) => {
      const [order] = await tx.select({ id: orders.id, stockRestored: orders.stockRestored }).from(orders).where(eq(orders.id, orderId)).limit(1);
      if (!order) throw new Error("الطلب غير موجود.");
      const current = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
      let subtotal = 0;
      for (const [n, id] of ids.entries()) {
        const item = current.find((i) => i.id === id);
        if (!item) throw new Error("بيانات غير صالحة.");
        const quantity = quantities[n];
        const lineTotal = totals[n]!;
        const delta = quantity - item.quantity;
        // The order still holds its boxes: take the extra ones from stock, or give back the ones dropped.
        if (delta !== 0 && item.productId && !order.stockRestored) {
          const moved = await tx
            .update(products)
            .set({ stock: sql`${products.stock} - ${delta}`, updatedAt: new Date() })
            .where(delta > 0 ? and(eq(products.id, item.productId), sql`${products.stock} >= ${delta}`) : eq(products.id, item.productId));
          if (moved.rowsAffected !== 1) throw new Error(`ما فماش ستوك كافي من «${item.productName}» باش تزيد ${delta}.`);
        }
        await tx
          .update(orderItems)
          .set({ quantity, lineTotal, unitPrice: Math.round(lineTotal / quantity) })
          .where(eq(orderItems.id, id));
        subtotal += lineTotal;
      }
      // Lines not in the form (none today) keep their amounts.
      subtotal += current.filter((i) => !ids.includes(i.id)).reduce((n, i) => n + i.lineTotal, 0);
      await tx
        .update(orders)
        .set({ subtotal, deliveryFee: deliveryFee!, total: subtotal + deliveryFee!, updatedAt: new Date() })
        .where(eq(orders.id, orderId));
    });
  } catch (err) {
    return { error: err instanceof Error ? err.message : "ما تسجّلش، عاود جرّب." };
  }
  revalidatePath("/admin", "layout");
  revalidatePath("/driver");
  refreshStore();
  return { ok: true, message: "تبدّلت الكمية والسوم." };
}
