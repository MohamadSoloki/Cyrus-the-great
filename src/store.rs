use crate::{Error, Result};
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

pub const PAGE: i64 = 50;
const MAX_EVENTS: i64 = 512;

#[derive(Clone, Debug, Serialize)]
pub struct User {
    pub id: i64,
    pub handle: String,
    pub name: String,
    pub avatar: Option<String>,
}

#[derive(Serialize)]
pub struct Space {
    pub id: i64,
    pub name: String,
    pub role: String,
}

#[derive(Serialize)]
pub struct Room {
    pub id: i64,
    pub space_id: Option<i64>,
    pub name: String,
    pub topic: String,
    pub unread: bool,
    pub unread_count: i64,
    pub mentions: i64,
    pub last: Option<LastMessage>,
    pub peer_id: Option<i64>,
    pub peer_avatar: Option<String>,
    pub voice: bool,
    pub group: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub voice_users: Vec<User>,
}

#[derive(Serialize)]
pub struct LastMessage {
    pub text: String,
    pub kind: &'static str,
    pub created: i64,
    pub mine: bool,
    pub author: String,
}

#[derive(Serialize)]
pub struct Member {
    pub user: User,
    pub role: String,
    /// Unix time until which the member cannot post, when a moderator timed them out.
    pub timeout: Option<i64>,
}

#[derive(Serialize)]
pub struct Message {
    pub id: i64,
    pub user: User,
    pub content: Option<String>,
    pub created: i64,
    pub edited: Option<i64>,
    pub reply_to: Option<i64>,
    pub reply_preview: Option<String>,
    pub reactions: Vec<Reaction>,
    pub pinned: bool,
    pub forwarded: Option<String>,
    pub mentions: Vec<String>,
    pub send_id: Option<String>,
    pub file: Option<MessageFileInfo>,
}

#[derive(Serialize, Deserialize)]
pub struct Reaction {
    pub emoji: String,
    pub count: i64,
    pub mine: bool,
}

#[derive(Serialize)]
pub struct MessageFileInfo {
    pub name: String,
    pub image_type: Option<String>,
    pub size: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub voice_seconds: Option<i64>,
}

pub struct MessageFile {
    pub name: String,
    pub image_type: Option<String>,
    pub data: Vec<u8>,
    pub voice_seconds: Option<i64>,
}

pub const REACTIONS: [&str; 12] = [
    "👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉", "👎", "😡", "🤔", "👏",
];

#[derive(Serialize)]
pub struct Snapshot {
    pub revision: i64,
    pub read_through: Option<i64>,
    pub older: bool,
    pub messages: Vec<Message>,
}

#[derive(Serialize)]
pub struct Updates {
    pub revision: i64,
    pub read_through: Option<i64>,
    pub reset: bool,
    pub messages: Vec<Message>,
}

const MESSAGE_QUERY: &str = "
    SELECT m.id, u.id, u.handle, u.name, u.avatar, m.content, m.created, m.edited, m.reply_to,
        substr(COALESCE(NULLIF(reply.content, ''), rf.name), 1, 120),
        (SELECT json_group_array(json_object('emoji',emoji,'count',n,'mine',json(CASE WHEN mine THEN 'true' ELSE 'false' END)))
         FROM (SELECT emoji,COUNT(*) n,MAX(user_id=?1) mine FROM reactions WHERE message_id=m.id
               GROUP BY emoji ORDER BY MIN(rowid))),
        CASE WHEN m.user_id=?1 THEN m.nonce END, f.name, f.image_type, length(f.data), f.voice_seconds,
        EXISTS(SELECT 1 FROM pins WHERE message_id=m.id), m.forwarded,
        (SELECT group_concat(mu.handle) FROM mentions mn JOIN users mu ON mu.id=mn.user_id WHERE mn.message_id=m.id)
    FROM messages m JOIN public_users u ON u.id=m.user_id
    LEFT JOIN messages reply ON reply.id=m.reply_to
    LEFT JOIN message_files rf ON rf.message_id=reply.id
    LEFT JOIN message_files f ON f.message_id=m.id";

pub fn digest(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}

impl User {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Self::at(row, 0)
    }

    fn at(row: &Row<'_>, position: usize) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(position)?,
            handle: row.get(position + 1)?,
            name: row.get(position + 2)?,
            avatar: row.get(position + 3)?,
        })
    }
}

impl Message {
    fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        let file = match row.get::<_, Option<String>>(12)? {
            Some(name) => Some(MessageFileInfo {
                name,
                image_type: row.get(13)?,
                size: row.get(14)?,
                voice_seconds: row.get(15)?,
            }),
            None => None,
        };
        Ok(Self {
            id: row.get(0)?,
            user: User::at(row, 1)?,
            content: row.get(5)?,
            created: row.get(6)?,
            edited: row.get(7)?,
            reply_to: row.get(8)?,
            reply_preview: row.get(9)?,
            reactions: serde_json::from_str(&row.get::<_, String>(10)?).unwrap_or_default(),
            send_id: row.get(11)?,
            pinned: row.get(16)?,
            forwarded: row.get(17)?,
            mentions: row
                .get::<_, Option<String>>(18)?
                .map(|list| list.split(',').map(String::from).collect())
                .unwrap_or_default(),
            file,
        })
    }
}

pub fn session(db: &Connection, token: &str, now: i64) -> Result<User> {
    db.query_row(
        "SELECT u.id,u.handle,u.name,u.avatar FROM public_users u JOIN sessions s ON s.user_id=u.id
         WHERE s.token=? AND s.expires>?",
        params![token, now],
        User::from_row,
    )
    .optional()?
    .ok_or(Error::unauthorized())
}

pub fn role(db: &Connection, space: i64, user: i64) -> Result<String> {
    db.query_row(
        "SELECT role FROM members WHERE space_id=? AND user_id=?",
        params![space, user],
        |r| r.get(0),
    )
    .optional()?
    .ok_or(Error::not_found("Community not found."))
}

/// Moderators act on members, owners on anyone but themselves; nobody acts on an owner.
pub fn moderate(db: &Connection, space: i64, actor: i64, target: i64) -> Result<()> {
    let actor_role = manager(db, space, actor)?;
    let target_role = role(db, space, target)?;
    if target_role == "owner" || (target_role == "moderator" && actor_role != "owner") {
        return Err(Error::forbidden("You cannot moderate this member."));
    }
    Ok(())
}

