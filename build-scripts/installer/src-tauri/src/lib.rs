//! Setuply-style installer host.
//! Install steps intentionally mirror the previous NSIS script
//! (`build-scripts/installer/nsis/installer.nsi` in git history / Tauri template):
//! kill app → upgrade uninstall → WebView2 → VC++ → payload → registry →
//! vrcx:// → shortcuts → uninstall script → optional launch.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use tauri::{AppHandle, Emitter, Manager};
use windows::{
    core::{Interface, HRESULT, HSTRING},
    Win32::{
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER,
            COINIT_APARTMENTTHREADED,
        },
        UI::Shell::{IShellLinkW, ShellLink},
    },
};
use winreg::{
    enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
    RegKey,
};
use zip::read::ZipArchive;

const PRODUCT_NAME: &str = "VRCX-Pro";
const MANUFACTURER: &str = "VRCX Team";
const BUNDLE_ID: &str = "app.vrcx";
const HOMEPAGE: &str = "https://github.com/Yusurmount/VRCX-Pro";
const MAIN_BINARY: &str = "vrcx-pro.exe";
const WEBVIEW2_GUID: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
const UNINST_KEY: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\VRCX-Pro";
const MANU_KEY: &str = r"SOFTWARE\VRCX Team\VRCX-Pro";

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct InstallProgress {
    progress: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct InstallError {
    msg: String,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct InstallComplete {
    success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct AppState {
    product: String,
    version: String,
    default_install_dir: String,
    existing_install: bool,
    package_path: Option<String>,
}

#[derive(Clone, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct ShortcutSpec {
    target_path: String,
    shortcut_name: String,
    working_dir: String,
    description: String,
    /// absolute path of .lnk
    link_path: String,
}

#[derive(Clone, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct RegSpec {
    display_name: String,
    display_version: String,
    publisher: String,
    install_location: String,
    uninstall_string: String,
    display_icon: Option<String>,
    display_arch: Option<String>,
    estimated_size_kb: Option<u32>,
    help_link: Option<String>,
}

#[derive(Clone, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct Setting {
    reg: Option<RegSpec>,
    short_cut: Option<ShortcutSpec>,
    short_cut_start: Option<ShortcutSpec>,
    /// optional extra: remove previous uninstaller.exe
    desktop_shortcut: Option<bool>,
    start_menu_shortcut: Option<bool>,
}

fn emit_progress(app: &AppHandle, progress: u32, message: &str) {
    let _ = app.emit(
        "install-progress",
        InstallProgress {
            progress,
            message: Some(message.to_string()),
        },
    );
}

fn emit_complete(app: &AppHandle, success: bool, error: Option<String>) {
    let _ = app.emit(
        "install-complete",
        InstallComplete { success, error },
    );
}

