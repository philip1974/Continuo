import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  buildRecentRoots,
  useWorkspaceStore,
} from '../../stores/workspace.store';

beforeEach(() => {
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
});

describe('workspace.store', () => {
  it('初态:root null,recentRoots 空', () => {
    const s = useWorkspaceStore.getState();
    expect(s.root).toBeNull();
    expect(s.recentRoots).toEqual([]);
  });

  it('setRoot(/a):root 与 recentRoots 同步', () => {
    useWorkspaceStore.getState().setRoot('/a');
    const s = useWorkspaceStore.getState();
    expect(s.root).toBe('/a');
    expect(s.recentRoots).toEqual(['/a']);
  });

  it('setRoot 切到新路径:LRU 在前', () => {
    useWorkspaceStore.getState().setRoot('/a');
    useWorkspaceStore.getState().setRoot('/b');
    expect(useWorkspaceStore.getState().recentRoots).toEqual(['/b', '/a']);
  });

  it('setRoot 重复同 path:不重复 LRU', () => {
    useWorkspaceStore.getState().setRoot('/a');
    useWorkspaceStore.getState().setRoot('/a');
    expect(useWorkspaceStore.getState().recentRoots).toEqual(['/a']);
  });

  it('setRoot 重复当前 path 且 recentRoots 已规范时不触发订阅', () => {
    useWorkspaceStore.getState().setRoot('/a');
    const recentRoots = useWorkspaceStore.getState().recentRoots;
    const listener = vi.fn();
    const unsub = useWorkspaceStore.subscribe(listener);

    try {
      useWorkspaceStore.getState().setRoot('/a');
      expect(listener).not.toHaveBeenCalled();
      expect(useWorkspaceStore.getState().recentRoots).toBe(recentRoots);
    } finally {
      unsub();
    }
  });

  // VSCode workspacesHistoryMainService 按 extUriBiasedIgnorePathCase 去重:非 Linux 忽略大小写,保留最新写法;
  // 与 main promoteRecentRoot 同口径。
  it.each([
    ['MacIntel', ['/u/real', '/x']],
    ['Win32', ['/u/real', '/x']],
    ['Linux x86_64', ['/u/real', '/u/Real', '/x']],
  ])('buildRecentRoots(%s):只差大小写的同一文件夹非 Linux 去重,保留最新写法', (platform, expected) => {
    const desc = Object.getOwnPropertyDescriptor(navigator, 'platform');
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
    try {
      expect(buildRecentRoots(['/u/Real', '/x'], '/u/real')).toEqual(expected);
      // 已在首位但列表里另有只差大小写的旧项 → 同样去重
      expect(buildRecentRoots(['/u/real', '/u/Real', '/x'], '/u/real')).toEqual(expected);
      // 只差 Unicode 规范化(对话框给盘上的 NFD、命令行给 NFC):macOS 去重(其文件系统不区分);Windows / Linux 是两项(NTFS / ext4 区分)
      const nfd = '/u/cafe\u0301';
      const nfc = '/u/caf\u00e9';
      expect(buildRecentRoots([nfd, '/x'], nfc)).toEqual(platform === 'MacIntel' ? [nfc, '/x'] : [nfc, nfd, '/x']);
    } finally {
      if (desc) Object.defineProperty(navigator, 'platform', desc);
      else Reflect.deleteProperty(navigator, 'platform');
    }
  });

  it('buildRecentRoots 当前 root 已在首位且列表已规范时复用原引用', () => {
    const recentRoots = ['/a', '/b', '/c'];

    expect(buildRecentRoots(recentRoots, '/a')).toBe(recentRoots);
  });

  it('setRoot 已在 recent 中的旧 path:提到最前', () => {
    useWorkspaceStore.getState().setRoot('/a');
    useWorkspaceStore.getState().setRoot('/b');
    useWorkspaceStore.getState().setRoot('/a');
    expect(useWorkspaceStore.getState().recentRoots).toEqual(['/a', '/b']);
  });

  it('setRoot 更新 recentRoots 单次遍历,不通过 map/filter 中间数组', () => {
    const recentRoots = ['/a', '', '   ', '/b', '/c'];
    useWorkspaceStore.setState({ root: '/a', recentRoots });
    const mapSpy = vi.spyOn(recentRoots, 'map');
    const filterSpy = vi.spyOn(recentRoots, 'filter');

    try {
      useWorkspaceStore.getState().setRoot('/b');

      expect(mapSpy).not.toHaveBeenCalled();
      expect(filterSpy).not.toHaveBeenCalled();
      expect(useWorkspaceStore.getState().recentRoots).toEqual([
        '/b',
        '/a',
        '/c',
      ]);
      expect(buildRecentRoots.toString()).not.toContain('.push(');
    } finally {
      mapSpy.mockRestore();
      filterSpy.mockRestore();
    }
  });

  // 上限 6 = 当前文件夹 + 欢迎页列出的 5 个(VSCode 欢迎页先排除当前文件夹再取 5)
  it('LRU 上限 6,超出截断', () => {
    const set = useWorkspaceStore.getState().setRoot;
    set('/1'); set('/2'); set('/3'); set('/4'); set('/5'); set('/6'); set('/7');
    expect(useWorkspaceStore.getState().recentRoots).toEqual([
      '/7', '/6', '/5', '/4', '/3', '/2',
    ]);
  });

  it('setRoot(null):root 置空,recentRoots 不动', () => {
    useWorkspaceStore.getState().setRoot('/a');
    useWorkspaceStore.getState().setRoot(null);
    const s = useWorkspaceStore.getState();
    expect(s.root).toBeNull();
    expect(s.recentRoots).toEqual(['/a']);
  });

  it('setRoot(null) 已经是 null 时不触发订阅', () => {
    const listener = vi.fn();
    const unsub = useWorkspaceStore.subscribe(listener);

    try {
      useWorkspaceStore.getState().setRoot(null);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsub();
    }
  });

  it('markRootRestored 已置位时 no-op,不触发订阅(重复调用)', () => {
    useWorkspaceStore.setState({ rootRestored: true });
    const listener = vi.fn();
    const unsub = useWorkspaceStore.subscribe(listener);

    try {
      useWorkspaceStore.getState().markRootRestored();
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsub();
    }
  });
});
