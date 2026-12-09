use crate::{Error, Result};
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};
use serde::Serialize;
use sha2::{Digest, Sha256};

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
    pub peer_id: Option<i64>,
    pub peer_avatar: Option<String>,
    pub voice: bool,
}

#[derive(Serialize)]
pub struct Member {
    pub user: User,
    pub role: String,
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
    pub likes: i64,
    pub liked: bool,
}

#[derive(Serialize)]
pub struct Snapshot {
    pub revision: i64,
    pub older: bool,
    pub messages: Vec<Message>,
}

#[derive(Serialize)]
pub struct Updates {
    pub revision: i64,
    pub reset: bool,
    pub messages: Vec<Message>,
}

const MESSAGE_QUERY: &str = "
    SELECT m.id, u.id, u.handle, u.name, u.avatar, m.content, m.created, m.edited, m.reply_to,
        substr(reply.content, 1, 120),
        (SELECT COUNT(*) FROM reactions WHERE message_id=m.id),
        EXISTS(SELECT 1 FROM reactions WHERE message_id=m.id AND user_id=?1)
    FROM messages m JOIN public_users u ON u.id=m.user_id
    LEFT JOIN messages reply ON reply.id=m.reply_to";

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
        Ok(Self {
            id: row.get(0)?,
            user: User::at(row, 1)?,
            content: row.get(5)?,
            created: row.get(6)?,
            edited: row.get(7)?,
            reply_to: row.get(8)?,
            reply_preview: row.get(9)?,
            likes: row.get(10)?,
            liked: row.get(11)?,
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
          OR EXISTS(SELECT 1 FROM direct WHERE room_id=r.id AND ?2 IN (first_user,second_user)))",
        params![room, user],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()?
    .ok_or(Error::not_found("Conversation not found."))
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
         EXISTS(SELECT 1 FROM messages m WHERE m.room_id=r.id AND m.content IS NOT NULL
                AND m.user_id!=?1 AND m.id>COALESCE(rd.last_message,0)),peer.id,peer.avatar,
         EXISTS(SELECT 1 FROM voice_rooms WHERE room_id=r.id)
         FROM rooms r
         LEFT JOIN members me ON me.space_id=r.space_id AND me.user_id=?1
         LEFT JOIN direct d ON d.room_id=r.id AND ?1 IN (d.first_user,d.second_user)
         LEFT JOIN public_users peer ON peer.id=CASE WHEN d.first_user=?1 THEN d.second_user ELSE d.first_user END
         LEFT JOIN reads rd ON rd.room_id=r.id AND rd.user_id=?1
         WHERE me.user_id IS NOT NULL OR d.room_id IS NOT NULL ORDER BY r.id",
    )?;
    let rows = statement.query_map([user], |r| {
        Ok(Room {
            id: r.get(0)?,
            space_id: r.get(1)?,
            name: r.get(2)?,
            topic: r.get(3)?,
            unread: r.get(4)?,
            peer_id: r.get(5)?,
            peer_avatar: r.get(6)?,
            voice: r.get(7)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn voice_access(db: &Connection, room: i64, user: i64) -> Result<i64> {
    let (space, _) = room_access(db, room, user)?;
    let is_voice = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM voice_rooms WHERE room_id=?)",
        [room],
        |row| row.get::<_, bool>(0),
    )?;
    space
        .filter(|_| is_voice)
        .ok_or(Error::not_found("Voice room not found."))
}

pub fn members(db: &Connection, space: i64, user: i64) -> Result<Vec<Member>> {
    role(db, space, user)?;
    let mut statement = db.prepare(
        "SELECT u.id,u.handle,u.name,u.avatar,m.role FROM members m JOIN public_users u ON u.id=m.user_id
         WHERE m.space_id=? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END,u.name COLLATE NOCASE",
    )?;
    let rows = statement.query_map([space], |r| {
        Ok(Member {
            user: User::from_row(r)?,
            role: r.get(4)?,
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
    let (_, revision) = room_access(db, room, user)?;
    let mut statement = db.prepare(&format!(
        "{MESSAGE_QUERY} WHERE m.room_id=?2 AND m.id<?3 AND m.content IS NOT NULL
         ORDER BY m.id DESC LIMIT ?4"
    ))?;
    let mut messages: Vec<_> = statement
        .query_map(
            params![user, room, before.unwrap_or(i64::MAX), PAGE + 1],
            Message::from_row,
        )?
        .collect::<rusqlite::Result<_>>()?;
    let older = messages.len() > PAGE as usize;
    messages.truncate(PAGE as usize);
    messages.reverse();
    Ok(Snapshot {
        revision,
        older,
        messages,
    })
}

pub fn updates(db: &Connection, room: i64, user: i64, after: i64) -> Result<Updates> {
    let (_, revision) = room_access(db, room, user)?;
    if after < 0 || after > revision || revision - after > MAX_EVENTS {
        return Ok(Updates {
            revision,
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
        reset: false,
        messages,
    })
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
}

pub fn send(db: &mut Connection, room: i64, user: i64, input: Send, now: i64) -> Result<Message> {
    let tx = db.transaction()?;
    room_access(&tx, room, user)?;
    let fingerprint = digest(&format!("{:?}\n{}", input.reply_to, input.content));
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
        "INSERT INTO messages(room_id,user_id,nonce,content,reply_to,created,send_digest)
         VALUES (?,?,?,?,?,?,?) RETURNING id",
        params![
            room,
            user,
            input.nonce,
            input.content,
            input.reply_to,
            now,
            fingerprint
        ],
        |r| r.get(0),
    )?;
    event(&tx, room, id)?;
    let result = message(&tx, user, id)?;
    tx.commit()?;
    Ok(result)
}

pub enum Change {
    Edit(String),
    Delete,
    Like(bool),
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
            tx.execute(
                "UPDATE messages SET content=?,edited=? WHERE id=?",
                params![content, now, id],
            )?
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
            tx.execute(
                "UPDATE messages SET content=NULL,edited=? WHERE id=?",
                params![now, id],
            )?
        }
        Change::Like(true) => tx.execute(
            "INSERT OR IGNORE INTO reactions VALUES (?,?)",
            params![id, user],
        )?,
        Change::Like(false) => tx.execute(
            "DELETE FROM reactions WHERE message_id=? AND user_id=?",
            params![id, user],
        )?,
    };
    if changed > 0 {
        event(&tx, room, id)?;
    }
    tx.commit()?;
    Ok(())
}

pub fn search(db: &Connection, room: i64, user: i64, query: &str) -> Result<Vec<Message>> {
    room_access(db, room, user)?;
    let mut statement = db.prepare(&format!(
        "{MESSAGE_QUERY} WHERE m.room_id=?2 AND instr(lower(m.content),lower(?3))>0
         ORDER BY m.id DESC LIMIT 50"
    ))?;
    let rows = statement.query_map(params![user, room, query], Message::from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn read(db: &Connection, room: i64, user: i64, through: i64) -> Result<()> {
    room_access(db, room, user)?;
    db.execute(
        "INSERT INTO reads(room_id,user_id,last_message)
         SELECT ?1,?2,id FROM messages WHERE id=?3 AND room_id=?1
         ON CONFLICT(room_id,user_id) DO UPDATE SET last_message=MAX(last_message,excluded.last_message)",
        params![room, user, through],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_replay_and_revocation() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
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
        };
        let first = send(&mut db, 1, 1, input("Hello"), 10).unwrap();
        let retry = send(&mut db, 1, 1, input("Hello"), 11).unwrap();
        assert_eq!(first.id, retry.id);
        assert!(send(&mut db, 1, 1, input("Changed"), 11).is_err());
        assert_eq!(updates(&db, 1, 2, 0).unwrap().revision, 1);
        assert!(snapshot(&db, 1, 3, None).is_err());
        change(&mut db, 1, 1, first.id, Change::Edit("Edited".into()), 12).unwrap();
        change(&mut db, 1, 2, first.id, Change::Like(true), 13).unwrap();
        let replay = updates(&db, 1, 2, 1).unwrap();
        assert_eq!(replay.revision, 3);
        assert_eq!(replay.messages[0].content.as_deref(), Some("Edited"));
        assert!(replay.messages[0].liked);
        change(&mut db, 1, 1, first.id, Change::Delete, 14).unwrap();
        assert_eq!(updates(&db, 1, 2, 3).unwrap().messages[0].content, None);
        db.execute("DELETE FROM members WHERE user_id=2", [])
            .unwrap();
        assert!(updates(&db, 1, 2, 3).is_err());
        assert!(search(&db, 1, 2, "Edited").is_err());
    }
}
