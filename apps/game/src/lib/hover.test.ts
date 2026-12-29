import { describe, expect, it, vi } from "vitest";

import { selectOnHover } from "./hover";

describe("selectOnHover", () => {
  const send = (type: string, movementX: number, movementY: number) => {
    const select = vi.fn();
    selectOnHover(select)({ type, movementX, movementY });
    return select;
  };

  it("selects when the pointer moves", () => {
    expect(send("pointermove", 1, 0)).toHaveBeenCalledOnce();
    expect(send("pointermove", 0, -1)).toHaveBeenCalledOnce();
  });

  it("ignores a still pointer that something moved under", () => {
    expect(send("pointermove", 0, 0)).not.toHaveBeenCalled();
  });

  it("selects on a press without moving", () => {
    expect(send("pointerdown", 0, 0)).toHaveBeenCalledOnce();
  });
});
