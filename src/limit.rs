use crate::{Error, Result};
use axum::http::StatusCode;
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

/// Fixed-window request counter keyed by a string such as `login:1.2.3.4`.
#[derive(Default)]
pub struct Limiter(Mutex<HashMap<String, (Instant, u32)>>);

impl Limiter {
    /// Count one request; fail once `max` requests were seen inside `window`.
    pub fn hit(&self, key: &str, max: u32, window: Duration) -> Result<()> {
        let mut seen = self.0.lock().map_err(|_| Error::internal())?;
        let now = Instant::now();
        if seen.len() > 10_000 {
            // shortcut: windows are at most an hour, so drop anything older than that.
            seen.retain(|_, (start, _)| now.duration_since(*start) < Duration::from_secs(3600));
        }
        let entry = seen.entry(key.to_owned()).or_insert((now, 0));
        if now.duration_since(entry.0) >= window {
            *entry = (now, 0);
        }
        entry.1 += 1;
        if entry.1 > max {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                "Too many requests. Wait a moment and try again.",
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_after_the_limit_and_counts_keys_separately() {
        let limiter = Limiter::default();
        let window = Duration::from_secs(60);
        for _ in 0..3 {
            limiter.hit("a", 3, window).unwrap();
        }
        assert_eq!(limiter.hit("a", 3, window).unwrap_err().0, StatusCode::TOO_MANY_REQUESTS);
        limiter.hit("b", 3, window).unwrap();
        let short = Duration::from_millis(20);
        limiter.hit("c", 1, short).unwrap();
        assert!(limiter.hit("c", 1, short).is_err());
        std::thread::sleep(Duration::from_millis(30));
        limiter.hit("c", 1, short).unwrap();
    }
}
