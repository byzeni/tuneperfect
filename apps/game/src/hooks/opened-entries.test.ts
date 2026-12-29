import { describe, expect, it } from "vitest";

import { createTrail } from "./opened-entries";

describe("createTrail", () => {
  it("returns to the entry that was opened", () => {
    const trail = createTrail();
    expect(trail.arrive("/home")).toBeUndefined();
    trail.open("/home", 3);
    expect(trail.arrive("/settings")).toBeUndefined();
    trail.open("/settings", 6);
    trail.arrive("/settings/usdb");

    expect(trail.arrive("/settings")).toBe(6);
    expect(trail.arrive("/home")).toBe(3);
  });

  it("starts over on a screen that's opened again", () => {
    const trail = createTrail();
    trail.open("/home", 3);
    trail.open("/settings", 6);
    trail.arrive("/home");
    trail.open("/home", 3);

    expect(trail.arrive("/settings")).toBeUndefined();
  });

  it("starts over on a form that was left by saving", () => {
    const trail = createTrail();
    trail.open("/players", 1);
    trail.open("/players/new", 4);
    expect(trail.arrive("/players")).toBe(1);
    trail.open("/players", 2);

    expect(trail.arrive("/players/new")).toBeUndefined();
  });

  it("keeps the last entry when several are used on one screen", () => {
    const trail = createTrail();
    trail.open("/settings", 1);
    trail.open("/settings", 2);
    trail.arrive("/settings/volume");

    expect(trail.arrive("/settings")).toBe(2);
  });
});
