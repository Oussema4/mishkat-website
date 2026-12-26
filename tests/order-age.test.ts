import { describe, expect, it } from "vitest";
import { ageLabel, daysOld, isOldNew } from "@/lib/order-age";

const now = new Date("2026-12-26T11:00:00+01:00");
const at = (s: string) => new Date(`${s}+01:00`);

describe("age of a new order", () => {
  it("counts calendar days in Tunis time", () => {
    expect(daysOld(at("2026-12-26T00:05:00"), now)).toBe(0);
    expect(daysOld(at("2026-12-25T23:55:00"), now)).toBe(1);
    expect(daysOld(at("2026-12-22T21:39:00"), now)).toBe(4);
    expect(daysOld(at("2026-12-27T10:00:00"), now)).toBe(0);
  });

  it("sets apart only orders still new after three days", () => {
    expect(isOldNew({ status: "new", createdAt: at("2026-12-25T13:10:00") }, now)).toBe(false);
    expect(isOldNew({ status: "new", createdAt: at("2026-12-24T00:10:00") }, now)).toBe(false);
    expect(isOldNew({ status: "new", createdAt: at("2026-12-23T23:50:00") }, now)).toBe(true);
    expect(isOldNew({ status: "confirmed", createdAt: at("2026-12-01T10:00:00") }, now)).toBe(false);
  });

  it("writes the age in words", () => {
    expect(ageLabel(3)).toBe("عندو 3 أيام");
    expect(ageLabel(12)).toBe("عندو 12 يوم");
  });
});
