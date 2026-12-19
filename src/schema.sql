PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    handle TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    password TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    style TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_media (
    user_id INTEGER NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL CHECK (kind IN ('avatar', 'banner')),
    revision TEXT NOT NULL,
    png BLOB NOT NULL,
    PRIMARY KEY (user_id, kind)
);
CREATE VIEW IF NOT EXISTS public_users AS
    SELECT u.id,u.handle,u.name, m.revision AS avatar
    FROM users u LEFT JOIN profile_media m ON m.user_id=u.id AND m.kind='avatar';
CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS spaces (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
    space_id INTEGER NOT NULL REFERENCES spaces(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    role TEXT NOT NULL CHECK (role IN ('owner', 'moderator', 'member')),
    PRIMARY KEY (space_id, user_id)
);
CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY,
    space_id INTEGER NOT NULL REFERENCES spaces(id),
    expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY,
    space_id INTEGER REFERENCES spaces(id),
    name TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS space_room_name ON rooms(space_id, name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS voice_rooms (
    room_id INTEGER PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS direct (
    first_user INTEGER NOT NULL REFERENCES users(id),
    second_user INTEGER NOT NULL REFERENCES users(id),
    room_id INTEGER UNIQUE NOT NULL REFERENCES rooms(id),
    PRIMARY KEY (first_user, second_user),
    CHECK (first_user < second_user)
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    nonce TEXT NOT NULL,
    content TEXT,
    reply_to INTEGER REFERENCES messages(id),
    created INTEGER NOT NULL,
    edited INTEGER,
    send_digest TEXT NOT NULL,
    forwarded TEXT,
    UNIQUE(room_id, user_id, nonce)
);
CREATE INDEX IF NOT EXISTS message_history ON messages(room_id, id DESC);
CREATE TABLE IF NOT EXISTS message_files (
    message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    image_type TEXT,
    data BLOB NOT NULL,
    voice_seconds INTEGER
);
CREATE TABLE IF NOT EXISTS reactions (
    message_id INTEGER NOT NULL REFERENCES messages(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    emoji TEXT NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji)
);
CREATE TABLE IF NOT EXISTS pins (
    message_id INTEGER PRIMARY KEY REFERENCES messages(id),
    room_id INTEGER NOT NULL REFERENCES rooms(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS room_pins ON pins(room_id, created DESC);
CREATE TABLE IF NOT EXISTS mentions (
    message_id INTEGER NOT NULL REFERENCES messages(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    PRIMARY KEY (message_id, user_id)
);
CREATE INDEX IF NOT EXISTS user_mentions ON mentions(user_id, message_id);
CREATE TABLE IF NOT EXISTS room_events (
    room_id INTEGER NOT NULL REFERENCES rooms(id),
    revision INTEGER NOT NULL,
    message_id INTEGER NOT NULL REFERENCES messages(id),
    PRIMARY KEY (room_id, revision)
);
CREATE TABLE IF NOT EXISTS reads (
    room_id INTEGER NOT NULL REFERENCES rooms(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    last_message INTEGER NOT NULL,
    PRIMARY KEY (room_id, user_id)
);
CREATE TABLE IF NOT EXISTS presence_prefs (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'idle', 'dnd', 'invisible')),
    note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS dm_members (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS dm_members_user ON dm_members(user_id);
CREATE TABLE IF NOT EXISTS bans (
    space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    PRIMARY KEY (space_id, user_id)
);
CREATE TABLE IF NOT EXISTS timeouts (
    space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    until INTEGER NOT NULL,
    PRIMARY KEY (space_id, user_id)
);
CREATE TABLE IF NOT EXISTS user_keys (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    public_key TEXT NOT NULL,
    wrapped TEXT
);
CREATE TABLE IF NOT EXISTS drafts (
    user_id INTEGER NOT NULL REFERENCES users(id),
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    PRIMARY KEY (user_id, room_id)
);
CREATE TABLE IF NOT EXISTS scheduled (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    reply_to INTEGER,
    send_at INTEGER NOT NULL,
    nonce TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS scheduled_due ON scheduled(send_at);
CREATE TABLE IF NOT EXISTS link_previews (
    url TEXT PRIMARY KEY,
    title TEXT,
    description TEXT,
    site TEXT NOT NULL DEFAULT '',
    fetched INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS user_phones (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    hash TEXT UNIQUE NOT NULL,
    discoverable INTEGER NOT NULL DEFAULT 1
);
