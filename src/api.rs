use crate::{App, Error, Result, Signal, now, store};
use argon2::{
    Argon2,
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
};
use axum::{
    Json, Router,
    extract::{
        ConnectInfo, DefaultBodyLimit, FromRequestParts, Multipart, Path, Query, State, WebSocketUpgrade, ws,
    },
    http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{get, patch, post, put},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use subtle::ConstantTimeEq;
use std::{net::SocketAddr, time::Duration};
use tokio::sync::broadcast::error::RecvError;
use uuid::Uuid;

const SESSION_AGE: i64 = 14 * 24 * 60 * 60;
const MAX_FILE: usize = 16 * 1024 * 1024;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/register", post(register))
        .route("/login", post(login))
        .route("/logout", post(logout))
        .route("/home", get(home))
        .route("/presence", put(set_presence))
        .route("/search", get(search_everywhere))
        .route("/preview", get(link_preview))
        .route("/scheduled", get(list_scheduled))
        .route("/scheduled/{id}", axum::routing::delete(cancel_scheduled))
        .route("/rooms/{room}/scheduled", post(schedule_message))
        .route("/rooms/{room}/draft", get(get_draft).put(put_draft))
        .route("/rooms/{room}/messages/{id}/replies", get(replies))
        .route("/phone", get(get_phone).put(put_phone))
        .route("/contacts/match", post(match_contacts))
        .route("/keys", put(put_key))
        .route("/keys/{user}", get(get_key))
        .route("/update", get(update_status))
        .route("/update/install", post(install_update))
        .route("/profile", patch(profile_name))
        .route(
            "/profile/customization",
            patch(profile).layer(DefaultBodyLimit::max(3 * 1024 * 1024)),
        )
        .route("/profiles/{user}", get(profile_view))
        .route("/profiles/{user}/{kind}", get(profile_media))
        .route("/spaces", post(create_space))
        .route("/spaces/join", post(join_space))
        .route("/spaces/{space}/rooms", post(create_room))
        .route("/spaces/{space}/invite", post(create_invite))
        .route("/spaces/{space}/members", get(members))
        .route(
            "/spaces/{space}/members/{member}",
            patch(update_member).delete(remove_member),
        )
        .route("/spaces/{space}/members/{member}/ban", post(ban_member))
        .route("/spaces/{space}/members/{member}/timeout", post(timeout_member))
        .route("/spaces/{space}/bans", get(list_bans))
        .route("/spaces/{space}/bans/{user}", axum::routing::delete(unban))
        .route("/spaces/{space}/export", get(export_space))
        .route("/direct", post(open_direct))
        .route("/groups", post(create_group))
        .route("/rooms/{room}/people", get(group_people).post(group_add))
        .route("/rooms/{room}/leave", post(group_leave))
        .route("/rooms/{room}/history", get(history))
        .route("/rooms/{room}/files", get(shared_files))
        .route("/rooms/{room}/events", get(events))
        .route("/rooms/{room}/search", get(search))
        .route("/rooms/{room}/read", post(read_room))
        .route("/rooms/{room}/messages", post(send))
        .route(
            "/rooms/{room}/messages/file",
            post(send_file).layer(DefaultBodyLimit::max(MAX_FILE + 32 * 1024)),
        )
        .route("/rooms/{room}/messages/{id}/file", get(download_file))
        .route("/rooms/{room}/messages/{id}", patch(edit).delete(delete))
        .route("/rooms/{room}/messages/{id}/like", post(like))
        .route("/rooms/{room}/messages/{id}/react", post(react))
        .route("/rooms/{room}/messages/{id}/pin", post(pin))
        .route("/rooms/{room}/forward", post(forward))
        .route("/rooms/{room}/pins", get(pins))
        .route("/rooms/{room}/typing", get(typing_now).post(typing))
        .route("/rooms/{room}/live", get(live))
        .route("/rooms/{room}/voice", get(crate::voice::upgrade))
}

#[derive(Clone)]
pub(crate) struct Auth(String);

impl FromRequestParts<App> for Auth {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, _: &App) -> Result<Self> {
        let token = parts
            .headers
            .get(header::COOKIE)
            .and_then(|value| value.to_str().ok())
            .and_then(|cookies| {
                cookies
                    .split(';')
                    .find_map(|cookie| cookie.trim().strip_prefix("cyrus_session="))
            })
            .filter(|value| value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit()))
            .ok_or(Error::unauthorized())?;
        Ok(Self(store::digest(token)))
    }
}

impl Auth {
    pub(crate) async fn run<T: Send + 'static>(
        &self,
        app: &App,
        query: impl FnOnce(&mut Connection, store::User) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let token = self.0.clone();
        app.db(move |db| query(db, store::session(db, &token, now())?))
            .await
    }
}

/// Encrypted direct messages are base64 ciphertext, so they may be longer than the plain text limit.
fn message_text(value: String) -> Result<String> {
    if value.starts_with("e2e1:") {
        return text(value, 24_000, "That encrypted message is too long.");
    }
    text(value, 4_000, "Write a message up to 4,000 characters.")
}

fn text(value: String, max: usize, message: &'static str) -> Result<String> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > max || value.contains('\0') {
        return Err(Error::bad(message));
    }
    Ok(value.to_string())
}

fn handle(value: String) -> Result<String> {
    let value = value.trim().to_ascii_lowercase();
    if !(3..=24).contains(&value.len())
        || !value
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
    {
        return Err(Error::bad(
            "Use 3 to 24 letters, numbers, or underscores for your handle.",
        ));
    }
    Ok(value)
}

fn cookie(app: &App, token: &str, max_age: i64) -> HeaderValue {
    let secure = if app.origin.starts_with("https://") {
        "; Secure"
    } else {
        ""
    };
    HeaderValue::from_str(&format!(
        "cyrus_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}{secure}"
    ))
    .expect("validated session cookie")
}

fn issue_session(db: &Connection, user: i64) -> Result<String> {
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    db.execute("DELETE FROM sessions WHERE expires<=?", [now()])?;
    db.execute(
        "INSERT INTO sessions VALUES (?,?,?)",
        params![store::digest(&token), user, now() + SESSION_AGE],
    )?;
    Ok(token)
}

