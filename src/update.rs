use crate::{Error, Result};
use serde::Serialize;

const CURRENT: &str = env!("CARGO_PKG_VERSION");
const RELEASES: &str = "https://github.com/MohamadSoloki/Cyrus-the-great/releases";

#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Availability {
    Disabled,
    #[cfg(windows)]
    Current,
    #[cfg(windows)]
    NoRelease,
    #[cfg(windows)]
    Unavailable,
    #[cfg(windows)]
    NoPackage {
        version: String,
    },
    #[cfg(windows)]
    Available {
        version: String,
    },
    #[cfg(windows)]
    Restarting {
        version: String,
    },
}

#[derive(Serialize)]
pub struct Status {
    current: &'static str,
    #[serde(flatten)]
    availability: Availability,
    releases_url: &'static str,
}

impl Status {
    fn new(availability: Availability) -> Self {
        Self {
            current: CURRENT,
            availability,
            releases_url: RELEASES,
        }
    }
}

#[cfg(not(windows))]
pub struct Updater;

#[cfg(not(windows))]
impl Updater {
    pub fn new(_: bool, _: String) -> Self {
        Self
    }
    pub async fn check(&self, _: bool) -> Status {
        Status::new(Availability::Disabled)
    }
    pub async fn install(&self, _: String) -> Result<Status> {
        Err(Error::forbidden(
            "In-app updates are available in the Windows desktop build.",
        ))
    }
}

#[cfg(windows)]
mod desktop;
#[cfg(windows)]
pub use desktop::{Updater, clean_previous_staging};

#[cfg(windows)]
pub async fn apply_if_requested() -> Option<Result<()>> {
    if std::env::args().nth(1).as_deref() != Some("--apply-update") {
        return None;
    }
    Some(desktop::apply().await)
}
