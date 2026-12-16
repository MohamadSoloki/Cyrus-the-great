# Running Cyrus for your friends

This folder holds everything needed to run one Cyrus server that about twenty people use from their phones and computers. Nothing here is required to try Cyrus on your own computer.

The files were written from the documentation of Caddy, coturn and systemd. They have not been run on a real server yet, so test with the checklist at the bottom before relying on them.

## Choose where it runs

The same files work in all three places. Decide later; nothing in the app depends on the choice.

| Where | Good for | Watch out for |
| --- | --- | --- |
| A rented server (VPS) | Always on, reachable from anywhere. Best choice if people are away from the café. | Pick one in a country your friends can reach when international internet is cut. |
| A computer at home or the café with a public IP address | Free, and the data stays with you. | Many home internet plans share one public address between customers (CGNAT); ask the provider for a public address. The computer must stay on. |
| The same Wi-Fi only | Works with no internet at all. | Only people on that network can connect. |

## Steps (Linux server)

1. Copy the `cyrus` program to `/usr/local/bin/cyrus`.
2. `mkdir /etc/cyrus`, copy `cyrus.env.example` to `/etc/cyrus/cyrus.env`, fill it in and run `chmod 600 /etc/cyrus/cyrus.env`.
3. Copy `cyrus.service` to `/etc/systemd/system/` and run `systemctl daemon-reload && systemctl enable --now cyrus`.
4. Install Caddy and start it with the `Caddyfile` here (`CYRUS_HOST=<address> caddy run --config Caddyfile`, or let your Caddy service read it).
5. For voice across routers: install coturn and use `turnserver.conf`. Use the same secret in both files.
6. Open the firewall for `443/tcp`, `3478/udp`, `3478/tcp` and `49152-49251/udp`, and nothing else. Cyrus itself listens only on `127.0.0.1:8787`.

On Windows, run `cyrus.exe` with the same options and set the same names as system environment variables (`setx CYRUS_JOIN_CODE "..." /M`). Start it and Caddy at boot with Task Scheduler. coturn does not run well on Windows, so on a Windows host either use the same Wi-Fi only (phones connect to each other directly without TURN), or run coturn on a small rented server and point `CYRUS_TURN_URLS` at it.

## HTTPS on a local network or an IP address

With `tls internal`, Caddy makes its own certificate authority. Every device must trust it once, or the browser blocks the microphone.

- The certificate to install is `root.crt`. On Linux it is at `/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt`; on Windows at `%APPDATA%\Caddy\pki\authorities\local\root.crt`.
- iPhone: send `root.crt` to the phone (AirDrop or a download), open it, install it under Settings > General > VPN & Device Management, then turn it on under Settings > General > About > Certificate Trust Settings.
- Android: Settings > Security > Encryption & credentials > Install a certificate > CA certificate.
- Windows and macOS: double-click `root.crt` and add it to the trusted root store.

With a real domain, remove `tls internal`; nothing has to be installed on the devices.

## Who can join

Set `CYRUS_JOIN_CODE`. People who open the address can sign in, but cannot create an account without the code. Share it privately. To lock the door again, change the code and restart Cyrus; existing accounts keep working.

## Checklist before you rely on it

- [ ] Open the address on a phone and a computer: the lock icon is shown and there is no certificate warning.
- [ ] Create an account with a wrong join code (refused) and with the right one (works).
- [ ] Two people on different networks join one voice room and hear each other.
- [ ] Turn off the server's international internet (or block everything except your own network) and repeat the voice test. If voice fails only now, the STUN/TURN setting still points to Google or Cloudflare.
- [ ] Stop Cyrus, look in the data folder under `backups/` for a recent copy of `cyrus.sqlite3`, and test restoring it on another computer.
- [ ] `systemctl status cyrus caddy coturn` shows all three running after a reboot.
- [ ] Only the ports listed above answer from outside (`nmap <address>` from another network).

## Keeping it safe

- Use long, unique passwords, and ask your friends to as well.
- Keep the operating system, Caddy and coturn updated. Run `cargo audit` on new versions of Cyrus before you deploy them.
- Treat `/etc/cyrus/cyrus.env` and the data folder as secrets: they hold the join code, the TURN secret and everyone's messages. Messages between two people are end-to-end encrypted; community rooms and group chats are not, so anyone with the server's disk can read those.