async fn password_task<T: Send + 'static>(
    app: &App,
    task: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    let permit = app.passwords.clone().try_acquire_owned().map_err(|_| {
        Error(
            StatusCode::TOO_MANY_REQUESTS,
            "Cyrus is processing other sign-ins. Try again shortly.",
        )
    })?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        task()
    })
    .await
    .map_err(|_| Error::internal())?
}

#[derive(Deserialize)]
struct Register {
    handle: String,
    name: String,
    password: String,
    #[serde(default)]
    join_code: String,
}

/// True when no join code is required, or the given one matches (compared without leaking where it differs).
fn join_code_ok(expected: Option<&str>, given: &str) -> bool {
    expected.is_none_or(|code| bool::from(code.as_bytes().ct_eq(given.trim().as_bytes())))
}

/// The caller's address: the socket peer, or the proxy's X-Forwarded-For when Cyrus sits behind one.
fn client_ip(app: &App, peer: SocketAddr, headers: &HeaderMap) -> String {
    let forwarded = app
        .proxied
        .then(|| headers.get("x-forwarded-for")?.to_str().ok()?.rsplit(',').next().map(|ip| ip.trim().to_owned()))
        .flatten();
    forwarded.unwrap_or_else(|| peer.ip().to_string())
}

async fn register(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(input): Json<Register>,
) -> Result<Response> {
    app.limits.hit(&format!("register:{}", client_ip(&app, peer, &headers)), 5, Duration::from_secs(3600))?;
    if !join_code_ok(app.join_code.as_deref(), &input.join_code) {
        return Err(Error::forbidden("Enter the join code you were given to create an account."));
    }
    let handle = handle(input.handle)?;
    let name = text(input.name, 50, "Enter a display name up to 50 characters.")?;
    if input.password.chars().count() < 8 || input.password.len() > 256 {
        return Err(Error::bad(
            "Use at least 8 characters and at most 256 bytes for your password.",
        ));
    }
    let hashed = password_task(&app, move || {
        let salt =
            SaltString::encode_b64(Uuid::new_v4().as_bytes()).map_err(|_| Error::internal())?;
        Ok(Argon2::default()
            .hash_password(input.password.as_bytes(), &salt)
            .map_err(|_| Error::internal())?
            .to_string())
    })
    .await?;
    let (token, user) = app.db(move |db| {
        let tx = db.transaction()?;
        let id = tx.query_row(
            "INSERT INTO users(handle,name,password) VALUES (?,?,?) ON CONFLICT(handle) DO NOTHING RETURNING id",
            params![handle, name, hashed], |r| r.get(0),
        ).optional()?.ok_or(Error::conflict("That handle is already taken."))?;
        let token = issue_session(&tx, id)?;
        tx.commit()?;
        Ok((token, store::User { id, handle, name, avatar: None }))
    }).await?;
    Ok((
        StatusCode::CREATED,
        [(header::SET_COOKIE, cookie(&app, &token, SESSION_AGE))],
        Json(user),
    )
        .into_response())
}

#[derive(Deserialize)]
struct Login {
    handle: String,
    password: String,
}

async fn login(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(input): Json<Login>,
) -> Result<Response> {
    let window = Duration::from_secs(300);
    app.limits.hit(&format!("login-ip:{}", client_ip(&app, peer, &headers)), 30, window)?;
    let invalid = || {
        Error(
            StatusCode::UNAUTHORIZED,
            "That handle or password did not match.",
        )
    };
    let handle = handle(input.handle).map_err(|_| invalid())?;
    app.limits.hit(&format!("login:{handle}:{}", client_ip(&app, peer, &headers)), 10, window)?;
    if input.password.len() > 256 {
        return Err(invalid());
    }
    let account = app
        .db(move |db| {
            Ok(db
                .query_row(
                    "SELECT u.id,u.handle,u.name,u.avatar,a.password FROM public_users u JOIN users a ON a.id=u.id WHERE u.handle=?",
                    [handle],
                    |r| Ok((store::User::from_row(r)?, r.get::<_, String>(4)?)),
                )
                .optional()?)
        })
        .await?;
    let account = password_task(&app, move || {
        let Some((user, hashed)) = account else {
            let salt =
                SaltString::encode_b64(Uuid::new_v4().as_bytes()).map_err(|_| Error::internal())?;
            let _ = Argon2::default().hash_password(input.password.as_bytes(), &salt);
            return Ok(None);
        };
        let valid = PasswordHash::new(&hashed).is_ok_and(|hash| {
            Argon2::default()
                .verify_password(input.password.as_bytes(), &hash)
                .is_ok()
        });
        Ok(valid.then_some(user))
    })
    .await?
    .ok_or_else(invalid)?;
    let id = account.id;
    let token = app.db(move |db| issue_session(db, id)).await?;
    Ok((
        [(header::SET_COOKIE, cookie(&app, &token, SESSION_AGE))],
        Json(account),
    )
        .into_response())
}

async fn logout(State(app): State<App>, auth: Auth) -> Result<Response> {
    let token = auth.0.clone();
    let user = auth
        .run(&app, move |db, user| {
            db.execute("DELETE FROM sessions WHERE token=?", [token])?;
            Ok(user.id)
        })
        .await?;
    app.signal(Signal::User(user));
    Ok((
        StatusCode::NO_CONTENT,
        [(header::SET_COOKIE, cookie(&app, "", 0))],
    )
        .into_response())
}

/// A user counts as online while their client has polled recently.
const ONLINE_SECONDS: u64 = 75;

