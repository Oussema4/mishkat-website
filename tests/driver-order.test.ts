import { describe, expect, it } from "vitest";
import { arrange, mergeSequence, moveItem } from "@/lib/driver-order";

const o = (id: number, waiting = false) => ({ id, waiting });
const ids = (list: { id: number }[]) => list.map((x) => x.id);

describe("the driver's own order", () => {
  it("changes nothing until he has arranged something", () => {
    expect(ids(arrange([o(5), o(4), o(3, true)], []))).toEqual([5, 4, 3]);
  });

  it("follows his list, whatever has left it since", () => {
    expect(ids(arrange([o(5), o(4), o(3)], [3, 99, 5, 4]))).toEqual([3, 5, 4]);
  });

  it("shows an order just given to him on top", () => {
    expect(ids(arrange([o(7), o(6), o(5), o(4)], [4, 5]))).toEqual([7, 6, 4, 5]);
  });

  it("keeps postponed orders at the bottom, even one he had placed", () => {
    expect(ids(arrange([o(5), o(4), o(3, true), o(2, true)], [3, 4, 5]))).toEqual([4, 5, 3, 2]);
  });

  it("moves only the orders on screen when a day filter hides the rest", () => {
    expect(mergeSequence([1, 2, 3, 4, 5], [4, 2])).toEqual([1, 4, 3, 2, 5]);
  });

  it("ignores repeated ids and orders that aren't his", () => {
    expect(mergeSequence([1, 2, 3], [3, 3, 77, 1])).toEqual([3, 2, 1]);
  });

  it("moves an item up or down", () => {
    expect(moveItem([1, 2, 3, 4], 0, 2)).toEqual([2, 3, 1, 4]);
    expect(moveItem([1, 2, 3, 4], 3, 0)).toEqual([4, 1, 2, 3]);
  });
});
