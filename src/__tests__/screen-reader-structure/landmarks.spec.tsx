// @vitest-environment jsdom
// BDD: screen-reader-structure 第 6 条 —— 地标:main 只框 dock 区(编辑器所在),活动栏与侧栏不嵌在 main 里
//(VSCode workbench.ts 只有编辑器 part 是 role=main,活动栏 / 侧栏 role=none)。侧栏本身不作 complementary 地标见
// sidebar-not-landmark.spec.tsx;真实 AX 树由 e2e screen-reader-structure.spec.ts 核对。
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const hoisted = vi.hoisted(() => ({ Null: () => null }));

vi.mock('../../shell/dock/DockShell', () => ({ DockShell: () => <div data-workbench-part="dock" /> }));
vi.mock('../../shell/ExplorerSidebar', () => ({ ExplorerSidebar: () => <div data-workbench-part="sidebar" /> }));
vi.mock('../../shell/IconSidebar', () => ({ IconSidebar: () => <div data-workbench-part="activitybar" /> }));
vi.mock('../../shell/dock/TerminalSessionsSync', () => ({ TerminalSessionsSync: hoisted.Null }));
vi.mock('../../shell/StatusBar', () => ({ StatusBar: hoisted.Null }));
vi.mock('../../shell/TitleBar', () => ({ TitleBar: hoisted.Null }));
vi.mock('../../shell/AgentAuthPrompt', () => ({ AgentAuthPrompt: hoisted.Null }));
vi.mock('@/plugins/command-palette/CommandPalette', () => ({ CommandPalette: hoisted.Null }));
vi.mock('@/plugins/command-palette/useCommandPaletteHotkey', () => ({ useCommandPaletteHotkey: () => {} }));
vi.mock('@/plugins/command-palette/useCommandHotkeys', () => ({ useCommandHotkeys: () => {} }));
vi.mock('@/panels/Editor/useExternalFileSync', () => ({ useExternalFileSync: () => {} }));
vi.mock('@/panels/Editor/useExternalSyncRootWatch', () => ({ useExternalSyncRootWatch: () => {} }));
vi.mock('@/plugins/quick-open/QuickOpenModal', () => ({ QuickOpenModal: hoisted.Null }));
vi.mock('@/plugins/quick-open/useQuickOpenHotkey', () => ({ useQuickOpenHotkey: () => {} }));
vi.mock('@/plugins/permissions/PermissionPrompt', () => ({ PermissionPrompt: hoisted.Null }));
vi.mock('@/plugins/co-app', () => ({ coApp: { commands: {}, settingItems: { get: () => undefined } } }));
vi.mock('@/shell/menu-commands', () => ({ useMenuCommands: () => {}, runPendingMenuCommand: async () => {} }));
vi.mock('@/lib/co-api', () => ({ coApi: { window: { notifyRoot: vi.fn(), onMenuCommand: () => () => {} } } }));
vi.mock('@/lib/popout-mode', () => ({ isPopoutWindow: () => false }));
vi.mock('../../shell/notify-root-when-hydrated', () => ({ notifyRootWhenHydrated: () => Promise.resolve() }));
vi.mock('@/plugins/settings/LanguageFromSettings', () => ({ LanguageFromSettings: hoisted.Null }));
vi.mock('@/notifications/ToastViewport', () => ({ ToastViewport: hoisted.Null }));
vi.mock('@/notifications/NotificationsProvider', () => ({
  NotificationsProvider: ({ children }: { children: ReactNode }) => children,
}));

import { App } from '../../shell/App';

afterEach(() => cleanup());

describe('工作区地标', () => {
  it('只有一个 main,框住 dock 区;活动栏与侧栏在 main 之外', () => {
    render(<App />);
    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    const main = mains[0]!;
    expect(main.querySelector('[data-workbench-part="dock"]')).not.toBeNull();
    expect(main.querySelector('[data-workbench-part="sidebar"]')).toBeNull();
    expect(main.querySelector('[data-workbench-part="activitybar"]')).toBeNull();
    expect(document.querySelector('[data-workbench-part="sidebar"]')?.closest('main')).toBeNull();
  });
});
