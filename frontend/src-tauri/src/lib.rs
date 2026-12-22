mod desktop_io;
mod hwid;
mod keep_awake;
mod license;
mod sidecar;

use tauri::Manager;

#[tauri::command]
fn kill_application(app: tauri::AppHandle) {
    eprintln!("⚠️ [License Guard] Bản quyền đã bị thu hồi hoặc tài khoản bị khóa! Đang đóng ứng dụng...");
    app.state::<sidecar::Services>().stop_all();
    std::process::exit(1);
}

/// Tắt backend + worker trước khi chạy bộ cài bản cập nhật: trên Windows bộ cài không ghi đè được file
/// đang bị java/node/Chromium giữ (báo "update failed"), mà updater thoát app bằng process::exit nên
/// RunEvent::Exit không chạy.
#[tauri::command]
fn stop_services(app: tauri::AppHandle) {
    app.state::<sidecar::Services>().stop_all();
}

#[tauri::command]
fn is_desktop_mode() -> bool {
    true
}

/// macOS chạy app tải từ trình duyệt (còn cờ quarantine, chưa ký Apple) từ một bản sao tạm chỉ đọc
/// (App Translocation) → bộ cập nhật không ghi đè được, khách bị hỏi cập nhật mãi.
/// Gỡ cờ quarantine trên bản trong Applications rồi mở lại từ đó.
#[cfg(target_os = "macos")]
fn escape_translocation() -> bool {
    use std::path::PathBuf;
    use std::process::Command;

    let Ok(exe) = std::env::current_exe() else { return false };
    if !exe.to_string_lossy().contains("/AppTranslocation/") {
        return false;
    }
    let Some(bundle) = exe.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")) else { return false };
    let Some(name) = bundle.file_name() else { return false };
    let mut candidates = vec![PathBuf::from("/Applications").join(name)];
    if let Ok(home) = std::env::var("HOME") {
        candidates.push(PathBuf::from(home).join("Applications").join(name));
    }
    for original in candidates.into_iter().filter(|p| p.exists()) {
        let _ = Command::new("/usr/bin/xattr").args(["-dr", "com.apple.quarantine"]).arg(&original).status();
        let still_quarantined = Command::new("/usr/bin/xattr")
            .args(["-p", "com.apple.quarantine"])
            .arg(&original)
            .output()
            .map_or(true, |o| o.status.success());
        if still_quarantined {
            eprintln!("[Update] Không gỡ được quarantine cho {}", original.display());
            return false;
        }
        return Command::new("/usr/bin/open").arg("-n").arg(&original).spawn().is_ok();
    }
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "macos")]
    if escape_translocation() {
        return;
    }

    // reqwest dùng rustls không kèm provider; cài ring làm mặc định (bỏ qua nếu plugin khác đã cài)
    let _ = rustls::crypto::ring::default_provider().install_default();

    let app = tauri::Builder::default()
        .manage(sidecar::Services::new())
        .plugin(tauri_plugin_log::Builder::default().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            license::get_device_hwid,
            license::license_status,
            license::license_refresh,
            license::license_activate,
            license::license_logout,
            sidecar::services_start,
            sidecar::services_status,
            desktop_io::open_external,
            desktop_io::download_url,
            desktop_io::save_download,
            desktop_io::reveal_download,
            kill_application,
            stop_services,
            is_desktop_mode,
            keep_awake::set_keep_awake
        ])
        .setup(|app| {
            license::spawn_guard(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app, event| {
        // Tắt backend + worker cùng app (kể cả khi License Guard đóng app do bị thu hồi)
        if let tauri::RunEvent::Exit = event {
            app.state::<sidecar::Services>().stop_all();
        }
    });
}
