import './bootstrapUpdaterNet'
import { app, BrowserWindow, globalShortcut, ipcMain } from 'electron'
import { createWindow, cleanup, toggleSearchWindow, getMainWindow } from './window'
import { setupIPC } from './ipc'
import { setupAutoUpdater } from './updater'
import { setupMenu } from './menu'
import { setupTray, destroyTray } from './tray'
import { initAppErrorLogging } from './appErrorLog'

initAppErrorLogging()
import { startExtensionServer, stopExtensionServer, EXTENSION_SERVER_DEFAULT_PORT } from './extensionServer'
import { startGatewayServer, stopGatewayServer } from './gatewayServer'
import { ensureCliSymlink, ensureCliToken } from './cliAuth'
import { initDB, closeDB } from './sqlitedb/db'
import { migrateLegacyTagsToDefinitions } from './sqlitedb/tags'
import { versionNotice } from './versionNotice'
import { existsSync } from 'fs'
import { join } from 'path'
import { getDataRoot, ensureDefaultDataRootPreference } from './dataPaths'
import { store } from './store'
import { syncAgentSkillsFromCustomPaths } from './skillPathSync'
import { syncPromptsFromCustomPaths } from './promptPathSync'
import { startSkillWatcher, stopSkillWatcher } from './skillWatcher'

// 处理应用生命周期
let mainWindow: BrowserWindow | null = null

/** 启动时从设置中的自定义路径同步入库的 Agent Skill 条数（计入列表刷新） */
let startupPathSyncImported = 0

function initializeApp() {
  // 设置 IPC 处理器
  setupIPC()

  // 注册查询启动导入状态的 IPC handler（保留自定义路径同步导入的刷新通知）
  ipcMain.handle('default-data:check', () => {
    if (startupPathSyncImported === 0) {
      return { success: true, data: null }
    }
    return {
      success: true,
      data: {
        prompts: 0,
        skills: startupPathSyncImported,
        subAgents: 0,
      },
    }
  })

  // 创建窗口
  app.whenReady().then(async () => {
    ensureDefaultDataRootPreference()
    // 初始化 SQLite 数据库（同步建表，嵌入式无连接延迟）
    const notice = versionNotice(app.getPath('userData'), app.getVersion(), existsSync(join(getDataRoot(), 'promptman.db')))
    ipcMain.handle('app:versionNotice', (event, seen?: string) => {
      if (event.sender !== getMainWindow()?.webContents || event.senderFrame !== event.sender.mainFrame) return null
      if (seen && seen === notice.get()) notice.acknowledge()
      return notice.get()
    })
    initDB()

    mainWindow = createWindow()

    // 设置应用菜单（async，读取语言设置）
    setupMenu().catch((err) => console.error('[Menu] setupMenu error:', err))

    setupTray()

    // 初始化自动更新
    setupAutoUpdater()

    // 注册全局快捷键（Cmd+Shift+P 或 Ctrl+Shift+P）
    const shortcut = process.platform === 'darwin' ? 'Command+Shift+P' : 'Control+Shift+P'
    const ret = globalShortcut.register(shortcut, () => {
      toggleSearchWindow()
    })

    if (!ret) {
      console.error('注册全局快捷键失败:', shortcut)
    } else {
      console.log('全局快捷键注册成功:', shortcut)
    }

    // CLI 支持:确保回环鉴权 token(~/.promptman/cli-token)存在,并尽力建立
    // ~/.local/bin/promptman 软链。失败仅告警,不阻塞启动。
    try {
      ensureCliToken()
      ensureCliSymlink()
    } catch (err) {
      console.warn('[Cli] ensureCliToken / ensureCliSymlink 失败(不阻塞启动):', err)
    }

    // 启动扩展 API 服务（供 Chrome 插件调用：筛选与插入提示词）
    startExtensionServer(EXTENSION_SERVER_DEFAULT_PORT)

    // 启动 Agent 统一网关（enabled/settings 决定是否监听；失败仅告警，不阻塞启动）
    startGatewayServer().then((port) => {
      if (port === 0) console.log('[Gateway] 启动跳过（网关未启用）或端口不可用')
    }).catch((err) => {
      console.warn('[Gateway] 启动失败（不阻塞启动）:', err)
    })

    try {
      const pathSync = await syncAgentSkillsFromCustomPaths()
      startupPathSyncImported = pathSync.imported
    } catch (err) {
      console.warn('[SkillPathSync] Startup sync failed:', err)
    }

    // 启动同步成功后开启外部目录实时监听（失败仅告警，不阻塞启动）
    try {
      await startSkillWatcher()
    } catch (err) {
      console.warn('[SkillWatcher] Start failed:', err)
    }

    let startupPromptSyncImported = 0
    try {
      const settings = await store.getSettings()
      if (settings.prompts?.autoScanOnStartup !== false) {
        const promptSync = await syncPromptsFromCustomPaths()
        startupPromptSyncImported = promptSync.imported
      }
    } catch (err) {
      console.warn('[PromptPathSync] Startup sync failed:', err)
    }

    try {
      migrateLegacyTagsToDefinitions()
    } catch (e) {
      console.warn('[Tags] Post-startup migration:', e)
    }

    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      const prompts = startupPromptSyncImported
      const skills = startupPathSyncImported
      if (prompts > 0 || skills > 0) {
        win.webContents.send('default-data:seeded', { prompts, skills, subAgents: 0 })
      }
    }

    app.on('activate', () => {
      // macOS: 点击 dock 图标时重新创建窗口
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createWindow()
      }
    })
  })

  // 所有窗口关闭时退出应用 (macOS 除外)
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })

  // 应用退出前清理
  app.on('before-quit', () => {
    stopSkillWatcher()
    destroyTray()
    stopExtensionServer()
    stopGatewayServer()
    closeDB()
    cleanup()
  })

  // 应用退出时清理
  app.on('will-quit', () => {
    cleanup()
  })
}

// 初始化应用
initializeApp()

