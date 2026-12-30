mod commands;
mod folder_default;
mod models;
mod open_folder;
mod qq_folder;
mod shell_menu;
mod startup;
mod updates;
mod win_e;

use tauri::Manager;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const SUMMON: &str = "Alt+W";

#[tauri::command]
fn summon_shortcut_registered(app: tauri::AppHandle) -> bool {
    app.global_shortcut().is_registered(SUMMON)
}

fn summon_main_window(app: &tauri::AppHandle, toggle: bool) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("main") {
        // Focus can belong to a WebView child, even with the app in front.
        let foreground = unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
        if toggle && window.is_visible()? && !window.is_minimized()? && window.hwnd()? == foreground
        {
            return window.hide();
        }
        if !window.is_visible()? {
            window.show()?;
        }
        if window.is_minimized()? {
            window.unminimize()?;
        }
        window.set_focus()?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut args: Vec<String> = std::env::args_os()
        .skip(1)
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    if args.first().is_some_and(|arg| arg == updates::install::RESTART) {
        let Some(pid) = args.get(1).and_then(|value| value.parse().ok()) else {
            return;
        };
        if updates::install::wait_for_previous(pid).is_err() {
            return;
        }
        args.clear();
    }
    let mut context = tauri::generate_context!();
    let autostart = args.first().is_some_and(|arg| arg == startup::START_HIDDEN);
    if autostart {
        if let Some(main) = context
            .config_mut()
            .app
            .windows
            .iter_mut()
            .find(|w| w.label == "main")
        {
            main.visible = false;
        }
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(
            open_folder::another_instance,
        ))
        .manage(open_folder::Queue::initial(&args))
        .manage(win_e::Shortcut::default())
        .manage(updates::Updater::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main"
                    && matches!(commands::RESTARTING.try_read(), Err(std::sync::TryLockError::WouldBlock))
                {
                    api.prevent_close();
                }
            }
            if window.label().starts_with("disk-analysis-")
                && matches!(event, tauri::WindowEvent::Destroyed)
            {
                commands::disk_usage::close(window.label());
            }
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Enter { .. })
                )
            {
                qq_folder::record_drag_source();
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                qq_folder::set_enabled(window.app_handle(), false);
                commands::organize::shutdown(window.app_handle());
                commands::disk_usage::shutdown(window.app_handle());
                let _ = window.state::<win_e::Shortcut>().stop();
            }
        })
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(move |app| {
            let result = app.global_shortcut().on_shortcut(SUMMON, |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    if let Err(error) = summon_main_window(app, true) {
                        eprintln!("无法切换主窗口：{error}");
                    }
                }
            });
            // A conflict with another application must not prevent startup.
            if let Err(error) = result {
                eprintln!("无法注册 {SUMMON}：{error}");
                if autostart {
                    if let Some(window) = app.get_webview_window("main") {
                        window.show()?;
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            summon_shortcut_registered,
            folder_default::folder_default,
            open_folder::take_folder_requests,
            qq_folder::confirm_folder_open,
            qq_folder::drag_from_qq,
            win_e::set_win_e_shortcut,
            startup::autostart_enabled,
            startup::set_autostart,
            updates::check_for_update,
            updates::download_update,
            updates::install::install_update,
            shell_menu::explorer_action,
            shell_menu::explorer_tools,
            shell_menu::clipboard_state,
            shell_menu::drag_files,
            commands::clipboard::copy_files_to_clipboard,
            shell_menu::choose_menu_program,
            shell_menu::open_menu_program,
            commands::create_text_file,
            commands::list_directory,
            commands::folder_images,
            commands::grid_thumbnail,
            commands::cancel_thumbnail,
            commands::restore_entry,
            commands::get_drives,
            commands::get_quick_access,
            commands::set_quick_access,
            commands::read_file_preview,
            commands::create_folder,
            commands::rename_entry,
            commands::rename_selected_files,
            commands::move_qq_files,
            commands::delete_entries,
            commands::organize::run_organize,
            commands::organize::organize_progress,
            commands::organize::stop_organize,
            commands::disk_usage::open_disk_analysis,
            commands::disk_usage::disk_report,
            commands::disk_usage::control_disk_analysis,
            commands::disk_usage::reveal_disk_item,
            commands::disk_usage::recycle_disk_item,
            commands::copy_entries,
            commands::resolve_copy_conflicts,
            commands::paste_named,
            commands::move_entries,
            commands::open_with_default,
            commands::open_in_terminal,
            commands::apply_window_material,
            commands::watch_directory,
        ])
        .run(context)
        .expect("error while running RuriExplorer");
}
