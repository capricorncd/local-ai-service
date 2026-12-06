fn main() {
    // Cargo can enter through either apps/audio/src-tauri or the root src-tauri junction.
    let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .map(|dir| dir.join("packages/desktop/window_state.rs"))
        .find(|file| file.is_file())
        .expect("shared desktop window state module");
    println!("cargo:rustc-env=DESKTOP_WINDOW_STATE_RS={}", source.display());
    tauri_build::build()
}
