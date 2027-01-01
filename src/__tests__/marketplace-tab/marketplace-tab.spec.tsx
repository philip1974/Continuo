// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, cleanup, waitFor, act, within } from '@testing-library/react';

vi.mock('../../marketplace/fetcher', () => ({
  MARKETPLACE_NETWORK: 'MARKETPLACE_NETWORK',
  fetchMarketplaceIndex: vi.fn(),
  fetchPluginManifest: vi.fn().mockResolvedValue({
    id: '_',
    name: '_',
    version: '0.0.0',
  }),
}));

// getMgr 配置「假 manager」;UI 经 getUserPluginManager 拿到的是包成可订阅形态的那一个。
const { getMgr } = vi.hoisted(() => ({ getMgr: vi.fn() }));
vi.mock('../../plugins/PluginManager', async () => {
  const { asSubscribableManager } = await import('../plugins-tab-content/fake-user-plugin-manager');
  return {
    getUserPluginManager: () => asSubscribableManager(getMgr()),
    setUserPluginManager: vi.fn(),
  };
});

import {
  _resetLmApiForTest,
  captureLmApi,
} from '../../lib/co-api';
import { notifyUserPluginListChanged } from '../plugins-tab-content/fake-user-plugin-manager';
import {
  buildUpdateVersionMap,
  formatDateAt,
  isNewAccountCreatedAt,
  MarketplaceTab,
  marketplaceReviewSortButtonClassName,
  marketplaceTagButtonClassName,
} from '../../marketplace/MarketplaceTab';
import { setLocale as setI18nLocale, t } from '@/i18n';
import { fetchMarketplaceIndex, fetchPluginManifest } from '../../marketplace/fetcher';
import { useUpdateStore, type AvailableUpdate } from '../../marketplace/update-store';
import { useReviewsStore } from '../../marketplace/reviews-store';
import { _resetPendingInstallsForTest } from '../../plugins/pending-installs-store';
import { _resetInstallOpsForTest, useInstallOps } from '../../plugins/install-ops-store';
import { announcedTexts, resetAnnouncer } from '../_helpers/announced';
import { MARKETPLACE_REPO_SLUG } from '../../../electron/shared/marketplace-channels';
import type { PluginAggregateRating, Review } from '../../marketplace/reviews-types';
import type { MarketplaceEntry } from '../../marketplace/types';

const fetchIndexMock = fetchMarketplaceIndex as unknown as ReturnType<typeof vi.fn>;
const fetchManifestMock = fetchPluginManifest as unknown as ReturnType<typeof vi.fn>;

function entry(over: Partial<MarketplaceEntry> & { id: string }): MarketplaceEntry {
  const base: MarketplaceEntry = {
    id: over.id,
    name: over.id,
    description: 'd',
    author: 'me',
    repo: `me/${over.id}`,
    branch: 'main',
    tags: [],
    verified: false,
  };
  return { ...base, ...over };
}

function installApi(installFromGit: ReturnType<typeof vi.fn>): void {
  Object.defineProperty(window, 'api', {
    value: { plugins: { installFromGit } },
    writable: true,
    configurable: true,
  });
  captureLmApi();
}

beforeEach(() => {
  resetAnnouncer();
  _resetLmApiForTest();
  fetchIndexMock.mockReset();
  // 还原全局默认:远程 manifest 版本 0.0.0(各 test 默认不触发"有更新")
  fetchManifestMock.mockReset();
  fetchManifestMock.mockResolvedValue({ id: '_', name: '_', version: '0.0.0' });
  getMgr.mockReset();
  _resetPendingInstallsForTest(); // 待重启记录是会话级模块 store,用例间隔离
  _resetInstallOpsForTest(); // 进行中 / 结果消息 / 待确认同为会话级 store
  // 挂载时 MarketplaceTab 会 refresh 可用更新(见 marketplace-reviews-lazy-fetch);这里各用例直接设定 remoteVersions,
  // refresh 置为 no-op 以免按 mock 的远端清单覆盖用例设定。
  useUpdateStore.setState({
    remoteVersions: new Map(),
    dismissed: new Map(),
    refresh: async () => ({ ok: true, failed: 0 }),
  });
  useReviewsStore.setState({
    byPid: new Map(),
    loading: false,
    error: null,
    unavailable: false,
    lastFetchedAt: null,
  });
});

describe('MarketplaceTab — className helpers', () => {
  it('评论排序按钮使用稳定 REVIEW_SORTS,不在 render 中创建数组', () => {
    const src = readFileSync(join(process.cwd(), 'src/marketplace/MarketplaceTab.tsx'), 'utf8');

    expect(src).toContain('const REVIEW_SORTS: readonly ReviewSort[]');
    expect(src).toContain('REVIEW_SORTS.map');
    expect(src).not.toContain("(['newest', 'helpful'] as const).map");
  });

  it('搜索框 placeholder label 复用,aria-label 与 placeholder 不重复查 catalog', () => {
    const src = readFileSync(join(process.cwd(), 'src/marketplace/MarketplaceTab.tsx'), 'utf8');

    expect(src).toContain('const searchPlaceholderLabel = t(');
    expect(src).toContain('aria-label={searchPlaceholderLabel}');
    expect(src).toContain('placeholder={searchPlaceholderLabel}');
    expect(src).not.toContain("aria-label={t('marketplace.search_placeholder')}");
    expect(src).not.toContain("placeholder={t('marketplace.search_placeholder')}");
  });

  it('tag/sort toggle className 不通过数组 join 重建', () => {
    const joinSpy = vi.spyOn(Array.prototype, 'join');

    try {
      expect(marketplaceTagButtonClassName(true)).toContain(
        'border-accent bg-accent text-canvas',
      );
      expect(marketplaceTagButtonClassName(false)).toContain(
        'border-line bg-panel text-fg-muted hover:bg-hover hover:text-fg',
      );
      expect(marketplaceReviewSortButtonClassName(true)).toContain(
        'bg-accent/20 text-accent',
      );
      expect(marketplaceReviewSortButtonClassName(false)).toContain(
        'hover:bg-hover',
      );
      expect(joinSpy).not.toHaveBeenCalled();
    } finally {
      joinSpy.mockRestore();
    }
  });
});

describe('MarketplaceTab — update version map helper', () => {
  it('空 updates 复用稳定空 Map', () => {
    expect(buildUpdateVersionMap([])).toEqual(new Map());
    expect(buildUpdateVersionMap([])).toBe(buildUpdateVersionMap([]));
  });

  it('非空 updates 单趟构建 id → version Map', () => {
    const updates: AvailableUpdate[] = [
      { id: 'a', to: '2.0.0' },
      { id: 'b', to: '3.0.0' },
    ];

    expect(buildUpdateVersionMap(updates)).toEqual(
      new Map([
        ['a', '2.0.0'],
        ['b', '3.0.0'],
      ]),
    );
  });
});

describe('MarketplaceTab — review date helpers', () => {
  it('formatDateAt 使用传入 now 快照,不自行读取 Date.now', () => {
    const dateNowSpy = vi.spyOn(Date, 'now');

    try {
      expect(formatDateAt('2026-01-01T00:00:00.000Z', Date.parse('2026-01-01T00:03:00.000Z'))).toContain('3');
      expect(dateNowSpy).not.toHaveBeenCalled();
    } finally {
      dateNowSpy.mockRestore();
    }
  });

  // 运行中改 process.env.TZ 只在 POSIX 上切换时区(Windows 上不生效)
  it.skipIf(process.platform === 'win32')('超过 30 天显示本地日期(不是 UTC 日期:UTC 23:30 在东八区已是次日)', () => {
    const saved = process.env.TZ;
    process.env.TZ = 'Asia/Shanghai';
    try {
      expect(formatDateAt('2024-03-01T23:30:00Z', Date.parse('2024-06-01T00:00:00Z'))).toBe('2024-03-02');
      process.env.TZ = 'America/Los_Angeles';
      expect(formatDateAt('2024-03-01T05:00:00Z', Date.parse('2024-06-01T00:00:00Z'))).toBe('2024-02-29');
    } finally {
      if (saved === undefined) delete process.env.TZ;
      else process.env.TZ = saved;
    }
  });

  it('isNewAccountCreatedAt 不可解析日期保守视为新账号', () => {
    expect(
      isNewAccountCreatedAt(
        'not-a-date',
        Date.parse('2026-01-08T00:00:00.000Z'),
      ),
    ).toBe(true);
    expect(
      isNewAccountCreatedAt(
        '2026-01-01T00:00:00.000Z',
        Date.parse('2026-01-08T00:00:01.000Z'),
      ),
    ).toBe(false);
  });
});

afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
  vi.restoreAllMocks();
});