pub fn ban(db: &mut Connection, space: i64, actor: i64, target: i64) -> Result<()> {
    moderate(db, space, actor, target)?;
    if actor == target {
        return Err(Error::bad("You cannot ban yourself."));
    }
    let tx = db.transaction()?;
    tx.execute("INSERT OR IGNORE INTO bans(space_id,user_id) VALUES (?,?)", [space, target])?;
    tx.execute("DELETE FROM members WHERE space_id=? AND user_id=?", [space, target])?;
    tx.execute("DELETE FROM timeouts WHERE space_id=? AND user_id=?", [space, target])?;
    tx.commit()?;
    Ok(())
}

pub fn unban(db: &Connection, space: i64, actor: i64, target: i64) -> Result<()> {
    manager(db, space, actor)?;
    db.execute("DELETE FROM bans WHERE space_id=? AND user_id=?", [space, target])?;
    Ok(())
}

pub fn bans(db: &Connection, space: i64, actor: i64) -> Result<Vec<User>> {
    manager(db, space, actor)?;
    let mut statement = db.prepare(
        "SELECT u.id,u.handle,u.name,u.avatar FROM bans b JOIN public_users u ON u.id=b.user_id
         WHERE b.space_id=? ORDER BY u.name COLLATE NOCASE",
    )?;
    let rows = statement.query_map([space], User::from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn is_banned(db: &Connection, space: i64, user: i64) -> Result<bool> {
    Ok(db.query_row("SELECT EXISTS(SELECT 1 FROM bans WHERE space_id=? AND user_id=?)", [space, user], |r| r.get(0))?)
}

/// Stop `target` from posting in the community for `minutes` (0 lifts it).
pub fn set_timeout(db: &Connection, space: i64, actor: i64, target: i64, minutes: i64, now: i64) -> Result<()> {
    moderate(db, space, actor, target)?;
    if actor == target || !(0..=10_080).contains(&minutes) {
        return Err(Error::bad("Choose a timeout up to 7 days for another member."));
    }
    if minutes == 0 {
        db.execute("DELETE FROM timeouts WHERE space_id=? AND user_id=?", [space, target])?;
    } else {
        db.execute(
            "INSERT INTO timeouts(space_id,user_id,until) VALUES (?,?,?)
             ON CONFLICT(space_id,user_id) DO UPDATE SET until=excluded.until",
            [space, target, now + minutes * 60],
        )?;
    }
    Ok(())
}

fn check_timeout(db: &Connection, space: i64, user: i64, now: i64) -> Result<()> {
    let timed_out: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM timeouts WHERE space_id=? AND user_id=? AND until>?)",
        [space, user, now],
        |r| r.get(0),
    )?;
    if timed_out {
        return Err(Error::forbidden("A moderator has timed you out of this community for now."));
    }
    Ok(())
}

pub fn manager(db: &Connection, space: i64, user: i64) -> Result<String> {
    let role = role(db, space, user)?;
    if role == "member" {
        return Err(Error::forbidden(
            "This action requires a moderator or owner.",
        ));
    }
    Ok(role)
}

pub fn room_access(db: &Connection, room: i64, user: i64) -> Result<(Option<i64>, i64)> {
    db.query_row(
        "SELECT r.space_id,r.revision FROM rooms r WHERE r.id=?1 AND (
          EXISTS(SELECT 1 FROM members WHERE space_id=r.space_id AND user_id=?2)
          OR EXISTS(SELECT 1 FROM direct WHERE room_id=r.id AND ?2 IN (first_user,second_user))
          OR EXISTS(SELECT 1 FROM dm_members WHERE room_id=r.id AND user_id=?2))",
        params![room, user],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()?
    .ok_or(Error::not_found("Conversation not found."))
}

