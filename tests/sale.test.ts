import { describe, expect, it } from "vitest";
import { SALE_ENDS_AT, timeLeft } from "@/lib/sale";

describe("sale countdown", () => {
  it("ends on 27 December at 23:59, Tunisian time", () => {
    expect(new Date(SALE_ENDS_AT).toISOString()).toBe("2026-12-27T22:59:00.000Z");
  });

  it("cuts the time left into days, hours, minutes and seconds", () => {
    expect(timeLeft(SALE_ENDS_AT, SALE_ENDS_AT - (3 * 86400 + 4 * 3600 + 5 * 60 + 6) * 1000)).toEqual({ days: 3, hours: 4, minutes: 5, seconds: 6 });
    expect(timeLeft(SALE_ENDS_AT, SALE_ENDS_AT - 1000)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 1 });
  });

  it("is over at the end, and stays over", () => {
    expect(timeLeft(SALE_ENDS_AT, SALE_ENDS_AT)).toBeNull();
    expect(timeLeft(SALE_ENDS_AT, SALE_ENDS_AT + 86400000)).toBeNull();
  });
});