describe('MarketplaceTab — load 状态', () => {
  it('loading → 显示 spinner', () => {
    fetchIndexMock.mockReturnValue(new Promise(() => {})); // 永不 resolve
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    // Spinner 是个 svg / div,我们检查它存在(没有具体卡片)
    expect(container.textContent).not.toContain('显示');
  });

  // a11y(A104,I16 升级):初始加载态从「Spinner 泛化 aria-label」升级为 role=status 容器播报
  // 具体「正在加载插件市场」文本(Spinner aria-hidden)。locale=zh 断言具体加载文案在 live region。
  it('a11y · 初始加载 → role=status 播报具体加载文本 + Spinner aria-hidden', () => {
    setI18nLocale('zh');
    try {
      fetchIndexMock.mockReturnValue(new Promise(() => {}));
      installApi(vi.fn());
      const { container } = render(<MarketplaceTab />);
      const status = container.querySelector('[role="status"]');
      expect(status).not.toBeNull();
      expect(status!.textContent).toContain('正在加载插件市场');
      // Spinner 标 aria-hidden,不再泛化 Loading 双播报
      expect(status!.querySelector('[aria-hidden="true"]')).not.toBeNull();
    } finally {
      setI18nLocale('zh');
    }
  });

  it('error → 「✘ 拉取索引失败」', async () => {
    fetchIndexMock.mockRejectedValue(new Error('offline'));
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('拉取索引失败');
      expect(container.textContent).toContain('offline');
    });
  });

  // a11y(A66,A41 同族):索引异步加载失败块须 live region(失败=role=alert),焦点在面板/搜索
  // 入口时也能主动播报,否则 SR 用户只感知"无内容"不知是加载失败。
  it('a11y · 索引加载失败 → 错误块在 role=alert', async () => {
    fetchIndexMock.mockRejectedValue(new Error('offline'));
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      const alert = container.querySelector('[role=alert]');
      expect(alert).not.toBeNull();
      expect(alert!.textContent).toContain('拉取索引失败');
    });
  });

  // fetcher / 评论拉取对响应超限 / 形态非法同样抛稳定 code;此前 catalog 缺这两个键,
  // localizeErrorByCode 回退到 message(就是 code 本身)→ 界面直接显示大写 code 字符串。
  it.each([
    ['MARKETPLACE_RESPONSE_TOO_LARGE', 'too large'],
    ['MARKETPLACE_RESPONSE_INVALID', 'malformed'],
  ])('index 加载失败 %s → 本地化文案,不显示原始 code', async (code, text) => {
    setI18nLocale('en');
    try {
      fetchIndexMock.mockRejectedValue(new Error(code));
      installApi(vi.fn());
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => {
        expect(container.textContent).toContain(text);
      });
      expect(container.textContent).not.toContain(code);
    } finally {
      setI18nLocale('zh');
    }
  });

  // i18n(I5):fetcher 对可本地化失败抛稳定 code(MARKETPLACE_INDEX_INVALID),
  // MarketplaceTab 按 errors.<CODE> catalog 渲染。locale=en 显英文,不泄漏中文。
  it('index 加载失败 code 在 catalog + locale=en → 英文文案,不泄漏中文', async () => {
    setI18nLocale('en');
    try {
      fetchIndexMock.mockRejectedValue(new Error('MARKETPLACE_INDEX_INVALID'));
      installApi(vi.fn());
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => {
        // en catalog: 'Remote index is not a valid array'
        expect(container.textContent).toContain('not a valid array');
      });
      expect(container.textContent).not.toContain('数组');
    } finally {
      setI18nLocale('zh');
    }
  });

  // 断网 / HTTP 非 2xx / 超时:fetcher 抛 MARKETPLACE_NETWORK → 三语「无法连接插件市场,请检查网络后重试」,
  // 不泄漏英文原文「Failed to fetch」;HTTP 错误见下一条。
  it.each([
    ['zh', /无法连接插件市场/],
    ['en', /Can't reach the plugin marketplace/],
    ['ko', /플러그인 마켓플레이스에 연결할 수 없습니다/],
  ] as const)('%s:网络失败 → 本地化「无法连接插件市场」,不显示 Failed to fetch / 原始 code', async (locale, text) => {
    setI18nLocale(locale);
    try {
      fetchIndexMock.mockRejectedValue(
        Object.assign(new Error('MARKETPLACE_NETWORK'), { cause: new TypeError('Failed to fetch') }),
      );
      installApi(vi.fn());
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => expect(container.textContent).toMatch(text));
      expect(container.textContent).not.toContain('Failed to fetch');
      expect(container.textContent).not.toContain('MARKETPLACE_NETWORK');
    } finally {
      setI18nLocale('zh');
    }
  });

  // 第七十三轮审计 A5:HTTP 错误是服务器回了错误,不是连不上 —— 不说成网络问题,也不在句末标点后再拼「:HTTP 503」
  it('HTTP 非 2xx → 「插件市场返回错误(HTTP 503)」,不说无法连接', async () => {
    fetchIndexMock.mockRejectedValue(Object.assign(new Error('MARKETPLACE_NETWORK'), { status: 503 }));
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('插件市场返回错误（HTTP 503）'));
    expect(container.textContent).not.toContain('无法连接插件市场');
  });

  // 「从 Git URL 安装」不依赖市场索引:索引加载中 / 失败 / 为空时也须可用(此前只在成功分支渲染,断网时整段消失)。
  it.each([
    ['加载中', () => fetchIndexMock.mockReturnValue(new Promise(() => {}))],
    ['失败', () => fetchIndexMock.mockRejectedValue(new Error('MARKETPLACE_NETWORK'))],
    ['空索引', () => fetchIndexMock.mockResolvedValue([])],
    ['有条目', () => fetchIndexMock.mockResolvedValue([entry({ id: 'a' })])],
  ])('索引%s → 仍渲染「从 Git URL 安装」段', async (_l, arrange) => {
    arrange();
    installApi(vi.fn());
    const { container, findAllByText } = render(<MarketplaceTab />);
    expect(await findAllByText('从 Git URL 安装')).toHaveLength(1);
    expect(container.querySelector('input[placeholder^="https://github.com/"]')).not.toBeNull();
  });

  it('ok 但 entries 空 → 「暂无插件」+ 仓库链接', async () => {
    fetchIndexMock.mockResolvedValue([]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('暂无插件');
    });
  });

  // a11y:加载成功但为空也是异步结果,焦点在原控件时须播报。空态与内容同次出现,自身作 live region 多数读屏不播 → 只静态显示,
  // 经常驻播报区 assertive 播一次(VSCode extensionsViews updateBody:消息 aria.alert)。
  it('a11y · 索引为空 → 空态静态显示,经常驻播报区 assertive 播报', async () => {
    fetchIndexMock.mockResolvedValue([]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('暂无插件'));
    const empty = Array.from(container.querySelectorAll('div')).find((d) => d.firstChild?.textContent === t('marketplace.empty_index_prefix'))!;
    expect(empty.closest('[role], [aria-live]')).toBeNull();
    expect(empty.querySelector('[role], [aria-live]')).toBeNull();
    expect(announcedTexts('assertive')).toEqual([`${t('marketplace.empty_index_prefix')} ${MARKETPLACE_REPO_SLUG}`]);
  });
});

