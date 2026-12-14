use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=desktop/windows.cpp");
    println!("cargo:rerun-if-changed=scripts/get-webview2-sdk.ps1");
    println!("cargo:rerun-if-env-changed=CYRUS_WEBVIEW2_SDK");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    println!("cargo:rerun-if-changed=desktop/cyrus.rc");
    embed_resource::compile("desktop/cyrus.rc", embed_resource::NONE)
        .manifest_optional()
        .expect("Embed the Cyrus icon");
    let sdk = env::var_os("CYRUS_WEBVIEW2_SDK").map_or_else(fetch_sdk, PathBuf::from);
    let arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("x86_64") => "x64",
        Ok("aarch64") => "arm64",
        Ok("x86") => "x86",
        _ => panic!("Unsupported Windows architecture for WebView2"),
    };
    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .flag_if_supported("/utf-8")
        .include(sdk.join("build/native/include"))
        .file("desktop/windows.cpp")
        .compile("cyrus_window");
    println!(
        "cargo:rustc-link-search=native={}",
        sdk.join("build/native").join(arch).display()
    );
    for lib in [
        "WebView2LoaderStatic",
        "advapi32",
        "dwmapi",
        "gdi32",
        "ole32",
        "oleaut32",
        "user32",
        "shell32",
        "shlwapi",
        "version",
    ] {
        println!("cargo:rustc-link-lib={lib}");
    }
}

fn fetch_sdk() -> PathBuf {
    let destination =
        PathBuf::from(env::var_os("OUT_DIR").expect("Cargo build directory")).join("webview2");
    let result = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            "scripts/get-webview2-sdk.ps1",
            "-Destination",
        ])
        .arg(destination)
        .output()
        .expect("Run the Microsoft WebView2 SDK installer script");
    assert!(
        result.status.success(),
        "Microsoft WebView2 SDK download failed: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    PathBuf::from(
        String::from_utf8(result.stdout)
            .expect("WebView2 SDK path")
            .trim(),
    )
}
