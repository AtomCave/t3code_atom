// oxlint-disable effecttsgo/node-builtin-import -- HTTP 101 hands ownership of the raw TLS stream to the TCP forwarder.
// oxlint-disable effecttsgo/global-timers -- These deadlines are cancelled synchronously from socket callbacks.
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import type * as NodeStream from "node:stream";
import type { AtomRelayConfig, AtomRelayState } from "@t3tools/contracts/ipc";

const PROTOCOL = "atom-relay-v1";
const SPARE = 4;
const LIMIT = 48;

export function startAtomRelay(config: AtomRelayConfig, port: number) {
  let stopped = false;
  let status: AtomRelayState["status"] = "connecting";
  let retry: ReturnType<typeof setTimeout> | undefined;
  let backoff = 1000;
  let waiting = 0;
  let ready = 0;
  const connections = new Set<() => void>();

  function refill() {
    retry = undefined;
    while (!stopped && waiting < SPARE && connections.size < LIMIT) open();
  }

  function open() {
    waiting++;
    const req = NodeHttps.request(new URL("/_atom/desktop", config.origin), {
      agent: false,
      headers: {
        Authorization: `Bearer ${config.key}`,
        Connection: "Upgrade",
        Upgrade: PROTOCOL,
      },
    });
    let tunnel: NodeStream.Duplex | undefined;
    let backend: NodeNet.Socket | undefined;
    const timer = setTimeout(() => close(), 15_000);

    function close(rejected = false) {
      if (!connections.delete(close)) return;
      clearTimeout(timer);
      if (!backend) waiting--;
      if (tunnel) ready--;
      backend?.destroy();
      tunnel?.destroy();
      req.destroy();
      if (stopped) return;
      if (ready === 0) status = rejected ? "rejected" : "offline";
      if (backend) {
        if (!retry) refill();
      } else if (!retry) {
        retry = setTimeout(refill, rejected ? 60_000 : backoff);
        backoff = Math.min(backoff * 2, 30_000);
      }
    }

    connections.add(close);
    req.once("error", () => close());
    req.once("response", (response) => {
      response.destroy();
      close(response.statusCode === 401 || response.statusCode === 403);
    });
    req.once("upgrade", (response, socket, head) => {
      if (stopped || !connections.has(close) || response.headers.upgrade !== PROTOCOL) {
        socket.destroy();
        close();
        return;
      }
      tunnel = socket;
      ready++;
      status = "online";
      backoff = 1000;
      socket.once("error", () => close());
      socket.once("close", () => close());
      clearTimeout(timer);
      // A proxy may coalesce the protocol switch, heartbeats and the first request.
      const idle = setTimeout(() => close(), 55_000);
      socket.once("close", () => clearTimeout(idle));
      function begin(data: Buffer) {
        idle.refresh();
        let offset = 0;
        while (data[offset] === 0x50) offset++; // P (heartbeat)
        if (offset === data.length) return;
        if (data[offset] !== 0x44) return close(); // D (data)
        clearTimeout(idle);
        socket.off("data", begin);
        socket.pause();
        waiting--;
        backend = NodeNet.connect({ host: "127.0.0.1", port });
        backend.once("error", () => close());
        backend.once("close", () => close());
        backend.setNoDelay(true);
        if (offset + 1 < data.length) socket.unshift(data.subarray(offset + 1));
        socket.pipe(backend);
        backend.pipe(socket);
        if (!retry) refill();
      }
      socket.on("data", begin);
      if (head.length) begin(head);
    });
    req.end();
  }

  refill();
  return {
    state: (): AtomRelayState => ({ origin: config.origin, status }),
    stop() {
      stopped = true;
      clearTimeout(retry);
      for (const close of connections) close();
    },
  };
}