describe('MarketplaceTab — 列表 + 计数', () => {
  it('ok + 多 entries → 渲染卡片 + 「显示 N / 共 M」', async () => {
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'a', name: 'A', tags: ['ui'] }),
      entry({ id: 'b', name: 'B', tags: ['lang'] }),
    ]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
      expect(container.textContent).toContain('B');
    });
    expect(container.textContent).toMatch(/显示\s*2\s*\/\s*共\s*2/);
    // a11y(A55):结果摘要(shown/total)须在 live region(role=status)播报筛选数量变化。
    const statuses = Array.from(container.querySelectorAll('[role=status]'));
    expect(statuses.some((s) => /显示\s*2\s*\/\s*共\s*2/.test(s.textContent ?? ''))).toBe(
      true,
    );
  });

  it('读取已安装 id 时不对 listAll 快照先 map 成中间数组', async () => {
    const installedSnapshot = [
      { id: 'a', manifest: { id: 'a', name: 'A', version: '1.0.0' } },
    ];
    getMgr.mockReturnValue({ listAll: () => installedSnapshot });
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    installApi(vi.fn());

    const mapSpy = vi.spyOn(Array.prototype, 'map');
    try {
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => {
        expect(container.textContent).toContain('A');
      });
      const mapCallsOnInstalled = mapSpy.mock.contexts.filter(
        (ctx) => ctx === installedSnapshot,
      ).length;
      expect(mapCallsOnInstalled).toBe(0);
    } finally {
      mapSpy.mockRestore();
    }
  });

  it('构建更新版本索引时不对 available updates 先 map 成中间数组', () => {
    const updatesSnapshot: readonly AvailableUpdate[] = [{ id: 'a', to: '2.0.0' }];
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    try {
      expect(buildUpdateVersionMap(updatesSnapshot).get('a')).toBe('2.0.0');
      const mapCallsOnUpdates = mapSpy.mock.contexts.filter(
        (ctx) => ctx === updatesSnapshot,
      ).length;
      expect(mapCallsOnUpdates).toBe(0);
    } finally {
      mapSpy.mockRestore();
    }
  });

  // a11y(A3,A1 同族):Marketplace 搜索框须有 aria-label 可访问名(屏幕阅读器),
  // placeholder 无参数 → 复用作 aria-label。locale-无关:aria-label 非空且 == placeholder。
  it('a11y · Marketplace 搜索 Input 有 aria-label 可访问名', async () => {
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    const input = container.querySelector(
      'input[placeholder^="搜索插件"]',
    ) as HTMLInputElement;
    expect(input).not.toBeNull();
    const ariaLabel = input.getAttribute('aria-label') ?? '';
    expect(ariaLabel.length).toBeGreaterThan(0);
    expect(ariaLabel).toBe(input.getAttribute('placeholder'));
  });

  it('搜索过滤 → 减少卡片', async () => {
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'foo', name: 'Foo Plugin' }),
      entry({ id: 'bar', name: 'Bar Plugin' }),
    ]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('Foo Plugin');
    });
    const input = container.querySelector(
      'input[placeholder^="搜索插件"]',
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'foo' } });
    expect(container.textContent).toContain('Foo Plugin');
    expect(container.textContent).not.toContain('Bar Plugin');
  });

  // a11y(A72,A70 同族装饰符号):卡片仓库外链的 ↗ 须 aria-hidden,不混进链接可访问名。
  it('a11y · 卡片仓库外链 ↗ 在 aria-hidden span 内', async () => {
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    const repoLink = container.querySelector(
      'a[href="https://github.com/me/a"]',
    ) as HTMLAnchorElement | null;
    expect(repoLink).not.toBeNull();
    expect(repoLink!.textContent).toContain('me/a');
    const arrow = Array.from(repoLink!.querySelectorAll('span')).find((s) =>
      (s.textContent ?? '').includes('↗'),
    );
    expect(arrow).toBeTruthy();
    expect(arrow!.getAttribute('aria-hidden')).toBe('true');
  });

  it('过滤后空 → 「没有匹配的插件」', async () => {
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    const input = container.querySelector(
      'input[placeholder^="搜索插件"]',
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(container.textContent).toContain('没有与「zzz」匹配的插件');
  });

  // 无结果给下一步:只有搜索词时说明「没有与「x」匹配」并给「清除搜索」,不提并不存在的标签筛选;
  // 有选中标签时才提标签,并给「清除筛选」(有搜索词时同时给「清除搜索」)。
  it('仅搜索词无结果 → 文案带搜索词、不提标签筛选;「清除搜索」恢复列表并聚焦搜索框', async () => {
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A', tags: ['ui'] })]);
    installApi(vi.fn());
    const { container, getByRole, queryByRole } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    const input = container.querySelector('input[placeholder^="搜索插件"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(container.textContent).toContain(t('marketplace.no_match_query', { query: 'zzz' }));
    expect(container.textContent).not.toContain(t('marketplace.no_match'));
    expect(queryByRole('button', { name: t('marketplace.clear_filter') })).toBeNull();
    fireEvent.click(getByRole('button', { name: t('marketplace.clear_search') }));
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(container.textContent).not.toContain(t('marketplace.no_match_query', { query: 'zzz' }));
  });

  it('有选中标签且无结果 → 提示换搜索词或清除标签;「清除筛选」与「清除搜索」都在', async () => {
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'a', name: 'A', tags: ['ui'] }),
      entry({ id: 'b', name: 'B', tags: ['lang'] }),
    ]);
    installApi(vi.fn());
    const { container, getByRole, getAllByRole } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(getByRole('button', { name: 'ui' }));
    const input = container.querySelector('input[placeholder^="搜索插件"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'B' } });
    expect(container.textContent).toContain(t('marketplace.no_match'));
    expect(getByRole('button', { name: t('marketplace.clear_search') })).toBeTruthy();
    // 空态里的「清除筛选」(标签行另有一个同名按钮)
    const clears = getAllByRole('button', { name: t('marketplace.clear_filter') });
    expect(clears.length).toBe(2);
    fireEvent.click(clears[clears.length - 1]!);
    expect(container.textContent).toContain('B');
    expect(getByRole('button', { name: 'ui' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('tag 过滤 + 清除按钮', async () => {
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'a', name: 'A', tags: ['ui'] }),
      entry({ id: 'b', name: 'B', tags: ['lang'] }),
    ]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    // 找到 tag 按钮(包含 'ui' 文本)并点击
    const uiTagBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent?.trim() === 'ui')!;
    expect(uiTagBtn).toBeDefined();
    // a11y(A8):tag filter toggle 须用 aria-pressed 暴露选中态(active 只改 className)。
    expect(uiTagBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(uiTagBtn);
    expect(uiTagBtn.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('A');
    expect(container.textContent).not.toContain('B');

    // 清除按钮出现
    const clearBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '清除筛选')!;
    fireEvent.click(clearBtn);
    expect(container.textContent).toContain('B');
  });

  // 标签行「清除筛选」只在有选中标签时渲染,清除后随之卸载 → 焦点交回搜索框(同空态「清除筛选」;
  // VSCode clearExtensionsSearchResults 后 focus 搜索框),不掉到 body。
  it('标签行「清除筛选」清除后焦点回搜索框', async () => {
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'a', name: 'A', tags: ['ui'] }),
      entry({ id: 'b', name: 'B', tags: ['lang'] }),
    ]);
    installApi(vi.fn());
    const { container, getByRole, queryByRole } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(getByRole('button', { name: 'ui' }));
    const clearBtn = getByRole('button', { name: t('marketplace.clear_filter') });
    clearBtn.focus();
    fireEvent.click(clearBtn);
    expect(queryByRole('button', { name: t('marketplace.clear_filter') })).toBeNull();
    const input = container.querySelector('input[placeholder^="搜索插件"]') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
  });

  // 卡片首字头像取首个非空白的完整字素:emoji(代理对)、组合字符不拆半;前导空白跳过;全空白给通用占位。
  it('卡片首字头像:emoji / 前导空格 / 组合字符取完整首字素,全空白显示占位', async () => {
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'p1', name: '🧩 Puzzle' }),
      entry({ id: 'p2', name: '  spaced' }),
      entry({ id: 'p3', name: 'éclair' }),
      entry({ id: 'p4', name: '👍🏽 Thumbs' }),
      entry({ id: 'p5', name: '   ' }),
    ]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('Puzzle'));
    const avatars = Array.from(container.querySelectorAll('[data-marketplace-avatar]')).map((a) => a.textContent);
    expect(avatars).toEqual(['🧩', 's', 'é', '👍🏽', '?']);
  });

  // a11y(A98,A97 同族):Popular tags 筛选组须 role=group + aria-labelledby 关联组名。
  it('a11y · tag 筛选组有 role=group + aria-labelledby 关联 Popular tags 标签', async () => {
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'a', name: 'A', tags: ['ui'] }),
      entry({ id: 'b', name: 'B', tags: ['lang'] }),
    ]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    const group = container.querySelector('[role=group][aria-labelledby]');
    expect(group).not.toBeNull();
    const labelId = group!.getAttribute('aria-labelledby')!;
    const label = container.querySelector(`[id="${labelId}"]`);
    expect(label).not.toBeNull();
    expect((label!.textContent ?? '').length).toBeGreaterThan(0);
    // tag toggle 按钮在该组内
    expect(group!.querySelectorAll('button[aria-pressed]').length).toBeGreaterThan(0);
  });
});

