# Atom Relay

Atom Relay connects one Windows T3 Code desktop to an HTTPS origin you operate. The desktop makes outbound connections. Android uses the normal T3 pairing, session and WebSocket APIs. You can keep LAN access and T3 Connect off. The computer must stay awake and the desktop app must be running.

## Pair a phone

1. On Windows, select the local machine under **Settings → Sharing & access**. Choose **Self-hosted relay → Set up**. Enter the dedicated HTTPS origin and the 64-character key from the server. Windows encrypts the configuration with Electron safe storage.
2. When connected, select **Pair phone** beside the relay. Review the permissions and select **Generate QR code**. The QR code uses the selected relay even if the computer also has LAN or Tailscale addresses.
3. On Android, open **Add environment**, scan the one-time QR code and tap the checkmark in the upper right. For manual setup choose **Use self-hosted relay**, check the address and enter the one-time pairing code. If the machine is already on the phone, use **Settings → Environments → machine → Add route** and move that route above T3 Connect.
4. **Disconnect** closes the tunnels and keeps the key encrypted on this PC, including after a restart. Choose **Reconnect** to resume or **Forget key** to delete the saved key. Revoke a lost phone separately under **Sharing & access**. To replace a compromised key, rotate the server key, restart the service, then enter the new key under **Relay settings** on Windows.

## Run on Ubuntu

Use a dedicated DNS record pointing directly to this machine. Configure an HTTPS certificate and its renewal for that name. Only Nginx needs to accept public traffic. Keep both relay ports on loopback.

Build with current stable Rust from this directory. The service uses systemd and reads a root-only environment file. The setup below preserves a key that already exists.

```sh
cargo test --locked
cargo build --release --locked
sudo install -m 0755 target/release/atom-relay /usr/local/bin/
sudo install -d -m 0755 /etc/atom-relay
sudo sh -c 'umask 077; test -e /etc/atom-relay/relay.env || printf "ATOM_RELAY_KEY=%s\n" "$(openssl rand -hex 32)" > /etc/atom-relay/relay.env'
sudo install -m 0644 deploy/atom-relay.service /etc/systemd/system/
sudo install -m 0644 deploy/nginx.conf /etc/atom-relay/
sudo systemctl daemon-reload
sudo systemctl enable --now atom-relay
```

Copy [deploy/site.conf](deploy/site.conf) to a new Nginx site, replacing `relay.example.com` with the actual hostname and checking both certificate paths. Keep the port 80 ACME challenge handler if your certificate uses webroot renewal. Enable the site, run `sudo nginx -t` and reload Nginx. Use a separate pair of ports and a separate instance for another PC. The current binary uses fixed ports.

An unauthenticated request to `/_atom/desktop` should return 401. Once the desktop has connected, `/.well-known/t3/environment` should return that machine's public descriptor. A 503 there means no tunnel was available. Check `systemctl status atom-relay` and the desktop connection status.

If scanning succeeds but the phone cannot fetch the descriptor, open that HTTPS endpoint on the phone before creating another code. The desktop's connection only confirms its own route. Check DNS, the certificate chain and the hosting provider's domain requirements, including ICP filing and provider registration for deployments in mainland China.

## Trust and transport

The TLS endpoint can read and change traffic, including pairing credentials. Only use a trusted server. Anyone reaching the public origin can reach the same HTTP surface as a T3 Code client. T3 Code authenticates each device. Keep the host key, pairing links, session tokens and WebSocket query strings out of logs.

Nginx sends the exact host registration path to port 8781 and other requests to port 8780 over HTTP/1.1. The host registers with a bearer key and an `atom-relay-v1` HTTP upgrade. Idle sockets receive `P` heartbeats. After a single `D` byte, the connection carries opaque bytes in both directions, including WebSocket upgrades and binary attachments. The Windows connector always targets the current local T3 backend on loopback. The desktop replenishes spare connections and reconnects on failure.
