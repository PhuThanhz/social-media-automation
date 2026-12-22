//! Giữ máy không ngủ khi khách bật "Quét page/group mục tiêu" — máy ngủ thì lượt quét đêm bị dồn,
//! bài lên lịch bị trễ. Chỉ chặn máy ngủ, màn hình vẫn tắt bình thường. Tắt app là hết tác dụng.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

static ON: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "windows")]
mod imp {
    use super::ON;
    use std::sync::atomic::Ordering;
    use std::sync::Once;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn SetThreadExecutionState(flags: u32) -> u32;
    }
    const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;

    static START: Once = Once::new();

    /// Một luồng nền báo "máy đang bận" cho Windows mỗi 30 giây khi đang bật (đặt lại bộ đếm ngủ).
    pub fn apply(_on: bool) {
        START.call_once(|| {
            std::thread::spawn(|| loop {
                if ON.load(Ordering::Relaxed) {
                    unsafe { SetThreadExecutionState(ES_SYSTEM_REQUIRED) };
                }
                std::thread::sleep(std::time::Duration::from_secs(30));
            });
        });
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use std::process::{Child, Command};
    use std::sync::Mutex;

    static CHILD: Mutex<Option<Child>> = Mutex::new(None);

    /// caffeinate -i chặn máy ngủ khi rảnh; -w tự thoát khi app thoát (kể cả app bị force quit).
    pub fn apply(on: bool) {
        let mut guard = CHILD.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut c) = guard.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
        if on {
            let pid = std::process::id().to_string();
            *guard = Command::new("/usr/bin/caffeinate").args(["-i", "-w", &pid]).spawn().ok();
        }
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod imp {
    pub fn apply(_on: bool) {}
}

static LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
pub fn set_keep_awake(on: bool) -> bool {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if ON.swap(on, Ordering::Relaxed) != on {
        imp::apply(on);
    }
    on
}