describe('MarketplaceTab — 安装按钮', () => {
  // a11y(A94,A93 同族):卡片安装 loading 须 aria-busy + 视觉隐藏 role=status 播报「安装中」。
  it('a11y · 卡片安装 loading → 按钮 aria-busy + role=status 播报安装中', async () => {
    // 永不 resolve → 保持 installing 态
    const installFromGit = vi.fn().mockReturnValue(new Promise(() => {}));
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    const installBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '安装')!;
    fireEvent.click(installBtn);
    await waitFor(() => {
      const busyBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.getAttribute('aria-busy') === 'true');
      expect(busyBtn).toBeDefined();
    });
    const statuses = Array.from(container.querySelectorAll('[role=status]'));
    expect(statuses.some((s) => (s.textContent ?? '').includes('安装中'))).toBe(true);
  });

  // 全新安装撞 EEXIST(别的窗口已装、本窗口列表里没有,待重启记录不跨窗口):如实说明已安装、重启后加载,而非报
  // 「文件已存在」(本窗口没有它,用户无法「卸载后再装」)。
  it('卡片安装返回 EEXIST → 提示已安装、重启后加载(非错误)', async () => {
    const installFromGit = vi.fn().mockResolvedValue({ ok: false, code: 'EEXIST', message: 'exists' });
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'Alpha' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('Alpha'));
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装')!,
    );
    await waitFor(() => expect(container.textContent).toContain('Alpha 已安装 — 若尚未出现在插件列表中'));
    expect(container.textContent).not.toContain('文件已存在');
    expect(container.querySelector('[role=alert]')?.textContent ?? '').not.toContain('Alpha 已安装');
  });

  // race(R8):卡片安装 handler 须同步 in-flight 闸门 —— 同一事件循环内双击(render disabled 尚未
  // 生效)不得启动两次 installFromGit(主进程双 clone,第二个 EEXIST 覆盖成功为失败)。
  it('R8 卡片安装同 tick 双击 → installFromGit 只调一次(同步单飞)', async () => {
    const installFromGit = vi.fn().mockReturnValue(new Promise(() => {})); // 永不 resolve,保持 busy
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    const installBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '安装')!;
    // 单 act 内连续两次 raw click:中间不 flush re-render → disabled 尚未生效,两次 onClick 都派发。
    await act(async () => {
      installBtn.click();
      installBtn.click();
    });
    expect(installFromGit).toHaveBeenCalledTimes(1);
  });

  // a11y(A93,A51 同族):reviews 刷新 loading 是瞬时状态,须 aria-busy + 视觉隐藏 role=status 播报。
  it('a11y · reviews 刷新 loading → 按钮 aria-busy + role=status 播报刷新中', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    // 直接置 reviews loading 态(模拟刷新进行中)
    act(() => {
      useReviewsStore.setState({ loading: true });
    });
    const refreshBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => (b.getAttribute('title') ?? '').includes('重新拉评分'));
    expect(refreshBtn!.getAttribute('aria-busy')).toBe('true');
    // 视觉隐藏 role=status 输出「刷新中」
    const statuses = Array.from(container.querySelectorAll('[role=status]'));
    expect(statuses.some((s) => (s.textContent ?? '').includes('刷新中'))).toBe(true);
  });

  // a11y(A92,A88 同族):maintainer badge 的 🛡 catalog 已去符号,JSX 用 aria-hidden span 渲染。
  it('a11y · maintainer badge 🛡 在 aria-hidden span(可读文本无符号)', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map([
          [
            'a',
            {
              pluginId: 'a',
              count: 1,
              avg: 5,
              reviews: [
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'hi',
                  author: { handle: 'philip1974', avatarUrl: '', createdAt: '2000-01-01' },
                  url: 'https://x/1',
                  createdAt: '2020-01-01',
                  thumbsUp: 0,
                },
              ],
            },
          ],
        ]),
      });
    });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(
      container.querySelector('button[aria-expanded]') as HTMLButtonElement,
    );
    const shield = Array.from(
      container.querySelectorAll('span[aria-hidden="true"]'),
    ).find((s) => (s.textContent ?? '').includes('🛡'));
    expect(shield).toBeTruthy();
    expect(container.textContent).toContain('维护者');
  });

  // a11y(A91):new-account badge 的 ⚠ aria-hidden + 风险说明从 title-only 改视觉隐藏可读文本。
  it('a11y · new-account badge ⚠ 隐藏 + 风险说明可被 AT 读取', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map([
          [
            'a',
            {
              pluginId: 'a',
              count: 1,
              avg: 5,
              reviews: [
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'hi',
                  // 未来日期 → accountAge 负 → isNewAccount=true(确定性,不依赖当前时间精度)
                  author: { handle: 'newbie', avatarUrl: '', createdAt: '2099-01-01' },
                  url: 'https://x/1',
                  createdAt: '2099-01-01',
                  thumbsUp: 0,
                },
              ],
            },
          ],
        ]),
      });
    });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(
      container.querySelector('button[aria-expanded]') as HTMLButtonElement,
    );
    // badge 容器:含 ⚠ 的 aria-hidden span
    const hiddenWarn = Array.from(
      container.querySelectorAll('span[aria-hidden="true"]'),
    ).find((s) => (s.textContent ?? '').includes('⚠'));
    expect(hiddenWarn).toBeTruthy();
    // 风险说明文本(账号天数)在 DOM 可被 AT 读取(zh: 含「天」)
    expect(container.textContent).toMatch(/天|days|일/);
  });

  // 边界(E270,E253 续 / 信任信号防绕过):author.createdAt 不可解析为日期(如 "not-a-date")→ getTime()
  // 为 NaN → 旧实现 `NaN < NEW_ACCOUNT_MS` 为 false → 新账号 badge 被静默绕过。保守视为新账号 → 仍显 ⚠ badge。
  it('E270 author.createdAt 不可解析 → 仍显新账号 ⚠ badge(不被绕过)', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map([
          [
            'a',
            {
              pluginId: 'a',
              count: 1,
              avg: 5,
              reviews: [
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'hi',
                  // 不可解析日期 → getTime() NaN → 保守视为新账号(防绕过)
                  author: { handle: 'newbie', avatarUrl: '', createdAt: 'not-a-date' },
                  url: 'https://x/1',
                  createdAt: '2020-01-01',
                  thumbsUp: 0,
                },
              ],
            },
          ],
        ]),
      });
    });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(
      container.querySelector('button[aria-expanded]') as HTMLButtonElement,
    );
    const hiddenWarn = Array.from(
      container.querySelectorAll('span[aria-hidden="true"]'),
    ).find((s) => (s.textContent ?? '').includes('⚠'));
    expect(hiddenWarn).toBeTruthy(); // 不可解析 createdAt 仍触发 badge
  });

  it('展开多条 reviews 时 Date.now 不随 review 条数放大', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        lastFetchedAt: 1,
        byPid: new Map([
          [
            'a',
            {
              pluginId: 'a',
              count: 2,
              avg: 5,
              reviews: [
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'one',
                  author: { handle: 'alice', avatarUrl: '', createdAt: '2020-01-01' },
                  url: 'https://x/1',
                  createdAt: '2026-01-01T00:00:00.000Z',
                  thumbsUp: 0,
                },
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'two',
                  author: { handle: 'bob', avatarUrl: '', createdAt: '2020-01-01' },
                  url: 'https://x/2',
                  createdAt: '2026-01-01T00:01:00.000Z',
                  thumbsUp: 0,
                },
              ],
            },
          ],
        ]),
      });
    });
    const nowSpy = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-01-01T00:03:00.000Z'));

    try {
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => expect(container.textContent).toContain('A'));
      nowSpy.mockClear();
      fireEvent.click(
        container.querySelector('button[aria-expanded]') as HTMLButtonElement,
      );

      expect(container.textContent).toContain('one');
      expect(container.textContent).toContain('two');
      expect(nowSpy.mock.calls.length).toBeLessThan(3);
    } finally {
      nowSpy.mockRestore();
    }
  });

  // a11y(A90,A88 同族):刷新评分按钮文本含装饰 ⟳,catalog 已去符号,⟳ 在 aria-hidden span。
  it('a11y · 刷新评分按钮 ⟳ 在 aria-hidden span(可访问名无符号)', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    const refreshBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => (b.getAttribute('title') ?? '').includes('重新拉评分'));
    expect(refreshBtn).toBeDefined();
    const icon = refreshBtn!.querySelector('span[aria-hidden="true"]');
    expect(icon).not.toBeNull();
    expect(icon!.textContent).toContain('⟳');
    // 文本节点(刷新评分)不带符号
    expect(refreshBtn!.textContent).toContain('刷新评分');
  });

  // a11y(A79,A77 同族):多卡片 review 链接可见文本通用(写评论/写第一条),aria-label 须含插件名。
  it('a11y · 卡片 review 链接 aria-label 含插件名(多卡片可区分)', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'a', name: 'Foo' }),
      entry({ id: 'b', name: 'Bar' }),
    ]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('Foo');
    });
    const linkLabels = Array.from(container.querySelectorAll('a'))
      .map((a) => a.getAttribute('aria-label') ?? '')
      .filter(Boolean);
    expect(linkLabels.some((l) => l.includes('Foo'))).toBe(true);
    expect(linkLabels.some((l) => l.includes('Bar'))).toBe(true);
    // a11y(A88):aria-label 用纯文本 catalog,不含装饰 ✏️/↗(符号在 JSX aria-hidden 渲染)。
    for (const l of linkLabels) {
      expect(l).not.toContain('✏️');
      expect(l).not.toContain('↗');
    }
  });

  // a11y(A81,A79 同族):Reviews 展开区「See all in GitHub」链接多卡片同名,aria-label 须含插件名。
  it('a11y · See all in GitHub 链接 aria-label 含插件名', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'Foo' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    const reviews: Review[] = Array.from({ length: 11 }, (_, i) => ({
      pluginId: 'a',
      rating: 5,
      body: 'b' + i,
      author: { handle: 'u', avatarUrl: '', createdAt: '2020-01-01' },
      url: 'https://x/' + i,
      createdAt: '2020-01-01',
      thumbsUp: 0,
    }));
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map<string, PluginAggregateRating>([
          ['a', { pluginId: 'a', count: 11, avg: 5, reviews }],
        ]),
      });
    });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('Foo');
    });
    const expandBtn = container.querySelector(
      'button[aria-expanded]',
    ) as HTMLButtonElement;
    fireEvent.click(expandBtn);
    const seeAll = Array.from(container.querySelectorAll('a')).find(
      (a) =>
        (a.getAttribute('aria-label') ?? '').includes('Foo') &&
        (a.getAttribute('href') ?? '').includes('discussions'),
    );
    expect(seeAll).toBeTruthy();
  });

  // a11y(A77,A75 同族):多卡片安装按钮可见文本通用(都叫「安装」),aria-label 须含插件名以区分。
  it('a11y · 卡片安装按钮 aria-label 含插件名(多卡片可区分)', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'a', name: 'Foo' }),
      entry({ id: 'b', name: 'Bar' }),
    ]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('Foo');
    });
    const installLabels = Array.from(container.querySelectorAll('button'))
      .map((b) => b.getAttribute('aria-label') ?? '')
      .filter((l) => l.includes('安装'));
    expect(installLabels.some((l) => l.includes('Foo'))).toBe(true);
    expect(installLabels.some((l) => l.includes('Bar'))).toBe(true);
  });

  it('未装 → 显「安装」,点击调 installFromGit + pending', async () => {
    const installFromGit = vi.fn().mockResolvedValue({
      ok: true,
      data: { id: 'a', name: 'A', version: '1.0.0' },
    });
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    const installBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '安装')!;
    expect(installBtn).toBeDefined();
    fireEvent.click(installBtn);
    await waitFor(() => {
      // 与更新检查同源:clone entry.branch + main 侧校验 manifest.id == entry.id。
      expect(installFromGit).toHaveBeenCalledWith('https://github.com/me/a.git', false, {
        expectedId: 'a',
        branch: 'main',
      });
    });
    await waitFor(() => {
      expect(container.textContent).toContain('已安装 A v1.0.0');
    });
    // a11y(A44):卡片安装成功结果须经常驻播报区 polite 主动播报(见 result-message)。
    const okStatus = announcedTexts('polite').find((s) => s.includes('已安装 A'));
    expect(okStatus).toBeTruthy();
    // a11y(A87):成功 catalog 已去装饰 ✔,status 播报不含 check mark 噪声。
    expect(okStatus).not.toContain('✔');
  });

  it('install ok=false → 「安装失败:原因」,不带「[code]」', async () => {
    const installFromGit = vi.fn().mockResolvedValue({
      ok: false,
      code: 'CLONE_FAILED',
      message: 'auth required',
    });
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    fireEvent.click(
      Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent === '安装')!,
    );
    await waitFor(() => {
      expect(container.textContent).toContain('安装失败：auth required');
    });
    expect(container.textContent).not.toContain('CLONE_FAILED');
    // a11y(A44):卡片安装失败结果须经常驻播报区 assertive 主动播报(见 result-message)。
    expect(announcedTexts('assertive').some((a) => a.includes('auth required'))).toBe(true);
  });

  // i18n(复查 P1,I1 同族):installFromGit 失败 message 是 main 硬编码中文,经 IPC
  // 原样回传。Marketplace 卡片须按稳定 r.code 经 catalog 翻译,catalog 命中时 en/ko 不得
  // 泄漏中文。(同族兄弟:卡片安装 / 卡片更新 / Git URL 安装段 三处入口。)
  it('install 失败 code 在 catalog(BAD_URL)+ locale=en → 英文文案,不泄漏中文', async () => {
    setI18nLocale('en');
    try {
      const installFromGit = vi.fn().mockResolvedValue({
        ok: false,
        code: 'BAD_URL',
        message: '不支持的 git URL: ftp://x', // main 硬编码中文
      });
      installApi(installFromGit);
      fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => {
        expect(container.textContent).toContain('A');
      });
      fireEvent.click(
        Array.from(
          container.querySelectorAll<HTMLButtonElement>('button'),
        ).find((b) => b.textContent === 'Install')!,
      );
      await waitFor(() => {
        // en catalog: install_failed_code = 'Install failed: {message}',errors.BAD_URL 带 https:// 格式指引
        expect(container.textContent).toContain('Install failed: Invalid URL');
      });
      expect(container.textContent).not.toContain('不支持的 git URL');
      expect(container.textContent).not.toContain('BAD_URL');
      expect(container.textContent).toContain('https://');
    } finally {
      setI18nLocale('zh');
    }
  });

  // a11y(A85):catch 路径 message 不再拼装饰性 ✘(severity 由 isError+role=alert 表达)。
  it('install 抛 → message 含 err 且不含装饰 ✘', async () => {
    const installFromGit = vi.fn().mockRejectedValue(new Error('boom'));
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    fireEvent.click(
      Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent === '安装')!,
    );
    await waitFor(() => {
      expect(container.textContent).toContain('boom');
    });
    // 失败提示 assertive 播报,但文本不含装饰 ✘
    const alert = announcedTexts('assertive').find((a) => a.includes('boom'));
    expect(alert).toBeTruthy();
    expect(alert).not.toContain('✘');
  });
});

