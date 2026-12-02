import { useCallback, useEffect, useState } from 'react';
import { LazyMotion, MotionConfig } from 'motion/react';
import { ThemeProvider } from '@/theme';
import { WindowBackgroundSync } from '@/theme/WindowBackgroundSync';
import { DockShell } from './dock/DockShell';
import { TerminalSessionsSync } from './dock/TerminalSessionsSync';
import { Splash } from './decor/Splash';
import { ExplorerSidebar } from './ExplorerSidebar';
import { IconSidebar } from './IconSidebar';
import { PopoutHost } from './PopoutHost';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';
import { useCommandPaletteHotkey } from '@/plugins/command-palette/useCommandPaletteHotkey';
import { useCommandHotkeys } from '@/plugins/command-palette/useCommandHotkeys';
import { useExternalFileSync } from '@/panels/Editor/useExternalFileSync';
import { useExternalSyncRootWatch } from '@/panels/Editor/useExternalSyncRootWatch';
import { PickerModals } from './PickerModals';
import { ScreencastHost } from './screencast/ScreencastHost';
import { useQuickOpenHotkey } from '@/plugins/quick-open/useQuickOpenHotkey';
import { PermissionPrompt } from '@/plugins/permissions/PermissionPrompt';
import { PluginFailureNotifier } from '@/plugins/PluginFailureNotifier';
import { AgentAuthPrompt } from './AgentAuthPrompt';
import { AgentAuthPopoutHint } from './AgentAuthPopoutHint';
import { WorkspaceTrustModal } from './workspace-trust/WorkspaceTrust';
import { coApp } from '@/plugins/co-app';
import { coApi } from '@/lib/co-api';
import { isPopoutWindow } from '@/lib/popout-mode';
import { hasFiles } from '@/lib/window-drop';
import {
  useWorkspaceStore,
  waitForWorkspaceRootRestored,
} from '@/stores/workspace.store';
import { notifyRootWhenHydrated } from './notify-root-when-hydrated';
import { runPendingMenuCommand, useMenuCommands } from './menu-commands';
import { NotificationsProvider } from '@/notifications/NotificationsProvider';
import { ToastViewport } from '@/notifications/ToastViewport';
import { LanguageFromSettings } from '@/plugins/settings/LanguageFromSettings';
import { EditorFontFromSettings } from '@/plugins/settings/EditorFontFromSettings';
import { WorkbenchLayoutFromSettings } from './workbench-layout';
import { RestoreWindowsFromSettings } from '@/plugins/settings/RestoreWindowsFromSettings';
import { ZoomLevelFromSettings } from '@/plugins/settings/ZoomLevelFromSettings';
import { openOsFilesDrop } from './os-files-drop-open';

