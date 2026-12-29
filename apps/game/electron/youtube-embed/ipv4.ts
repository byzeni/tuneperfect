import http from "node:http";
import net from "node:net";

import type { Session } from "electron";

/** What the player loads its page, its checks and its videos from. Videos only play from the address that asked for them. */
const YOUTUBE_HOSTS = ["youtube.com", "youtube-nocookie.com", "googlevideo.com", "www.google.com"];
const PROBE_HOST = "www.youtube.com";
const PROBE_TIMEOUT_MS = 3000;

export const isYoutubeHost = (host: string) =>
  YOUTUBE_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));

/** Sends YouTube's hosts through the proxy on `port`, everything else as before. */
export function proxyScript(port: number): string {
  const matches = YOUTUBE_HOSTS.map((host) => `host === "${host}" || dnsDomainIs(host, ".${host}")`).join(" || ");
  return `function FindProxyForURL(url, host) { return ${matches} ? "PROXY 127.0.0.1:${port}" : "DIRECT"; }`;
}

export type Connect = (host: string, port: number, family: 4 | 6) => net.Socket;
const connectTo: Connect = (host, port, family) => net.connect({ host, port, family });

/**
 * A tunnel on loopback that connects over IPv4 only. Chromium can't be told to for some hosts. Other local processes
 * reach it too, so it only leads to YouTube.
 */
export async function startIpv4Proxy(connect: Connect = connectTo): Promise<http.Server> {
  const server = http.createServer((_request, response) => response.writeHead(405).end());
  server.on("connect", (request, client, head) => {
    client.on("error", () => {});
    const target = URL.parse(`http://${request.url}`);
    if (!target || !isYoutubeHost(target.hostname) || !request.url?.endsWith(":443")) {
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const upstream = connect(target.hostname, 443, 4);
    upstream.once("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
    upstream.on("close", () => client.destroy());
    client.on("close", () => upstream.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server;
}

function reaches(connect: Connect, family: 4 | 6): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(PROBE_HOST, 443, family);
    const done = (reached: boolean) => {
      clearTimeout(timeout);
      socket.destroy();
      resolve(reached);
    };
    const timeout = setTimeout(() => done(false), PROBE_TIMEOUT_MS);
    socket.once("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

/**
 * Switches YouTube to IPv4 and back. YouTube blocks single addresses it takes for bots, and at home every device has
 * an IPv6 address of its own but shares the IPv4 one, so the other may still work.
 *
 * Resolves with whether YouTube now goes another way than before. It doesn't without both kinds of address, or
 * when the system already has a proxy for it.
 */
export function createYoutubeIpv4(session: Pick<Session, "resolveProxy" | "setProxy">, connect: Connect = connectTo) {
  let proxy: Promise<http.Server> | undefined;

  return async (on: boolean): Promise<boolean> => {
    if (!on) {
      await session.setProxy({ mode: "system" });
      return true;
    }
    if ((await session.resolveProxy(`https://${PROBE_HOST}`)) !== "DIRECT") return false;
    const reached = await Promise.all([reaches(connect, 4), reaches(connect, 6)]);
    if (reached.includes(false)) return false;

    proxy ??= startIpv4Proxy(connect);
    const { port } = (await proxy).address() as net.AddressInfo;
    const script = Buffer.from(proxyScript(port)).toString("base64");
    await session.setProxy({
      mode: "pac_script",
      pacScript: `data:application/x-ns-proxy-autoconfig;base64,${script}`,
    });
    return true;
  };
}
