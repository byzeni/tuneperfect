import type { Cookie } from "electron";
import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({ BrowserWindow: vi.fn(), session: {}, shell: {} }));

const { copyOf, isYoutubeCookie } = await import("./youtube-account");

it.each([
  [".youtube.com", true],
  ["accounts.youtube.com", true],
  [".google.com", false],
  ["accounts.google.com", false],
  ["notyoutube.com", false],
  ["youtube.com.evil.example", false],
])("only keeps YouTube's cookies: %s", (domain, kept) => {
  expect(isYoutubeCookie({ domain })).toBe(kept);
});

const cookie: Cookie = {
  name: "LOGIN_INFO",
  value: "x",
  domain: ".youtube.com",
  hostOnly: false,
  path: "/",
  secure: true,
  httpOnly: true,
  session: false,
  expirationDate: 2_000_000_000,
  sameSite: "no_restriction",
};

it("makes the same cookie again, or the embedded player wouldn't get it", () => {
  expect(copyOf(cookie)).toEqual({
    url: "https://youtube.com/",
    name: "LOGIN_INFO",
    value: "x",
    domain: ".youtube.com",
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "no_restriction",
    expirationDate: 2_000_000_000,
  });
});

it("keeps a cookie of one host to that host", () => {
  expect(copyOf({ ...cookie, domain: "accounts.youtube.com", hostOnly: true })).not.toHaveProperty("domain");
});