async fn home(State(app): State<App>, auth: Auth) -> Result<Json<Value>> {
    let (spaces, mut rooms, user, prefs) = auth
        .run(&app, |db, user| {
            let prefs = store::presence_prefs(db, &store::visible_users(db, user.id)?)?;
            Ok((store::spaces(db, user.id)?, store::rooms(db, user.id)?, user, prefs))
        })
        .await?;
    for room in rooms.iter_mut().filter(|room| room.voice || room.space_id.is_none()) {
        room.voice_users = app.voice.members(room.id);
    }
    let presence = {
        let mut seen = app.seen.lock().map_err(|_| Error::internal())?;
        seen.insert(user.id, std::time::Instant::now());
        prefs
            .into_iter()
            .map(|(id, (status, note))| {
                let online = seen
                    .get(&id)
                    .is_some_and(|at| at.elapsed().as_secs() < ONLINE_SECONDS);
                // Your own invisible status stays visible to you; everyone else sees offline.
                let shown = if id == user.id { status.as_str() } else if !online || status == "invisible" { "offline" } else { status.as_str() };
                let note = if shown == "offline" && id != user.id { "" } else { note.as_str() };
                (id.to_string(), json!({"status": shown, "note": note}))
            })
            .collect::<serde_json::Map<_, _>>()
    };
    Ok(Json(json!({"spaces": spaces, "rooms": rooms, "user": user, "presence": presence})))
}

#[derive(Deserialize)]
struct PresenceInput {
    status: String,
    #[serde(default)]
    note: String,
}

async fn set_presence(
    State(app): State<App>,
    auth: Auth,
    Json(input): Json<PresenceInput>,
) -> Result<StatusCode> {
    auth.run(&app, move |db, user| {
        store::set_presence(db, user.id, &input.status, &input.note)
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Tell every other member of the room's audience to refresh unread counts and previews.
pub(crate) async fn wake(app: &App, room: i64, except: i64) {
    if let Ok(users) = app.db(move |db| store::audience(db, room)).await {
        for id in users.into_iter().filter(|id| *id != except) {
            app.signal(Signal::User(id));
        }
    }
}

#[derive(Deserialize)]
struct UpdateQuery {
    #[serde(default)]
    force: bool,
}

async fn update_status(
    State(app): State<App>,
    auth: Auth,
    Query(input): Query<UpdateQuery>,
) -> Result<Json<crate::update::Status>> {
    auth.run(&app, |_, _| Ok(())).await?;
    Ok(Json(app.updater.check(input.force).await))
}

#[derive(Deserialize)]
struct UpdateInput {
    version: String,
}

async fn install_update(
    State(app): State<App>,
    auth: Auth,
    headers: HeaderMap,
    Json(input): Json<UpdateInput>,
) -> Result<(StatusCode, Json<crate::update::Status>)> {
    if headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        != Some(app.origin.as_ref())
    {
        return Err(Error::forbidden(
            "Start updates from the Cyrus desktop window.",
        ));
    }
    auth.run(&app, |_, _| Ok(())).await?;
    let status = app.updater.install(input.version).await?;
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(650)).await;
        app.shutdown.notify_one();
    });
    Ok((StatusCode::ACCEPTED, Json(status)))
}

#[derive(Deserialize)]
struct Name {
    name: String,
}

async fn profile_name(
    State(app): State<App>,
    auth: Auth,
    Json(input): Json<Name>,
) -> Result<Json<store::User>> {
    let update = crate::profile::Edit::name(input.name).validate()?;
    auth.run(&app, move |db, user| {
        Ok(Json(update.save(db, user.id)?.user))
    })
    .await
}

async fn profile(
    State(app): State<App>,
    auth: Auth,
    Json(input): Json<crate::profile::Edit>,
) -> Result<Json<crate::profile::View>> {
    let update = input.validate()?;
    auth.run(&app, move |db, user| Ok(Json(update.save(db, user.id)?)))
        .await
}

async fn profile_view(
    State(app): State<App>,
    auth: Auth,
    Path(user): Path<i64>,
) -> Result<Json<crate::profile::View>> {
    auth.run(&app, move |db, viewer| {
        Ok(Json(crate::profile::view(db, viewer.id, user)?))
    })
    .await
}

async fn profile_media(
    State(app): State<App>,
    auth: Auth,
    Path((user, kind)): Path<(i64, String)>,
) -> Result<Response> {
    if !matches!(kind.as_str(), "avatar" | "banner") {
        return Err(Error::not_found("Profile image not found."));
    }
    let bytes = auth
        .run(&app, move |db, viewer| {
            crate::profile::media(db, viewer.id, user, &kind)
        })
        .await?;
    Ok(([(header::CONTENT_TYPE, "image/png")], bytes).into_response())
}

async fn create_space(
    State(app): State<App>,
    auth: Auth,
    Json(input): Json<Name>,
) -> Result<Json<Value>> {
    let name = text(
        input.name,
        60,
        "Enter a community name up to 60 characters.",
    )?;
    auth.run(&app, move |db, user| {
        let tx = db.transaction()?;
        let space: i64 = tx.query_row("INSERT INTO spaces(name) VALUES (?) RETURNING id", [name], |r| r.get(0))?;
        tx.execute("INSERT INTO members VALUES (?,?,'owner')", params![space, user.id])?;
        let room: i64 = tx.query_row(
            "INSERT INTO rooms(space_id,name,topic) VALUES (?,'general','The main conversation for this community.') RETURNING id",
            [space], |r| r.get(0),
        )?;
        tx.commit()?;
        Ok(Json(json!({"space_id": space,"room_id":room})))
    }).await
}

#[derive(Deserialize)]
struct RoomInput {
    name: String,
    #[serde(default)]
    topic: String,
    #[serde(default)]
    voice: bool,
}

async fn create_room(
    State(app): State<App>,
    auth: Auth,
    Path(space): Path<i64>,
    Json(input): Json<RoomInput>,
) -> Result<Json<Value>> {
    let name = input.name.trim().to_ascii_lowercase();
    if name.is_empty()
        || name.len() > 40
        || !name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err(Error::bad(
            "Use up to 40 lowercase letters, numbers, or hyphens for the room name.",
        ));
    }
    let topic = input.topic.trim().to_string();
    if topic.chars().count() > 160 || topic.contains('\0') {
        return Err(Error::bad("Use up to 160 characters for the topic."));
    }
    let result = auth.run(&app, move |db, user| {
        store::manager(db, space, user.id)?;
        let tx = db.transaction()?;
        let room: i64 = tx.query_row(
            "INSERT INTO rooms(space_id,name,topic) VALUES (?,?,?) ON CONFLICT DO NOTHING RETURNING id",
            params![space, name, topic], |r| r.get(0),
        ).optional()?.ok_or(Error::conflict("That room already exists."))?;
        if input.voice {
            tx.execute("INSERT INTO voice_rooms(room_id) VALUES (?)", [room])?;
        }
        tx.commit()?;
        Ok(Json(json!({"room_id": room})))
    }).await?;
    app.signal(Signal::Space(space));
    Ok(result)
}

