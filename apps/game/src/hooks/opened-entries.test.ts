import { describe, expect, it } from "vitest";

import { createTrail, returnIndex } from "./opened-entries";

describe("createTrail", () => {
  it("returns to the entry that was opened", () => {
    const trail = createTrail();
    expect(trail.arrive("/home")).toBeUndefined();
    trail.open("/home", { index: 3 });
    expect(trail.arrive("/settings")).toBeUndefined();
    trail.open("/settings", { index: 6 });
    trail.arrive("/settings/usdb");

    expect(trail.arrive("/settings")).toEqual({ index: 6 });
    expect(trail.arrive("/home")).toEqual({ index: 3 });
  });

  it("starts over on a screen that's opened again", () => {
    const trail = createTrail();
    trail.open("/home", { index: 3 });
    trail.open("/settings", { index: 6 });
    trail.arrive("/home");
    trail.open("/home", { index: 3 });

    expect(trail.arrive("/settings")).toBeUndefined();
  });

  it("starts over on a form that was left by saving", () => {
    const trail = createTrail();
    trail.open("/players", { index: 1 });
    trail.open("/players/new", { index: 4 });
    expect(trail.arrive("/players")).toEqual({ index: 1 });
    trail.open("/players", { index: 2 });

    expect(trail.arrive("/players/new")).toBeUndefined();
  });

  it("keeps the last entry when several are used on one screen", () => {
    const trail = createTrail();
    trail.open("/settings", { index: 1 });
    trail.open("/settings", { index: 2 });
    trail.arrive("/settings/volume");

    expect(trail.arrive("/settings")).toEqual({ index: 2 });
  });
});

describe("returnIndex", () => {
  const cards = (...ids: string[]) => ids.map((id) => ({ id, add: id.startsWith("add") }));

  it("stays on the opened card", () => {
    expect(returnIndex(cards("a", "b", "add"), { index: 1, id: "b" })).toBe(1);
    expect(returnIndex(cards("a", "add", "add-phone"), { index: 2, id: "add-phone" })).toBe(2);
  });

  it("follows the opened card when others come or go", () => {
    expect(returnIndex(cards("b", "add"), { index: 1, id: "b" })).toBe(0);
  });

  it("goes to the card that was added, whichever way", () => {
    expect(returnIndex(cards("a", "new", "add", "add-phone"), { index: 1, id: "add" })).toBe(1);
    expect(returnIndex(cards("a", "new", "add", "add-phone"), { index: 2, id: "add-phone" })).toBe(1);
  });

  it("goes to the next card when the opened one is gone", () => {
    expect(returnIndex(cards("a", "c", "add"), { index: 1, id: "b" })).toBe(1);
  });
});
