#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // WebKitGTK's DMA-BUF renderer causes 2D canvas glitching/flickering on many Linux
    // X11/Wayland GPU drivers (e.g. Intel Iris Xe, NVIDIA). Default to disabling it before
    // GTK/WebKitGTK initializes unless the user explicitly overrides the env var.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    taktlight_app_lib::run();
}