async fn create_invite(
    State(app): State<App>,
    auth: Auth,
    Path(space): Path<i64>,
) -> Result<Json<Value>> {
    auth.run(&app, move |db, user| {
        store::manager(db, space, user.id)?;
        let code = Uuid::new_v4().simple().to_string();
        let expiry = now() + 7 * 24 * 60 * 60;
        db.execute("DELETE FROM invites WHERE expires<=?", [now()])?;
        db.execute(
            "INSERT INTO invites VALUES (?,?,?)",
            params![code, space, expiry],
        )?;
        Ok(Json(json!({"code":code,"expires":expiry})))
    })
    .await
}

#[derive(Deserialize)]
struct Invite {
    code: String,
}

async fn join_space(
    State(app): State<App>,
    auth: Auth,
    Json(input): Json<Invite>,
) -> Result<Json<Value>> {
    let code = input.code.trim().to_ascii_lowercase();
    if code.len() != 32 || !code.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(Error::bad("Enter a valid invitation code."));
    }
    let (space, room) = auth
        .run(&app, move |db, user| {
            let tx = db.transaction()?;
            let space: i64 = tx
                .query_row(
                    "SELECT space_id FROM invites WHERE code=? AND expires>?",
                    params![code, now()],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or(Error::not_found("This invitation is invalid or expired."))?;
            if store::is_banned(&tx, space, user.id)? {
                return Err(Error::forbidden("You cannot join this community."));
            }
            tx.execute(
                "INSERT OR IGNORE INTO members VALUES (?,?,'member')",
                params![space, user.id],
            )?;
            let room: i64 = tx.query_row(
                "SELECT id FROM rooms WHERE space_id=? ORDER BY id LIMIT 1",
                [space],
                |r| r.get(0),
            )?;
            tx.commit()?;
            Ok((space, room))
        })
        .await?;
    app.signal(Signal::Space(space));
    Ok(Json(json!({"space_id":space,"room_id":room})))
}

async fn members(
    State(app): State<App>,
    auth: Auth,
    Path(space): Path<i64>,
) -> Result<Json<Vec<store::Member>>> {
    auth.run(&app, move |db, user| {
        Ok(Json(store::members(db, space, user.id)?))
    })
    .await
}

#[derive(Deserialize)]
struct RoleInput {
    role: String,
}

