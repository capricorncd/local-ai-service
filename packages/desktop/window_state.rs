use serde::{Deserialize, Serialize};
use std::{fs, io, path::Path, sync::Mutex};
use tauri::{LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

#[derive(Serialize, Deserialize)]
struct WindowState {
    // Logical client dimensions can be restored on a monitor with a different DPI.
    width: f64,
    height: f64,
    maximized: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    fullscreen: bool,
}

impl WindowState {
    fn read(path: &Path) -> Option<Self> {
        let state: Self = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
        (state.width.is_finite()
            && state.width > 0.0
            && state.height.is_finite()
            && state.height > 0.0)
            .then_some(state)
    }

    fn save(&self, path: &Path) -> io::Result<()> {
        fs::create_dir_all(path.parent().unwrap())?;
        let temp = path.with_extension(format!("{}.tmp", std::process::id()));
        fs::write(&temp, serde_json::to_vec(self)?)?;
        fs::rename(temp, path)
    }

    fn capture(&mut self, window: &WebviewWindow) -> tauri::Result<()> {
        if window.is_minimized()? {
            return Ok(());
        }
        self.fullscreen = window.is_fullscreen()?;
        if self.fullscreen {
            // Keep the underlying window mode and its last normal dimensions.
            return Ok(());
        }
        self.maximized = window.is_maximized()?;
        if !self.maximized {
            let size = window
                .inner_size()?
                .to_logical::<f64>(window.scale_factor()?);
            if size.width > 0.0 && size.height > 0.0 {
                self.width = size.width;
                self.height = size.height;
            }
        }
        Ok(())
    }
}

fn fitted_client_size(
    width: f64,
    height: f64,
    scale: f64,
    work: PhysicalSize<u32>,
    frame: PhysicalSize<u32>,
) -> PhysicalSize<u32> {
    let requested = LogicalSize::new(width, height).to_physical::<u32>(scale);
    PhysicalSize::new(
        requested
            .width
            .min(work.width.saturating_sub(frame.width).max(1)),
        requested
            .height
            .min(work.height.saturating_sub(frame.height).max(1)),
    )
}

fn restore(window: &WebviewWindow, state: &WindowState) -> tauri::Result<()> {
    if let Some(monitor) = window.current_monitor()?.or(window.primary_monitor()?) {
        let area = monitor.work_area();
        let inner = window.inner_size()?;
        let outer = window.outer_size()?;
        let frame = PhysicalSize::new(
            outer.width.saturating_sub(inner.width),
            outer.height.saturating_sub(inner.height),
        );
        let config = &window.config().app.windows[0];
        let fit = |w, h| fitted_client_size(w, h, monitor.scale_factor(), area.size, frame);
        let min_width = config.min_width.unwrap_or(0.0);
        let min_height = config.min_height.unwrap_or(0.0);
        window.set_min_size(Some(fit(min_width, min_height)))?;
        let size = fit(state.width.max(min_width), state.height.max(min_height));
        if size != inner {
            window.set_size(size)?;
        }
        let position = window.outer_position()?;
        let right_margin = area.size.width.saturating_sub(size.width + frame.width);
        let bottom_margin = area.size.height.saturating_sub(size.height + frame.height);
        let x = position
            .x
            .clamp(area.position.x, area.position.x + right_margin as i32);
        let y = position
            .y
            .clamp(area.position.y, area.position.y + bottom_margin as i32);
        if (x, y) != (position.x, position.y) {
            window.set_position(PhysicalPosition::new(x, y))?;
        }
    }
    if state.maximized {
        window.maximize()?;
    }
    if state.fullscreen {
        window.set_fullscreen(true)?;
    }
    Ok(())
}

fn track(window: &WebviewWindow) -> tauri::Result<()> {
    let path = window.path().app_config_dir()?.join("window-state.json");
    let config = &window.config().app.windows[0];
    let state = WindowState::read(&path).unwrap_or(WindowState {
        width: config.width,
        height: config.height,
        maximized: config.maximized,
        fullscreen: config.fullscreen,
    });
    restore(window, &state)?;

    let state = Mutex::new(state);
    let tracked = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Resized(_)
        | WindowEvent::ScaleFactorChanged { .. }
        | WindowEvent::CloseRequested { .. } => {
            if let Err(error) = state.lock().unwrap().capture(&tracked) {
                eprintln!("Could not read window size: {error}");
            }
        }
        // Image and Story may cancel CloseRequested to flush edits, then destroy the window.
        // Save the last live geometry only after the window actually closes.
        WindowEvent::Destroyed => {
            if let Err(error) = state.lock().unwrap().save(&path) {
                eprintln!("Could not save window state: {error}");
            }
        }
        _ => {}
    });
    Ok(())
}

pub fn show_main_window(app: &tauri::App) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("main") {
        if let Err(error) = track(&window) {
            eprintln!("Could not initialize window state: {error}");
        }
        window.show()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_size_fits_work_area_in_physical_pixels() {
        let frame = PhysicalSize::new(16, 39);
        assert_eq!(
            fitted_client_size(1100.0, 760.0, 1.25, PhysicalSize::new(1920, 1040), frame),
            PhysicalSize::new(1375, 950)
        );
        for (work, scale) in [
            (PhysicalSize::new(800, 560), 1.0),
            (PhysicalSize::new(1366, 728), 1.5),
        ] {
            for (width, height) in [(1580.0, 920.0), (1060.0, 740.0)] {
                let size = fitted_client_size(width, height, scale, work, frame);
                assert_eq!(size.width + frame.width, work.width);
                assert_eq!(size.height + frame.height, work.height);
            }
        }
    }

    #[test]
    fn last_closed_size_replaces_previous_state() {
        let dir = std::env::temp_dir().join(format!("local-ai-window-test-{}", std::process::id()));
        let path = dir.join("window-state.json");
        let mut state = WindowState {
            width: 1100.0,
            height: 810.0,
            maximized: false,
            fullscreen: false,
        };
        state.save(&path).unwrap();
        state.width = 1200.0;
        state.maximized = true;
        state.save(&path).unwrap();
        let restored = WindowState::read(&path).unwrap();
        assert_eq!(
            (restored.width, restored.height, restored.maximized),
            (1200.0, 810.0, true)
        );
        state.fullscreen = true;
        state.save(&path).unwrap();
        let restored = WindowState::read(&path).unwrap();
        assert!(restored.fullscreen && restored.maximized);
        assert_eq!((restored.width, restored.height), (1200.0, 810.0));
        fs::write(&path, br#"{"width":1100,"height":810,"maximized":true}"#).unwrap();
        let legacy = WindowState::read(&path).unwrap();
        assert!(legacy.maximized && !legacy.fullscreen);
        fs::write(&path, br#"{"width":0,"height":810,"maximized":true}"#).unwrap();
        assert!(WindowState::read(&path).is_none());
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