describe('MarketplaceTab — 更新按钮', () => {
  // 审计 #2: 更新改为原子覆盖安装(overwrite=true),不再先卸载 —— 卸载成功但
  // 重装失败会丢插件。这里断言点更新不调 uninstall,且 installFromGit 带 overwrite。
  it('updateStore 中有 entry → 显「更新」按钮 → 原子覆盖安装(不卸载)', async () => {
    const installFromGit = vi.fn().mockResolvedValue({
      ok: true,
      data: { id: 'a', name: 'A', version: '2.0.0' },
    });
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    const uninstall = vi.fn().mockResolvedValue(undefined);
    getMgr.mockReturnValue({
      listAll: () => [
        { id: 'a', status: 'enabled', enabledIntent: true, manifest: { id: 'a', name: 'A', version: '1.0.0' } },
      ],
      uninstall,
      reload: vi.fn().mockResolvedValue(undefined),
    });
    useUpdateStore.setState({ remoteVersions: new Map([['a', '2.0.0']]) });

    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    const updateBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent?.includes('更新到'));
    expect(updateBtn).toBeDefined();
    fireEvent.click(updateBtn!);
    await waitFor(() => {
      expect(installFromGit).toHaveBeenCalledWith(
        expect.any(String),
        true,
        expect.objectContaining({ expectedId: expect.any(String), branch: 'main' }),
      );
    });
    // 关键:更新路径不再卸载,避免重装失败丢插件
    expect(uninstall).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(container.textContent).toContain('更新到 A v2.0.0');
    });
  });

  // 第二十二轮 P2-BB / P2-BD(派生后):更新成功 → 乐观 dismiss 让按钮即时收起(防二次覆盖安装),
  // 并主动 reload 推进本地版本;reload 失败时压制仍在,按钮不复活。可用更新由已安装列表现算,不再 refresh 对账。
  it.each([
    ['reload 成功推进本地版本', true],
    ['reload 失败(内存仍旧版)', false],
  ])('更新成功 → 按钮即时收起且不复活:%s', async (_label, reloadOk) => {
    const installFromGit = vi.fn().mockResolvedValue({
      ok: true,
      data: { id: 'a', name: 'A', version: '2.0.0' },
    });
    installApi(installFromGit);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    let localManifest = { id: 'a', name: 'A', version: '1.0.0' };
    const reload = vi.fn().mockImplementation(async () => {
      if (!reloadOk) throw new Error('lock busy');
      localManifest = { id: 'a', name: 'A', version: '2.0.0' };
      notifyUserPluginListChanged();
    });
    getMgr.mockReturnValue({
      listAll: () => [{ id: 'a', status: 'enabled', enabledIntent: true, manifest: localManifest }],
      reload,
    });
    useUpdateStore.setState({ remoteVersions: new Map([['a', '2.0.0']]) });

    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('更新到 v2.0.0');
    });
    fireEvent.click(
      Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent?.includes('更新到'))!,
    );
    await waitFor(() => {
      expect(reload).toHaveBeenCalledWith('a');
    });
    await waitFor(() => {
      expect(container.textContent).toContain('更新到 A v2.0.0');
    });
    expect(container.textContent).not.toContain('更新到 v2.0.0');
  });

  function updateFixture(item: Record<string, unknown>, installFromGit: ReturnType<typeof vi.fn>): void {
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({
      listAll: () => [{ id: 'a', manifest: { id: 'a', name: 'A', version: '1.0.0' }, ...item }],
      reload: vi.fn().mockResolvedValue(undefined),
    });
    useUpdateStore.setState({ remoteVersions: new Map([['a', '2.0.0']]) });
  }
  const updateButton = (container: HTMLElement) =>
    Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      (b.getAttribute('aria-label') ?? '').endsWith('— A'),
    );

  // 同插件页 Git 覆盖更新(720ecda4):热重载按覆盖前的启用意图重激活,不看瞬时 status;禁用的更新后不运行 → 不说「已重新加载」。
  it.each([
    ['enabled', true, true],
    ['failed', true, true],
    ['failed', false, false],
    ['disabled', false, false],
  ] as const)('更新已在列表、状态 %s、启用意图 %s 的插件 →「已重新加载」= %s', async (status, intent, reloaded) => {
    const installFromGit = vi.fn().mockResolvedValue({ ok: true, data: { id: 'a', name: 'A', version: '2.0.0' } });
    updateFixture({ status, ...(intent ? { enabledIntent: true } : {}) }, installFromGit);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('更新到 v2.0.0'));
    fireEvent.click(updateButton(container)!);
    // 等本用例的更新做完(不在途留到下一个用例),取最后一条播报(即卡片当前的结果消息)
    await waitFor(() => {
      expect(installFromGit).toHaveBeenCalledTimes(1);
      expect(useInstallOps.getState().busy.size).toBe(0);
      expect(container.textContent).toContain('A v2.0.0');
    });
    const msg = announcedTexts('polite').at(-1);
    expect(container.textContent).toContain(msg);
    expect(msg!.includes('已重新加载')).toBe(reloaded);
    if (!reloaded) expect(msg).toBe('已更新 A v2.0.0');
  });

  // a11y:更新进行中隐藏 live region 播报「更新中」(与按钮可访问名一致),不说「安装中」。
  it('a11y · 卡片更新进行中 → role=status 播报「更新中」而非「安装中」', async () => {
    updateFixture({ status: 'enabled', enabledIntent: true }, vi.fn().mockReturnValue(new Promise(() => {})));
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('更新到 v2.0.0'));
    fireEvent.click(updateButton(container)!);
    await waitFor(() => expect(updateButton(container)!.getAttribute('aria-busy')).toBe('true'));
    const statuses = Array.from(container.querySelectorAll('[role=status]')).map((s) => s.textContent ?? '');
    expect(statuses).toContain('更新中…');
    expect(statuses.some((s) => s.includes('安装中'))).toBe(false);
  });

  // 设置面板只挂载当前页:更新进行中切到别的设置页(MarketplaceTab 卸载)再回来,进行中状态、单飞闸门与结果消息都还在
  //(此前是组件局部状态:回来后按钮可再点 → 第二次 overwrite 安装,第一次的结果消息丢失)。
  it('更新进行中卸载再挂载 → 仍显示更新中、再点不重复安装;完成后结果消息显示在新挂载的页面', async () => {
    let finish!: (v: unknown) => void;
    const installFromGit = vi.fn().mockReturnValue(new Promise((r) => (finish = r)));
    updateFixture({ status: 'enabled', enabledIntent: true }, installFromGit);
    const first = render(<MarketplaceTab />);
    await waitFor(() => expect(first.container.textContent).toContain('更新到 v2.0.0'));
    fireEvent.click(updateButton(first.container)!);
    await waitFor(() => expect(installFromGit).toHaveBeenCalledTimes(1));
    first.unmount();

    const again = render(<MarketplaceTab />);
    await waitFor(() => expect(updateButton(again.container)).toBeDefined());
    const btn = updateButton(again.container)!;
    expect(btn.textContent).toBe('更新中…');
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      btn.click();
    });
    expect(installFromGit).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish({ ok: true, data: { id: 'a', name: 'A', version: '2.0.0' } });
    });
    await waitFor(() => expect(again.container.textContent).toContain('更新到 A v2.0.0 — 已重新加载'));
  });
});

describe('MarketplaceTab — Git URL 段装已在列表的插件(同插件页流程)', () => {
  const EEXIST = { ok: false, code: 'EEXIST', message: 'exists', details: { id: 'acme.tools', name: 'Acme Tools', version: '1.1.0' } };
  const URL = 'https://github.com/x/acme-tools.git';
  const listed = (version: string) => ({
    id: 'acme.tools',
    status: 'enabled',
    enabledIntent: true,
    manifest: { id: 'acme.tools', name: 'Acme Tools', version },
  });
  async function submit(container: HTMLElement): Promise<HTMLInputElement> {
    await waitFor(() => expect(container.textContent).toContain('从 Git URL 安装'));
    const input = container.querySelector('input[placeholder^="https"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: URL } });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装插件')!,
    );
    return input;
  }
  const dialogButton = (text: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('.wm-modal-content button')).find((b) => b.textContent === text);

  it('版本不同 → 确认「覆盖并更新」;确认后 overwrite 安装并提示已更新,输入框清空', async () => {
    getMgr.mockReturnValue({ listAll: () => [listed('1.0.0')] });
    const installFromGit = vi
      .fn()
      .mockResolvedValueOnce(EEXIST)
      .mockResolvedValueOnce({ ok: true, data: { id: 'acme.tools', name: 'Acme Tools', version: '1.1.0' } });
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a' })]);
    const { container } = render(<MarketplaceTab />);
    const input = await submit(container);
    await waitFor(() => expect(dialogButton('覆盖并更新')).toBeDefined());
    expect(document.querySelector('.wm-modal-content')!.textContent).toContain('「Acme Tools」已安装 v1.0.0');
    expect(container.textContent).not.toContain('若尚未出现在插件列表中');
    fireEvent.click(dialogButton('覆盖并更新')!);
    await waitFor(() => expect(installFromGit).toHaveBeenLastCalledWith(URL, true, { expectedId: 'acme.tools' }));
    await waitFor(() => expect(container.textContent).toContain('已更新 Acme Tools v1.1.0 — 已重新加载'));
    expect(input.value).toBe('');
  });

  it('同版本 → 提示已是最新,不弹确认', async () => {
    getMgr.mockReturnValue({ listAll: () => [listed('1.1.0')] });
    installApi(vi.fn().mockResolvedValue(EEXIST));
    fetchIndexMock.mockResolvedValue([entry({ id: 'a' })]);
    const { container } = render(<MarketplaceTab />);
    await submit(container);
    await waitFor(() => expect(container.textContent).toContain('「Acme Tools」已是最新版本 v1.1.0'));
    expect(document.querySelector('.wm-modal-content')).toBeNull();
  });
});

