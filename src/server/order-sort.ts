import { sql } from "drizzle-orm";
import { orders } from "@/db/schema";
import { tunisDay } from "@/lib/stats";

/**
 * When an order "arrives" in the lists (dashboard and driver app), in Unix seconds: when it was
 * placed, except that a postponed order whose day has come arrives again at the start of that day
 * (00:00 Tunis time, UTC+1 all year). So on its day it rises to the top, and orders placed after
 * that come above it, like any order. Sort by it descending.
 */
export function arrivedAt(now = new Date()) {
  const today = tunisDay(now);
  return sql`case when ${orders.status} = 'postponed' and ${orders.postponedUntil} <= ${today}
    then max(${orders.createdAt}, cast(strftime('%s', ${orders.postponedUntil}) as integer) - 3600)
    else ${orders.createdAt} end`;
}

/** 1 for a postponed order whose day is still to come (or not set), else 0: those go last in the driver's list. */
export function stillPostponed(now = new Date()) {
  const today = tunisDay(now);
  return sql`case when ${orders.status} = 'postponed' and (${orders.postponedUntil} is null or ${orders.postponedUntil} > ${today}) then 1 else 0 end`;
}
