use crate::{App, serve};
use std::{
    ffi::{OsStr, c_void},
    os::windows::ffi::OsStrExt,
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tokio::{net::TcpListener, runtime::Runtime, task::JoinHandle};
use windows_sys::Win32::{
    System::Console::{ATTACH_PARENT_PROCESS, AttachConsole},
    UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK, MessageBoxW, PostThreadMessageW, WM_QUIT},
};

unsafe extern "C" {
    fn cyrus_focus_existing() -> i32;
    fn cyrus_desktop(
        origin: *const u16,
        profile: *const u16,
        event: extern "system" fn(u32, i32, *mut c_void),
        context: *mut c_void,
    ) -> i32;
}

struct WindowServer<'a> {
    runtime: &'a Runtime,
    pending: Option<(TcpListener, App)>,
    running: Option<JoinHandle<std::io::Result<()>>>,
    ready: Arc<AtomicBool>,
}

extern "system" fn desktop_event(thread: u32, interactive: i32, context: *mut c_void) {
    // The native event loop calls this synchronously on the thread that owns the context.
    let server = unsafe { &mut *context.cast::<WindowServer<'_>>() };
    if interactive != 0 {
        server.ready.store(true, Ordering::Release);
        return;
    }
    if let Some((listener, app)) = server.pending.take() {
        server.running = Some(server.runtime.spawn(async move {
            let result = serve(listener, app, move || close_window(thread)).await;
            close_window(thread);
            result
        }));
    }
}

fn close_window(thread: u32) {
    unsafe { PostThreadMessageW(thread, WM_QUIT, 0, 0) };
}

pub fn run(
    runtime: &Runtime,
    listener: TcpListener,
    app: App,
    profile: PathBuf,
) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let origin = wide(&*app.origin);
    let profile = wide(profile.as_os_str());
    let shutdown = app.shutdown.clone();
    let mut server = WindowServer {
        runtime,
        ready: app.ready.clone(),
        pending: Some((listener, app)),
        running: None,
    };
    let status = unsafe {
        cyrus_desktop(
            origin.as_ptr(),
            profile.as_ptr(),
            desktop_event,
            std::ptr::from_mut(&mut server).cast(),
        )
    };
    if let Some(task) = server.running {
        shutdown.notify_one();
        runtime.block_on(async move {
            match tokio::time::timeout(Duration::from_secs(3), task).await {
                Ok(result) => result?,
                Err(_) => Ok(()),
            }
        })?;
    }
    if status < 0 {
        return Err(format!("The Windows window could not open (0x{:08X}). Install or update Microsoft Edge WebView2 Runtime, then try again.", status as u32).into());
    }
    Ok(())
}

/// Show the Cyrus window that is already running, if there is one.
pub fn focus_existing() -> bool {
    unsafe { cyrus_focus_existing() != 0 }
}

pub fn attach_console() {
    unsafe { AttachConsole(ATTACH_PARENT_PROCESS) };
}

pub fn show_error(message: &str) {
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide(message).as_ptr(),
            wide("Cyrus").as_ptr(),
            MB_OK | MB_ICONERROR,
        )
    };
}

fn wide(text: impl AsRef<OsStr>) -> Vec<u16> {
    text.as_ref().encode_wide().chain([0]).collect()
}
