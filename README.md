# Cyrus

Cyrus is a standalone community messenger. The Windows application opens its own window and runs the Rust service inside the application. The executable includes the interface and SQLite.

## Run on Windows

1. Download `Cyrus-X.Y.Z-Setup.exe` from the latest release and run it. It installs for your account without an administrator prompt and adds Start menu and desktop shortcuts. Uninstall it from Windows Settings → Apps; your chats stay in `%LOCALAPPDATA%\Cyrus`.
2. Open Cyrus from the shortcut. Prefer a portable copy? Extract the Windows x64 ZIP and double-click `cyrus.exe` instead.
3. Cyrus opens its window. Windows uses [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/#download) to display the interface inside the application.
4. Sign in with an existing account or create one. Use **Create invitation** in room details to invite another account on the same Cyrus instance. To try it locally with a second account, open [127.0.0.1:8787](http://127.0.0.1:8787) in a browser while Cyrus is running.

Opening Cyrus while it is already running brings its window forward. The title bar takes the color of the current theme. Closing the Cyrus window hides it in the tray; **Quit Cyrus** in the tray menu stops the local service. On Windows, the default database is `%LOCALAPPDATA%\Cyrus\cyrus.sqlite3`. When upgrading from the browser-based version, close the old console first and sign in once in the new window. Your existing account and chats use the same local database. Back up the data directory with Cyrus stopped. The Windows executable is unsigned.

### In-app updates

Cyrus 0.3.0 and newer check the official GitHub Releases page when you open the workspace. When a newer, verified Windows package is ready, a centered **Update available** box opens once each time you launch Cyrus, with **Update now** and **Later**. If you choose Later and close Cyrus, the box returns on the next launch. Update now downloads, verifies, installs, and restarts Cyrus. You can also update from **Settings > Cyrus updates**. Version 0.6.0 and newer open the updated Cyrus window after installation. Your data stays in the same folder.

Install 0.3.0 manually if you are upgrading from 0.2.0 or earlier. Close the older executable before copying in the new one. The in-app installer is available for the local Windows x64 build in a writable folder. Shared server instances use the owner's normal deployment process.

## Run on Linux

1. Download `Cyrus-X.Y.Z-linux-x64.tar.gz` from the latest release, extract it, and run `./install.sh` inside the folder. It installs for your account without root, adds Cyrus to your applications menu, and `./install.sh --uninstall` removes it.
2. Open Cyrus from the menu or run `cyrus`. With Chrome, Chromium, Edge, or Brave installed, Cyrus opens in its own window without browser tabs, keeps its own browser profile, and stops when you close that window. Otherwise it opens your default browser and keeps running until you press Ctrl+C.
3. Chats live in `~/.local/share/cyrus` (or `$XDG_DATA_HOME/cyrus`). Back them up with Cyrus stopped. A `data` folder next to where you start Cyrus from, created by earlier versions, is still used if it exists. The binary needs only the standard C library, built against the one on the CI runner (Ubuntu), so very old distributions may need a source build.

On a headless server, run `cyrus --no-open --bind 127.0.0.1:8787 --origin https://your.domain` behind an HTTPS reverse proxy. There is no in-app updater on Linux; download a newer package and run `./install.sh` again.

## Run on Android

1. Download `Cyrus-X.Y.Z-android.apk` and open it on a device with Android 8.0 or later. If Android asks, allow APK installation from the app that opened the file.
2. Open **Cyrus** and enter your Cyrus server's HTTPS address. On the next launch, Cyrus reconnects to the saved server. Open **Server options** and choose **Change server** to switch instances.
3. Use your account on that server to access your communities, messages, and profiles. Choose **Join voice** or **Join muted** to enter a call. Allow microphone and camera access when you want to use those devices.

The APK is a client for a [shared Cyrus instance](#share-an-instance). The phone must be able to reach that instance over HTTPS with a certificate Android trusts. Your account is specific to the server you enter. Keep Android System WebView updated. Android can participate in calls and watch streams sent by desktop users. Starting a phone screen share is unavailable in Android WebView. Keep Cyrus open for active calls.

## What you can do

- Create communities and rooms, manage invitations, and assign owner, moderator, and member permissions. The creator owns the community.
- Exchange private direct messages with another Cyrus handle on the same instance.
- Send, reply to, edit, delete, forward, and pin messages. React with one of 12 emoji, and add several different reactions to one message. Search the current conversation and load older messages.
- The direct message list works like Telegram: each chat shows the last message and its time, sorts by recent activity, and shows an unread count. Rooms show an unread count and a red badge when someone mentioned you.
- Type `@handle` to mention a community member; the composer suggests members as you type. See "Name is typing…" while someone writes, and record voice messages (up to 10 minutes) with the microphone button.
- Create group chats of up to 10 people with the group button above the direct message list; anyone in a group can add people or leave. Call from any direct message or group with the speaker button in its header: the call opens above the conversation, others see "Call in progress" and get a notification. Calls are peer to peer, so they hold up to 4 people.
- Direct messages between two people are end-to-end encrypted. Each browser makes a key pair on first sign-in; the server stores the public key and sees ciphertext. The lock in the conversation header shows the state and a safety number to compare with your contact. Your private key is also stored on the server, locked with your account password, and opens by itself when you sign in on any device, so there is nothing to export or import. Because the server sees your password at sign-in, a server you do not trust could open the key; a leaked database alone cannot. **Settings, Encryption** shows the state and offers a reset if a device cannot open the key. Limits: files, voice messages and group chats are not encrypted; the server still sees who talks to whom and when; losing every copy of your key loses your encrypted history; encryption needs `localhost` or HTTPS (it is off in the Android app when it connects over plain HTTP); search in an encrypted chat covers only the messages loaded on screen.
- Search all your conversations at once from the search dialog. A message with replies shows "N replies"; open it to read the thread and answer in it. Links in messages get a preview card (title and description only); Cyrus fetches the page on the server, refuses private and local addresses, and skips encrypted chats.
- Drafts follow you between devices (not in encrypted chats). The clock next to the message box sends a message later, up to 30 days ahead, even if you are offline; **Scheduled messages** in the conversation details lists and cancels them.
- Status dots show who is online, idle, on do not disturb, or offline (someone who picks Invisible looks offline). Set your status and a short note in User settings, under **Status & alerts**.
- People in a voice channel get a green ring while they talk (you see it for people in your own call). Hover a person in the sidebar to highlight them, click for their profile, or right-click for profile, mention, message, personal volume and (for owners and moderators) roles and permissions. On your own entry the menu offers Edit profile.
- Find people by phone number: the address-book button in the Direct messages heading searches by number, and **My number** links your own. In the Android app, **Check my contacts** asks Android for permission to read your contacts and lists the ones who are on this server, so you can message them. Numbers are stored only as SHA-256 hashes and contact numbers are not kept. Limits: numbers are not verified by SMS, so the first account to claim a number keeps it and anyone can claim a number that is not theirs; add a verification step before running a public server. Hashing a phone number does not hide it from someone willing to try every possible number, so treat the stored hashes as private data.
- Desktop notifications for new messages and mentions, switched on per device in **Status & alerts** (not available in the Android app yet). Mute one room with the bell in its header; do not disturb silences everything. The window title shows the unread count.
- Catch up after a connection drops. The client resumes from a room revision or loads a snapshot when the revision has expired.
- Review community access from the room details and export a community's roster, room structure, and visible message history as JSON.
- Open profiles from chat and members. Every profile can have an avatar, banner, bio, effect and a two-color background (top and bottom) chosen with a color picker that has a hue slider, hex field, eyedropper where the browser supports it, swatches and ready-made gradients. Text switches between light and dark to stay readable on any colors. Hover the avatar or banner in the profile editor and click the camera to change the picture.
- Change your theme, chat density, and text size in User settings. Use Ctrl+K or Cmd+K to find a room or direct message.
- Format chat with the composer toolbar or type Markdown directly. Cyrus supports emphasis, inline and fenced code, quotes, lists, and spoilers.

- Create a **Voice** room to talk, turn on your camera, or share your screen and its audio. Audio sharing depends on the source and browser.
- In a voice room, a ring shows who is speaking, and the channel list shows who is in each voice room. Drag the slider on someone's tile to change how loud they are for you; Cyrus remembers it. Open **Voice settings** to choose a microphone and speaker or set a push-to-talk key (it works while the Cyrus window is focused). Viewers can lower a stream's quality from its tile, which also lowers what the sharer uploads for that viewer.
- On Windows, closing the Cyrus window keeps it running in the tray so a voice call continues. Use the tray icon to open Cyrus again or choose **Quit Cyrus**.

Export is available to community owners. Use the paperclip, or drag a file onto the window, to send an image or file up to 16 MiB per message (one file at a time, to the conversation that is open). Open **Shared files** in the conversation details to find older attachments. New messages are saved to the device's send queue until Cyrus confirms them, and direct conversations show when the other person has read a message. If a browser cannot load Cyrus while disconnected, reopen it once the server is reachable to resume the queue.

### Themes

Open **User settings → Appearance** to select Dark (default), Light, Ash, Onyx, Midnight, or System. Enable **Dark sidebar** to keep conversations light with a darker room list. Browse the light and dark color palettes or build a custom theme with up to five colors. The theme applies immediately after selection and is saved on the current device.

The palette catalog uses original Cyrus colors and names. REA inspection of Discord's public web bundle `web.3d274ae2dd08b124.js` found 24 built-in gradient definitions. Cyrus includes a palette for each, plus Ocean Drive for the documented seasonal pink and blue style. The official overview advertises 28 additional themes without naming them all. [Discord appearance guide](https://support.discord.com/hc/en-us/articles/207260127-How-to-Change-Discord-Color-Themes-and-Customize-Appearance-Settings) · [Discord theme overview](https://discord.com/blog/bring-your-vibe-to-discord-with-new-themes-in-nitro) · [Seasonal theme announcement](https://discord.com/blog/vice-city-theme-available-in-discord)

### Two layouts

Cyrus has two interfaces over the same accounts and chats. **Discord style** (the default) puts communities on the left with channel lists. **Telegram style** shows one chat list with folders (All, Direct and one per community), message bubbles, and on phones a full-screen chat list with a back button. Choose it under **Settings > Appearance > App layout**; the choice is saved on that device, so a phone can use one layout while a PC uses the other. In Telegram style the call bar sits across the top of the window, so the room you are in, mute, deafen and disconnect stay visible while you read any other chat.

In Telegram style, right-click a chat (long-press on a phone) to archive it, pin it, mute it, mark it as read, add it to a folder or leave a group. You can create your own folders from the same menu. Pins, archive, folders and mutes are stored on the device, not on the server. The three-dot menu at the top of a chat shows or hides the details panel and turns notifications on or off. On a computer, drag the border between the chat list and the chat to resize the list; double-click it to reset.

### Attach menu on phones

On a phone-width screen the paperclip opens a sheet with **Gallery** (pictures and videos), **File**, **Camera** (takes a photo in the app), **Location** and **Contact**. Location and Contact only put a map link or a person card in the message box, so you read it before you press Send. On wider screens the paperclip opens the file picker directly. Location needs HTTPS (or the Android app), and the Android app asks for the location permission the first time.

### Persian text

Messages and names that use Arabic script (Persian included) are set in Vazirmatn, bundled with the app and served from `/fonts/vazirmatn.woff2`, so it works offline and under the strict content security policy. Each message picks its own reading direction, so Persian lines align right and English lines align left in the same conversation. Vazirmatn is licensed under the SIL Open Font License 1.1; the license text is in `web/fonts/Vazirmatn-OFL.txt`.

### Voice and screen sharing

1. In a community, select **Create room** and set **Room type** to **Voice**. Open the room and choose **Join voice** or **Join muted**.
2. Pick a resolution (720p, 1080p, 1440p or 4K) and a frame rate (15, 30 or 60 fps) separately; the bitrate follows from both. Viewers can lower either one for their own copy of a stream. Click **Share screen** and choose the screen, application, or tab in your browser. Enable source audio in the browser picker if it is available.
   Cyrus prefers H.264 when this device reports a hardware video encoder, so the graphics card does the encoding instead of the CPU. While you share, a line under the call controls shows your resolution, frame rate, codec, whether a graphics card or the CPU encodes, and whether the CPU or network is limiting quality.
3. Use the camera, microphone, and deafen controls independently. Use the sidebar voice controls to return to the call or disconnect while viewing another room.

Each room supports four connected participants. WebRTC adapts quality to the display source, browser, available encoder, and network. The selected resolution and frame rate are requests, and the sender's live preview shows its capture resolution. Voice and media use a secure browser context on localhost or HTTPS.

Cyrus defaults to public STUN discovery (Google and Cloudflare). STUN alone cannot connect people behind strict or carrier-grade NAT, so for calls over the internet run a TURN relay such as [coturn](https://github.com/coturn/coturn). The Persian guide in [docs/turn-server.fa.md](docs/turn-server.fa.md) walks through it.

Set these on the machine that runs Cyrus. Cyrus then gives each call participant their own TURN credentials that expire after 24 hours; the shared secret never leaves the server. Use `use-auth-secret` and the same `static-auth-secret` in the coturn configuration.

```powershell
$env:CYRUS_TURN_URLS = 'turn:turn.example.net:3478,turns:turn.example.net:443?transport=tcp'
$env:CYRUS_TURN_SECRET = 'a-long-random-secret-shared-with-coturn'
.\cyrus.exe --no-open
```

To use fixed credentials or other STUN servers instead, set `CYRUS_ICE_SERVERS` to a JSON list; for a local-only installation set it to `[]` to omit public discovery. If a call cannot connect and no TURN relay is configured, the participant tile says so.

```powershell
$env:CYRUS_ICE_SERVERS = '[{"urls":["stun:stun.l.google.com:19302"]},{"urls":["turns:turn.example.net:5349"],"username":"voice-user","credential":"turn-credential"}]'
```

The Rust service authorizes room membership and relays WebRTC signaling. Browsers send encrypted media directly or through TURN. The packaged Discord manifest inspected using REA lists a separate voice module. Discord’s public engineering write-up describes a dedicated forwarding service for its large-scale calls. [Discord voice engineering](https://discord.com/blog/how-discord-handles-two-and-half-million-concurrent-voice-users-using-webrtc) · [Discord screen sharing](https://support.discord.com/hc/en-us/articles/360040816151-Go-Live-and-Screen-Share) · [WebRTC TURN setup](https://webrtc.org/getting-started/turn-server)

## Build from source

Use the stable Rust toolchain. Windows builds require Microsoft C++ Build Tools, the Windows SDK, and the Microsoft WebView2 SDK. The first build fetches the pinned WebView2 SDK from NuGet. Set `CYRUS_WEBVIEW2_SDK` to an extracted SDK directory to build without fetching it. The interface assets build into the executable.

```sh
cargo test --locked
cargo build --release --locked
cargo run --locked -- --no-open
```

Use `--bind IP:PORT` to change the listener and `--data-dir PATH` to select the database directory. Use `--no-open` to run the service without opening the interface.

### Build the Android APK

Install JDK 17 or later and the Android SDK with `platforms;android-35` and `build-tools;35.0.1`. Set `JAVA_HOME` and `ANDROID_HOME`. On the first build, create and back up a signing keystore outside the repository. Use the same keystore and key for every subsequent APK so Android can install it as an update.

```powershell
keytool -genkeypair -keystore /path/to/cyrus.p12 -alias cyrus -keyalg RSA -keysize 3072 -validity 10000
$env:CYRUS_ANDROID_KEYSTORE_PASSWORD = Read-Host 'Keystore password' -MaskInput
pwsh -File scripts/package-android.ps1 -Keystore /path/to/cyrus.p12
Remove-Item Env:CYRUS_ANDROID_KEYSTORE_PASSWORD
```

The script signs and verifies `dist/Cyrus-X.Y.Z-android.apk` using the version in `Cargo.toml`. Attach the signed APK to the matching GitHub release when publishing an Android build.

### Attach the APK automatically

The **Package Android release** workflow builds, signs and attaches `Cyrus-X.Y.Z-android.apk` whenever a stable release is published. Add two repository secrets under Settings, Secrets and variables, Actions: `ANDROID_KEYSTORE_PASSWORD`, and `ANDROID_KEYSTORE_BASE64` (your keystore file as base64, for example `base64 -w0 cyrus.p12`, or `[Convert]::ToBase64String([IO.File]::ReadAllBytes('cyrus.p12'))` in PowerShell). The key alias must be `cyrus`. Use the same keystore as earlier APKs so phones can update. Without the secrets the workflow only prints a warning. **Android build check** compiles the app on every change under `android/` with a throwaway key.

### Publish a version that Cyrus can install

1. Change the version in `Cargo.toml`, refresh `Cargo.lock` with `cargo check`, and push the source to `main`.
2. In [GitHub Actions](https://github.com/MohamadSoloki/Cyrus-the-great/actions/workflows/windows-release.yml), open **Package Windows release**, choose **Run workflow**, select `main`, and enter the matching tag `vX.Y.Z`.
3. Actions tests that commit, packages the Windows executable, and publishes it as the latest stable release with `Cyrus-X.Y.Z-windows-x64.zip` attached. The tag must match the version in `Cargo.toml`.
4. Open an older updater-enabled Windows build and use **Settings > Cyrus updates**. The updater uses GitHub's SHA-256 digest for the attached asset.

Publishing a stable release directly from [GitHub Releases](https://github.com/MohamadSoloki/Cyrus-the-great/releases) with a tag that matches `Cargo.toml` also runs the Windows, Linux and Android packaging workflows and attaches their files.

### Share an instance

Everyone who wants to chat together needs to open the same Cyrus server. By default it accepts connections only on the host machine. To share it, put a WebSocket-capable HTTPS reverse proxy in front of the loopback listener. Forward the original Host and WebSocket upgrade headers, and run Cyrus with that exact public origin.

```sh
cyrus --bind 127.0.0.1:8787 --origin https://chat.example.org --no-open
```

Each user creates their own Cyrus account at that address. The configured public origin is used to validate browser requests and mark sign-in cookies Secure.

The `deploy/` folder has ready-made settings for HTTPS (Caddy), voice relay (coturn), a systemd service and a checklist. Set `CYRUS_JOIN_CODE` to a private phrase of at least 8 characters so that only people who know it can create an account.

Safety for a public instance:

- Cyrus limits sign-in attempts (per address and per handle), new accounts (5 per address per hour) and message bursts. With an HTTPS origin on a loopback listener, it reads the client address from the last `X-Forwarded-For` entry, so make your proxy set that header.
- Owners and moderators can time a member out (up to 7 days), remove them, or ban them. A banned person cannot rejoin with an invitation until a moderator lifts the ban under **Banned people**.
- Cyrus writes a copy of the database to `backups/` inside its data folder at start and once a day, and keeps the newest 7. Restore by stopping Cyrus and replacing `cyrus.sqlite3` with a copy.

## Architecture

A message command and its room event commit in one SQLite transaction. The WebSocket tells authorized room clients to catch up over HTTP. The replay log retains message IDs rather than copying message bodies. The same membership rules protect room history, search, live updates, and exports. The server bounds event retention and downstream socket writes so clients can recover with a snapshot.

The project builds on the architecture study of Discord's public client artifacts and published message delivery patterns. Cyrus implements its own storage, protocol, and interface. [Discord engineering on real-time delivery](https://discord.com/blog/tracing-discords-elixir-systems-without-melting-everything)

The update placement follows the desktop pattern described in Discord's patch notes. REA inspection of the public desktop package found separate startup messages for update state, readiness, and quitting. Cyrus uses a separate restart process so the old executable closes before its replacement starts. [Discord desktop update notes](https://discord.com/blog/discord-patch-notes-october-7-2025) · [GitHub release asset metadata](https://docs.github.com/en/rest/releases/assets)
