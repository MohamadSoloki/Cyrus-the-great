use crate::{Error, Result, store::User};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Style {
    about: String,
    pronouns: String,
    status: String,
    colors: Option<[String; 2]>,
    frame: Frame,
    effect: Effect,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Frame {
    #[default]
    None,
    Ring,
    Offset,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Effect {
    #[default]
    None,
    Gleam,
    Drift,
}

#[derive(Serialize)]
pub struct View {
    pub user: User,
    style: Style,
    banner: Option<String>,
}

#[derive(Deserialize)]
pub struct Edit {
    name: String,
    style: Option<Style>,
    avatar_image: Option<String>,
    banner_image: Option<String>,
}

pub struct Update {
    name: String,
    style: Option<String>,
    avatar: MediaChange,
    banner: MediaChange,
}

enum MediaChange {
    Keep,
    Remove,
    Replace(Vec<u8>),
}

fn field(input: String, max: usize, multiline: bool, error: &'static str) -> Result<String> {
    let value = input.trim();
    if value.chars().count() > max
        || value
            .chars()
            .any(|c| c.is_control() && !(multiline && matches!(c, '\n' | '\r' | '\t')))
    {
        return Err(Error::bad(error));
    }
    Ok(value.to_string())
}

impl Edit {
    pub fn name(name: String) -> Self {
        Self {
            name,
            style: None,
            avatar_image: None,
            banner_image: None,
        }
    }

    pub fn validate(self) -> Result<Update> {
        let name = field(
            self.name,
            50,
            false,
            "Enter a display name up to 50 characters.",
        )?;
        if name.is_empty() {
            return Err(Error::bad("Enter a display name."));
        }
        let style = if let Some(mut style) = self.style {
            style.about = field(
                style.about,
                300,
                true,
                "Use up to 300 characters for About me.",
            )?;
            style.pronouns = field(
                style.pronouns,
                45,
                false,
                "Use up to 45 characters for pronouns.",
            )?;
            style.status = field(
                style.status,
                80,
                false,
                "Use up to 80 characters for your status.",
            )?;
            if let Some(colors) = &mut style.colors {
                for color in colors {
                    color.make_ascii_lowercase();
                    if !(color.len() == 7
                        && color.starts_with('#')
                        && color[1..].bytes().all(|b| b.is_ascii_hexdigit()))
                    {
                        return Err(Error::bad("Choose valid profile colors."));
                    }
                }
            }
            Some(serde_json::to_string(&style).map_err(|_| Error::internal())?)
        } else {
            None
        };
        Ok(Update {
            name,
            style,
            avatar: decode(self.avatar_image, (384, 384))?,
            banner: decode(self.banner_image, (900, 320))?,
        })
    }
}

fn decode(value: Option<String>, max: (u32, u32)) -> Result<MediaChange> {
    let Some(value) = value else {
        return Ok(MediaChange::Keep);
    };
    if value.is_empty() {
        return Ok(MediaChange::Remove);
    }
    let png = STANDARD
        .decode(value)
        .map_err(|_| Error::bad("Choose a valid profile image."))?;
    if png.len() < 33 || png.len() > 900_000 || !png.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR")
    {
        return Err(Error::bad("Choose a smaller PNG profile image."));
    }
    let dimension = |offset| {
        u32::from_be_bytes(
            png[offset..offset + 4]
                .try_into()
                .expect("checked PNG header"),
        )
    };
    let (width, height) = (dimension(16), dimension(20));
    if width == 0 || height == 0 || width > max.0 || height > max.1 {
        return Err(Error::bad("Profile image dimensions are too large."));
    }
    Ok(MediaChange::Replace(png))
}

fn authorize(db: &Connection, viewer: i64, target: i64) -> Result<()> {
    let allowed: bool = db.query_row(
        "SELECT ?1=?2 OR EXISTS (
            SELECT 1 FROM members a JOIN members b ON a.space_id=b.space_id WHERE a.user_id=?1 AND b.user_id=?2
         ) OR EXISTS (
            SELECT 1 FROM direct WHERE first_user=min(?1,?2) AND second_user=max(?1,?2)
         )", params![viewer, target], |row| row.get(0),
    )?;
    if !allowed {
        return Err(Error::not_found("This profile is unavailable."));
    }
    Ok(())
}

fn style(db: &Connection, target: i64) -> Result<Style> {
    let value = db
        .query_row(
            "SELECT style FROM profiles WHERE user_id=?",
            [target],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    value.map_or_else(
        || Ok(Style::default()),
        |value| serde_json::from_str(&value).map_err(|_| Error::internal()),
    )
}

pub fn view(db: &Connection, viewer: i64, target: i64) -> Result<View> {
    authorize(db, viewer, target)?;
    let user = db
        .query_row(
            "SELECT id,handle,name,avatar FROM public_users WHERE id=?",
            [target],
            User::from_row,
        )
        .optional()?
        .ok_or(Error::not_found("This profile is unavailable."))?;
    let style = style(db, target)?;
    let banner = db
        .query_row(
            "SELECT revision FROM profile_media WHERE user_id=? AND kind='banner'",
            [target],
            |row| row.get(0),
        )
        .optional()?;
    Ok(View {
        user,
        style,
        banner,
    })
}

pub fn media(db: &Connection, viewer: i64, target: i64, kind: &str) -> Result<Vec<u8>> {
    authorize(db, viewer, target)?;
    db.query_row(
        "SELECT png FROM profile_media WHERE user_id=? AND kind=?",
        params![target, kind],
        |r| r.get(0),
    )
    .optional()?
    .ok_or(Error::not_found("Profile image not found."))
}

impl Update {
    pub fn save(self, db: &mut Connection, user: i64) -> Result<View> {
        let tx = db.transaction()?;
        tx.execute(
            "UPDATE users SET name=? WHERE id=?",
            params![self.name, user],
        )?;
        if let Some(style) = self.style {
            tx.execute("INSERT INTO profiles VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET style=excluded.style", params![user,style])?;
        }
        for (kind, change) in [("avatar", self.avatar), ("banner", self.banner)] {
            match change {
                MediaChange::Keep => {}
                MediaChange::Remove => {
                    tx.execute(
                        "DELETE FROM profile_media WHERE user_id=? AND kind=?",
                        params![user, kind],
                    )?;
                }
                MediaChange::Replace(png) => {
                    tx.execute(
                        "INSERT INTO profile_media VALUES (?,?,?,?)
                         ON CONFLICT(user_id,kind) DO UPDATE SET revision=excluded.revision,png=excluded.png",
                        params![user,kind,Uuid::new_v4().simple().to_string(),png],
                    )?;
                }
            }
        }
        let updated = view(&tx, user, user)?;
        tx.commit()?;
        Ok(updated)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn existing_users_get_defaults_and_only_shared_members_can_view() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch(
            "
            INSERT INTO users VALUES (1,'one','One',''),(2,'two','Two',''),(3,'three','Three','');
            INSERT INTO spaces VALUES (1,'Studio');
            INSERT INTO members VALUES (1,1,'owner'),(1,2,'member');
        ",
        )
        .unwrap();
        assert!(view(&db, 2, 1).unwrap().style.about.is_empty());
        assert!(view(&db, 3, 1).is_err());
        let style = Style {
            about: "Working on Cyrus".into(),
            ..Style::default()
        };
        Edit {
            name: "New name".into(),
            style: Some(style),
            avatar_image: None,
            banner_image: None,
        }
        .validate()
        .unwrap()
        .save(&mut db, 1)
        .unwrap();
        let profile = view(&db, 2, 1).unwrap();
        assert_eq!(profile.user.name, "New name");
        assert_eq!(profile.style.about, "Working on Cyrus");
        db.execute("DELETE FROM members WHERE user_id=2", [])
            .unwrap();
        assert!(view(&db, 2, 1).is_err());
    }

    #[test]
    fn profile_colors_are_checked_and_normalized() {
        let edit = |colors: Option<[&str; 2]>| Edit {
            name: "One".into(),
            style: Some(Style {
                colors: colors.map(|pair| pair.map(String::from)),
                ..Style::default()
            }),
            avatar_image: None,
            banner_image: None,
        };
        let saved = edit(Some(["#AABBCC", "#000000"])).validate().unwrap().style.unwrap();
        assert!(saved.contains(r##""colors":["#aabbcc","#000000"]"##), "{saved}");
        assert!(edit(None).validate().is_ok());
        for bad in ["red", "#12345", "#12345g", "123456", "#1234567"] {
            assert!(edit(Some([bad, "#000000"])).validate().is_err(), "{bad}");
        }
    }
}
