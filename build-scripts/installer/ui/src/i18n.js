/**
 * Installer-only i18n. UI copy goes through Vue I18n (UI 规范).
 * Keys are installer.* and only exist for this wizard.
 */
export const messages = {
    en: {
        installer: {
            dialog_description: 'Install VRCX-Pro',
            welcome: {
                title: 'Welcome to VRCX-Pro',
                subtitle:
                    'This wizard will guide you through the installation.',
                note: 'Close any running VRCX-Pro instance before continuing.',
                path_hint:
                    'Default install location: {path}. You can change it in the next step.',
                continue: 'Continue',
                quit: 'Quit'
            },
            directory: {
                title: 'Install location',
                description:
                    'Choose the folder where VRCX-Pro will be installed.',
                label: 'Destination folder',
                browse: 'Browse…',
                hint: 'Changing the folder does not move existing %AppData%\\VRCX data.'
            },
            options: {
                title: 'Setup options',
                description: 'Choose shortcuts and post-install behavior.',
                desktop: 'Desktop shortcut',
                desktop_hint: 'Create a VRCX-Pro shortcut on the desktop',
                start_menu: 'Start menu shortcut',
                start_menu_hint: 'Add VRCX-Pro to the Start menu',
                run_after: 'Run VRCX-Pro when finished',
                run_after_hint: 'Launch the app as soon as setup completes',
                target: 'Install to'
            },
            progress: {
                title: 'Installing',
                description: 'Copying files and applying configuration…',
                preparing: 'Preparing…'
            },
            finish: {
                title: 'Installation complete',
                description: 'VRCX-Pro has been installed successfully.',
                launching: ' The app will start shortly.',
                location: 'Location',
                uninstall_note:
                    'To uninstall, use Windows Apps & features or run uninstall.exe in the install folder.',
                done: 'Finish'
            },
            actions: {
                back: 'Back',
                next: 'Next',
                install: 'Install',
                cancel: 'Cancel'
            },
            errors: {
                install_failed: 'Installation failed.',
                load_failed: 'Failed to load the installer UI.'
            }
        }
    },
    'zh-CN': {
        installer: {
            dialog_description: '安装 VRCX-Pro',
            welcome: {
                title: '欢迎安装 VRCX-Pro',
                subtitle: '本向导将引导你完成安装。',
                note: '继续前请关闭正在运行的 VRCX-Pro。',
                path_hint: '默认安装到 {path}，可在下一步更改。',
                continue: '继续',
                quit: '退出'
            },
            directory: {
                title: '安装位置',
                description: '选择 VRCX-Pro 的安装文件夹。',
                label: '目标文件夹',
                browse: '浏览…',
                hint: '更改目录不会迁移已有的 %AppData%\\VRCX 数据。'
            },
            options: {
                title: '安装选项',
                description: '选择快捷方式与安装完成后的动作。',
                desktop: '桌面快捷方式',
                desktop_hint: '在桌面创建 VRCX-Pro 快捷方式',
                start_menu: '开始菜单快捷方式',
                start_menu_hint: '在开始菜单中添加 VRCX-Pro',
                run_after: '安装完成后运行',
                run_after_hint: '安装结束后立即启动 VRCX-Pro',
                target: '安装到'
            },
            progress: {
                title: '正在安装',
                description: '正在复制文件并完成配置…',
                preparing: '正在准备…'
            },
            finish: {
                title: '安装完成',
                description: 'VRCX-Pro 已成功安装。',
                launching: '即将启动应用。',
                location: '安装位置',
                uninstall_note:
                    '如需卸载，请在 Windows「应用和功能」中操作，或运行安装目录下的 uninstall.exe。',
                done: '完成'
            },
            actions: {
                back: '上一步',
                next: '下一步',
                install: '安装',
                cancel: '取消'
            },
            errors: {
                install_failed: '安装失败。',
                load_failed: '安装界面加载失败。'
            }
        }
    },
    'zh-TW': {
        installer: {
            dialog_description: '安裝 VRCX-Pro',
            welcome: {
                title: '歡迎安裝 VRCX-Pro',
                subtitle: '本嚮導將引導你完成安裝。',
                note: '繼續前請關閉正在執行的 VRCX-Pro。',
                path_hint: '預設安裝到 {path}，可在下一步變更。',
                continue: '繼續',
                quit: '結束'
            },
            directory: {
                title: '安裝位置',
                description: '選擇 VRCX-Pro 的安裝資料夾。',
                label: '目標資料夾',
                browse: '瀏覽…',
                hint: '變更目錄不會移轉既有的 %AppData%\\VRCX 資料。'
            },
            options: {
                title: '安裝選項',
                description: '選擇捷徑與安裝完成後的動作。',
                desktop: '桌面捷徑',
                desktop_hint: '在桌面建立 VRCX-Pro 捷徑',
                start_menu: '開始功能表捷徑',
                start_menu_hint: '在開始功能表中加入 VRCX-Pro',
                run_after: '安裝完成後執行',
                run_after_hint: '安裝結束後立即啟動 VRCX-Pro',
                target: '安裝到'
            },
            progress: {
                title: '正在安裝',
                description: '正在複製檔案並完成設定…',
                preparing: '正在準備…'
            },
            finish: {
                title: '安裝完成',
                description: 'VRCX-Pro 已成功安裝。',
                launching: ' 即將啟動應用程式。',
                location: '安裝位置',
                uninstall_note:
                    '如需解除安裝，請在 Windows「應用程式與功能」中操作，或執行安裝目錄下的 uninstall.exe。',
                done: '完成'
            },
            actions: {
                back: '上一步',
                next: '下一步',
                install: '安裝',
                cancel: '取消'
            },
            errors: {
                install_failed: '安裝失敗。',
                load_failed: '安裝介面載入失敗。'
            }
        }
    }
};