async fn update_member(
    State(app): State<App>,
    auth: Auth,
    Path((space, member)): Path<(i64, i64)>,
    Json(input): Json<RoleInput>,
) -> Result<StatusCode> {
    if !matches!(input.role.as_str(), "moderator" | "member") {
        return Err(Error::bad("Choose member or moderator."));
    }
    auth.run(&app, move |db, user| {
        if store::role(db, space, user.id)? != "owner" {
            return Err(Error::forbidden("Only the owner can change member roles."));
        }
        if store::role(db, space, member)? == "owner" {
            return Err(Error::forbidden("The owner's role cannot be changed."));
        }
        db.execute(
            "UPDATE members SET role=? WHERE space_id=? AND user_id=?",
            params![input.role, space, member],
        )?;
        Ok(())
    })
    .await?;
    app.signal(Signal::Space(space));
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_member(
    State(app): State<App>,
    auth: Auth,
    Path((space, member)): Path<(i64, i64)>,
) -> Result<StatusCode> {
    auth.run(&app, move |db, user| {
        store::moderate(db, space, user.id, member)?;
        let tx = db.transaction()?;
        tx.execute(
            "DELETE FROM members WHERE space_id=? AND user_id=?",
            params![space, member],
        )?;
        // Retire existing codes so a removed member cannot immediately use the same invitation.
        tx.execute("DELETE FROM invites WHERE space_id=?", [space])?;
        tx.commit()?;
        Ok(())
    })
    .await?;
    app.signal(Signal::Space(space));
    Ok(StatusCode::NO_CONTENT)
}

async fn export_space(
    State(app): State<App>,
    auth: Auth,
    Path(space): Path<i64>,
) -> Result<Response> {
    let output = auth.run(&app, move |db, user| {
        if store::role(db, space, user.id)? != "owner" {
            return Err(Error::forbidden("Only the community owner can export its history."));
        }
        let name: String = db.query_row("SELECT name FROM spaces WHERE id=?", [space], |r| r.get(0))?;
        let members = store::members(db, space, user.id)?;
        let mut rooms = Vec::new();
        for room in store::rooms(db, user.id)?.into_iter().filter(|room| room.space_id == Some(space)) {
            let mut messages = Vec::new();
            let mut before = None;
            loop {
                let page = store::snapshot(db, room.id, user.id, before)?;
                before = page.messages.first().map(|message| message.id);
                messages.extend(page.messages.into_iter().rev());
                if !page.older { break; }
            }
            messages.reverse();
            rooms.push(json!({"id": room.id, "name": room.name, "topic": room.topic, "voice": room.voice, "messages": messages}));
        }
        Ok(json!({"format":"cyrus-community","version":1,"exported_at":now(),"community":{"id":space,"name":name},"members":members,"rooms":rooms}))
    }).await?;
    Ok((
        [(
            header::CONTENT_DISPOSITION,
            HeaderValue::from_str(&format!(
                "attachment; filename=cyrus-community-{space}.json"
            ))
            .expect("numeric filename"),
        )],
        Json(output),
    )
        .into_response())
}

#[derive(Deserialize)]
struct DirectInput {
    handle: String,
}

async fn open_direct(
    State(app): State<App>,
    auth: Auth,
    Json(input): Json<DirectInput>,
) -> Result<Json<Value>> {
    let handle = handle(input.handle)?;
    let (room, peer) = auth
        .run(&app, move |db, user| {
            let tx = db.transaction()?;
            let peer: i64 = tx
                .query_row("SELECT id FROM users WHERE handle=?", [handle], |r| {
                    r.get(0)
                })
                .optional()?
                .ok_or(Error::not_found("No Cyrus user has that handle."))?;
            if peer == user.id {
                return Err(Error::bad("Choose another user for a direct message."));
            }
            let pair = (user.id.min(peer), user.id.max(peer));
            if let Some(room) = tx
                .query_row(
                    "SELECT room_id FROM direct WHERE first_user=? AND second_user=?",
                    [pair.0, pair.1],
                    |r| r.get(0),
                )
                .optional()?
            {
                return Ok((room, peer));
            }
            let room: i64 = tx.query_row(
                "INSERT INTO rooms(name) VALUES ('direct') RETURNING id",
                [],
                |r| r.get(0),
            )?;
            tx.execute(
                "INSERT INTO direct VALUES (?,?,?)",
                params![pair.0, pair.1, room],
            )?;
            tx.commit()?;
            Ok((room, peer))
        })
        .await?;
    app.signal(Signal::User(peer));
    Ok(Json(json!({"room_id":room})))
}

#[derive(Deserialize)]
struct History {
    before: Option<i64>,
}
#[derive(Deserialize)]
struct Events {
    after: i64,
}
#[derive(Deserialize)]
struct Search {
    q: String,
}
#[derive(Deserialize)]
struct Read {
    through: i64,
}

async fn history(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    Query(input): Query<History>,
) -> Result<Json<store::Snapshot>> {
    auth.run(&app, move |db, user| {
        Ok(Json(store::snapshot(db, room, user.id, input.before)?))
    })
    .await
}

async fn shared_files(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    Query(input): Query<History>,
) -> Result<Json<store::Snapshot>> {
    auth.run(&app, move |db, user| {
        Ok(Json(store::shared_files(db, room, user.id, input.before)?))
    })
    .await
}

async fn events(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    Query(input): Query<Events>,
) -> Result<Json<store::Updates>> {
    auth.run(&app, move |db, user| {
        Ok(Json(store::updates(db, room, user.id, input.after)?))
    })
    .await
}

async fn search(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    Query(input): Query<Search>,
) -> Result<Json<Vec<store::Message>>> {
    let query = text(input.q, 120, "Enter a search term up to 120 characters.")?;
    auth.run(&app, move |db, user| {
        Ok(Json(store::search(db, room, user.id, &query)?))
    })
    .await
}

async fn read_room(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    Json(input): Json<Read>,
) -> Result<StatusCode> {
    let notify = auth
        .run(&app, move |db, user| {
            store::read(db, room, user.id, input.through)
        })
        .await?;
    if notify {
        app.signal(Signal::Room(room));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct SendInput {
    content: String,
    nonce: String,
    reply_to: Option<i64>,
    sender: Option<i64>,
    voice_seconds: Option<i64>,
}
#[derive(Deserialize)]
struct Edit {
    content: String,
}
#[derive(Deserialize)]
struct Like {
    liked: bool,
}

async fn send(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    Json(input): Json<SendInput>,
) -> Result<Json<store::Message>> {
    publish_message(app, auth, room, input, None).await
}

async fn publish_message(
    app: App,
    auth: Auth,
    room: i64,
    input: SendInput,
    file: Option<store::MessageFile>,
) -> Result<Json<store::Message>> {
    let content = if file.is_some() && input.content.trim().is_empty() {
        String::new()
    } else {
        message_text(input.content)?
    };
    let nonce = Uuid::parse_str(&input.nonce)
        .map_err(|_| Error::bad("A valid send ID is required."))?
        .simple()
        .to_string();
    let sender = input.sender;
    let input = store::Send {
        content,
        nonce,
        reply_to: input.reply_to,
        file,
        forwarded: None,
    };
    let user_typing = app.clone();
    let limits = app.limits.clone();
    let result = auth
        .run(&app, move |db, user| {
            limits.hit(&format!("send:{}", user.id), 20, Duration::from_secs(10))?;
            if sender.is_some_and(|id| id != user.id) {
                return Err(Error::forbidden(
                    "Sign back in to the account that queued this message.",
                ));
            }
            store::send(db, room, user.id, input, now())
        })
        .await?;
    user_typing
        .typing
        .lock()
        .map_err(|_| Error::internal())?
        .remove(&(room, result.user.id));
    app.signal(Signal::Room(room));
    wake(&app, room, result.user.id).await;
    Ok(Json(result))
}

async fn send_file(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    mut parts: Multipart,
) -> Result<Json<store::Message>> {
    let _upload = app.uploads.clone().try_acquire_owned().map_err(|_| {
        Error(
            StatusCode::TOO_MANY_REQUESTS,
            "Cyrus is processing other uploads. Try again shortly.",
        )
    })?;
    auth.run(&app, move |db, user| store::room_access(db, room, user.id))
        .await?;
    let mut message = None;
    let mut file = None;
    while let Some(part) = parts
        .next_field()
        .await
        .map_err(|_| Error::bad("Invalid upload or file exceeds 16 MiB."))?
    {
        match part.name() {
            Some("message") if message.is_none() => {
                let bytes = part
                    .bytes()
                    .await
                    .map_err(|_| Error::bad("Could not read the message."))?;
                if bytes.len() > 24 * 1024 {
                    return Err(Error::bad("The message is too long."));
                }
                message = Some(
                    serde_json::from_slice::<SendInput>(&bytes)
                        .map_err(|_| Error::bad("Invalid message."))?,
                );
            }
            Some("file") if file.is_none() => {
                let name = part
                    .file_name()
                    .unwrap_or("file")
                    .rsplit(['/', '\\'])
                    .next()
                    .unwrap_or("file")
                    .chars()
                    .filter(|ch| !ch.is_control())
                    .take(160)
                    .collect::<String>();
                let data = part
                    .bytes()
                    .await
                    .map_err(|_| Error::bad("Invalid upload or file exceeds 16 MiB."))?;
                if data.len() > MAX_FILE {
                    return Err(Error::bad("Files can be up to 16 MiB."));
                }
                let image_type = image_type(&data).map(String::from);
                let name = if name.trim().is_empty() {
                    "file".to_owned()
                } else {
                    name
                };
                file = Some(store::MessageFile {
                    name,
                    image_type,
                    data: data.to_vec(),
                    voice_seconds: None,
                });
            }
            _ => return Err(Error::bad("Attach one file per message.")),
        }
    }
    let message = message.ok_or(Error::bad("Message information is required."))?;
    let mut file = file.ok_or(Error::bad("Select a file to send."))?;
    if let Some(seconds) = message.voice_seconds {
        if !(1..=600).contains(&seconds) || audio_type(&file.data).is_none() {
            return Err(Error::bad("Voice messages must be audio up to 10 minutes."));
        }
        file.voice_seconds = Some(seconds);
    }
    publish_message(app, auth, room, message, Some(file)).await
}

fn image_type(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if data.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}

fn audio_type(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        Some("audio/webm")
    } else if data.starts_with(b"OggS") {
        Some("audio/ogg")
    } else if data.get(4..8) == Some(b"ftyp") {
        Some("audio/mp4")
    } else {
        None
    }
}

#[derive(Deserialize)]
struct FileQuery {
    #[serde(default)]
    preview: bool,
}

async fn download_file(
    State(app): State<App>,
    auth: Auth,
    Path((room, id)): Path<(i64, i64)>,
    Query(query): Query<FileQuery>,
) -> Result<Response> {
    let file = auth
        .run(&app, move |db, user| {
            store::message_file(db, room, user.id, id)
        })
        .await?;
    let voice = file
        .voice_seconds
        .and_then(|_| audio_type(&file.data))
        .filter(|_| query.preview);
    let image = file
        .image_type
        .as_deref()
        .filter(|_| query.preview)
        .or(voice);
    let encoded = file
        .name
        .bytes()
        .map(|byte| format!("%{byte:02X}"))
        .collect::<String>();
    let disposition = if image.is_some() {
        "inline"
    } else {
        "attachment"
    };
    let mut response = file.data.into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(image.unwrap_or("application/octet-stream"))
            .expect("known file type"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("{disposition}; filename*=UTF-8''{encoded}"))
            .expect("encoded filename"),
    );
    Ok(response)
}

async fn mutate(
    app: App,
    auth: Auth,
    room: i64,
    id: i64,
    change: store::Change,
) -> Result<StatusCode> {
    auth.run(&app, move |db, user| {
        store::change(db, room, user.id, id, change, now())
    })
    .await?;
    app.signal(Signal::Room(room));
    Ok(StatusCode::NO_CONTENT)
}

async fn edit(
    State(app): State<App>,
    auth: Auth,
    Path((room, id)): Path<(i64, i64)>,
    Json(input): Json<Edit>,
) -> Result<StatusCode> {
    let content = message_text(input.content)?;
    mutate(app, auth, room, id, store::Change::Edit(content)).await
}

async fn delete(
    State(app): State<App>,
    auth: Auth,
    Path((room, id)): Path<(i64, i64)>,
) -> Result<StatusCode> {
    mutate(app, auth, room, id, store::Change::Delete).await
}

async fn like(
    State(app): State<App>,
    auth: Auth,
    Path((room, id)): Path<(i64, i64)>,
    Json(input): Json<Like>,
) -> Result<StatusCode> {
    mutate(
        app,
        auth,
        room,
        id,
        store::Change::React("❤️".into(), input.liked),
    )
    .await
}

#[derive(Deserialize)]
struct React {
    emoji: String,
    on: bool,
}

async fn react(
    State(app): State<App>,
    auth: Auth,
    Path((room, id)): Path<(i64, i64)>,
    Json(input): Json<React>,
) -> Result<StatusCode> {
    mutate(
        app,
        auth,
        room,
        id,
        store::Change::React(input.emoji, input.on),
    )
    .await
}

#[derive(Deserialize)]
struct Pin {
    pinned: bool,
}

async fn pin(
    State(app): State<App>,
    auth: Auth,
    Path((room, id)): Path<(i64, i64)>,
    Json(input): Json<Pin>,
) -> Result<StatusCode> {
    mutate(app, auth, room, id, store::Change::Pin(input.pinned)).await
}

async fn pins(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
) -> Result<Json<Vec<store::Message>>> {
    auth.run(&app, move |db, user| Ok(Json(store::pins(db, room, user.id)?)))
        .await
}

#[derive(Deserialize)]
struct Forward {
    from_room: i64,
    message_id: i64,
    nonce: String,
}

async fn forward(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    Json(input): Json<Forward>,
) -> Result<Json<store::Message>> {
    let nonce = Uuid::parse_str(&input.nonce)
        .map_err(|_| Error::bad("A valid send ID is required."))?
        .simple()
        .to_string();
    let limits = app.limits.clone();
    let result = auth
        .run(&app, move |db, user| {
            limits.hit(&format!("send:{}", user.id), 20, Duration::from_secs(10))?;
            store::forward(db, room, user.id, input.from_room, input.message_id, nonce, now())
        })
        .await?;
    app.signal(Signal::Room(room));
    wake(&app, room, result.user.id).await;
    Ok(Json(result))
}

const TYPING_SECONDS: u64 = 5;

async fn typing(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
) -> Result<StatusCode> {
    let user = auth
        .run(&app, move |db, user| {
            store::room_access(db, room, user.id)?;
            Ok(user)
        })
        .await?;
    {
        let mut typing = app.typing.lock().map_err(|_| Error::internal())?;
        typing.retain(|_, (at, _)| at.elapsed().as_secs() < TYPING_SECONDS);
        typing.insert((room, user.id), (std::time::Instant::now(), user.name));
    }
    app.signal(Signal::Typing(room));
    Ok(StatusCode::NO_CONTENT)
}

async fn typing_now(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
) -> Result<Json<Vec<String>>> {
    let me = auth
        .run(&app, move |db, user| {
            store::room_access(db, room, user.id)?;
            Ok(user.id)
        })
        .await?;
    let typing = app.typing.lock().map_err(|_| Error::internal())?;
    let mut names: Vec<_> = typing
        .iter()
        .filter(|((r, u), (at, _))| *r == room && *u != me && at.elapsed().as_secs() < TYPING_SECONDS)
        .map(|(_, (_, name))| name.clone())
        .collect();
    names.sort();
    Ok(Json(names))
}

async fn live(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    upgrade: WebSocketUpgrade,
) -> Result<Response> {
    let receiver = app.changes.subscribe();
    let (space, user) = auth
        .run(&app, move |db, user| {
            Ok((store::room_access(db, room, user.id)?.0, user.id))
        })
        .await?;
    Ok(upgrade
        .max_message_size(1024)
        .max_frame_size(1024)
        .on_upgrade(move |socket| follow(socket, app, auth, receiver, room, space, user)))
}

async fn follow(
    mut socket: ws::WebSocket,
    app: App,
    auth: Auth,
    mut receiver: tokio::sync::broadcast::Receiver<Signal>,
    room: i64,
    space: Option<i64>,
    user: i64,
) {
    let mut heartbeat = tokio::time::interval(Duration::from_secs(20));
    loop {
        // Typing and new-message hints reveal nothing; the client re-fetches through checked routes.
        let (hint, recheck) = tokio::select! {
            inbound = socket.recv() => match inbound {
                None | Some(Err(_)) | Some(Ok(ws::Message::Close(_))) => break,
                _ => continue,
            },
            _ = heartbeat.tick() => ("sync", true),
            signal = receiver.recv() => match signal {
                Ok(Signal::Room(id)) if room == id => ("sync", false),
                Ok(Signal::Typing(id)) if room == id => ("typing", false),
                Ok(Signal::Space(id)) if space == Some(id) => ("refresh", true),
                Ok(Signal::User(id)) if user == id => ("refresh", true),
                Err(RecvError::Lagged(_)) => ("refresh", true),
                Err(RecvError::Closed) => break,
                _ => continue,
            },
        };
        if recheck
            && auth
            .run(&app, move |db, user| store::room_access(db, room, user.id))
            .await
            .is_err()
        {
            let _ = socket
                .send(ws::Message::Close(Some(ws::CloseFrame {
                    code: 1008,
                    reason: "Access changed".into(),
                })))
                .await;
            break;
        }
        let sent = tokio::time::timeout(
            Duration::from_secs(5),
            socket.send(ws::Message::Text(hint.into())),
        )
        .await;
        if !matches!(sent, Ok(Ok(()))) {
            break;
        }
    }
}

#[derive(Deserialize)]
struct GroupInput {
    name: String,
    handles: Vec<String>,
}

async fn create_group(
    State(app): State<App>,
    auth: Auth,
    Json(input): Json<GroupInput>,
) -> Result<Json<Value>> {
    if input.handles.len() > store::GROUP_MAX {
        return Err(Error::bad("A group needs 2 to 9 other people."));
    }
    let handles = input.handles.into_iter().map(handle).collect::<Result<Vec<_>>>()?;
    let (room, people) = auth
        .run(&app, move |db, user| store::create_group(db, user.id, &input.name, &handles))
        .await?;
    for id in people {
        app.signal(Signal::User(id));
    }
    Ok(Json(json!({"room_id": room})))
}

async fn group_people(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
) -> Result<Json<Vec<store::User>>> {
    auth.run(&app, move |db, user| Ok(Json(store::group_people(db, room, user.id)?)))
        .await
}

async fn group_add(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    Json(input): Json<DirectInput>,
) -> Result<StatusCode> {
    let handle = handle(input.handle)?;
    let added = auth
        .run(&app, move |db, user| store::group_add(db, room, user.id, &handle))
        .await?;
    app.signal(Signal::User(added));
    wake(&app, room, added).await;
    Ok(StatusCode::NO_CONTENT)
}

async fn group_leave(State(app): State<App>, auth: Auth, Path(room): Path<i64>) -> Result<StatusCode> {
    let me = auth
        .run(&app, move |db, user| {
            store::group_leave(db, room, user.id)?;
            Ok(user.id)
        })
        .await?;
    app.signal(Signal::User(me));
    wake(&app, room, me).await;
    Ok(StatusCode::NO_CONTENT)
}

async fn ban_member(
    State(app): State<App>,
    auth: Auth,
    Path((space, member)): Path<(i64, i64)>,
) -> Result<StatusCode> {
    auth.run(&app, move |db, user| store::ban(db, space, user.id, member)).await?;
    app.signal(Signal::Space(space));
    app.signal(Signal::User(member));
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct TimeoutInput {
    minutes: i64,
}

async fn timeout_member(
    State(app): State<App>,
    auth: Auth,
    Path((space, member)): Path<(i64, i64)>,
    Json(input): Json<TimeoutInput>,
) -> Result<StatusCode> {
    auth.run(&app, move |db, user| {
        store::set_timeout(db, space, user.id, member, input.minutes, now())
    })
    .await?;
    app.signal(Signal::Space(space));
    Ok(StatusCode::NO_CONTENT)
}

async fn list_bans(
    State(app): State<App>,
    auth: Auth,
    Path(space): Path<i64>,
) -> Result<Json<Vec<store::User>>> {
    auth.run(&app, move |db, user| Ok(Json(store::bans(db, space, user.id)?))).await
}

async fn unban(
    State(app): State<App>,
    auth: Auth,
    Path((space, target)): Path<(i64, i64)>,
) -> Result<StatusCode> {
    auth.run(&app, move |db, user| store::unban(db, space, user.id, target)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct KeyInput {
    public_key: String,
    #[serde(default)]
    wrapped: Option<String>,
    #[serde(default)]
    replace: bool,
}

async fn put_key(State(app): State<App>, auth: Auth, Json(input): Json<KeyInput>) -> Result<StatusCode> {
    auth.run(&app, move |db, user| store::set_key(db, user.id, &input.public_key, input.wrapped.as_deref(), input.replace)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_key(State(app): State<App>, auth: Auth, Path(target): Path<i64>) -> Result<Json<Value>> {
    let (key, wrapped) = auth
        .run(&app, move |db, user| {
            let key = store::get_key(db, user.id, target)?;
            // Only the owner gets the locked private key back.
            let wrapped = if target == user.id { store::own_wrapped_key(db, user.id)? } else { None };
            Ok((key, wrapped))
        })
        .await?;
    Ok(Json(json!({"public_key": key, "wrapped": wrapped})))
}

#[derive(Deserialize)]
struct SearchAll {
    q: String,
}

async fn search_everywhere(
    State(app): State<App>,
    auth: Auth,
    Query(input): Query<SearchAll>,
) -> Result<Json<Vec<store::Message>>> {
    let query = input.q.trim().to_owned();
    if query.chars().count() < 2 || query.chars().count() > 100 {
        return Err(Error::bad("Search for 2 to 100 characters."));
    }
    auth.run(&app, move |db, user| Ok(Json(store::search_all(db, user.id, &query)?))).await
}

async fn replies(
    State(app): State<App>,
    auth: Auth,
    Path((room, id)): Path<(i64, i64)>,
) -> Result<Json<Vec<store::Message>>> {
    auth.run(&app, move |db, user| Ok(Json(store::replies(db, room, user.id, id)?))).await
}

#[derive(Deserialize)]
struct DraftInput {
    content: String,
}

async fn get_draft(State(app): State<App>, auth: Auth, Path(room): Path<i64>) -> Result<Json<Value>> {
    let content = auth.run(&app, move |db, user| store::draft(db, room, user.id)).await?;
    Ok(Json(json!({"content": content})))
}

async fn put_draft(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    Json(input): Json<DraftInput>,
) -> Result<StatusCode> {
    if input.content.chars().count() > 24_000 {
        return Err(Error::bad("That draft is too long."));
    }
    auth.run(&app, move |db, user| store::set_draft(db, room, user.id, &input.content)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct ScheduleInput {
    content: String,
    send_at: i64,
    reply_to: Option<i64>,
}

async fn schedule_message(
    State(app): State<App>,
    auth: Auth,
    Path(room): Path<i64>,
    Json(input): Json<ScheduleInput>,
) -> Result<Json<store::Scheduled>> {
    let content = message_text(input.content)?;
    auth.run(&app, move |db, user| {
        Ok(Json(store::schedule(db, room, user.id, &content, input.reply_to, input.send_at, now())?))
    })
    .await
}

async fn list_scheduled(State(app): State<App>, auth: Auth) -> Result<Json<Vec<store::Scheduled>>> {
    auth.run(&app, |db, user| Ok(Json(store::scheduled(db, user.id)?))).await
}

async fn cancel_scheduled(State(app): State<App>, auth: Auth, Path(id): Path<i64>) -> Result<StatusCode> {
    auth.run(&app, move |db, user| store::cancel_scheduled(db, user.id, id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct PreviewQuery {
    url: String,
}

async fn link_preview(
    State(app): State<App>,
    auth: Auth,
    Query(input): Query<PreviewQuery>,
) -> Result<Response> {
    let url = input.url.trim().to_owned();
    if url.len() > 2_000 {
        return Err(Error::bad("That link is too long."));
    }
    let limits = app.limits.clone();
    let cached = {
        let url = url.clone();
        auth.run(&app, move |db, user| {
            limits.hit(&format!("preview:{}", user.id), 40, Duration::from_secs(60))?;
            store::cached_preview(db, &url, now())
        })
        .await?
    };
    let preview = match cached {
        Some(known) => known,
        None => {
            let found = crate::preview::fetch(&url, false).await;
            let (stored, key) = (found.clone(), url.clone());
            app.db(move |db| store::cache_preview(db, &key, stored.as_ref(), now())).await?;
            found
        }
    };
    Ok(match preview {
        Some(preview) => Json(preview).into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    })
}

async fn get_phone(State(app): State<App>, auth: Auth) -> Result<Json<Value>> {
    let (set, discoverable) = auth.run(&app, |db, user| store::phone_state(db, user.id)).await?;
    Ok(Json(json!({"set": set, "discoverable": discoverable})))
}

#[derive(Deserialize)]
struct PhoneInput {
    phone: Option<String>,
    #[serde(default = "yes")]
    discoverable: bool,
}

fn yes() -> bool {
    true
}

async fn put_phone(State(app): State<App>, auth: Auth, Json(input): Json<PhoneInput>) -> Result<StatusCode> {
    let limits = app.limits.clone();
    auth.run(&app, move |db, user| {
        limits.hit(&format!("phone:{}", user.id), 10, Duration::from_secs(3600))?;
        store::set_phone(db, user.id, input.phone.as_deref(), input.discoverable)
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct ContactsInput {
    numbers: Vec<String>,
}

/// Find Cyrus accounts for phone numbers (a contact list). Numbers are hashed for the lookup and never stored.
async fn match_contacts(
    State(app): State<App>,
    auth: Auth,
    Json(input): Json<ContactsInput>,
) -> Result<Json<Value>> {
    if input.numbers.len() > 3_000 {
        return Err(Error::bad("Check up to 3,000 numbers at a time."));
    }
    let limits = app.limits.clone();
    let found = auth
        .run(&app, move |db, user| {
            limits.hit(&format!("contacts:{}", user.id), 12, Duration::from_secs(3600))?;
            store::match_phones(db, user.id, &input.numbers)
        })
        .await?;
    Ok(Json(json!(found.into_iter().map(|(phone, user)| json!({"phone": phone, "user": user})).collect::<Vec<_>>())))
}

#[cfg(test)]
mod tests {
    use super::join_code_ok;

    #[test]
    fn join_code_gates_registration() {
        assert!(join_code_ok(None, ""));
        assert!(join_code_ok(Some("friends-only"), "friends-only"));
        assert!(join_code_ok(Some("friends-only"), "  friends-only "));
        assert!(!join_code_ok(Some("friends-only"), ""));
        assert!(!join_code_ok(Some("friends-only"), "friends-onl"));
        assert!(!join_code_ok(Some("friends-only"), "Friends-only"));
    }
}
