use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    plugin::{Builder, TauriPlugin},
    webview::PageLoadEvent,
    AppHandle, Listener, Manager, RunEvent, Wry,
};

const SPLASH_LABEL: &str = "splash";
const MAIN_LABEL: &str = "main";
const READY_EVENT: &str = "seven-mail:startup-ui-ready";
const IMMEDIATE_EVENT: &str = "seven-mail:startup-ui-reveal";
const MIN_REVEAL: Duration = Duration::from_millis(1200);
const WATCHDOG: Duration = Duration::from_secs(15);
const SPLASH_LOAD_FALLBACK: Duration = Duration::from_millis(2500);

#[derive(Default)]
struct Timeline {
    loaded: Option<Instant>,
    ready: bool,
    scheduled: bool,
}

impl Timeline {
    fn next_delay(&mut self, now: Instant) -> Option<Duration> {
        if !self.ready || self.scheduled {
            return None;
        }
        let loaded = self.loaded?;
        self.scheduled = true;
        Some(MIN_REVEAL.saturating_sub(now.saturating_duration_since(loaded)))
    }
}

fn reveal_main(app: &AppHandle, revealed: &Arc<AtomicBool>) {
    let handle = app.clone();
    let revealed = Arc::clone(revealed);
    if let Err(error) = app.run_on_main_thread(move || {
        if revealed.load(Ordering::Acquire) {
            return;
        }
        let Some(main) = handle.get_webview_window(MAIN_LABEL) else {
            eprintln!("Seven Mail startup: main window unavailable");
            return;
        };
        // Keep the splash available if showing the main window fails.
        if let Err(error) = main.show() {
            eprintln!("Seven Mail startup: cannot show main window: {error}");
            return;
        }
        revealed.store(true, Ordering::Release);
        if let Some(splash) = handle.get_webview_window(SPLASH_LABEL) {
            if let Err(error) = splash.destroy() {
                eprintln!("Seven Mail startup: cannot destroy splash: {error}");
                let _ = splash.hide();
            }
        }
        let _ = main.set_focus();
    }) {
        eprintln!("Seven Mail startup: cannot schedule window handoff: {error}");
    }
}

fn reveal_after(app: &AppHandle, revealed: &Arc<AtomicBool>, delay: Duration) {
    if delay.is_zero() {
        reveal_main(app, revealed);
        return;
    }
    let handle = app.clone();
    let state = Arc::clone(revealed);
    if std::thread::Builder::new()
        .name("seven-mail-startup-window".into())
        .spawn(move || {
            std::thread::sleep(delay);
            if !state.load(Ordering::Acquire) {
                reveal_main(&handle, &state);
            }
        })
        .is_err()
    {
        reveal_main(app, revealed);
    }
}

/// When a second instance or the tray requests attention, do not expose a half-loaded inbox.
pub fn focus_active(app: &AppHandle) {
    if let Some(splash) = app.get_webview_window(SPLASH_LABEL) {
        if splash.is_visible().unwrap_or(false) {
            let _ = splash.set_focus();
            return;
        }
    }
    if let Some(main) = app.get_webview_window(MAIN_LABEL) {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

/// This plugin owns window visibility only. It cannot mark storage ready or invoke mail commands.
pub fn init() -> TauriPlugin<Wry> {
    let timeline = Arc::new(Mutex::new(Timeline::default()));
    let revealed = Arc::new(AtomicBool::new(false));
    let event_timeline = Arc::clone(&timeline);
    let event_revealed = Arc::clone(&revealed);
    let page_timeline = Arc::clone(&timeline);
    let page_revealed = Arc::clone(&revealed);

    Builder::new("startup-window")
        .setup(move |app, _| {
            let handle = app.clone();
            let state = Arc::clone(&event_revealed);
            let _ = app.listen(READY_EVENT, move |_| {
                let (delay, missing_page) = {
                    let mut timeline = event_timeline.lock().unwrap_or_else(|error| error.into_inner());
                    let missing_page = !timeline.ready && timeline.loaded.is_none();
                    timeline.ready = true;
                    (timeline.next_delay(Instant::now()), missing_page)
                };
                if let Some(delay) = delay {
                    reveal_after(&handle, &state, delay);
                } else if missing_page {
                    // A lost page-load callback must not prolong an otherwise ready startup.
                    reveal_after(&handle, &state, SPLASH_LOAD_FALLBACK);
                }
            });
            let handle = app.clone();
            let _ = app.listen(IMMEDIATE_EVENT, move |_| {
                // Recovery/PIN UI must remain reachable; never unlocks backend storage.
                reveal_main(&handle, &event_revealed);
            });
            Ok(())
        })
        .on_page_load(move |webview, payload| {
            if webview.label() != SPLASH_LABEL || !matches!(payload.event(), PageLoadEvent::Finished) {
                return;
            }
            let delay = {
                let mut timeline = page_timeline.lock().unwrap_or_else(|error| error.into_inner());
                let now = Instant::now();
                let _ = timeline.loaded.get_or_insert(now);
                timeline.next_delay(now)
            };
            if let Some(delay) = delay {
                reveal_after(webview.app_handle(), &page_revealed, delay);
            }
        })
        .on_event(move |app, event| {
            if matches!(event, RunEvent::Ready) {
                if app.get_webview_window(SPLASH_LABEL).is_none() {
                    reveal_main(app, &revealed);
                } else {
                    // If a webview fails or the readiness event is lost, show the main UI anyway.
                    reveal_after(app, &revealed, WATCHDOG);
                }
            }
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frontend_ready_before_splash_load_waits_for_the_animation() {
        let now = Instant::now();
        let mut timeline = Timeline { ready: true, ..Default::default() };
        assert_eq!(timeline.next_delay(now), None);
        timeline.loaded = Some(now);
        assert_eq!(timeline.next_delay(now), Some(MIN_REVEAL));
        assert_eq!(timeline.next_delay(now), None);
    }

    #[test]
    fn slow_mailbox_startup_has_no_additional_animation_delay() {
        let start = Instant::now();
        let mut timeline = Timeline { loaded: Some(start), ..Default::default() };
        assert_eq!(timeline.next_delay(start), None);
        timeline.ready = true;
        assert_eq!(timeline.next_delay(start + Duration::from_secs(3)), Some(Duration::ZERO));
    }

    #[test]
    fn fast_mailbox_startup_waits_only_for_remaining_animation() {
        let start = Instant::now();
        let mut timeline = Timeline { loaded: Some(start), ready: true, ..Default::default() };
        assert_eq!(timeline.next_delay(start + Duration::from_millis(500)), Some(Duration::from_millis(700)));
    }
}
