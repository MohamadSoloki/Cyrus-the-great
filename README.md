# Cyrus

Cyrus is a standalone community messenger. It runs a Rust server and opens its interface in your browser. The release executable includes the web interface and SQLite.

## Run on Windows

1. Extract the Windows x64 ZIP to a folder.
2. Double-click `cyrus.exe`. The console displays the address and opens it in your default browser. If a browser tab does not open, visit [127.0.0.1:8787](http://127.0.0.1:8787).
3. Create an account and a community. Use **Create invitation** in room details to invite another account on the same Cyrus instance. To try it locally, sign in with a second account in a separate browser profile or private window.

Keep the console open while using the app. You can close it and start Cyrus again to resume. On Windows, the default database is `%LOCALAPPDATA%\Cyrus\cyrus.sqlite3`. Back up the data directory with Cyrus stopped. The Windows executable is unsigned.

## What you can do

- Create communities and rooms, manage invitations, and assign owner, moderator, and member permissions. The creator owns the community.
- Exchange private direct messages with another Cyrus handle on the same instance.
- Send, reply to, edit, delete, and react to messages. Search the current conversation and load older messages.
- Catch up after a connection drops. The client resumes from a room revision or loads a snapshot when the revision has expired.
- Review community access from the room details and export a community's roster, room structure, and visible message history as JSON.
- Open profiles from chat and members. Customize a standard profile with an avatar and bio, or use Enhanced for a banner, palette, frame, and profile effect.
- Change light, dark, and system appearance, chat density, and text size in User settings. Use Ctrl+K or Cmd+K to find a room or direct message.
- Format chat with the composer toolbar or type Markdown directly. Cyrus supports emphasis, inline and fenced code, quotes, lists, and spoilers.

The current release focuses on text messaging. It has no voice or video calls, file uploads, or Discord account integration. Export is available to community owners. Import is a future feature.

## Build from source

Use the stable Rust toolchain. Windows builds require the Microsoft C++ build tools for the bundled SQLite dependency. The browser assets ship with the source and build into the executable.

```sh
cargo test --locked
cargo build --release --locked
cargo run --locked -- --no-open
```

Use `--bind IP:PORT` to change the listener and `--data-dir PATH` to select the database directory. Use `--no-open` to skip launching a browser.

### Share an instance

Everyone who wants to chat together needs to open the same Cyrus server. By default it accepts connections only on the host machine. To share it, put a WebSocket-capable HTTPS reverse proxy in front of the loopback listener. Forward the original Host and WebSocket upgrade headers, and run Cyrus with that exact public origin.

```sh
cyrus --bind 127.0.0.1:8787 --origin https://chat.example.org --no-open
```

Each user creates their own Cyrus account at that address. The configured public origin is used to validate browser requests and mark sign-in cookies Secure.

## Architecture

A message command and its room event commit in one SQLite transaction. The WebSocket tells authorized room clients to catch up over HTTP. The replay log retains message IDs rather than copying message bodies. The same membership rules protect room history, search, live updates, and exports. The server bounds event retention and downstream socket writes so clients can recover with a snapshot.

The project builds on the architecture study of Discord's public client artifacts and published message delivery patterns. Cyrus implements its own storage, protocol, and interface. [Discord engineering on real-time delivery](https://discord.com/blog/tracing-discords-elixir-systems-without-melting-everything)