describe('MarketplaceTab — 评论刷新失败反馈', () => {
  // 第二十二轮 P2-BC:刷新评论失败必须给反馈,否则按钮恢复原样 + 评论区无变化 →
  // 用户无法区分"刷新成功无新评论" vs "刷新失败"。旧实现订阅了 loading 却没读 error。
  it('reviews-store.error 非空 → 渲染错误反馈', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: 'NO_TOKEN: missing token',
      });
    });
    await waitFor(() => {
      expect(container.textContent).toContain('刷新评分失败');
      expect(container.textContent).toContain('NO_TOKEN');
    });
    // a11y(A41):异步刷新失败须 role=alert(live region)主动播报,焦点仍在按钮时也能听到。
    const alert = container.querySelector('[role=alert]');
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toContain('NO_TOKEN');
  });

  // i18n(I12,I5 同族):reviews-fetcher 抛稳定 code(MARKETPLACE_REVIEWS_NO_TOKEN),
  // MarketplaceTab 按 errors.<CODE> catalog 本地化。locale=en 显英文,不泄漏中文。
  it('reviews error 为稳定 code + locale=en → 英文 catalog,不泄漏中文', async () => {
    setI18nLocale('en');
    try {
      installApi(vi.fn());
      fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
      getMgr.mockReturnValue({ listAll: () => [] });
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => {
        expect(container.textContent).toContain('A');
      });
      act(() => {
        useReviewsStore.setState({
          loading: false,
          error: 'MARKETPLACE_REVIEWS_NO_TOKEN',
        });
      });
      await waitFor(() => {
        // en catalog: 'GitHub token not configured in the main process'
        expect(container.textContent).toContain('GitHub token not configured');
      });
      expect(container.textContent).not.toContain('未在主进程');
    } finally {
      setI18nLocale('zh');
    }
  });

  // a11y(A9):reviews 展开/折叠按钮须 aria-expanded 暴露当前展开态(原只用 title+▴/▾)。
  it('a11y · reviews 展开按钮有 aria-expanded 随点击切换', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map([
          [
            'a',
            {
              pluginId: 'a',
              count: 1,
              avg: 5,
              reviews: [
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'great',
                  author: { handle: 'u', avatarUrl: '', createdAt: '2020-01-01' },
                  url: 'https://x',
                  createdAt: '2020-01-01',
                  thumbsUp: 0,
                },
              ],
            },
          ],
        ]),
      });
    });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    const expandBtn = container.querySelector(
      'button[aria-expanded]',
    ) as HTMLButtonElement | null;
    expect(expandBtn).not.toBeNull();
    expect(expandBtn!.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(expandBtn!);
    expect(expandBtn!.getAttribute('aria-expanded')).toBe('true');
  });

  // 边界(E295):avatarUrl 为空时不渲染 <img src="">。浏览器会把空 src 当作当前页 URL,
  // 触发无意义的页面资源请求/警告;旧缓存或异常 store 数据不应放大成网络副作用。
  it('E295 review avatarUrl 为空 → 不渲染空 src 图片', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map([
          [
            'a',
            {
              pluginId: 'a',
              count: 1,
              avg: 5,
              reviews: [
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'great',
                  author: { handle: 'u', avatarUrl: '', createdAt: '2020-01-01' },
                  url: 'https://x',
                  createdAt: '2020-01-01',
                  thumbsUp: 0,
                },
              ],
            },
          ],
        ]),
      });
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => {
        expect(container.textContent).toContain('A');
      });
      fireEvent.click(
        container.querySelector('button[aria-expanded]') as HTMLButtonElement,
      );

      const messages = errorSpy.mock.calls.map((args) => args.join(' '));
      expect(messages.some((m) => m.includes('empty string'))).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  // a11y(A70,A9 同族):展开状态已由 aria-expanded 暴露,视觉三角 ▴/▾ 须 aria-hidden,
  // 否则混进按钮可访问名造成与 expanded 重复的噪声。
  it('a11y · reviews 展开按钮三角 ▴/▾ 标 aria-hidden', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map([
          [
            'a',
            {
              pluginId: 'a',
              count: 1,
              avg: 5,
              reviews: [
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'great',
                  author: { handle: 'u', avatarUrl: '', createdAt: '2020-01-01' },
                  url: 'https://x',
                  createdAt: '2020-01-01',
                  thumbsUp: 0,
                },
              ],
            },
          ],
        ]),
      });
    });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('A');
    });
    const expandBtn = container.querySelector(
      'button[aria-expanded]',
    ) as HTMLButtonElement;
    // 折叠态:三角 ▾ 在 aria-hidden span 内
    const tri = Array.from(expandBtn.querySelectorAll('span')).find((s) =>
      /[▴▾]/.test(s.textContent ?? ''),
    );
    expect(tri).toBeTruthy();
    expect(tri!.getAttribute('aria-hidden')).toBe('true');
    // 展开后符号切换为 ▴ 且仍 aria-hidden
    fireEvent.click(expandBtn);
    const tri2 = Array.from(expandBtn.querySelectorAll('span')).find((s) =>
      /[▴▾]/.test(s.textContent ?? ''),
    );
    expect(tri2!.textContent).toContain('▴');
    expect(tri2!.getAttribute('aria-hidden')).toBe('true');
  });

  // a11y(A36):ReviewItem 的 GitHub 外链是图标-only(仅 ↗),须有 aria-label 可访问名。
  it('a11y · review GitHub 外链有 aria-label(非仅箭头符号)', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map([
          [
            'a',
            {
              pluginId: 'a',
              count: 1,
              avg: 5,
              reviews: [
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'great',
                  author: { handle: 'u', avatarUrl: '', createdAt: '2020-01-01' },
                  url: 'https://github.com/x/y/discussions/1',
                  createdAt: '2020-01-01',
                  thumbsUp: 0,
                },
              ],
            },
          ],
        ]),
      });
    });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(
      container.querySelector('button[aria-expanded]') as HTMLButtonElement,
    );
    const link = container.querySelector(
      'a[href="https://github.com/x/y/discussions/1"]',
    ) as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect((link.getAttribute('aria-label') ?? '').length).toBeGreaterThan(1); // 非仅 ↗

    // a11y(A38):单条 review 星级须有 aria-label(纯 ★/☆ 符号不可读)。展开后应有聚合 +
    // 单条两处带 aria-label 的星级 span(此前仅聚合 1 处)。
    const starSpans = container.querySelectorAll('.text-rating[aria-label]');
    expect(starSpans.length).toBeGreaterThanOrEqual(2);
    // 无 role 的 span 上 aria-label 不构成可访问名(generic 禁用命名)→ 须 role=img(同 PluginRenderBoundary 错误图标)。
    const view = within(container);
    expect(view.getByRole('img', { name: '5 星' }).textContent).toBe('★★★★★');
    // 聚合评分在展开按钮内:按钮可访问名含星级名称而非一串星号。
    expect(view.getByRole('img', { name: '5.0 星' }).closest('button')?.getAttribute('aria-expanded')).toBe('true');
    expect(view.getByRole('button', { name: /^5\.0 星/ }).getAttribute('aria-expanded')).toBe('true');
    // 可见平均分不再重复进可访问名(此前「5.0 星5.0（1 评价）」)。
    expect(view.getByRole('button', { name: '5.0 星（1 评价）' }).textContent).toContain('5.0');
  });

  // a11y(A83,A79 同族):多条 review 的 GitHub 外链须靠作者上下文区分(否则全是 open_in_github)。
  it('a11y · review GitHub 外链 aria-label 含作者(多条可区分)', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    const mk = (handle: string, url: string): Review => ({
      pluginId: 'a',
      rating: 5,
      body: 'b',
      author: { handle, avatarUrl: '', createdAt: '2020-01-01' },
      url,
      createdAt: '2020-01-01',
      thumbsUp: 0,
    });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map<string, PluginAggregateRating>([
          [
            'a',
            {
              pluginId: 'a',
              count: 2,
              avg: 5,
              reviews: [
                mk('alice', 'https://github.com/x/y/discussions/1'),
                mk('bob', 'https://github.com/x/y/discussions/2'),
              ],
            },
          ],
        ]),
      });
    });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(
      container.querySelector('button[aria-expanded]') as HTMLButtonElement,
    );
    const labels = Array.from(container.querySelectorAll('a'))
      .map((a) => a.getAttribute('aria-label') ?? '')
      .filter(Boolean);
    expect(labels.some((l) => l.includes('alice'))).toBe(true);
    expect(labels.some((l) => l.includes('bob'))).toBe(true);
  });

  // a11y(A39,A38 同族):thumbs-up 👍+数字仅视觉,须给 AT 视觉隐藏的本地化文本,emoji aria-hidden。
  it('a11y · review thumbs-up 有 AT 文本 + 👍 aria-hidden', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map([
          [
            'a',
            {
              pluginId: 'a',
              count: 1,
              avg: 5,
              reviews: [
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'great',
                  author: { handle: 'u', avatarUrl: '', createdAt: '2020-01-01' },
                  url: 'https://x',
                  createdAt: '2020-01-01',
                  thumbsUp: 3,
                },
              ],
            },
          ],
        ]),
      });
    });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(
      container.querySelector('button[aria-expanded]') as HTMLButtonElement,
    );
    // 👍 在 aria-hidden 的内层 span(对 AT 隐藏)
    const emojiSpan = Array.from(
      container.querySelectorAll('span[aria-hidden="true"]'),
    ).find((s) => (s.textContent ?? '').includes('👍'));
    expect(emojiSpan).toBeDefined();
    // sr-only 本地化文本(视觉隐藏,position:absolute)含计数,对 AT 可读
    const srOnly = Array.from(container.querySelectorAll('span')).find(
      (s) =>
        s.style.position === 'absolute' && (s.textContent ?? '').includes('3'),
    );
    expect(srOnly).toBeDefined();
  });

  // a11y(A16,A8 同族):展开后排序按钮组(Newest/Helpful)须 aria-pressed 暴露当前排序。
  it('a11y · reviews 排序按钮组有 aria-pressed(单选)随点击切换', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]); // 无 tags → 无 tag toggle 干扰
    getMgr.mockReturnValue({ listAll: () => [] });
    act(() => {
      useReviewsStore.setState({
        loading: false,
        error: null,
        byPid: new Map([
          [
            'a',
            {
              pluginId: 'a',
              count: 1,
              avg: 5,
              reviews: [
                {
                  pluginId: 'a',
                  rating: 5,
                  body: 'great',
                  author: { handle: 'u', avatarUrl: '', createdAt: '2020-01-01' },
                  url: 'https://x',
                  createdAt: '2020-01-01',
                  thumbsUp: 0,
                },
              ],
            },
          ],
        ]),
      });
    });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(
      container.querySelector('button[aria-expanded]') as HTMLButtonElement,
    );
    // 展开后:无 tag 时,带 aria-pressed 的就是 2 个排序按钮,恰一个 true(默认 newest)。
    const sortBtns = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'),
    );
    expect(sortBtns.length).toBe(2);
    const pressed = sortBtns.filter(
      (b) => b.getAttribute('aria-pressed') === 'true',
    );
    expect(pressed.length).toBe(1);
    // 点未选中的那个 → 它变 pressed
    const other = sortBtns.find(
      (b) => b.getAttribute('aria-pressed') === 'false',
    )!;
    fireEvent.click(other);
    expect(other.getAttribute('aria-pressed')).toBe('true');
    // a11y(A97):排序组有 role=group + aria-labelledby 指向含 sort 标签的元素。
    const group = container.querySelector('[role=group][aria-labelledby]');
    expect(group).not.toBeNull();
    const labelId = group!.getAttribute('aria-labelledby')!;
    const label = container.querySelector(`[id="${labelId}"]`);
    expect(label).not.toBeNull();
    expect((label!.textContent ?? '').length).toBeGreaterThan(0);
    // 两个排序按钮在该 group 内
    expect(group!.querySelectorAll('button[aria-pressed]').length).toBe(2);
  });
});

