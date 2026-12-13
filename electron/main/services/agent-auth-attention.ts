// agent 授权弹窗的「让用户看得到」(第 139 轮)。弹窗只在请求所属的主窗显示(fail-closed:popout 子窗不挂弹窗、不能批准,
// 见 agent-auth.service pickAuthTargetWindow);agent 终端弹出到子窗后,子窗盖住主窗中央的弹窗,用户看不到也无任何提示。
// - 系统焦点在该主窗自己的 popout 子窗(主窗被子窗盖住)→ 主窗 moveTop:只调层叠顺序、不改键盘焦点(agent 不抢焦点;同插件
//   来源的确认框落在别的窗口时 moveTop 的既有约定,VSCode nativeHostMainService.moveWindowTop)。焦点在别的主窗 / 别的应用 → 不动
//   层叠(不把另一个工作区的窗口压住、不跨应用抢前台)。
//   主窗最小化 / 不可见 → 不 moveTop(无效,也不还原:agent 不抢),只闪烁。
// - 主窗未获焦 → flashFrame(macOS Dock 图标弹跳、Windows 任务栏闪烁),请求结算时停止。
// 渲染端另在该主窗的 popout 子窗里显示非模态提示条(src/shell/AgentAuthPopoutHint.tsx)。
// BDD: src/__tests__/agent-auth-service/(T20)

import { BrowserWindow } from 'electron';
import { menuCommandTargetWindow } from '../lib/menu-command';
import type { AgentAuthAttention } from './agent-auth.service';

export const agentAuthAttention: AgentAuthAttention = {
  show(win) {
    const focused = BrowserWindow.getFocusedWindow();
    if (focused === win || win.isDestroyed()) return () => undefined;
    // 最小化 / 不可见的主窗 moveTop 无效,agent 也不该把它还原到前台 → 只闪烁(用户点子窗提示条「转到主窗口」才还原)
    if (focused !== null && menuCommandTargetWindow(focused) === win && !agentAuthAttention.hidden(win)) win.moveTop();
    win.flashFrame(true);
    return () => {
      if (!win.isDestroyed()) win.flashFrame(false);
    };
  },
  // 最小化 / 隐藏(含 macOS 隐藏应用)的窗口里的弹窗用户看不到。
  hidden: (win) => win.isDestroyed() || win.isMinimized() || !win.isVisible(),
};
