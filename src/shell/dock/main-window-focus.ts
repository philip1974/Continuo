// 用户入口把面板 / 选择器打开在主窗、而系统焦点在 dockview popout 子窗(从子窗经菜单 / 命令面板 / 热键触发 ⇧⌘F、⌘,、新终端…)
// → 激活主窗,焦点与打开的东西在同一窗口(VSCode:辅助窗口里 ⇧⌘F 打开主窗的搜索视图并聚焦主窗)。不激活的话面板内容在主窗
// 拿到 DOM 焦点,接着输入的字却进了子窗的编辑器 / 终端。renderer 的 window.focus() 无用户激活时不激活窗口,经 main(window:focus)。
// 反方向同理(activateWindow):从主窗把焦点交给子窗里的编辑器 / 面板(打开文件落进子窗组、大纲定位、重新显示子窗里的面板)→
// 经 main 激活该子窗(window:focus 带 popoutName;VSCode editorPart.activateGroup → hostService.moveTop、editorGroupView
// hostService.focus 同样经主进程)。
// 只在用户发起时激活窗口:程序来源(插件 output.show / dock.openPanel / editor.openFile / 执行宿主命令、agent 驱动的调试停下)在
// withoutWindowActivation 里发起,不激活窗口(插件 / agent 不抢系统焦点);其中把焦点交给另一窗口里的编辑器(插件打开文件)照
// VSCode editorPart.activateGroup → hostService.moveTop 只把该窗口移到最上层(raiseWindow),面板 / 视图不动窗口(VSCode openView
// 不调 hostService)。用户调试操作引起的停下见 focusWindowOnBreak。
// BDD: src/__tests__/popout-picker/

import { coApi } from '@/lib/co-api';
import { getPopoutDocuments } from './popout-documents';

let programmaticDepth = 0;

/**
 * 以「程序来源」同步运行 fn:期间(含 fn 同步部分里记下的编辑器焦点意图,见 captureEditorFocusIntent;布局恢复前排队的面板入口,
 * 见 runWhenDockLayoutReady)不激活任何窗口 —— 面板 / 编辑器照常显示、DOM 焦点照旧,只是不把另一个窗口拉到前台(聚焦另一窗口里的
 * 编辑器时该窗口只移到最上层,见 raiseWindow)。只覆盖同步段:异步入口须在第一个 await 之前记下来源(captureEditorFocusIntent /
 * isWindowActivationSuppressed),await 之后按记下的来源行事(如后退 / 重新打开已关闭的编辑器、debug.store control)。
 */
export function withoutWindowActivation<T>(fn: () => T): T {
  programmaticDepth += 1;
  try {
    return fn();
  } finally {
    programmaticDepth -= 1;
  }
}

/** 此刻是否在 withoutWindowActivation 里(程序来源)。 */
export function isWindowActivationSuppressed(): boolean {
  return programmaticDepth > 0;
}

/** 有 popout 子窗获焦时激活主窗;主窗本就获焦 / 没有子窗 / 程序来源 → 无操作。 */
export function focusMainWindowFromPopout(): void {
  if (programmaticDepth > 0) return;
  if (!getPopoutDocuments().some((doc) => doc.hasFocus())) return;
  // 激活失败只是焦点留在子窗(原状),不打扰用户
  coApi.window.focus().catch(() => undefined);
}

/**
 * 用户入口把焦点交给 win(主窗或某个 popout 子窗)里的目标时,让该窗口成为系统焦点窗口。该窗口已获焦、或本应用没有任何窗口
 * 获焦(用户在别的应用里,不抢)/ 程序来源 → 无操作。只给用户入口用(遵循调用方已有的「是否聚焦」判断,如 shouldRestoreFocus)。
 */
export function activateWindow(win: Window | null | undefined): void {
  if (programmaticDepth > 0 || !win || win.document.hasFocus()) return;
  if (win === window) {
    focusMainWindowFromPopout();
    return;
  }
  const popouts = getPopoutDocuments();
  if (!popouts.includes(win.document) || win.name === '') return;
  if (!document.hasFocus() && !popouts.some((doc) => doc.hasFocus())) return;
  coApi.window.focus({ popoutName: win.name }).catch(() => undefined);
}

/**
 * 程序来源把焦点交给 win 里的编辑器时:只把 win 移到最上层,系统焦点窗口不变(VSCode `hostService.moveTop`:只有一个窗口时不操作;
 * 用户在别的窗口打的字仍落在那里)。win 已获焦 → 无操作。
 */
export function raiseWindow(win: Window | null | undefined): void {
  if (!win || win.document.hasFocus()) return;
  const popouts = getPopoutDocuments();
  if (popouts.length === 0) return;
  if (win === window) {
    coApi.window.focus({ mode: 'moveTop' }).catch(() => undefined);
    return;
  }
  if (!popouts.includes(win.document) || win.name === '') return;
  coApi.window.focus({ popoutName: win.name, mode: 'moveTop' }).catch(() => undefined);
}

/**
 * VSCode `debug.focusWindowOnBreak`(默认 true;debugSession.ts handleStop):停下后本应用没有任何窗口获焦(用户在别的应用里)→
 * 强制激活主窗(`hostService.focus(mainWindow, { mode: FocusMode.Force })`);已有窗口获焦 → 无操作。
 */
export function focusWindowOnBreak(): void {
  if (document.hasFocus() || getPopoutDocuments().some((doc) => doc.hasFocus())) return;
  coApi.window.focus({ mode: 'force' }).catch(() => undefined);
}