describe('MarketplaceTab — Git URL 安装段', () => {
  it('安装空 URL → 按钮 disabled', async () => {
    fetchIndexMock.mockResolvedValue([entry({ id: 'a' })]);
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('从 Git URL 安装');
    });
    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '安装插件')!;
    expect(btn.disabled).toBe(true);
  });

  it('Git URL 安装成功 → 「✔ 已安装 …」+ url 清空', async () => {
    const installFromGit = vi.fn().mockResolvedValue({
      ok: true,
      data: { id: 'p', name: 'P', version: '0.1.0' },
    });
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('从 Git URL 安装');
    });
    const input = container.querySelector(
      'input[placeholder^="https"]',
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: { value: 'https://github.com/x/p.git' },
    });
    fireEvent.click(
      Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent === '安装插件')!,
    );
    await waitFor(() => {
      expect(installFromGit).toHaveBeenCalledWith(
        'https://github.com/x/p.git',
      );
      expect(container.textContent).toContain('已安装 P v0.1.0');
    });
    expect(input.value).toBe('');
    // a11y(A43):安装成功结果须经常驻播报区 polite 主动播报(见 result-message)。
    expect(announcedTexts('polite').some((s) => s.includes('已安装 P'))).toBe(true);
  });

  it('Git URL 安装返回 EEXIST → 提示已安装、重启后加载(非错误,名称取仓库名)', async () => {
    installApi(vi.fn().mockResolvedValue({ ok: false, code: 'EEXIST', message: 'exists' }));
    fetchIndexMock.mockResolvedValue([entry({ id: 'a' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('从 Git URL 安装'));
    const input = container.querySelector('input[placeholder^="https"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/x/cool-ext.git' } });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装插件')!,
    );
    await waitFor(() => expect(container.textContent).toContain('cool-ext 已安装 — 若尚未出现在插件列表中'));
    expect(container.textContent).not.toContain('文件已存在');
  });

  it('Git URL 安装 EEXIST 带回插件身份(details)→ 提示用插件名而非仓库名', async () => {
    installApi(
      vi.fn().mockResolvedValue({
        ok: false,
        code: 'EEXIST',
        message: 'exists',
        details: { id: 'acme.cool', name: 'Cool Ext', version: '1.0.0' },
      }),
    );
    fetchIndexMock.mockResolvedValue([entry({ id: 'a' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('从 Git URL 安装'));
    const input = container.querySelector('input[placeholder^="https"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://github.com/x/cool-ext.git' } });
    fireEvent.click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === '安装插件')!,
    );
    await waitFor(() => expect(container.textContent).toContain('Cool Ext 已安装 — 若尚未出现在插件列表中'));
  });

  it('Git URL trim 只在输入变化后派生一次,点击安装复用结果', async () => {
    const installFromGit = vi.fn().mockReturnValue(new Promise(() => {}));
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('从 Git URL 安装');
    });
    const input = container.querySelector(
      'input[placeholder^="https"]',
    ) as HTMLInputElement;
    const installBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '安装插件')!;
    const trimSpy = vi.spyOn(String.prototype, 'trim');

    try {
      fireEvent.change(input, {
        target: { value: '  https://github.com/x/p.git  ' },
      });
      expect(installBtn.disabled).toBe(false);
      fireEvent.click(installBtn);

      expect(installFromGit).toHaveBeenCalledWith(
        'https://github.com/x/p.git',
      );
      expect(trimSpy).toHaveBeenCalledTimes(1);
    } finally {
      trimSpy.mockRestore();
    }
  });

  it('Git URL 安装失败 ok=false → 「安装失败:原因」,不带「[code]」', async () => {
    const installFromGit = vi.fn().mockResolvedValue({
      ok: false,
      code: 'X',
      message: 'oops',
    });
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('从 Git URL 安装');
    });
    const input = container.querySelector(
      'input[placeholder^="https"]',
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://x' } });
    fireEvent.click(
      Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent === '安装插件')!,
    );
    await waitFor(() => {
      expect(container.textContent).toContain('安装失败：oops');
    });
    expect(container.textContent).not.toContain('[X]');
    // a11y(A43):安装失败结果须经常驻播报区 assertive 主动播报(见 result-message)。
    expect(announcedTexts('assertive').some((a) => a.includes('oops'))).toBe(true);
  });

  // a11y(A85):Git URL 安装 catch 路径同样不拼 ✘。
  it('Git URL 安装抛 → message 含 err 且不含装饰 ✘', async () => {
    const installFromGit = vi.fn().mockRejectedValue(new Error('disk full'));
    installApi(installFromGit);
    fetchIndexMock.mockResolvedValue([entry({ id: 'a' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => {
      expect(container.textContent).toContain('从 Git URL 安装');
    });
    const input = container.querySelector(
      'input[placeholder^="https"]',
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://x' } });
    fireEvent.click(
      Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent === '安装插件')!,
    );
    await waitFor(() => {
      expect(container.textContent).toContain('disk full');
    });
    const alert = announcedTexts('assertive').find((a) => a.includes('disk full'));
    expect(alert).toBeTruthy();
    expect(alert).not.toContain('✘');
  });
});

describe('MarketplaceTab — 索引加载失败可重试', () => {
  it('失败块有「重试」按钮(不在 alert 区内),点击重新拉取并显示结果', async () => {
    installApi(vi.fn());
    getMgr.mockReturnValue({ listAll: () => [] });
    fetchIndexMock.mockRejectedValueOnce(new Error('offline'));
    fetchIndexMock.mockResolvedValueOnce([entry({ id: 'a', name: 'Alpha' })]);
    const { container, getByRole } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('拉取索引失败'));
    const retry = getByRole('button', { name: '重试' });
    expect(retry.closest('[role=alert]')).toBeNull();
    fireEvent.click(retry);
    await waitFor(() => expect(container.textContent).toContain('Alpha'));
    expect(container.textContent).not.toContain('拉取索引失败');
    expect(fetchIndexMock).toHaveBeenCalledTimes(2);
  });

  it('重试期间回到加载态', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockRejectedValueOnce(new Error('offline'));
    fetchIndexMock.mockReturnValueOnce(new Promise(() => {}));
    const { container, getByRole } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('拉取索引失败'));
    fireEvent.click(getByRole('button', { name: '重试' }));
    await waitFor(() => expect(container.textContent).toContain('正在加载'));
  });
});

