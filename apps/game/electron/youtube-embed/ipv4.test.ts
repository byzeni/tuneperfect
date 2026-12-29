import http from "node:http";
import net from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { type Connect, createYoutubeIpv4, isYoutubeHost, startIpv4Proxy } from "./ipv4";

const servers: (http.Server | net.Server)[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

const portOf = (server: net.Server) => (server.address() as net.AddressInfo).port;

/** Answers like YouTube would, and stands in for it. */
async function upstream() {
  const server = net.createServer((socket) => socket.on("error", () => {}).pipe(socket));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return portOf(server);
}

function tunnel(port: number, target: string) {
  return new Promise<{ status: number; socket: net.Socket }>((resolve, reject) => {
    http
      .request({ host: "127.0.0.1", port, method: "CONNECT", path: target })
      .on("connect", (response, socket) => resolve({ status: response.statusCode ?? 0, socket }))
      .on("error", reject)
      .end();
  });
}

describe("isYoutubeHost", () => {
  it.each(["www.youtube.com", "youtube-nocookie.com", "rr1---sn-4g5e6nsz.googlevideo.com"])("takes %s", (host) => {
    expect(isYoutubeHost(host)).toBe(true);
  });
  it.each(["notyoutube.com", "youtube.com.evil.example", "accounts.google.com", "localhost"])("leaves %s", (host) => {
    expect(isYoutubeHost(host)).toBe(false);
  });
});

describe("IPv4 proxy", () => {
  it("tunnels to YouTube over IPv4", async () => {
    const youtube = await upstream();
    const connect = vi.fn<Connect>(() => net.connect(youtube, "127.0.0.1"));
    const proxy = await startIpv4Proxy(connect);
    servers.push(proxy);

    const { status, socket } = await tunnel(portOf(proxy), "www.youtube.com:443");
    expect(status).toBe(200);
    expect(connect).toHaveBeenCalledWith("www.youtube.com", 443, 4);
    socket.write("hello");
    expect(String(await new Promise((resolve) => socket.once("data", resolve)))).toBe("hello");
    socket.destroy();
  });

  it.each(["evil.example:443", "www.youtube.com:22", "127.0.0.1:443"])("leads nowhere else: %s", async (target) => {
    const connect = vi.fn<Connect>();
    const proxy = await startIpv4Proxy(connect);
    servers.push(proxy);

    const { status, socket } = await tunnel(portOf(proxy), target);
    expect(status).toBe(403);
    expect(connect).not.toHaveBeenCalled();
    socket.destroy();
  });
});

describe("createYoutubeIpv4", () => {
  async function setup({ system = "DIRECT", families = [4, 6] } = {}) {
    const youtube = await upstream();
    const closed = await upstream();
    servers.pop()!.close();
    const session = { resolveProxy: vi.fn(async () => system), setProxy: vi.fn(async () => {}) };
    const connect: Connect = (_host, _port, family) =>
      net.connect(families.includes(family) ? youtube : closed, "127.0.0.1");
    return { session, useIpv4: createYoutubeIpv4(session, connect) };
  }

  it("switches YouTube over and back", async () => {
    const { session, useIpv4 } = await setup();

    expect(await useIpv4(true)).toBe(true);
    expect(session.setProxy).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "pac_script" }));
    await useIpv4(false);
    expect(session.setProxy).toHaveBeenLastCalledWith({ mode: "system" });
  });

  it.each([
    ["there is no IPv6 to switch from", { families: [4] }],
    ["there is no IPv4 to switch to", { families: [6] }],
    ["the system has a proxy", { system: "PROXY proxy.example:8080" }],
  ])("changes nothing when %s", async (_, options) => {
    const { session, useIpv4 } = await setup(options);

    expect(await useIpv4(true)).toBe(false);
    expect(session.setProxy).not.toHaveBeenCalled();
  });
});