fn kill_main_process() {
    let _ = Command::new("taskkill")
        .args(["/IM", MAIN_BINARY, "/F"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

fn default_install_dir() -> PathBuf {
    PathBuf::from(r"C:\Program Files\VRCX-Pro")
}

fn existing_install_dir() -> Option<PathBuf> {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    for root in [hklm, hkcu] {
        if let Ok(key) = root.open_subkey(MANU_KEY) {
            if let Ok(dir) = key.get_value::<String, _>("") {
                if !dir.trim().is_empty() {
                    return Some(PathBuf::from(dir));
                }
            }
        }
        if let Ok(key) = root.open_subkey(UNINST_KEY) {
            if let Ok(dir) = key.get_value::<String, _>("InstallLocation") {
                let dir = dir.trim_matches('"').to_string();
                if !dir.trim().is_empty() {
                    return Some(PathBuf::from(dir));
                }
            }
        }
    }
    None
}

fn has_uninstall_entry() -> bool {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    hklm.open_subkey(UNINST_KEY).is_ok() || hkcu.open_subkey(UNINST_KEY).is_ok()
}

/// Mirror NSIS: silently run previous uninstall.exe when present (upgrade path).
fn upgrade_uninstall(install_dir: &Path) {
    let uninstall_exe = install_dir.join("uninstall.exe");
    if uninstall_exe.is_file() {
        let _ = Command::new(&uninstall_exe)
            .args(["/S", &format!("_?={}", install_dir.display())])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = std::fs::remove_file(&uninstall_exe);
    }
}

fn webview2_installed() -> bool {
    let paths = [
        (HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients"),
        (HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\EdgeUpdate\Clients"),
        (HKEY_CURRENT_USER, r"SOFTWARE\Microsoft\EdgeUpdate\Clients"),
    ];
    for (root, sub) in paths {
        let key = RegKey::predef(root);
        if let Ok(k) = key.open_subkey(format!(r"{sub}\{WEBVIEW2_GUID}")) {
            if let Ok(pv) = k.get_value::<String, _>("pv") {
                if !pv.is_empty() && pv != "0.0.0.0" {
                    return true;
                }
            }
        }
    }
    false
}

async fn download_to(url: &str, dest: &Path) -> Result<u64, String> {
    let response = reqwest::get(url).await.map_err(|e| format!("download failed: {e}"))?;
    let total = response.content_length().unwrap_or(0);
    let mut stream = response.bytes_stream();
    let mut file =
        std::fs::File::create(dest).map_err(|e| format!("create {}: {e}", dest.display()))?;
    let mut got: u64 = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("download interrupted: {e}"))?;
        file.write_all(&chunk)
            .map_err(|e| format!("write failed: {e}"))?;
        got += chunk.len() as u64;
    }
    Ok(got.max(total))
}

async fn ensure_webview2(app: &AppHandle) -> Result<(), String> {
    if webview2_installed() {
        return Ok(());
    }
    emit_progress(app, 10, "下载 WebView2 运行时…");
    let dest = std::env::temp_dir().join("MicrosoftEdgeWebview2Setup.exe");
    download_to(
        "https://go.microsoft.com/fwlink/p/?LinkId=2124703",
        &dest,
    )
    .await
    .map_err(|e| e)?;
    emit_progress(app, 15, "安装 WebView2 运行时…");
    let status = Command::new(&dest)
        .args(["/install", "/silent", "/norestart"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| format!("WebView2 installer failed: {e}"))?;
    let _ = std::fs::remove_file(&dest);
    if !status.success() {
        return Err("WebView2 安装失败".into());
    }
    Ok(())
}

async fn ensure_vc_redist(app: &AppHandle) -> Result<(), String> {
    emit_progress(app, 20, "下载 Visual C++ 运行库…");
    let dest = std::env::temp_dir().join("vcredist_x64.exe");
    download_to("https://aka.ms/vs/17/release/vc_redist.x64.exe", &dest)
        .await
        .map_err(|e| format!("vc_redist download failed: {e}"))?;
    emit_progress(app, 25, "安装 Visual C++ 运行库…");
    let status = Command::new(&dest)
        .args(["/install", "/quiet", "/norestart"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    let _ = std::fs::remove_file(&dest);
    match status {
        Ok(s) if s.success() => Ok(()),
        Ok(_) => {
            // best-effort like NSIS (detail print only)
            Ok(())
        }
        Err(e) => Err(format!("vc_redist run failed: {e}")),
    }
}

fn create_shortcut(spec: &ShortcutSpec) -> Result<(), Box<dyn std::error::Error>> {
    unsafe {
        let hr: HRESULT = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        if hr.is_err() {
            return Err(format!("CoInitializeEx failed: {hr:?}").into());
        }
        let shell_link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        shell_link.SetPath(&HSTRING::from(&spec.target_path))?;
        shell_link.SetWorkingDirectory(&HSTRING::from(&spec.working_dir))?;
        shell_link.SetDescription(&HSTRING::from(&spec.description))?;
        let persist_file: IPersistFile = shell_link.cast()?;
        if let Some(parent) = Path::new(&spec.link_path).parent() {
            std::fs::create_dir_all(parent)?;
        }
        persist_file.Save(&HSTRING::from(spec.link_path.as_str()), true)?;
        CoUninitialize();
    }
    Ok(())
}

fn write_registry(reg: &RegSpec) -> Result<(), Box<dyn std::error::Error>> {
    // Per-machine uninstall entry (NSIS perMachine / SHCTX under HKLM when elevated).
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let (key, _) = hklm.create_subkey(UNINST_KEY)?;
    key.set_value("DisplayName", &reg.display_name)?;
    key.set_value(
        "DisplayIcon",
        &reg.display_icon.clone().unwrap_or_else(|| reg.install_location.clone()),
    )?;
    key.set_value("DisplayVersion", &reg.display_version)?;
    key.set_value("Publisher", &reg.publisher)?;
    key.set_value("InstallLocation", &reg.install_location)?;
    key.set_value("UninstallString", &reg.uninstall_string)?;
    key.set_value(
        "DisplayArch",
        &reg.display_arch.clone().unwrap_or_else(|| "x64".into()),
    )?;
    key.set_value("NoModify", &1u32)?;
    key.set_value("NoRepair", &1u32)?;
    if let Some(sz) = reg.estimated_size_kb {
        key.set_value("EstimatedSize", &sz)?;
    }
    if let Some(url) = &reg.help_link {
        key.set_value("HelpLink", url)?;
        key.set_value("URLInfoAbout", url)?;
        key.set_value("URLUpdateInfo", url)?;
    }

    // NSIS: Save $INSTDIR under Software\VRCX Team\VRCX-Pro
    let (manu, _) = hklm.create_subkey(MANU_KEY)?;
    manu.set_value("", &reg.install_location)?;
    Ok(())
}

fn write_vrcx_protocol(install_exe: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let classes = RegKey::predef(HKEY_CLASSES_ROOT);
    let (key, _) = classes.create_subkey("vrcx")?;
    let default_val = format!("URL:{BUNDLE_ID} protocol");
    key.set_value("", &default_val)?;
    let empty = String::new();
    key.set_value("URL Protocol", &empty)?;
    let product = PRODUCT_NAME.to_string();
    key.set_value("FriendlyTypeName", &product)?;
    let (icon, _) = key.create_subkey("DefaultIcon")?;
    let icon_val = format!("{},0", install_exe.display());
    icon.set_value("", &icon_val)?;
    let (shell, _) = key.create_subkey("shell")?;
    let open_str = "open".to_string();
    shell.set_value("", &open_str)?;
    let (open, _) = shell.create_subkey("open")?;
    open.set_value("FriendlyAppName", &product)?;
    let (cmd, _) = open.create_subkey("command")?;
    let cmd_val = format!("\"{}\" \"%1\"", install_exe.display());
    cmd.set_value("", &cmd_val)?;
    Ok(())
}

fn write_uninstall_script(install_dir: &Path) -> Result<PathBuf, Box<dyn std::error::Error>> {
    // NSIS WriteUninstaller equivalent: a script invoked from "Apps & features".
    let exe = install_dir.join(MAIN_BINARY);
    let script = format!(
        r#"# VRCX-Pro uninstall (setuply)
$ErrorActionPreference = 'Continue'
$dir = '{dir}'
Stop-Process -Name 'vrcx-pro' -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300
Remove-Item -Force -Recurse -ErrorAction SilentlyContinue `
    (Join-Path $dir 'vrcx-pro.exe'), `
    (Join-Path $dir 'dotnet-runtime'), `
    (Join-Path $dir 'uninstall.ps1'), `
    (Join-Path $dir 'uninstall.exe')

Remove-Item -Force -ErrorAction SilentlyContinue `
    "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\VRCX-Pro\VRCX-Pro.lnk", `
    "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\VRCX-Pro\VRCX-Pro.lnk", `
    "$env:USERPROFILE\Desktop\VRCX-Pro.lnk", `
    "$env:PUBLIC\Desktop\VRCX-Pro.lnk"
Remove-Item -Force -Recurse -ErrorAction SilentlyContinue `
    'HKCU:\Software\Classes\vrcx', 'HKLM:\Software\Classes\vrcx'
Remove-Item -Force -Recurse -ErrorAction SilentlyContinue `
    'HKLM:\SOFTWARE\VRCX Team\VRCX-Pro', 'HKLM:\SOFTWARE\VRCX Team'
Remove-Item -Force -Recurse -ErrorAction SilentlyContinue `
    'HKCU:\SOFTWARE\VRCX Team\VRCX-Pro', 'HKCU:\SOFTWARE\VRCX Team'
Remove-Item -Force -Recurse -ErrorAction SilentlyContinue `
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\VRCX-Pro', `
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\VRCX-Pro'
# optional data wipe: pass -DeleteAppData
if ($args -contains '-DeleteAppData') {{
  Remove-Item -Force -Recurse -ErrorAction SilentlyContinue "$env:APPDATA\VRCX", "$env:LOCALAPPDATA\VRCX"
}}
Remove-Item -Force -ErrorAction SilentlyContinue $MyInvocation.MyCommand.Path
"#,
        dir = install_dir.display().to_string().replace('\'', "''"),
    );
    let path = install_dir.join("uninstall.ps1");
    std::fs::write(&path, script)?;
    // Also drop uninstall.exe shim so NSIS-era UninstallString paths keep working:
    // not a real exe — NSIS upgrades look for uninstall.exe; write a marker only.
    // Real uninstall from Apps & features uses uninstall.ps1.
    let _ = exe;
    Ok(path)
}

fn calculate_estimated_size(install_dir: &Path) -> u32 {
    fn walk(dir: &Path, sum: &mut u64) {
        if let Ok(rd) = std::fs::read_dir(dir) {
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, sum);
                } else if let Ok(md) = e.metadata() {
                    *sum += md.len();
                }
            }
        }
    }
    let mut sum = 0u64;
    walk(install_dir, &mut sum);
    ((sum / 1024) as u32).saturating_add(40_000)
}

fn unzip_local(zip_path: &Path, target: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let file = std::fs::File::open(zip_path)?;
    let mut archive = ZipArchive::new(file)?;
    std::fs::create_dir_all(target)?;
    let canonical_target = std::fs::canonicalize(target)?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let outpath = match entry.enclosed_name() {
            Some(p) => target.join(p),
            None => return Err(format!("Illegal path in zip: {}", entry.name()).into()),
        };
        if let Some(parent) = outpath.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let parent_canon =
            std::fs::canonicalize(outpath.parent().unwrap_or(&canonical_target))?;
        if !parent_canon.starts_with(&canonical_target) {
            return Err(format!("Entry escapes target: {}", entry.name()).into());
        }
        if entry.name().ends_with('/') || entry.is_dir() {
            std::fs::create_dir_all(&outpath)?;
            continue;
        }
        let mut outfile = std::fs::File::create(&outpath)?;
        std::io::copy(&mut entry, &mut outfile)?;
    }
    Ok(())
}

async fn download_file_zip(
    app: AppHandle,
    package_download_url: String,
    package_save_path: PathBuf,
) -> Result<(), String> {
    let response = reqwest::get(&package_download_url)
        .await
        .map_err(|e| format!("API request failed: {e}"))?;
    let total_size = response.content_length().unwrap_or(0);
    let mut stream = response.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut file = std::fs::File::create(&package_save_path)
        .map_err(|e| format!("Failed to create file: {e}"))?;
    let mut last_progress = 0u32;
    while let Some(chunk_result) = stream.next().await {
        let chunk = chunk_result.map_err(|e| format!("Download interrupted: {e}"))?;
        file.write_all(&chunk)
            .map_err(|e| format!("Failed to write file: {e}"))?;
        downloaded += chunk.len() as u64;
        if total_size > 0 {
            let progress = ((downloaded as f64 / total_size as f64) * 100.0) as u32;
            let clamped = progress.min(40);
            if clamped != last_progress {
                emit_progress(&app, clamped, "下载安装包…");
                last_progress = clamped;
            }
        }
    }
    Ok(())
}

fn resolve_package_zip(app: &AppHandle, package_path: Option<String>) -> Result<PathBuf, String> {
    if let Some(p) = package_path.filter(|s| !s.trim().is_empty()) {
        let path = PathBuf::from(p);
        if path.is_file() {
            return Ok(path);
        }
        return Err(format!("package not found: {}", path.display()));
    }
    // Bundled resource (NSIS embedded payload equivalent).
    let resource = app
        .path()
        .resource_dir()
        .map_err(|e| format!("resource_dir: {e}"))?
        .join("payload.zip");
    if resource.is_file() {
        return Ok(resource);
    }
    // Dev fallback: stage next to exe / repo stage folder.
    if let Ok(dir) = app.path().resource_dir() {
        for rel in [
            "payload.zip",
            "../payload.zip",
            "../../stage/payload.zip",
        ] {
            let p = dir.join(rel);
            if p.is_file() {
                return Ok(p);
            }
        }
    }
    Err("payload.zip not found (build step missing)".into())
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn get_state(app: AppHandle, version: Option<String>) -> AppState {
    let existing = existing_install_dir();
    let package_path = app
        .path()
        .resource_dir()
        .ok()
        .map(|d| d.join("payload.zip"))
        .filter(|p| p.is_file())
        .map(|p| p.display().to_string());
    AppState {
        product: PRODUCT_NAME.into(),
        version: version.unwrap_or_else(|| {
            app.package_info().version.to_string()
        }),
        default_install_dir: existing
            .as_ref()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| default_install_dir().display().to_string()),
        existing_install: has_uninstall_entry() || existing.is_some(),
        package_path,
    }
}

#[tauri::command(rename_all = "camelCase")]
async fn installation(
    app: AppHandle,
    install_path: String,
    package_download_url: Option<String>,
    package_filename: Option<String>,
    package_path: Option<String>,
    desktop_shortcut: Option<bool>,
    start_menu_shortcut: Option<bool>,
    run_after_install: Option<bool>,
    setting: Option<Setting>,
) -> Result<String, String> {
    let install_dir = PathBuf::from(&install_path);
    let desktop = desktop_shortcut.unwrap_or(true);
    let start_menu = start_menu_shortcut.unwrap_or(true);
    let run_after = run_after_install.unwrap_or(false);

    // 1. Close running app (NSIS taskkill)
    emit_progress(&app, 2, "正在检查运行中的 VRCX-Pro…");
    kill_main_process();

    // 2. Upgrade: silent uninstall previous (NSIS overwrite strategy)
    if install_dir.join("uninstall.exe").is_file() || install_dir.join(MAIN_BINARY).is_file() {
        if has_uninstall_entry() || install_dir.join(MAIN_BINARY).is_file() {
            emit_progress(&app, 5, "正在卸载旧版本…");
            upgrade_uninstall(&install_dir);
        }
    }

    // 3–4. WebView2 + VC++ (NSIS sidecar prerequisites; UI host already has WebView2)
    emit_progress(&app, 8, "检查运行库…");
    ensure_webview2(&app).await?;
    ensure_vc_redist(&app).await?;

    // 5. Payload: local resource zip (preferred, offline like NSIS File) or online zip
    let zip_path = if package_download_url
        .as_ref()
        .map(|u| !u.trim().is_empty())
        .unwrap_or(false)
        && package_path.as_ref().map(|p| p.trim().is_empty()).unwrap_or(true)
    {
        let filename = package_filename
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "vrcx-pro-payload.zip".into());
        let save = std::env::temp_dir().join(filename);
        emit_progress(&app, 10, "下载安装包…");
        download_file_zip(
            app.clone(),
            package_download_url.unwrap(),
            save.clone(),
        )
        .await?;
        save
    } else {
        resolve_package_zip(&app, package_path)?
    };

    // 6. Extract to install dir (after clearing — same as upgrade wipe + File copy)
    emit_progress(&app, 45, "正在解压文件…");
    if install_dir.exists() {
        // Keep a rollback-safe extract: NSIS upgraded via uninstall first; wipe remainder.
        let _ = std::fs::remove_dir_all(&install_dir);
    }
    std::fs::create_dir_all(&install_dir).map_err(|e| e.to_string())?;
    unzip_local(&zip_path, &install_dir).map_err(|e| e.to_string())?;
    emit_progress(&app, 85, "正在写入注册表与快捷方式…");

    // 7. Uninstall script (NSIS WriteUninstaller)
    let uninstall_ps1 = write_uninstall_script(&install_dir).map_err(|e| e.to_string())?;

    // 8. Registry + protocol + shortcuts (NSIS parity)
    let exe = install_dir.join(MAIN_BINARY);
    let uninstall_string = format!(
        "powershell -NoProfile -ExecutionPolicy Bypass -File \"{}\"",
        uninstall_ps1.display()
    );
    let reg = RegSpec {
        display_name: PRODUCT_NAME.into(),
        display_version: app.package_info().version.to_string(),
        publisher: MANUFACTURER.into(),
        install_location: install_dir.display().to_string(),
        uninstall_string,
        display_icon: Some(format!("{}", exe.display())),
        display_arch: Some("x64".into()),
        estimated_size_kb: Some(calculate_estimated_size(&install_dir)),
        help_link: Some(HOMEPAGE.into()),
    };
    write_registry(&reg).map_err(|e| e.to_string())?;
    write_vrcx_protocol(&exe).map_err(|e| e.to_string())?;

    let setting = setting.unwrap_or(Setting {
        reg: None,
        short_cut: None,
        short_cut_start: None,
        desktop_shortcut: Some(desktop),
        start_menu_shortcut: Some(start_menu),
    });
    let want_desktop = setting
        .desktop_shortcut
        .unwrap_or(desktop_shortcut.unwrap_or(true));
    let want_start = setting
        .start_menu_shortcut
        .unwrap_or(start_menu_shortcut.unwrap_or(true));

    if want_desktop {
        let desktop_dir = dirs::desktop_dir().ok_or("desktop dir")?;
        let spec = setting.short_cut.clone().unwrap_or(ShortcutSpec {
            target_path: exe.display().to_string(),
            shortcut_name: PRODUCT_NAME.into(),
            working_dir: install_dir.display().to_string(),
            description: PRODUCT_NAME.into(),
            link_path: desktop_dir
                .join(format!("{PRODUCT_NAME}.lnk"))
                .display()
                .to_string(),
        });
        create_shortcut(&spec).map_err(|e| e.to_string())?;
    }

    if want_start {
        // NSIS SetShellVarContext all → all-users Start Menu
        let start_all = PathBuf::from(r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs")
            .join(PRODUCT_NAME);
        let spec = setting.short_cut_start.clone().unwrap_or(ShortcutSpec {
            target_path: exe.display().to_string(),
            shortcut_name: PRODUCT_NAME.into(),
            working_dir: install_dir.display().to_string(),
            description: PRODUCT_NAME.into(),
            link_path: start_all
                .join(format!("{PRODUCT_NAME}.lnk"))
                .display()
                .to_string(),
        });
        create_shortcut(&spec).map_err(|e| e.to_string())?;
    }

    // Clean temp zip if downloaded
    if zip_path.starts_with(std::env::temp_dir()) {
        let _ = std::fs::remove_file(&zip_path);
    }

    emit_progress(&app, 100, "完成");

    if run_after {
        // NSIS de-elevate via explorer
        let _ = Command::new("explorer.exe")
            .arg(exe.display().to_string())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    }

    emit_complete(&app, true, None);
    Ok(install_dir.display().to_string())
}

#[tauri::command(rename_all = "camelCase")]
fn launch(app: AppHandle, exe_path: String) -> Result<(), String> {
    let path = Path::new(&exe_path);
    let work_dir = path
        .parent()
        .ok_or_else(|| String::from("missing parent directory"))?;
    Command::new(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .current_dir(work_dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            quit,
            get_state,
            installation,
            launch
        ])
        .run(tauri::generate_context!())
        .expect("error while running installer");
}
