# Guide for AI coding agents

This file is for Claude, Codex, ChatGPT and any other agent working in this repository. It is also read by people.

## What this is

Cyrus is a self-hosted messenger that mixes Discord-style communities with Telegram-style chats. It is a personal project for the owner and his friends, not a public service. The name will change to "mamadgeram" in a future update, and there is no separate Cyrus visual identity to protect. The owner writes Persian; replies to him go in Persian. The interface stays English for now, and chat text uses Vazirmatn.

## Layout

- `src/`: Rust (axum, SQLite through rusqlite, tokio). `api.rs` holds the routes, `store.rs` the database access, `voice.rs` the voice rooms, `preview.rs` link previews, `update/` in-app updates.
- `web/`: the whole interface in plain JavaScript and CSS, with no build step and no external scripts or fonts. Files are embedded into the binary with `include_str!` or `include_bytes!`, and each one needs a route in `src/main.rs`. Scripts are classic scripts that share one scope, so the order in `web/index.html` matters.
- `desktop/`: the Windows shell around WebView2. `android/`: the Android WebView wrapper. `deploy/`: Caddy, systemd and coturn files for a server. `docs/`: notes in Persian. `scripts/`: end-to-end tests.

## Rules that are easy to break

- The content security policy is strict: no inline script or style, no external hosts, no `data:` images. Bundle anything new and serve it from the app.
- Any new input from a user is checked on the server. Rate limits go through `app.limits.hit`. Do not weaken the SSRF guard in `preview.rs`.
- Both layouts must keep working: Discord style (default) and Telegram style (`data-layout="telegram"` on the root element, chosen in Settings > Appearance). Do not remove either one.
- Never put passwords, keystores or tokens in the repository, in commits or in chat. Android signing secrets live only in GitHub.

## Build and test

- `cargo build` and `cargo test`. Clippy has one old `collapsible_if` warning.
- Run a server on an empty data directory, then run a script: `./target/debug/cyrus --data-dir /tmp/dt --no-open` and `node scripts/e2e-chat.js`. The scripts use Playwright and register fixed accounts, so start each one on a fresh data directory. `e2e-joincode.js` needs `CYRUS_JOIN_CODE=friends-only-1` set on the server.
- Voice tests need a fake microphone, which the scripts request from Chromium.
- Check the interface at a desktop width and at 390 px, in the dark and the light theme.

## Versions and releases

- The version lives in `Cargo.toml` and `Cargo.lock`. From 0.9.0 on, bump only the patch number (0.9.1, 0.9.2, and so on), never 0.10.0.
- A release is published from the Actions tab by running the release workflow from `main` with a new tag. A tag that already exists on another commit fails.
- The owner merges pull requests himself. Do not merge into `main`, and do not force-push a branch unless he asks for that exact action by name.
- End commits with the attribution lines the session gives you.