// a11y:「重试」按钮随加载态卸载,焦点不能掉到 body。重试中焦点停在加载状态块;成功后移到列表区的搜索框,
// 再次失败移到新的「重试」按钮。首次加载(用户没点重试)不抢焦点。
describe('MarketplaceTab — 重试后焦点不丢', () => {
  it('重试 → 加载中焦点在加载状态块 → 成功后焦点在搜索框', async () => {
    installApi(vi.fn());
    getMgr.mockReturnValue({ listAll: () => [] });
    fetchIndexMock.mockRejectedValueOnce(new Error('offline'));
    let resolveIndex: (v: MarketplaceEntry[]) => void = () => {};
    fetchIndexMock.mockReturnValueOnce(
      new Promise<MarketplaceEntry[]>((r) => {
        resolveIndex = r;
      }),
    );
    const { container, getByRole } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('拉取索引失败'));
    const retry = getByRole('button', { name: '重试' });
    retry.focus();
    fireEvent.click(retry);
    // 焦点在渲染提交后的 effect 里移动:断言放进 waitFor,不赌它与文本同一轮就绪
    await waitFor(() => {
      expect(container.textContent).toContain('正在加载');
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.textContent).toContain('正在加载');
    });
    resolveIndex([entry({ id: 'a', name: 'Alpha' })]);
    await waitFor(() => {
      expect(container.textContent).toContain('Alpha');
      expect(document.activeElement?.tagName).toBe('INPUT');
      expect(container.contains(document.activeElement)).toBe(true);
    });
  });

  it('重试后再次失败 → 焦点在新的「重试」按钮', async () => {
    installApi(vi.fn());
    getMgr.mockReturnValue({ listAll: () => [] });
    fetchIndexMock.mockRejectedValueOnce(new Error('offline'));
    fetchIndexMock.mockRejectedValueOnce(new Error('still offline'));
    const { container, getByRole } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('offline'));
    const first = getByRole('button', { name: '重试' });
    first.focus();
    fireEvent.click(first);
    await waitFor(() => {
      expect(container.textContent).toContain('still offline');
      expect(document.activeElement).toBe(getByRole('button', { name: '重试' }));
    });
  });

  it('首次加载成功(未点重试)不抢焦点', async () => {
    installApi(vi.fn());
    getMgr.mockReturnValue({ listAll: () => [] });
    fetchIndexMock.mockResolvedValueOnce([entry({ id: 'a', name: 'Alpha' })]);
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('Alpha'));
    expect(document.activeElement).toBe(document.body);
  });
});

describe('MarketplaceTab — 未配置 GitHub token 时评分静默降级', () => {
  it('unavailable 且未手动刷新 → 不显示任何错误 / 提示', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    useReviewsStore.setState({ unavailable: true, lastFetchedAt: 1 });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    expect(container.textContent).not.toContain('刷新评分失败');
    expect(container.textContent).not.toContain('GitHub token');
    expect(container.querySelector('[role=alert]')).toBeNull();
  });

  it('手动点「刷新评分」后 unavailable → 中性提示(非错误色,经常驻播报区 polite 播报),无 alert', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
    getMgr.mockReturnValue({ listAll: () => [] });
    const refresh = vi.fn(async () => {
      useReviewsStore.setState({ loading: false, error: null, unavailable: true });
    });
    useReviewsStore.setState({ unavailable: true, lastFetchedAt: 1, refresh });
    const { container, getByRole } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('A'));
    fireEvent.click(getByRole('button', { name: '刷新评分' }));
    await waitFor(() => expect(container.textContent).toContain('评分暂不可用'));
    expect(refresh).toHaveBeenCalledWith(true);
    const hint = Array.from(container.querySelectorAll('div')).find((el) => el.textContent === t('marketplace.reviews.unavailable'))!;
    expect(hint.className).toContain('text-fg-dim');
    expect(hint.className).not.toContain('text-error');
    // 提示与内容同次出现,自身作 live region 多数读屏不播 → 只静态显示,经常驻播报区播一次
    expect(hint.matches('[role], [aria-live]')).toBe(false);
    expect(announcedTexts('polite')).toEqual([t('marketplace.reviews.unavailable')]);
    expect(container.querySelector('[role=alert]')).toBeNull();
  });
});

describe('MarketplaceTab — 卡片窄宽布局', () => {
  function cls(el: Element | null | undefined): string[] {
    return (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  }

  it('卡片按自身宽度排版:头部窄时换行、操作按钮独占一行、头像窄时隐藏', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'com.example.long-plugin-id', name: 'Sample Plugin', verified: true }),
    ]);
    getMgr.mockReturnValue({ listAll: () => [] });
    const { container, getByRole } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('Sample Plugin'));
    const install = getByRole('button', { name: /安装.*Sample Plugin/ });
    const actionBox = install.parentElement!;
    expect(cls(actionBox)).toEqual(expect.arrayContaining(['shrink-0', '@max-md:basis-full']));
    const header = actionBox.parentElement!;
    expect(cls(header)).toContain('@max-md:flex-wrap');
    expect(cls(header.parentElement)).toContain('@container');
    expect(cls(header.firstElementChild)).toContain('@max-sm:hidden');
  });

  it('标题行可换行;id 与仓库链接可截断', async () => {
    installApi(vi.fn());
    fetchIndexMock.mockResolvedValue([
      entry({ id: 'com.example.long-plugin-id', name: 'Sample Plugin', verified: true }),
    ]);
    getMgr.mockReturnValue({ listAll: () => [] });
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain('Sample Plugin'));
    const code = Array.from(container.querySelectorAll('code')).find(
      (c) => c.textContent === 'com.example.long-plugin-id',
    )!;
    expect(cls(code)).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
    expect(cls(code.parentElement)).toContain('flex-wrap');
    const repo = container.querySelector('a[href="https://github.com/me/com.example.long-plugin-id"]')!;
    expect(cls(repo)).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
    expect(cls(repo.parentElement)).toContain('flex-wrap');
  });
});

// en 计数按单复数:1 条评价「(1 review)」、1 个赞「1 like」(此前「(1 reviews)」「1 thumbs up」)。
describe('MarketplaceTab — 评价计数单复数', () => {
  function seedReviews(count: number, thumbsUp: number) {
    useReviewsStore.setState({
      loading: false,
      error: null,
      byPid: new Map([
        [
          'a',
          {
            pluginId: 'a',
            count,
            avg: 5,
            reviews: [
              {
                pluginId: 'a',
                rating: 5,
                body: 'hi',
                author: { handle: 'someone', avatarUrl: '', createdAt: '2000-01-01' },
                url: 'https://x/1',
                createdAt: '2020-01-01',
                thumbsUp,
              },
            ],
          },
        ],
      ]),
    });
  }

  it.each([
    [1, 1, '(1 review)', '1 like'],
    [2, 3, '(2 reviews)', '3 likes'],
  ] as const)('en:%i 条评价 / %i 个赞', async (count, thumbs, countText, thumbsText) => {
    setI18nLocale('en');
    try {
      installApi(vi.fn());
      fetchIndexMock.mockResolvedValue([entry({ id: 'a', name: 'A' })]);
      getMgr.mockReturnValue({ listAll: () => [] });
      act(() => seedReviews(count, thumbs));
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => expect(container.textContent).toContain(countText));
      fireEvent.click(container.querySelector('button[aria-expanded]') as HTMLButtonElement);
      await waitFor(() => expect(container.textContent).toContain(thumbsText));
      expect(container.textContent).not.toContain('(1 reviews)');
      expect(container.textContent).not.toContain('thumbs up');
    } finally {
      setI18nLocale('zh');
    }
  });
});

// 断网:错误行(errors.MARKETPLACE_NETWORK)已写「检查网络后重试」,下方提示不再重复,改为补充说明(GitHub 暂不可达)。
describe('MarketplaceTab — 断网提示不重复', () => {
  it.each(['en', 'zh', 'ko'] as const)('%s:MARKETPLACE_NETWORK → 显示补充提示,不显示通用「检查网络」提示', async (locale) => {
    setI18nLocale(locale);
    try {
      fetchIndexMock.mockRejectedValue(new Error('MARKETPLACE_NETWORK'));
      installApi(vi.fn());
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => expect(container.textContent).toContain(t('errors.MARKETPLACE_NETWORK')));
      expect(container.textContent).toContain(t('marketplace.index_fetch_hint_network'));
      expect(container.textContent).not.toContain(t('marketplace.index_fetch_hint'));
    } finally {
      setI18nLocale('zh');
    }
  });

  // 第七十四轮审计 A4:HTTP 500 时错误行已写「请稍后重试」,下方提示又说一遍(且服务器连得上,「GitHub 不可达」不对)
  it.each(['en', 'zh', 'ko'] as const)('%s:HTTP 错误 → 只有错误行,不显示任何提示(「稍后重试」只说一次)', async (locale) => {
    setI18nLocale(locale);
    try {
      fetchIndexMock.mockRejectedValue(Object.assign(new Error('MARKETPLACE_NETWORK'), { status: 500 }));
      installApi(vi.fn());
      const { container } = render(<MarketplaceTab />);
      await waitFor(() => expect(container.textContent).toContain(t('marketplace.error_http', { status: 500 })));
      expect(container.textContent).not.toContain(t('marketplace.index_fetch_hint_network'));
      expect(container.textContent).not.toContain(t('marketplace.index_fetch_hint'));
      expect(container.querySelector('[role="alert"]')!.textContent).toBe(
        t('marketplace.index_fetch_failed', { message: t('marketplace.error_http', { status: 500 }) }),
      );
    } finally {
      setI18nLocale('zh');
    }
  });

  it('其它失败(索引无效)仍显示通用提示', async () => {
    fetchIndexMock.mockRejectedValue(new Error('MARKETPLACE_INDEX_INVALID'));
    installApi(vi.fn());
    const { container } = render(<MarketplaceTab />);
    await waitFor(() => expect(container.textContent).toContain(t('marketplace.index_fetch_hint')));
  });
});
