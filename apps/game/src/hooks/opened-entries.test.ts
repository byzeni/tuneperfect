import { describe, expect, it } from "vitest";

import { createTrail, returnIndex, returnPosition } from "./opened-entries";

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
  const cards = (...ids: string[]) => ids.map((id) => ({ id }));

  it("stays on the opened card when others come or go", () => {
    expect(returnIndex(cards("a", "b", "add"), { index: 1, id: "b" })).toBe(1);
    expect(returnIndex(cards("b", "add"), { index: 1, id: "b" })).toBe(0);
    expect(returnIndex(cards("a", "new", "add", "add-phone"), { index: 2, id: "add-phone" })).toBe(3);
  });

  it("goes to the next card when the opened one is gone", () => {
    expect(returnIndex(cards("a", "c", "add"), { index: 1, id: "b" })).toBe(1);
  });
});

describe("returnPosition", () => {
  it("follows the opened entry", () => {
    expect(returnPosition(["General", "Volume", "USDB"], { index: 3, id: "USDB" })).toBe(2);
  });

  it("starts at the top instead of on what replaced the entry", () => {
    expect(returnPosition([undefined, "Restart", "Continue"], { index: 1, id: "Start" })).toBeUndefined();
  });

  it("goes by the position without a plain label", () => {
    expect(returnPosition([undefined, undefined], { index: 1 })).toBe(1);
  });
});
