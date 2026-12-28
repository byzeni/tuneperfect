import { describe, expect, it, vi } from "vitest";

import { YoutubeBlock } from "./youtube-block";

const setup = (switches = true) => {
  const useIpv4 = vi.fn(async (on: boolean) => !on || switches);
  return { useIpv4, block: new YoutubeBlock(useIpv4) };
};

describe("YoutubeBlock", () => {
  it("tries a refused video once more over IPv4, then goes back", async () => {
    const { block, useIpv4 } = setup();

    expect(await block.retry(150)).toBe(true);
    expect(await block.retry(150)).toBe(false);
    expect(useIpv4.mock.calls).toEqual([[true], [false]]);
    expect(await block.retry(150)).toBe(true);
  });

  it("goes back when IPv4 stops working in another way", async () => {
    const { block, useIpv4 } = setup();
    await block.retry(150);

    expect(await block.retry(undefined)).toBe(false);
    expect(useIpv4).toHaveBeenLastCalledWith(false);
  });

  it("doesn't try again when IPv4 changes nothing or can't be used", async () => {
    expect(await setup(false).block.retry(150)).toBe(false);
    expect(await new YoutubeBlock(() => Promise.reject(new Error("no"))).retry(150)).toBe(false);
  });

  it("leaves other errors alone", async () => {
    const { block, useIpv4 } = setup();

    expect(await block.retry(100)).toBe(false);
    expect(useIpv4).not.toHaveBeenCalled();
  });

  it("suspects a block after three different refused songs in a row", () => {
    const { block } = setup();

    expect(["a", "a", "a", "b"].map((id) => block.failed(id, 150))).toEqual([false, false, false, false]);
    expect(block.failed("removed", 100)).toBe(false);
    expect(block.failed("c", 101)).toBe(true);
    block.played();
    expect(block.failed("d", 150)).toBe(false);
  });
});
