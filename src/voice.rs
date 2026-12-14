use crate::{
    App, Error, Result, Signal,
    api::Auth,
    store::{self, User},
};
use axum::{
    extract::{
        Path, State, WebSocketUpgrade,
        ws::{CloseFrame, Message, WebSocket},
    },
    http::{HeaderMap, header},
    response::Response,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{Notify, broadcast, mpsc};
use uuid::Uuid;

const CAPACITY: usize = 4;
const MAX_SDP: usize = 48_000;
const MAX_WS: usize = 64 * 1024;
const MSG_LIMIT: u32 = 240;
const TURN_TTL: u64 = 24 * 60 * 60;

#[derive(Clone, Deserialize, Serialize)]
struct IceServer {
    urls: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    credential: Option<String>,
}

pub struct Hub {
    room_peers: Mutex<HashMap<i64, HashMap<String, Entry>>>,
    ice_servers: Vec<IceServer>,
    turn: Option<Turn>,
}

/// A coturn relay that uses `use-auth-secret`: every call gets short-lived credentials.
struct Turn {
    urls: Vec<String>,
    secret: String,
}

fn turn_credential(secret: &str, username: &str) -> String {
    let mut mac = Hmac::<Sha1>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(username.as_bytes());
    STANDARD.encode(mac.finalize().into_bytes())
}

fn valid_ice_url(url: &str, schemes: &[&str]) -> bool {
    url.len() <= 400
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
        && matches!(url.split_once(':'), Some((scheme, host)) if schemes.contains(&scheme) && !host.is_empty())
}

struct Entry {
    peer: Peer,
    out: mpsc::Sender<Outgoing>,
    slow: Arc<Notify>,
}

#[derive(Clone, Serialize)]
struct Peer {
    id: String,
    user: User,
    media: Media,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
struct Media {
    mic: bool,
    camera: bool,
    screen: bool,
    screen_audio: bool,
    deaf: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Rtc {
    Offer { sdp: String },
    Answer { sdp: String },
    Ice { candidate: Candidate },
    Restart,
    Quality { height: String, fps: String },
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Candidate {
    candidate: String,
    sdp_mid: Option<String>,
    sdp_m_line_index: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    username_fragment: Option<String>,
}

impl Rtc {
    fn valid(&self) -> bool {
        match self {
            Self::Offer { sdp } | Self::Answer { sdp } => {
                sdp.len() <= MAX_SDP && sdp.starts_with("v=0")
            }
            Self::Ice { candidate } => {
                candidate.candidate.len() <= 3000
                    && candidate
                        .sdp_mid
                        .as_ref()
                        .is_none_or(|value| value.len() < 32)
                    && candidate
                        .username_fragment
                        .as_ref()
                        .is_none_or(|value| value.len() < 256)
            }
            Self::Restart => true,
            Self::Quality { height, fps } => {
                matches!(height.as_str(), "auto" | "720" | "1080" | "1440" | "2160") && matches!(fps.as_str(), "auto" | "15" | "30" | "60")
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Incoming {
    Signal { to: String, data: Rtc },
    Media { media: Media },
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Outgoing {
    Ready {
        id: String,
        peers: Vec<Peer>,
        ice_servers: Vec<IceServer>,
        capacity: usize,
    },
    Joined {
        peer: Peer,
    },
    State {
        peer: Peer,
    },
    Left {
        id: String,
    },
    Signal {
        from: String,
        data: Rtc,
    },
}

impl Entry {
    fn send(&self, message: Outgoing) {
        if self.out.try_send(message).is_err() {
            self.slow.notify_one();
        }
    }
}

impl Hub {
    pub fn from_env() -> std::result::Result<Self, Box<dyn std::error::Error>> {
        let servers = match std::env::var("CYRUS_ICE_SERVERS") {
            Ok(value) => serde_json::from_str::<Vec<IceServer>>(&value)?,
            Err(std::env::VarError::NotPresent) => vec![IceServer {
                urls: vec![
                    "stun:stun.l.google.com:19302".into(),
                    "stun:stun.cloudflare.com:3478".into(),
                ],
                username: None,
                credential: None,
            }],
            Err(error) => return Err(error.into()),
        };
        if servers.len() > 5
            || servers.iter().any(|server| {
                server.urls.is_empty()
                    || server.urls.len() > 6
                    || !server.urls.iter().all(|url| valid_ice_url(url, &["stun", "stuns", "turn", "turns"]))
            })
        {
            return Err("CYRUS_ICE_SERVERS must contain valid STUN or TURN server entries.".into());
        }
        let turn = match (std::env::var("CYRUS_TURN_URLS"), std::env::var("CYRUS_TURN_SECRET")) {
            (Err(std::env::VarError::NotPresent), Err(std::env::VarError::NotPresent)) => None,
            (Ok(urls), Ok(secret)) => {
                let urls: Vec<String> = urls.split(',').map(|url| url.trim().to_owned()).filter(|url| !url.is_empty()).collect();
                if secret.len() < 16
                    || urls.is_empty()
                    || urls.len() > 6
                    || !urls.iter().all(|url| valid_ice_url(url, &["turn", "turns"]))
                {
                    return Err("CYRUS_TURN_URLS needs up to 6 comma-separated turn: or turns: addresses, and CYRUS_TURN_SECRET needs at least 16 characters.".into());
                }
                Some(Turn { urls, secret })
            }
            _ => return Err("Set CYRUS_TURN_URLS and CYRUS_TURN_SECRET together.".into()),
        };
        Ok(Self {
            room_peers: Mutex::default(),
            ice_servers: servers,
            turn,
        })
    }

    fn ice_for(&self, user: i64) -> Vec<IceServer> {
        let mut servers = self.ice_servers.clone();
        if let Some(turn) = &self.turn {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_secs());
            let username = format!("{}:{user}", now + TURN_TTL);
            servers.push(IceServer {
                urls: turn.urls.clone(),
                credential: Some(turn_credential(&turn.secret, &username)),
                username: Some(username),
            });
        }
        servers
    }

    fn add(&self, room: i64, peer: Peer, out: mpsc::Sender<Outgoing>, slow: Arc<Notify>) -> bool {
        let mut rooms = self.room_peers.lock().expect("voice registry lock");
        let members = rooms.entry(room).or_default();
        if members.len() >= CAPACITY {
            return false;
        }
        let roster = members.values().map(|member| member.peer.clone()).collect();
        if out
            .try_send(Outgoing::Ready {
                id: peer.id.clone(),
                peers: roster,
                ice_servers: self.ice_for(peer.user.id),
                capacity: CAPACITY,
            })
            .is_err()
        {
            return false;
        }
        for member in members.values() {
            member.send(Outgoing::Joined { peer: peer.clone() });
        }
        members.insert(peer.id.clone(), Entry { peer, out, slow });
        true
    }

    pub fn members(&self, room: i64) -> Vec<User> {
        let rooms = self.room_peers.lock().expect("voice registry lock");
        let mut users: Vec<User> = Vec::new();
        for member in rooms.get(&room).into_iter().flat_map(|members| members.values()) {
            if !users.iter().any(|user| user.id == member.peer.user.id) {
                users.push(member.peer.user.clone());
            }
        }
        users.sort_by_key(|user| user.id);
        users
    }

    fn remove(&self, room: i64, id: &str) {
        let mut rooms = self.room_peers.lock().expect("voice registry lock");
        let Some(members) = rooms.get_mut(&room) else {
            return;
        };
        if members.remove(id).is_none() {
            return;
        }
        for member in members.values() {
            member.send(Outgoing::Left { id: id.into() });
        }
        if members.is_empty() {
            rooms.remove(&room);
        }
    }

    fn receive(&self, room: i64, id: &str, message: Incoming) {
        let mut rooms = self.room_peers.lock().expect("voice registry lock");
        let Some(members) = rooms.get_mut(&room) else {
            return;
        };
        let Some(sender) = members.get_mut(id) else {
            return;
        };
        match message {
            Incoming::Signal { to, data } if to != id && data.valid() => {
                if let Some(target) = members.get(&to) {
                    target.send(Outgoing::Signal {
                        from: id.into(),
                        data,
                    });
                }
            }
            Incoming::Media { mut media } => {
                media.screen_audio &= media.screen;
                sender.peer.media = media;
                let peer = sender.peer.clone();
                for (other, member) in members {
                    if other != id {
                        member.send(Outgoing::State { peer: peer.clone() });
                    }
                }
            }
            _ => {}
        }
    }
}

pub async fn upgrade(
    State(app): State<App>,
    auth: Auth,
    headers: HeaderMap,
    Path(room): Path<i64>,
    upgrade: WebSocketUpgrade,
) -> Result<Response> {
    if headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        != Some(app.origin.as_ref())
    {
        return Err(Error::forbidden("Open the voice room from Cyrus."));
    }
    let (space, user) = auth
        .run(&app, move |db, user| {
            Ok((store::voice_access(db, room, user.id)?, user))
        })
        .await?;
    Ok(upgrade
        .max_message_size(MAX_WS)
        .max_frame_size(MAX_WS)
        .on_upgrade(move |socket| session(socket, app, auth, room, space, user)))
}

async fn close(socket: &mut WebSocket, code: u16, reason: &'static str) {
    let _ = tokio::time::timeout(
        Duration::from_secs(2),
        socket.send(Message::Close(Some(CloseFrame {
            code,
            reason: reason.into(),
        }))),
    )
    .await;
}

/// Tell whoever can see this call that someone joined or left it.
async fn announce(app: &App, room: i64, space: Option<i64>) {
    match space {
        Some(space) => app.signal(Signal::Space(space)),
        None => {
            if let Ok(users) = app.db(move |db| store::audience(db, room)).await {
                for id in users {
                    app.signal(Signal::User(id));
                }
            }
        }
    }
}

async fn session(mut socket: WebSocket, app: App, auth: Auth, room: i64, space: Option<i64>, user: User) {
    let mut changes = app.changes.subscribe();
    let user_id = user.id;
    let check = || auth.run(&app, move |db, user| store::voice_access(db, room, user.id));
    if check().await.is_err() {
        close(&mut socket, 1008, "Voice room access changed").await;
        return;
    }
    let id = Uuid::new_v4().simple().to_string();
    let slow = Arc::new(Notify::new());
    let (out, mut queue) = mpsc::channel(96);
    if !app.voice.add(
        room,
        Peer {
            id: id.clone(),
            user,
            media: Media::default(),
        },
        out,
        slow.clone(),
    ) {
        close(&mut socket, 4001, "This voice room is full").await;
        return;
    }
    announce(&app, room, space).await;
    let mut heartbeat = tokio::time::interval(Duration::from_secs(12));
    heartbeat.tick().await;
    let mut window = Instant::now();
    let mut received = 0;
    loop {
        tokio::select! {
            changed = changes.recv() => {
                let recheck = match changed {
                    Ok(Signal::Space(id)) => Some(id) == space,
                    Ok(Signal::User(id)) => id == user_id,
                    Ok(Signal::Room(_) | Signal::Typing(_)) => false,
                    Err(broadcast::error::RecvError::Lagged(_)) => true,
                    Err(broadcast::error::RecvError::Closed) => break,
                };
                if recheck && check().await.is_err() {
                    close(&mut socket, 1008, "Voice room access changed").await;
                    break;
                }
            }
            _ = heartbeat.tick() => {
                if check().await.is_err() { close(&mut socket, 1008, "Voice room access changed").await; break; }
                if !matches!(tokio::time::timeout(Duration::from_secs(4), socket.send(Message::Ping(Vec::new().into()))).await, Ok(Ok(()))) { break; }
            }
            _ = slow.notified() => { close(&mut socket, 1013, "Voice connection is overloaded").await; break; }
            queued = queue.recv() => {
                let Some(event) = queued else { break; };
                let Ok(json) = serde_json::to_string(&event) else { break; };
                if !matches!(tokio::time::timeout(Duration::from_secs(4), socket.send(Message::Text(json.into()))).await, Ok(Ok(()))) { break; }
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Text(raw))) => {
                    if window.elapsed() >= Duration::from_secs(5) { window = Instant::now(); received = 0; }
                    received += 1;
                    if received > MSG_LIMIT { close(&mut socket, 1008, "Too many voice signals").await; break; }
                    if let Ok(event) = serde_json::from_str::<Incoming>(&raw) {
                        app.voice.receive(room, &id, event);
                    }
                },
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {},
                _ => break,
            },
        }
    }
    app.voice.remove(room, &id);
    announce(&app, room, space).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn peer(id: &str) -> Peer {
        Peer {
            id: id.into(),
            user: User {
                id: 1,
                name: "Member".into(),
                handle: "member".into(),
                avatar: None,
            },
            media: Media::default(),
        }
    }

    #[test]
    fn signals_stay_in_the_room_and_rooms_have_a_capacity() {
        let hub = Hub {
            room_peers: Mutex::default(),
            ice_servers: vec![],
            turn: None,
        };
        let join = |room, id| {
            let (send, receive) = mpsc::channel(12);
            (
                hub.add(room, peer(id), send, Arc::new(Notify::new())),
                receive,
            )
        };
        let (ok, mut a) = join(1, "a");
        assert!(ok);
        assert!(matches!(a.try_recv().unwrap(), Outgoing::Ready { .. }));
        let (_, mut b) = join(1, "b");
        let (_, mut c) = join(2, "c");
        assert!(matches!(b.try_recv().unwrap(), Outgoing::Ready { .. }));
        assert!(matches!(c.try_recv().unwrap(), Outgoing::Ready { .. }));
        hub.receive(
            1,
            "a",
            Incoming::Signal {
                to: "c".into(),
                data: Rtc::Restart,
            },
        );
        assert!(c.try_recv().is_err());
        hub.receive(
            1,
            "a",
            Incoming::Signal {
                to: "b".into(),
                data: Rtc::Restart,
            },
        );
        assert!(matches!(b.try_recv().unwrap(), Outgoing::Signal { from, .. } if from == "a"));
        let (ok_d, _d) = join(1, "d");
        let (ok_e, _e) = join(1, "e");
        assert!(ok_d && ok_e);
        assert!(!join(1, "f").0);
        hub.remove(1, "a");
        assert!(join(1, "f").0);
    }

    #[test]
    fn members_are_listed_once_and_quality_levels_are_checked() {
        let hub = Hub {
            room_peers: Mutex::default(),
            ice_servers: vec![],
            turn: None,
        };
        let (first, _first_events) = mpsc::channel(8);
        let (second, _second_events) = mpsc::channel(8);
        assert!(hub.add(1, peer("a"), first, Arc::new(Notify::new())));
        assert!(hub.add(1, peer("b"), second, Arc::new(Notify::new())));
        assert_eq!(hub.members(1).len(), 1, "one user in two tabs is listed once");
        assert!(hub.members(2).is_empty());
        let quality = |height: &str, fps: &str| Rtc::Quality { height: height.into(), fps: fps.into() };
        assert!(quality("720", "15").valid());
        assert!(quality("auto", "auto").valid());
        assert!(!quality("4320", "60").valid());
        assert!(!quality("720", "144").valid());
    }

    #[test]
    fn turn_credentials_match_coturn_and_expire() {
        // Reference value computed with Python's hmac/sha1 for coturn's use-auth-secret scheme.
        assert_eq!(
            turn_credential("coturn-shared-secret", "1700086400:7"),
            "HJhTmlJZTTIsoMB4BEUASXI11d4="
        );
        let hub = Hub {
            room_peers: Mutex::default(),
            ice_servers: vec![],
            turn: Some(Turn {
                urls: vec!["turn:relay.example.net:3478".into()],
                secret: "coturn-shared-secret".into(),
            }),
        };
        let servers = hub.ice_for(7);
        let username = servers[0].username.as_deref().unwrap();
        let (expiry, user) = username.split_once(':').unwrap();
        assert_eq!(user, "7");
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
        assert!(expiry.parse::<u64>().unwrap() > now);
        assert_eq!(servers[0].credential.as_deref(), Some(turn_credential("coturn-shared-secret", username).as_str()));
        assert!(valid_ice_url("turns:relay.example.net:443?transport=tcp", &["turn", "turns"]));
        assert!(!valid_ice_url("stun:relay.example.net", &["turn", "turns"]));
    }
}