function MainApp() {
  // 性能:Splash 只遮住布局恢复期,布局就绪即移除(此前另有 600ms 最短展示,布局 80ms 就绪也要
  // 再白等 ~500ms 才可交互)。
  // onLayoutReady 由 DockShell 在「布局恢复 + 终端首个快照已 reconcile」后报(事件式屏障,带安全上限)。
  const [layoutReady, setLayoutReady] = useState(false);

  // 全局 ⌘P / Ctrl+P 触发 Quick Open(文件搜索,VSCode 同款)
  useQuickOpenHotkey();
  // 全局 ⌘⇧P / Ctrl+Shift+P 触发命令面板(让位给 Quick Open)
  useCommandPaletteHotkey();
  // 全局 commands 注册的 hotkey 监听 + 派发(M-Plugin v1.6 补漏)
  useCommandHotkeys(coApp.commands);
  // 应用菜单项即命令(文件 → 打开文件夹… ⌘O):main 请求本窗执行
  useMenuCommands(coApp.commands);
  // 外部文件同步挂在常驻 MainApp(每窗口一次),不放在懒加载的 EditorPanel:打开文件到 Editor chunk
  // 挂载之间的外部修改否则会因订阅尚不存在而永久漏掉。hook 只依赖 editor store + coApi.fs。
  useExternalFileSync();
  // 同步所需的 workspace root watcher 不绑在可见文件树上(侧栏启动即关闭时文件树不挂载、不装 watcher)。
  useExternalSyncRootWatch();

  // workspace.root 变化 → 通知 main 维护 windowId→root 映射,供 MCP agent
  // terminal_create_session 路径 cwd 回退使用。
  // race(R46):initExplorerPersistence 是 fire-and-forget,首帧 root=null(hydrate 未完成)。若
  // 立即 notifyRoot(null) 写进 main 的 window→root map,hydrate 前 MCP/agent 建终端(未显式传 cwd)
  // 会从空 map 回退成无 workspaceRoot 的全局终端 / 错误 cwd。门控:等 root 恢复
  //(waitForWorkspaceRootRestored;只需 root,不等编辑器 tab 恢复读盘)再推,且 await 后读**最新** root
  //(getState)而非首帧捕获值。恢复后该 Promise 立即 resolve,正常 root 变更无延迟。renderer 自身新建
  // 终端用同一门控(createUserTerminal)。
  const workspaceRoot = useWorkspaceStore((s) => s.root);
  useEffect(() => {
    let cancelled = false;
    void notifyRootWhenHydrated({
      waitHydrated: waitForWorkspaceRootRestored,
      getRoot: () => useWorkspaceStore.getState().root,
      notifyRoot: (root) => coApi.window.notifyRoot(root),
      isCancelled: () => cancelled,
    });
    return () => {
      cancelled = true;
    };
  }, [workspaceRoot]);

  // 拖文件夹到当前窗口 → 换 workspace(VSCode 同款,issue #23 衍生 UX)。
  // 拖入普通文件 → 在活动编辑器组打开(VSCode 同;编辑器面板 / 编辑器内容已处理的文件不再打开,见 os-file-drop)。
  // 落在编辑器组上由 dockview 放置区处理(按落点拆分,同一个 openOsFilesDrop),不到这里。
  // dragover 必 preventDefault,否则浏览器拒绝触发 drop。
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      // 只对 file drop 类型 prevent — 不影响 internal drag(dockview tab 拖动等)。
      // 边界(E224):用共享 hasFiles(早停索引遍历 + 类型守卫),不裸 types.includes('Files')。
      if (hasFiles(e.dataTransfer)) {
        e.preventDefault();
      }
    };
    const onDrop = (e: DragEvent) => openOsFilesDrop(e);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  const onLayoutReady = useCallback(() => setLayoutReady(true), []);
  // 布局就绪后执行 main 为本窗口排队的菜单命令(macOS 关光窗口后的 新建文本文件 / 打开最近,见 runPendingMenuCommand)。
  useEffect(() => {
    if (layoutReady) void runPendingMenuCommand(coApp.commands);
  }, [layoutReady]);
  const showSplash = !layoutReady;

  return (
    <>
      <TerminalSessionsSync />
      <RestoreWindowsFromSettings />
      <ZoomLevelFromSettings />
      <div className="flex h-dvh w-dvw flex-col bg-canvas text-fg">
        <TitleBar />
        {/* main 地标只给 dock 区(编辑器所在;VSCode workbench.ts 只有编辑器 part 是 role=main,活动栏 / 侧栏 role=none),
            活动栏与侧栏不嵌在 main 里。Continuo 的编辑器与终端 / 搜索等面板共用同一个 dock,无法只框出编辑器组 → 整个 dock 区。 */}
        <div className="flex min-h-0 flex-1">
          <IconSidebar />
          <ExplorerSidebar />
          <main className="min-w-0 flex-1">
            <DockShell onLayoutReady={onLayoutReady} />
          </main>
        </div>
        <StatusBar />
      </div>
      <PickerModals commands={coApp.commands} />
      <PermissionPrompt />
      <AgentAuthPrompt />
      {/* 授权弹窗显示期间,popout 子窗里提示到主窗口应答(子窗不能批准) */}
      <AgentAuthPopoutHint />
      <WorkspaceTrustModal />
      {/* 插件激活 / 渲染失败主动 error 通知(BDD: plugin-failure-notify) */}
      <PluginFailureNotifier />
      {/* 开发人员: 切换屏幕录制模式(BDD: src/__tests__/screencast-mode/) */}
      <ScreencastHost />
      {showSplash && <Splash />}
    </>
  );
}

// 首屏包体积:组件统一用轻量 m.*,完整特性集 domMax(动画 / 手势 / 拖拽 / layout,~115KB)异步加载,
// 不进 main-app 静态图。layoutId(SharedTab 强调条滑动)需要 layout 特性,故用 domMax 而非
// domAnimation。strict:残留 motion.* 会在渲染时直接报错。特性加载完成前 m.* 按 initial 渲染,
// 动画晚一帧开始。模块求值即开始加载(不等首次 commit 后 LazyMotion 的 effect),与首屏渲染并行。
const motionFeatures = import('./motion-features').then((mod) => mod.domMax);
const loadMotionFeatures = () => motionFeatures;

export function App() {
  return (
    <ThemeProvider>
      <WindowBackgroundSync />
      <LanguageFromSettings />
      <EditorFontFromSettings />
      <WorkbenchLayoutFromSettings />
      <NotificationsProvider>
        <ToastViewport />
        <LazyMotion features={loadMotionFeatures} strict>
          <MotionConfig reducedMotion="user">
            {isPopoutWindow() ? <PopoutHost /> : <MainApp />}
          </MotionConfig>
        </LazyMotion>
      </NotificationsProvider>
    </ThemeProvider>
  );
}
