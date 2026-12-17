use rusqlite::Connection;
use std::{
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const KEEP: usize = 7;

/// Civil date (year, month, day) for a count of days since 1970-01-01.
fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(month <= 2), month, day)
}

fn file_name(now: i64) -> String {
    let (y, m, d) = civil(now.div_euclid(86_400));
    format!("cyrus-{y:04}{m:02}{d:02}.sqlite3")
}

/// Write today's copy once and keep only the newest `KEEP` copies. Returns true when a copy was made.
pub fn run_once(db: &Connection, dir: &Path, now: i64) -> rusqlite::Result<bool> {
    let _ = std::fs::create_dir_all(dir);
    let target = dir.join(file_name(now));
    let made = !target.exists();
    if made {
        let partial = dir.join("partial.tmp");
        let _ = std::fs::remove_file(&partial);
        db.execute("VACUUM INTO ?", [partial.to_string_lossy().as_ref()])?;
        let _ = std::fs::rename(&partial, &target);
    }
    // Names sort by date, so everything before the newest KEEP is old.
    let mut copies: Vec<_> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with("cyrus-") && name.ends_with(".sqlite3"))
        .collect();
    copies.sort();
    for old in copies.iter().take(copies.len().saturating_sub(KEEP)) {
        let _ = std::fs::remove_file(dir.join(old));
    }
    Ok(made)
}

/// Back the database up at start and then once a day while Cyrus runs.
/// The copy uses its own connection: in WAL mode that reader never blocks the app's writes.
pub fn spawn(database: std::path::PathBuf, dir: std::path::PathBuf) {
    tokio::spawn(async move {
        loop {
            let (database, dir) = (database.clone(), dir.clone());
            let result = tokio::task::spawn_blocking(move || {
                let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
                run_once(&Connection::open(database)?, &dir, now)
            })
            .await;
            if let Ok(Err(error)) = result {
                eprintln!("Backup failed: {error}");
            }
            tokio::time::sleep(Duration::from_secs(3600)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_formatted_and_old_copies_pruned() {
        assert_eq!(file_name(0), "cyrus-19700101.sqlite3");
        assert_eq!(file_name(1_797_130_000), "cyrus-20261213.sqlite3");
        assert_eq!(file_name(951_782_400), "cyrus-20000229.sqlite3");
        let dir = std::env::temp_dir().join(format!("cyrus-backup-{}", uuid::Uuid::new_v4()));
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE t(x); INSERT INTO t VALUES (42);").unwrap();
        for day in 0..9 {
            assert!(run_once(&db, &dir, day * 86_400).unwrap());
        }
        assert!(!run_once(&db, &dir, 8 * 86_400 + 5).unwrap(), "same day is not copied twice");
        let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names.len(), KEEP);
        assert_eq!(names[0], "cyrus-19700103.sqlite3");
        let copy = Connection::open(dir.join(&names[6])).unwrap();
        assert_eq!(copy.query_row("SELECT x FROM t", [], |r| r.get::<_, i64>(0)).unwrap(), 42);
        drop(copy); // Windows cannot delete a file that is still open.
        std::fs::remove_dir_all(dir).unwrap();
    }
}