/// Everyone who should hear about a change in `room`: its space members or its direct parties.
pub fn audience(db: &Connection, room: i64) -> Result<Vec<i64>> {
    let mut statement = db.prepare(
        "SELECT m.user_id FROM rooms r JOIN members m ON m.space_id=r.space_id WHERE r.id=?1
         UNION SELECT first_user FROM direct WHERE room_id=?1
         UNION SELECT second_user FROM direct WHERE room_id=?1
         UNION SELECT user_id FROM dm_members WHERE room_id=?1",
    )?;
    let rows = statement.query_map([room], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Everyone `user` shares a community or a direct conversation with, plus `user`.
pub fn visible_users(db: &Connection, user: i64) -> Result<Vec<i64>> {
    let mut statement = db.prepare(
        "SELECT ?1 UNION
         SELECT m.user_id FROM members m WHERE m.space_id IN (SELECT space_id FROM members WHERE user_id=?1)
         UNION SELECT second_user FROM direct WHERE first_user=?1
         UNION SELECT first_user FROM direct WHERE second_user=?1
         UNION SELECT user_id FROM dm_members WHERE room_id IN (SELECT room_id FROM dm_members WHERE user_id=?1)",
    )?;
    let rows = statement.query_map([user], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub const STATUSES: [&str; 4] = ["online", "idle", "dnd", "invisible"];

/// Chosen status and note per user; users who never chose one are `online` with no note.
pub fn presence_prefs(db: &Connection, ids: &[i64]) -> Result<HashMap<i64, (String, String)>> {
    let mut statement = db.prepare("SELECT status,note FROM presence_prefs WHERE user_id=?")?;
    let mut found = HashMap::new();
    for id in ids {
        let pref = statement
            .query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?
            .unwrap_or_else(|| ("online".into(), String::new()));
        found.insert(*id, pref);
    }
    Ok(found)
}

pub fn set_presence(db: &Connection, user: i64, status: &str, note: &str) -> Result<()> {
    if !STATUSES.contains(&status) {
        return Err(Error::bad("Choose online, idle, do not disturb, or invisible."));
    }
    let note = note.trim();
    if note.chars().count() > 80 || note.contains('\0') {
        return Err(Error::bad("Keep the status note under 80 characters."));
    }
    db.execute(
        "INSERT INTO presence_prefs(user_id,status,note) VALUES(?,?,?)
         ON CONFLICT(user_id) DO UPDATE SET status=excluded.status,note=excluded.note",
        params![user, status, note],
    )?;
    Ok(())
}

/// A direct-message encryption key is an uncompressed P-256 point, base64 encoded.
fn valid_public_key(key: &str) -> bool {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    STANDARD.decode(key).is_ok_and(|bytes| bytes.len() == 65 && bytes[0] == 4)
}

/// Store `user`'s public key. A different key needs `replace`, which makes older encrypted messages unreadable.
pub fn set_key(db: &Connection, user: i64, key: &str, replace: bool) -> Result<()> {
    if !valid_public_key(key) {
        return Err(Error::bad("That is not a valid encryption key."));
    }
    let existing: Option<String> = db
        .query_row("SELECT public_key FROM user_keys WHERE user_id=?", [user], |r| r.get(0))
        .optional()?;
    match existing {
        Some(old) if old == key => Ok(()),
        Some(_) if !replace => Err(Error::conflict("An encryption key already exists for this account.")),
        _ => {
            db.execute(
                "INSERT INTO user_keys(user_id,public_key) VALUES (?,?)
                 ON CONFLICT(user_id) DO UPDATE SET public_key=excluded.public_key",
                params![user, key],
            )?;
            Ok(())
        }
    }
}

/// The key of `target`, visible only to people who share a community or conversation with them.
pub fn get_key(db: &Connection, viewer: i64, target: i64) -> Result<String> {
    if !visible_users(db, viewer)?.contains(&target) {
        return Err(Error::not_found("No encryption key."));
    }
    db.query_row("SELECT public_key FROM user_keys WHERE user_id=?", [target], |r| r.get(0))
        .optional()?
        .ok_or(Error::not_found("No encryption key."))
}

pub fn spaces(db: &Connection, user: i64) -> Result<Vec<Space>> {
    let mut statement = db.prepare(
        "SELECT s.id,s.name,m.role FROM spaces s JOIN members m ON m.space_id=s.id
         WHERE m.user_id=? ORDER BY s.id",
    )?;
    let rows = statement.query_map([user], |r| {
        Ok(Space {
            id: r.get(0)?,
            name: r.get(1)?,
            role: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn rooms(db: &Connection, user: i64) -> Result<Vec<Room>> {
    let mut statement = db.prepare(
        "SELECT r.id,r.space_id,COALESCE(peer.name,r.name),r.topic,
         (SELECT COUNT(*) FROM (SELECT 1 FROM messages m WHERE m.room_id=r.id AND m.content IS NOT NULL
                AND m.user_id!=?1 AND m.id>COALESCE(rd.last_message,0) LIMIT 100)),
         (SELECT COUNT(*) FROM mentions mn JOIN messages m ON m.id=mn.message_id
                WHERE mn.user_id=?1 AND m.room_id=r.id AND m.content IS NOT NULL
                AND m.user_id!=?1 AND m.id>COALESCE(rd.last_message,0)),
         peer.id,peer.avatar,
         EXISTS(SELECT 1 FROM voice_rooms WHERE room_id=r.id),
         lm.content,lf.name,lf.voice_seconds,lm.created,lm.user_id,lu.name,
         EXISTS(SELECT 1 FROM dm_members WHERE room_id=r.id)
         FROM rooms r
         LEFT JOIN members me ON me.space_id=r.space_id AND me.user_id=?1
         LEFT JOIN direct d ON d.room_id=r.id AND ?1 IN (d.first_user,d.second_user)
         LEFT JOIN public_users peer ON peer.id=CASE WHEN d.first_user=?1 THEN d.second_user ELSE d.first_user END
         LEFT JOIN dm_members g ON g.room_id=r.id AND g.user_id=?1
         LEFT JOIN reads rd ON rd.room_id=r.id AND rd.user_id=?1
         LEFT JOIN messages lm ON lm.id=(SELECT MAX(id) FROM messages WHERE room_id=r.id AND content IS NOT NULL)
         LEFT JOIN message_files lf ON lf.message_id=lm.id
         LEFT JOIN public_users lu ON lu.id=lm.user_id
         WHERE me.user_id IS NOT NULL OR d.room_id IS NOT NULL OR g.room_id IS NOT NULL ORDER BY r.id",
    )?;
    let rows = statement.query_map([user], |r| {
        let unread_count: i64 = r.get(4)?;
        let last = match r.get::<_, Option<String>>(9)? {
            None => None,
            Some(content) => {
                let file: Option<String> = r.get(10)?;
                let voice = r.get::<_, Option<i64>>(11)?.is_some();
                let (kind, text) = match (&file, voice, content.is_empty()) {
                    (Some(_), true, _) => ("voice", String::new()),
                    (Some(name), false, true) => ("file", name.clone()),
                    (Some(_), false, false) => ("file", content.chars().take(120).collect()),
                    _ => ("text", content.chars().take(120).collect()),
                };
                Some(LastMessage {
                    text,
                    kind,
                    created: r.get(12)?,
                    mine: r.get::<_, i64>(13)? == user,
                    author: r.get(14)?,
                })
            }
        };
        Ok(Room {
            id: r.get(0)?,
            space_id: r.get(1)?,
            name: r.get(2)?,
            topic: r.get(3)?,
            unread: unread_count > 0,
            unread_count,
            mentions: r.get(5)?,
            last,
            peer_id: r.get(6)?,
            peer_avatar: r.get(7)?,
            voice: r.get(8)?,
            group: r.get(15)?,
            voice_users: Vec::new(),
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Voice rooms belong to a community; any direct or group conversation can host a call.
/// Returns the community, or `None` for a call in a direct or group conversation.
pub fn voice_access(db: &Connection, room: i64, user: i64) -> Result<Option<i64>> {
    let (space, _) = room_access(db, room, user)?;
    let is_voice = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM voice_rooms WHERE room_id=?)",
        [room],
        |row| row.get::<_, bool>(0),
    )?;
    match space {
        None => Ok(None),
        Some(space) if is_voice => Ok(Some(space)),
        Some(_) => Err(Error::not_found("Voice room not found.")),
    }
}

pub const GROUP_MAX: usize = 10;

fn user_by_handle(db: &Connection, handle: &str) -> Result<User> {
    db.query_row(
        "SELECT id,handle,name,avatar FROM public_users WHERE handle=?",
        [handle],
        User::from_row,
    )
    .optional()?
    .ok_or(Error::not_found("No Cyrus user has that handle."))
}

pub fn create_group(db: &mut Connection, user: i64, name: &str, handles: &[String]) -> Result<(i64, Vec<i64>)> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.contains('\0') {
        return Err(Error::bad("Name the group with up to 60 characters."));
    }
    let tx = db.transaction()?;
    let mut people = vec![user];
    for handle in handles {
        let id = user_by_handle(&tx, handle)?.id;
        if !people.contains(&id) {
            people.push(id);
        }
    }
    if people.len() < 3 || people.len() > GROUP_MAX {
        return Err(Error::bad("A group needs 2 to 9 other people."));
    }
    let room: i64 = tx.query_row("INSERT INTO rooms(name) VALUES (?) RETURNING id", [name], |r| r.get(0))?;
    for id in &people {
        tx.execute("INSERT INTO dm_members(room_id,user_id) VALUES (?,?)", [room, *id])?;
    }
    tx.commit()?;
    Ok((room, people))
}

fn group_check(db: &Connection, room: i64, user: i64) -> Result<()> {
    room_access(db, room, user)?;
    let group = db.query_row("SELECT EXISTS(SELECT 1 FROM dm_members WHERE room_id=?)", [room], |r| r.get::<_, bool>(0))?;
    if group { Ok(()) } else { Err(Error::not_found("Group not found.")) }
}

pub fn group_people(db: &Connection, room: i64, user: i64) -> Result<Vec<User>> {
    group_check(db, room, user)?;
    let mut statement = db.prepare(
        "SELECT u.id,u.handle,u.name,u.avatar FROM dm_members g JOIN public_users u ON u.id=g.user_id
         WHERE g.room_id=? ORDER BY u.name COLLATE NOCASE",
    )?;
    let rows = statement.query_map([room], User::from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn group_add(db: &mut Connection, room: i64, user: i64, handle: &str) -> Result<i64> {
    let tx = db.transaction()?;
    group_check(&tx, room, user)?;
    let added = user_by_handle(&tx, handle)?.id;
    let count: i64 = tx.query_row("SELECT COUNT(*) FROM dm_members WHERE room_id=?", [room], |r| r.get(0))?;
    if count >= GROUP_MAX as i64 {
        return Err(Error::bad("A group holds up to 10 people."));
    }
    tx.execute("INSERT OR IGNORE INTO dm_members(room_id,user_id) VALUES (?,?)", [room, added])?;
    tx.commit()?;
    Ok(added)
}

pub fn group_leave(db: &Connection, room: i64, user: i64) -> Result<()> {
    group_check(db, room, user)?;
    db.execute("DELETE FROM dm_members WHERE room_id=? AND user_id=?", [room, user])?;
    Ok(())
}

pub fn members(db: &Connection, space: i64, user: i64) -> Result<Vec<Member>> {
    role(db, space, user)?;
    let mut statement = db.prepare(
        "SELECT u.id,u.handle,u.name,u.avatar,m.role,
                (SELECT until FROM timeouts t WHERE t.space_id=m.space_id AND t.user_id=m.user_id AND t.until>unixepoch())
         FROM members m JOIN public_users u ON u.id=m.user_id
         WHERE m.space_id=? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END,u.name COLLATE NOCASE",
    )?;
    let rows = statement.query_map([space], |r| {
        Ok(Member {
            user: User::from_row(r)?,
            role: r.get(4)?,
            timeout: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn message(db: &Connection, user: i64, id: i64) -> Result<Message> {
    Ok(db.query_row(
        &format!("{MESSAGE_QUERY} WHERE m.id=?2"),
        params![user, id],
        Message::from_row,
    )?)
}

pub fn snapshot(db: &Connection, room: i64, user: i64, before: Option<i64>) -> Result<Snapshot> {
    message_page(db, room, user, before, false)
}

pub fn shared_files(
    db: &Connection,
    room: i64,
    user: i64,
    before: Option<i64>,
) -> Result<Snapshot> {
    message_page(db, room, user, before, true)
}

fn message_page(
    db: &Connection,
    room: i64,
    user: i64,
    before: Option<i64>,
    files: bool,
) -> Result<Snapshot> {
    let (_, revision) = room_access(db, room, user)?;
    let mut statement = db.prepare(&format!(
        "{MESSAGE_QUERY} WHERE m.room_id=?2 AND m.id<?3 AND m.content IS NOT NULL
         AND (?5=0 OR f.message_id IS NOT NULL) ORDER BY m.id DESC LIMIT ?4"
    ))?;
    let mut messages: Vec<_> = statement
        .query_map(
            params![user, room, before.unwrap_or(i64::MAX), PAGE + 1, files],
            Message::from_row,
        )?
        .collect::<rusqlite::Result<_>>()?;
    let older = messages.len() > PAGE as usize;
    messages.truncate(PAGE as usize);
    messages.reverse();
    Ok(Snapshot {
        revision,
        read_through: peer_read(db, room, user)?,
        older,
        messages,
    })
}

pub fn updates(db: &Connection, room: i64, user: i64, after: i64) -> Result<Updates> {
    let (_, revision) = room_access(db, room, user)?;
    let read_through = peer_read(db, room, user)?;
    if after < 0 || after > revision || revision - after > MAX_EVENTS {
        return Ok(Updates {
            revision,
            read_through,
            reset: true,
            messages: vec![],
        });
    }
    let mut statement = db.prepare(&format!(
        "{MESSAGE_QUERY} WHERE m.id IN (
            SELECT message_id FROM room_events WHERE room_id=?2 AND revision>?3
         ) ORDER BY m.id"
    ))?;
    let messages = statement
        .query_map(params![user, room, after], Message::from_row)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(Updates {
        revision,
        read_through,
        reset: false,
        messages,
    })
}

fn peer_read(db: &Connection, room: i64, user: i64) -> Result<Option<i64>> {
    Ok(db
        .query_row(
            "SELECT r.last_message FROM direct d JOIN reads r ON r.room_id=d.room_id
         AND r.user_id=CASE WHEN d.first_user=?2 THEN d.second_user ELSE d.first_user END
         WHERE d.room_id=?1",
            params![room, user],
            |r| r.get(0),
        )
        .optional()?)
}

fn event(tx: &Transaction<'_>, room: i64, message: i64) -> Result<()> {
    let revision: i64 = tx.query_row(
        "UPDATE rooms SET revision=revision+1 WHERE id=? RETURNING revision",
        [room],
        |r| r.get(0),
    )?;
    tx.execute(
        "INSERT INTO room_events VALUES (?,?,?)",
        params![room, revision, message],
    )?;
    tx.execute(
        "DELETE FROM room_events WHERE room_id=? AND revision<=?",
        params![room, revision - MAX_EVENTS],
    )?;
    Ok(())
}

pub struct Send {
    pub content: String,
    pub nonce: String,
    pub reply_to: Option<i64>,
    pub file: Option<MessageFile>,
    pub forwarded: Option<String>,
}

pub fn send(db: &mut Connection, room: i64, user: i64, input: Send, now: i64) -> Result<Message> {
    let tx = db.transaction()?;
    let (space, _) = room_access(&tx, room, user)?;
    if let Some(space) = space {
        check_timeout(&tx, space, user, now)?;
    }
    let base = match &input.file {
        Some(file) => digest(&format!(
            "attachment\n{:?}\n{:?}\n{:?}\n{:x}",
            input.reply_to,
            input.content,
            file.name,
            Sha256::digest(&file.data)
        )),
        None => digest(&format!("{:?}\n{}", input.reply_to, input.content)),
    };
    let fingerprint = match &input.forwarded {
        Some(origin) => digest(&format!("{base}\nforwarded\n{origin}")),
        None => base,
    };
    if let Some((id, previous)) = tx
        .query_row(
            "SELECT id,send_digest FROM messages WHERE room_id=? AND user_id=? AND nonce=?",
            params![room, user, input.nonce],
            |r| Ok((r.get(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?
    {
        if previous != fingerprint {
            return Err(Error::conflict(
                "This send ID was already used for a different message.",
            ));
        }
        return message(&tx, user, id);
    }
    if let Some(reply) = input.reply_to {
        let valid: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM messages WHERE id=? AND room_id=? AND content IS NOT NULL)",
            params![reply, room], |r| r.get(0),
        )?;
        if !valid {
            return Err(Error::bad("The message you replied to is unavailable."));
        }
    }
    let id: i64 = tx.query_row(
        "INSERT INTO messages(room_id,user_id,nonce,content,reply_to,created,send_digest,forwarded)
         VALUES (?,?,?,?,?,?,?,?) RETURNING id",
        params![
            room,
            user,
            input.nonce,
            input.content,
            input.reply_to,
            now,
            fingerprint,
            input.forwarded
        ],
        |r| r.get(0),
    )?;
    if let Some(file) = input.file {
        tx.execute(
            "INSERT INTO message_files (message_id,name,image_type,data,voice_seconds) VALUES (?,?,?,?,?)",
            params![id, file.name, file.image_type, file.data, file.voice_seconds],
        )?;
    }
    set_mentions(&tx, room, id, &input.content)?;
    event(&tx, room, id)?;
    let result = message(&tx, user, id)?;
    tx.commit()?;
    Ok(result)
}

pub fn message_file(db: &Connection, room: i64, user: i64, id: i64) -> Result<MessageFile> {
    room_access(db, room, user)?;
    db.query_row(
        "SELECT f.name,f.image_type,f.data,f.voice_seconds FROM message_files f JOIN messages m ON m.id=f.message_id
         WHERE m.room_id=? AND m.id=? AND m.content IS NOT NULL",
        params![room, id],
        |r| Ok(MessageFile { name: r.get(0)?, image_type: r.get(1)?, data: r.get(2)?, voice_seconds: r.get(3)? }),
    )
    .optional()?
    .ok_or(Error::not_found("File not found."))
}

pub enum Change {
    Edit(String),
    Delete,
    React(String, bool),
    Pin(bool),
}

pub fn change(
    db: &mut Connection,
    room: i64,
    user: i64,
    id: i64,
    change: Change,
    now: i64,
) -> Result<()> {
    let tx = db.transaction()?;
    let (space, _) = room_access(&tx, room, user)?;
    let author: i64 = tx
        .query_row(
            "SELECT user_id FROM messages WHERE room_id=? AND id=? AND content IS NOT NULL",
            params![room, id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or(Error::not_found("Message not found."))?;
    let changed = match change {
        Change::Edit(content) => {
            if author != user {
                return Err(Error::forbidden("Only the author can edit this message."));
            }
            let changed = tx.execute(
                "UPDATE messages SET content=?,edited=? WHERE id=?",
                params![content, now, id],
            )?;
            tx.execute("DELETE FROM mentions WHERE message_id=?", [id])?;
            set_mentions(&tx, room, id, &content)?;
            changed
        }
        Change::Delete => {
            if author != user {
                manager(
                    &tx,
                    space.ok_or(Error::forbidden("Only the author can delete this message."))?,
                    user,
                )?;
            }
            tx.execute("DELETE FROM reactions WHERE message_id=?", [id])?;
            tx.execute("DELETE FROM pins WHERE message_id=?", [id])?;
            tx.execute("DELETE FROM mentions WHERE message_id=?", [id])?;
            tx.execute("DELETE FROM message_files WHERE message_id=?", [id])?;
            tx.execute(
                "UPDATE messages SET content=NULL,edited=? WHERE id=?",
                params![now, id],
            )?
        }
        Change::React(emoji, on) => {
            if !REACTIONS.contains(&emoji.as_str()) {
                return Err(Error::bad("Choose one of the available reactions."));
            }
            if on {
                tx.execute(
                    "INSERT OR IGNORE INTO reactions(message_id,user_id,emoji) VALUES (?,?,?)",
                    params![id, user, emoji],
                )?
            } else {
                tx.execute(
                    "DELETE FROM reactions WHERE message_id=? AND user_id=? AND emoji=?",
                    params![id, user, emoji],
                )?
            }
        }
        Change::Pin(true) => {
            if let Some(space) = space {
                manager(&tx, space, user)?;
            }
            tx.execute(
                "INSERT OR IGNORE INTO pins VALUES (?,?,?,?)",
                params![id, room, user, now],
            )?
        }
        Change::Pin(false) => {
            if let Some(space) = space {
                manager(&tx, space, user)?;
            }
            tx.execute("DELETE FROM pins WHERE message_id=?", [id])?
        }
    };
    if changed > 0 {
        event(&tx, room, id)?;
    }
    tx.commit()?;
    Ok(())
}

fn set_mentions(tx: &Transaction<'_>, room: i64, id: i64, content: &str) -> Result<()> {
    let bytes = content.as_bytes();
    let mut seen: Vec<String> = Vec::new();
    for (at, _) in content.match_indices('@') {
        if at > 0 && (bytes[at - 1].is_ascii_alphanumeric() || bytes[at - 1] == b'_') {
            continue;
        }
        let handle: String = content[at + 1..]
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
            .map(|c| c.to_ascii_lowercase())
            .collect();
        if (3..=24).contains(&handle.len()) && !seen.contains(&handle) && seen.len() < 20 {
            tx.execute(
                "INSERT OR IGNORE INTO mentions(message_id,user_id)
                 SELECT ?1,u.id FROM users u JOIN rooms r ON r.id=?2 WHERE u.handle=?3 AND (
                   EXISTS(SELECT 1 FROM members WHERE space_id=r.space_id AND user_id=u.id)
                   OR EXISTS(SELECT 1 FROM direct WHERE room_id=r.id AND u.id IN (first_user,second_user))
                   OR EXISTS(SELECT 1 FROM dm_members WHERE room_id=r.id AND user_id=u.id))",
                params![id, room, handle],
            )?;
            seen.push(handle);
        }
    }
    Ok(())
}

pub fn forward(
    db: &mut Connection,
    room: i64,
    user: i64,
    from_room: i64,
    id: i64,
    nonce: String,
    now: i64,
) -> Result<Message> {
    let (origin, content, file) = {
        room_access(db, from_room, user)?;
        let (author, content): (String, String) = db
            .query_row(
                "SELECT COALESCE(m.forwarded,u.name),m.content FROM messages m JOIN users u ON u.id=m.user_id
                 WHERE m.room_id=? AND m.id=? AND m.content IS NOT NULL",
                params![from_room, id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or(Error::not_found("Message not found."))?;
        let file = message_file(db, from_room, user, id).ok();
        (author, content, file)
    };
    send(
        db,
        room,
        user,
        Send {
            content,
            nonce,
            reply_to: None,
            file,
            forwarded: Some(origin),
        },
        now,
    )
}

pub fn pins(db: &Connection, room: i64, user: i64) -> Result<Vec<Message>> {
    room_access(db, room, user)?;
    let mut statement = db.prepare(&format!(
        "{MESSAGE_QUERY} JOIN pins p ON p.message_id=m.id WHERE m.room_id=?2 AND m.content IS NOT NULL
         ORDER BY p.created DESC,m.id DESC LIMIT 50"
    ))?;
    let rows = statement.query_map(params![user, room], Message::from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Brings databases created by older versions up to the current schema.
pub fn migrate(db: &Connection) -> rusqlite::Result<()> {
    let columns = |table: &str| -> rusqlite::Result<Vec<String>> {
        db.prepare("SELECT name FROM pragma_table_info(?)")?
            .query_map([table], |r| r.get(0))?
            .collect()
    };
    let add = |table: &str, column: &str, definition: &str| -> rusqlite::Result<()> {
        let existing = columns(table)?;
        if !existing.is_empty() && !existing.iter().any(|name| name == column) {
            db.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"))?;
        }
        Ok(())
    };
    add("messages", "forwarded", "TEXT")?;
    add("message_files", "voice_seconds", "INTEGER")?;
    let old_reactions = {
        let existing = columns("reactions")?;
        !existing.is_empty() && !existing.iter().any(|name| name == "emoji")
    };
    if old_reactions {
        db.execute_batch("ALTER TABLE reactions RENAME TO reactions_old")?;
    }
    db.execute_batch(include_str!("schema.sql"))?;
    if old_reactions {
        db.execute_batch(
            "INSERT INTO reactions(message_id,user_id,emoji) SELECT message_id,user_id,'❤️' FROM reactions_old;
             DROP TABLE reactions_old;",
        )?;
    }
    Ok(())
}

pub fn search(db: &Connection, room: i64, user: i64, query: &str) -> Result<Vec<Message>> {
    room_access(db, room, user)?;
    let mut statement = db.prepare(&format!(
        "{MESSAGE_QUERY} WHERE m.room_id=?2 AND m.content IS NOT NULL
         AND (instr(lower(m.content),lower(?3))>0 OR instr(lower(f.name),lower(?3))>0)
         ORDER BY m.id DESC LIMIT 50"
    ))?;
    let rows = statement.query_map(params![user, room, query], Message::from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn read(db: &Connection, room: i64, user: i64, through: i64) -> Result<bool> {
    let (space, _) = room_access(db, room, user)?;
    let changed = db.execute(
        "INSERT INTO reads(room_id,user_id,last_message)
         SELECT ?1,?2,id FROM messages WHERE id=?3 AND room_id=?1
         ON CONFLICT(room_id,user_id) DO UPDATE SET last_message=excluded.last_message
         WHERE excluded.last_message > last_message",
        params![room, user, through],
    )?;
    Ok(space.is_none() && changed > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_replay_and_revocation() {
        let mut db = Connection::open_in_memory().unwrap();
        migrate(&db).unwrap();
        db.execute_batch(
            "
            INSERT INTO users VALUES (1,'one','One',''),(2,'two','Two',''),(3,'three','Three','');
            INSERT INTO spaces VALUES (1,'Studio');
            INSERT INTO members VALUES (1,1,'owner'),(1,2,'member');
            INSERT INTO rooms(id,space_id,name) VALUES (1,1,'general');
        ",
        )
        .unwrap();
        let input = |content: &str| Send {
            content: content.into(),
            nonce: "example".into(),
            reply_to: None,
            file: None,
            forwarded: None,
        };
        let first = send(&mut db, 1, 1, input("Hello"), 10).unwrap();
        let retry = send(&mut db, 1, 1, input("Hello"), 11).unwrap();
        assert_eq!(first.id, retry.id);
        assert!(send(&mut db, 1, 1, input("Changed"), 11).is_err());
        assert_eq!(updates(&db, 1, 2, 0).unwrap().revision, 1);
        assert!(snapshot(&db, 1, 3, None).is_err());
        change(&mut db, 1, 1, first.id, Change::Edit("Edited".into()), 12).unwrap();
        change(&mut db, 1, 2, first.id, Change::React("❤️".into(), true), 13).unwrap();
        let replay = updates(&db, 1, 2, 1).unwrap();
        assert_eq!(replay.revision, 3);
        assert_eq!(replay.messages[0].content.as_deref(), Some("Edited"));
        assert!(replay.messages[0].reactions[0].mine);
        change(&mut db, 1, 1, first.id, Change::Delete, 14).unwrap();
        assert_eq!(updates(&db, 1, 2, 3).unwrap().messages[0].content, None);
        db.execute("DELETE FROM members WHERE user_id=2", [])
            .unwrap();
        assert!(updates(&db, 1, 2, 3).is_err());
        assert!(search(&db, 1, 2, "Edited").is_err());
    }

    fn fresh() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        migrate(&db).unwrap();
        db.execute_batch(
            "
            INSERT INTO users VALUES (1,'one','One',''),(2,'two','Two',''),(3,'three','Three','');
            INSERT INTO spaces VALUES (1,'Studio');
            INSERT INTO members VALUES (1,1,'owner'),(1,2,'member');
            INSERT INTO rooms(id,space_id,name) VALUES (1,1,'general'),(2,1,'random'),(3,NULL,'dm');
            INSERT INTO direct VALUES (1,3,3);
        ",
        )
        .unwrap();
        db
    }

    fn plain(content: &str, nonce: &str) -> Send {
        Send {
            content: content.into(),
            nonce: nonce.into(),
            reply_to: None,
            file: None,
            forwarded: None,
        }
    }

    #[test]
    fn presence_and_audience() {
        let db = fresh();
        let mut seen = visible_users(&db, 1).unwrap();
        seen.sort();
        assert_eq!(seen, vec![1, 2, 3]);
        assert_eq!(visible_users(&db, 3).unwrap(), vec![1, 3]);
        let mut room = audience(&db, 1).unwrap();
        room.sort();
        assert_eq!(room, vec![1, 2]);
        let mut direct = audience(&db, 3).unwrap();
        direct.sort();
        assert_eq!(direct, vec![1, 3]);
        assert_eq!(presence_prefs(&db, &[2]).unwrap()[&2], ("online".into(), String::new()));
        set_presence(&db, 2, "dnd", " busy ").unwrap();
        assert_eq!(presence_prefs(&db, &[2]).unwrap()[&2], ("dnd".into(), "busy".into()));
        assert!(set_presence(&db, 2, "away", "").is_err());
        assert!(set_presence(&db, 2, "idle", &"x".repeat(81)).is_err());
    }

    #[test]
    fn encryption_keys_are_validated_and_scoped() {
        use base64::{Engine as _, engine::general_purpose::STANDARD};
        let db = fresh();
        let key = |fill: u8| STANDARD.encode([&[4u8][..], &[fill; 64][..]].concat());
        assert!(set_key(&db, 1, "nope", false).is_err());
        assert!(set_key(&db, 1, &STANDARD.encode([5u8; 65]), false).is_err());
        set_key(&db, 1, &key(1), false).unwrap();
        set_key(&db, 1, &key(1), false).unwrap();
        assert!(set_key(&db, 1, &key(2), false).is_err(), "changing needs replace");
        assert_eq!(get_key(&db, 3, 1).unwrap(), key(1), "direct partner sees it");
        assert_eq!(get_key(&db, 2, 1).unwrap(), key(1), "community member sees it");
        set_key(&db, 1, &key(2), true).unwrap();
        assert_eq!(get_key(&db, 1, 1).unwrap(), key(2));
        db.execute("INSERT INTO users VALUES (9,'nine','Nine','')", []).unwrap();
        assert!(get_key(&db, 9, 1).is_err(), "strangers cannot look keys up");
        assert!(get_key(&db, 1, 3).is_err(), "no key set");
    }

    #[test]
    fn moderation_bans_and_timeouts() {
        let mut db = fresh();
        db.execute("INSERT INTO members VALUES (1,3,'moderator')", []).unwrap();
        // members cannot moderate; moderators cannot touch owners or other moderators
        assert!(set_timeout(&db, 1, 2, 3, 5, 100).is_err());
        assert!(set_timeout(&db, 1, 3, 1, 5, 100).is_err());
        assert!(ban(&mut db, 1, 3, 1).is_err());
        assert!(set_timeout(&db, 1, 1, 1, 5, 100).is_err(), "not yourself");
        assert!(set_timeout(&db, 1, 1, 2, 10_081, 100).is_err());
        // a timeout blocks posting in communities until it lapses, never in direct chats
        set_timeout(&db, 1, 3, 2, 5, 100).unwrap();
        assert!(send(&mut db, 1, 2, plain("hi", "t1"), 101).is_err());
        assert!(members(&db, 1, 1).unwrap().iter().find(|m| m.user.id == 2).unwrap().timeout.is_none(), "listing uses the real clock");
        assert!(send(&mut db, 1, 2, plain("hi", "t1"), 100 + 5 * 60 + 1).is_ok());
        set_timeout(&db, 1, 1, 2, 60, 100).unwrap();
        set_timeout(&db, 1, 1, 2, 0, 100).unwrap();
        assert!(send(&mut db, 2, 2, plain("again", "t2"), 101).is_ok());
        // banning removes the member and is listed until lifted
        ban(&mut db, 1, 3, 2).unwrap();
        assert!(room_access(&db, 1, 2).is_err());
        assert!(is_banned(&db, 1, 2).unwrap());
        assert_eq!(bans(&db, 1, 1).unwrap().len(), 1);
        assert!(bans(&db, 1, 2).is_err());
        unban(&db, 1, 1, 2).unwrap();
        assert!(!is_banned(&db, 1, 2).unwrap());
    }

    #[test]
    fn groups_calls_and_access() {
        let mut db = fresh();
        let (room, people) = create_group(&mut db, 1, " Crew ", &["two".into(), "three".into(), "two".into()]).unwrap();
        assert_eq!(people, vec![1, 2, 3]);
        assert!(create_group(&mut db, 1, "x", &["two".into()]).is_err());
        assert!(create_group(&mut db, 1, "x", &["two".into(), "nobody".into()]).is_err());
        assert!(create_group(&mut db, 1, "  ", &["two".into(), "three".into()]).is_err());
        let rooms = rooms(&db, 2).unwrap();
        let crew = rooms.iter().find(|r| r.id == room).unwrap();
        assert!(crew.group && crew.name == "Crew" && crew.space_id.is_none());
        assert!(rooms.iter().all(|r| r.id != 3), "user 2 is not part of the 1-3 direct");
        send(&mut db, room, 2, plain("hi @three", "g1"), 10).unwrap();
        assert_eq!(rooms_for_mentions(&db), 1);
        // calls: group and direct rooms work, plain community rooms do not
        assert_eq!(voice_access(&db, room, 2).unwrap(), None);
        assert_eq!(voice_access(&db, 3, 1).unwrap(), None);
        assert!(voice_access(&db, 1, 1).is_err());
        assert!(voice_access(&db, room, 99).is_err());
        // adding, listing, leaving
        db.execute("INSERT INTO users VALUES (4,'four','Four','')", []).unwrap();
        assert!(group_add(&mut db, room, 4, "four").is_err(), "outsiders cannot add");
        assert_eq!(group_add(&mut db, room, 1, "four").unwrap(), 4);
        assert_eq!(group_people(&db, room, 4).unwrap().len(), 4);
        assert!(group_people(&db, 3, 1).is_err(), "a direct chat is not a group");
        group_leave(&db, room, 2).unwrap();
        assert!(room_access(&db, room, 2).is_err());
        assert!(send(&mut db, room, 2, plain("late", "g2"), 11).is_err());
        let mut audience = audience(&db, room).unwrap();
        audience.sort();
        assert_eq!(audience, vec![1, 3, 4]);
    }

    fn rooms_for_mentions(db: &Connection) -> i64 {
        db.query_row("SELECT COUNT(*) FROM mentions WHERE user_id=3", [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn reactions_pins_and_mentions() {
        let mut db = fresh();
        let m = send(&mut db, 1, 1, plain("hi @two and @three and @nobody", "a"), 10).unwrap();
        assert_eq!(m.mentions, vec!["two"]);
        change(&mut db, 1, 2, m.id, Change::React("🔥".into(), true), 11).unwrap();
        change(&mut db, 1, 2, m.id, Change::React("👍".into(), true), 12).unwrap();
        change(&mut db, 1, 1, m.id, Change::React("🔥".into(), true), 13).unwrap();
        assert!(change(&mut db, 1, 2, m.id, Change::React("x".into(), true), 14).is_err());
        let seen = message(&db, 1, m.id).unwrap();
        assert_eq!(seen.reactions.len(), 2);
        assert_eq!((seen.reactions[0].emoji.as_str(), seen.reactions[0].count, seen.reactions[0].mine), ("🔥", 2, true));
        change(&mut db, 1, 1, m.id, Change::React("🔥".into(), false), 15).unwrap();
        assert_eq!(message(&db, 1, m.id).unwrap().reactions[0].count, 1);
        assert!(change(&mut db, 1, 2, m.id, Change::Pin(true), 16).is_err());
        change(&mut db, 1, 1, m.id, Change::Pin(true), 16).unwrap();
        assert_eq!(pins(&db, 1, 2).unwrap().len(), 1);
        assert!(message(&db, 2, m.id).unwrap().pinned);
        let rooms = rooms(&db, 2).unwrap();
        let general = rooms.iter().find(|r| r.id == 1).unwrap();
        assert_eq!((general.unread_count, general.mentions), (1, 1));
        assert_eq!(general.last.as_ref().unwrap().kind, "text");
        change(&mut db, 1, 1, m.id, Change::Edit("no mention".into()), 17).unwrap();
        assert!(message(&db, 1, m.id).unwrap().mentions.is_empty());
        change(&mut db, 1, 1, m.id, Change::Delete, 18).unwrap();
        assert!(pins(&db, 1, 2).unwrap().is_empty());
    }

    #[test]
    fn forwarding_copies_files_and_checks_both_rooms() {
        let mut db = fresh();
        let mut original = plain("look", "b");
        original.file = Some(MessageFile {
            name: "v.webm".into(),
            image_type: None,
            data: vec![1, 2, 3],
            voice_seconds: Some(4),
        });
        let m = send(&mut db, 1, 1, original, 10).unwrap();
        let nonce = "n".repeat(8);
        let copy = forward(&mut db, 2, 2, 1, m.id, nonce.clone(), 11).unwrap();
        assert_eq!(copy.forwarded.as_deref(), Some("One"));
        assert_eq!(copy.file.as_ref().unwrap().voice_seconds, Some(4));
        assert_eq!(forward(&mut db, 2, 2, 1, m.id, nonce.clone(), 12).unwrap().id, copy.id);
        assert!(forward(&mut db, 3, 2, 1, m.id, "x".into(), 12).is_err());
        assert!(forward(&mut db, 2, 3, 1, m.id, "y".into(), 12).is_err());
        let again = forward(&mut db, 3, 1, 2, copy.id, "z".into(), 13).unwrap();
        assert_eq!(again.forwarded.as_deref(), Some("One"));
    }

    #[test]
    fn migrates_old_databases() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("legacy_schema.sql")).unwrap();
        db.execute_batch(
            "
            INSERT INTO users VALUES (1,'one','One',''),(2,'two','Two','');
            INSERT INTO rooms(id,name) VALUES (1,'dm');
            INSERT INTO direct VALUES (1,2,1);
            INSERT INTO messages(id,room_id,user_id,nonce,content,created,send_digest) VALUES (1,1,1,'n','old',1,'d');
            INSERT INTO reactions VALUES (1,2);
        ",
        )
        .unwrap();
        migrate(&db).unwrap();
        migrate(&db).unwrap();
        let m = message(&db, 1, 1).unwrap();
        assert_eq!(m.reactions[0].emoji, "❤️");
        assert!(m.reactions[0].mine == false && m.reactions[0].count == 1);
        assert!(message(&db, 2, 1).unwrap().reactions[0].mine);
    }
}
