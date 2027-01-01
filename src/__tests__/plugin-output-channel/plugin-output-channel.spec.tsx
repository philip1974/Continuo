// @vitest-environment jsdom
// BDD: plugin-output-channel(见同目录 README)。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { LockIcon } from '@/lib/ui-icons';

vi.mock('@/lib/co-api', () => ({
  coApi: {
    pluginFsRaw: {
      _registerPlugin: async () => ({ token: 't', generation: 1 }),
      _unregisterPlugin: async () => undefined,
    },
  },
}));

import { setLocale } from '@/i18n/translate';
import { setEditorZoomLevel, zoomedEditorFontSize } from '../../panels/Editor/editor-font-zoom';
import { EDITOR_FONT_SIZE } from '../../plugins/settings/core-setting-specs';
import {
  OUTPUT_LINE_MAX,
  OUTPUT_MAX_CHARS,
  OUTPUT_MAX_LINES,
  _resetOutputChannelsForTest,
  appendToOutputChannel,
  clearOutputChannel,
  ensureOutputChannel,
  getActiveOutputChannelId,
  listOutputChannels,
  pluginOutputChannelId,
  readOutputChannel,
  removeOutputChannel,
} from '../../plugins/output/output-channels';
import { createScopedAppController, OUTPUT_CHANNELS_PER_PLUGIN_MAX } from '../../plugins/scoped-app';
import { createTestCoApp } from '../../plugins/test-utils';
import { Plugin } from '../../plugins/Plugin';
import { PluginManager, setUserPluginManager, type PluginDirInfo } from '../../plugins/PluginManager';
import { installPluginErrorCapture, logPluginErrorFromStack } from '../../plugins/output/plugin-error-capture';
import { Output } from '../../panels/Output';
import { keepScrollWhileHidden } from '../../shell/dock/keep-scroll-while-hidden';
import { detectPlatform } from '../../plugins/command-palette/format-hotkey';

beforeEach(() => {
  setLocale('en');
  _resetOutputChannelsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setUserPluginManager(null as never);
  setLocale('zh');
});

const text = (id: string) => readOutputChannel(id).text;

describe('通道内容:按行追加、环形缓冲上限、清除', () => {
  it('append 不换行、appendLine 换行;\\r\\n 归一', () => {
    ensureOutputChannel('c', 'C', null);
    appendToOutputChannel('c', 'a');
    appendToOutputChannel('c', 'b\r\nc\n');
    appendToOutputChannel('c', 'd');
    expect(text('c')).toBe('ab\nc\nd');
  });

  it('超过行数上限 → 丢最早的行,保留最近 OUTPUT_MAX_LINES 行', () => {
    ensureOutputChannel('c', 'C', null);
    appendToOutputChannel('c', Array.from({ length: OUTPUT_MAX_LINES + 5 }, (_, i) => `l${i}\n`).join(''));
    const snap = readOutputChannel('c');
    expect(snap.lineCount).toBe(OUTPUT_MAX_LINES);
    expect(snap.text.startsWith('l5\n')).toBe(true);
    expect(snap.text.endsWith(`l${OUTPUT_MAX_LINES + 4}`)).toBe(true);
    // 绝对行号:丢掉的行号不复用,firstLine = 累计丢弃的行数;清除后从下一个行号接着编
    expect(snap.firstLine).toBe(5);
    expect(snap.lines[0]).toBe('l5');
    clearOutputChannel('c');
    appendToOutputChannel('c', 'after\n');
    expect(readOutputChannel('c').firstLine).toBe(OUTPUT_MAX_LINES + 5);
  });

  it('超过总字符上限 → 丢最早的行', () => {
    ensureOutputChannel('c', 'C', null);
    const line = 'x'.repeat(9_000);
    for (let i = 0; i < 300; i += 1) appendToOutputChannel('c', `${i}${line}\n`);
    expect(text('c').length).toBeLessThanOrEqual(OUTPUT_MAX_CHARS + OUTPUT_MAX_LINES);
    expect(text('c').startsWith('0x')).toBe(false);
    expect(text('c').includes(`299${line}`)).toBe(true);
  });

  it('移除活动通道 → 活动通道换成剩下的第一个', () => {
    ensureOutputChannel('a', 'A', null);
    ensureOutputChannel('b', 'B', null);
    expect(getActiveOutputChannelId()).toBe('a');
    removeOutputChannel('a');
    expect(getActiveOutputChannelId()).toBe('b');
  });
});

describe('app.output(插件 SDK)', () => {
  const coApp = createTestCoApp('1.0.0');

  it('默认通道以插件名命名;appendLine / append / clear;非字符串 → BAD_INPUT', () => {
    const { app } = createScopedAppController(coApp, 'com.x', null, 'tok', [], 'X Plugin');
    expect(app.output.name).toBe('X Plugin');
    app.output.appendLine('hello');
    app.output.append('wor');
    app.output.append('ld');
    expect(listOutputChannels()).toEqual([{ id: pluginOutputChannelId('com.x'), name: 'X Plugin', ownerId: 'com.x' }]);
    expect(text(pluginOutputChannelId('com.x'))).toBe('hello\nworld');
    expect(() => app.output.appendLine({} as never)).toThrow(expect.objectContaining({ code: 'BAD_INPUT' }));
    app.output.clear();
    expect(text(pluginOutputChannelId('com.x'))).toBe('');
  });

  it('show → 切到本通道并执行「显示输出」命令', () => {
    const fn = vi.fn();
    coApp.commands.register({ id: 'workbench.view.output', title: 'Show Output', fn });
    ensureOutputChannel('other', 'Other', null);
    const { app } = createScopedAppController(coApp, 'com.x', null, 'tok', [], 'X');
    app.output.show();
    expect(getActiveOutputChannelId()).toBe(pluginOutputChannelId('com.x'));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('createOutputChannel:额外通道、dispose 移除、数量上限;停用时移除额外通道,默认通道保留且仍可写,show 拒绝', () => {
    const ctl = createScopedAppController(coApp, 'com.x', null, 'tok', [], 'X');
    const extra = ctl.app.output.createOutputChannel('Trace');
    extra.appendLine('t1');
    ctl.app.output.appendLine('d1');
    expect(listOutputChannels().map((c) => c.name)).toEqual(['Trace', 'X']);
    for (let i = 1; i < OUTPUT_CHANNELS_PER_PLUGIN_MAX; i += 1) ctl.app.output.createOutputChannel(`c${i}`);
    expect(() => ctl.app.output.createOutputChannel('one too many')).toThrow(expect.objectContaining({ code: 'BAD_INPUT' }));
    extra.dispose();
    expect(listOutputChannels().map((c) => c.name)).not.toContain('Trace');

    ctl.revoke();
    expect(listOutputChannels().map((c) => c.name)).toEqual(['X']);
    ctl.app.output.appendLine('from onunload');
    expect(text(pluginOutputChannelId('com.x'))).toBe('d1\nfrom onunload');
    expect(() => ctl.app.output.show()).toThrow(expect.objectContaining({ code: 'PERMISSION_DENIED' }));
    expect(() => ctl.app.output.createOutputChannel('late')).toThrow(expect.objectContaining({ code: 'PERMISSION_DENIED' }));
  });
});

describe('宿主写入:激活失败、加载跳过原因、运行时错误;卸载移除通道', () => {
  const dir = (id: string, manifest: object | string = {}): PluginDirInfo => ({
    id,
    manifestText: typeof manifest === 'string' ? manifest : JSON.stringify({ id, name: `${id} name`, version: '1.0.0', ...manifest }),
    moduleUrl: `mod://${id}`,
  });

  it('onload 抛错 → 该插件通道记 [error] 本地化原因(带位置);无效目录 → 记「未加载」原因一次', async () => {
    class Throws extends Plugin {
      onload() {
        const e = new Error('boom');
        e.stack = 'Error: boom\n    at Throws.onload (continuo-plugin://t/main.js:8:5)';
        throw e;
      }
    }
    const state = { dirs: [dir('t'), dir('bad', { version: 'x' })] };
    const mgr = new PluginManager(createTestCoApp('1.0.0'), {
      listPluginDirs: () => state.dirs,
      readEnabledIds: () => new Set(['t']),
      mutateEnabledId: () => {},
      importModule: async () => ({ default: Throws }),
      removePluginDir: async () => {},
    });
    await mgr.init();
    expect(text(pluginOutputChannelId('t'))).toMatch(
      /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \[error\] Activation failed: boom \(main\.js:8:5\)$/,
    );
    expect(listOutputChannels().find((c) => c.id === pluginOutputChannelId('t'))?.name).toBe('t name');
    expect(text(pluginOutputChannelId('bad'))).toMatch(/\[error\] Not loaded: manifest\.json is invalid: version: must be a version like 1\.2\.3$/);
    await mgr.handleDirChanged('bad'); // 同一原因再扫描不重复记
    expect(text(pluginOutputChannelId('bad')).split('\n')).toHaveLength(1);

    await mgr.uninstall('t');
    expect(listOutputChannels().map((c) => c.id)).not.toContain(pluginOutputChannelId('t'));
  });

  it('未捕获错误 / 未处理拒绝:堆栈里有已登记插件的帧 → 写进它的通道(附堆栈);无插件帧 → 不记', async () => {
    class Ok extends Plugin {
      onload() {}
    }
    const mgr = new PluginManager(createTestCoApp('1.0.0'), {
      listPluginDirs: () => [dir('p')],
      readEnabledIds: () => new Set(['p']),
      mutateEnabledId: () => {},
      importModule: async () => ({ default: Ok }),
    });
    await mgr.init();
    setUserPluginManager(mgr);
    const uninstall = installPluginErrorCapture(window);
    try {
      const err = new Error('late boom');
      err.stack = 'Error: late boom\n    at Timeout._onTimeout (continuo-plugin://p/main.js:3:11)';
      window.dispatchEvent(new ErrorEvent('error', { error: err, message: err.message }));
      expect(text(pluginOutputChannelId('p'))).toContain('[error] Uncaught error: late boom\nError: late boom\n    at Timeout._onTimeout (continuo-plugin://p/main.js:3:11)');
      const before = text(pluginOutputChannelId('p'));
      window.dispatchEvent(new ErrorEvent('error', { error: new Error('host bug'), message: 'host bug' }));
      expect(text(pluginOutputChannelId('p'))).toBe(before);
      expect(logPluginErrorFromStack(Object.assign(new Error('x'), { stack: 'at continuo-plugin://unknown/main.js:1:1' }), 'uncaught')).toBeNull();
      // 消息很长(超过附带堆栈的上限):插件帧在上限之外也照样归属到插件
      const long = new Error('y'.repeat(20 * 1024));
      long.stack = `Error: ${long.message}\n    at cb (continuo-plugin://p/main.js:9:1)`;
      expect(logPluginErrorFromStack(long, 'uncaught')).toBe('p');
    } finally {
      uninstall();
    }
  });
});

describe('输出面板', () => {
  it('空行渲染成带 <br> 的行(选中 / 复制跨空行时保留换行),非空行只有文本', () => {
    ensureOutputChannel('e', 'Empty', 'e');
    appendToOutputChannel('e', 'a\n\n\nb\n');
    const view = render(<Output />);
    const line = (n: number) => view.container.querySelector<HTMLElement>(`[data-line="${n}"]`)!;
    expect([0, 1, 2, 3].map((n) => line(n).innerHTML)).toEqual(['a', '<br>', '<br>', 'b']);
  });

  it('没有通道 → 只显示空状态;有通道 → 下拉切换、清除、自动滚动开关', () => {
    const { container, unmount } = render(<Output />);
    expect(container.textContent).toBe('No output yet.');
    unmount();

    ensureOutputChannel('a', 'Alpha', 'alpha');
    ensureOutputChannel('b', 'Beta', 'beta');
    appendToOutputChannel('a', 'alpha line\n');
    appendToOutputChannel('b', 'beta line\n');
    const view = render(<Output />);
    const log = () => view.container.querySelector('[data-output-channel]')!;
    expect(log().getAttribute('data-output-channel')).toBe('a');
    expect(log().textContent).toBe('alpha line');

    const picker = view.getByRole('button', { name: 'Output channel: Alpha' });
    fireEvent.click(picker);
    fireEvent.click(view.getByRole('menuitemradio', { name: 'Beta' }));
    expect(log().textContent).toBe('beta line');
    expect(view.getByRole('button', { name: 'Output channel: Beta' })).toBeTruthy();

    fireEvent.click(view.getByRole('button', { name: 'Clear Output' }));
    expect(log().textContent).toBe('');
    act(() => appendToOutputChannel('b', 'again\n'));
    expect(log().textContent).toBe('again');

    const lock = view.getByRole('button', { name: 'Turn Auto Scrolling Off' });
    expect(lock.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(lock);
    expect(view.getByRole('button', { name: 'Turn Auto Scrolling On' }).getAttribute('aria-pressed')).toBe('true');
  });

  // VSCode output.contribution.ts registerToggleAutoScrollAction:未锁定 icon = lock(点了即锁上),锁定(toggled)icon = unlock。
  it('自动滚动按钮图标:未锁定显示锁(lock),锁定后显示开锁(unlock)', () => {
    ensureOutputChannel('a', 'Alpha', null);
    const svgOf = (el: ReactElement) => render(el).container.querySelector('svg')!.innerHTML;
    const lockSvg = svgOf(<LockIcon size={14} locked />);
    const unlockSvg = svgOf(<LockIcon size={14} locked={false} />);
    const view = render(<Output />);
    const button = () => view.getByRole('button', { name: /Turn Auto Scrolling (On|Off)/ });
    expect(button().querySelector('svg')!.innerHTML).toBe(lockSvg);
    fireEvent.click(button());
    expect(button().getAttribute('aria-pressed')).toBe('true');
    expect(button().querySelector('svg')!.innerHTML).toBe(unlockSvg);
  });

  // 频道名在窄面板里被截断:悬停提示显示当前频道全名(VSCode 输出视图 selectBox 悬停显示选中项全文),切换后跟随
  it('频道按钮悬停提示含当前频道全名,切换频道后跟随', () => {
    ensureOutputChannel('a', 'Alpha with a very long channel name', 'alpha');
    ensureOutputChannel('b', 'Beta', 'beta');
    const view = render(<Output />);
    const picker = () => view.container.querySelector<HTMLElement>('[data-output-channel-picker]')!;
    expect(picker().getAttribute('title')).toBe('Output channel: Alpha with a very long channel name');
    fireEvent.click(picker());
    fireEvent.click(view.getByRole('menuitemradio', { name: 'Beta' }));
    expect(picker().getAttribute('title')).toBe('Output channel: Beta');
  });

  it('自动滚动:内容变化时滚到底;锁定后不动', () => {
    ensureOutputChannel('a', 'Alpha', null);
    const view = render(<Output />);
    const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => 500 });
    act(() => appendToOutputChannel('a', 'x\n'));
    expect(body.scrollTop).toBe(500);
    fireEvent.click(view.getByRole('button', { name: 'Turn Auto Scrolling Off' }));
    body.scrollTop = 10;
    act(() => appendToOutputChannel('a', 'y\n'));
    expect(body.scrollTop).toBe(10);
  });

  it('智能滚动:高频写入时向上滚轮即锁定(同帧的程序滚动回声不解锁);滚回底部解锁', () => {
    ensureOutputChannel('a', 'Alpha', null);
    const view = render(<Output />);
    const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
    let height = 500;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(body, 'clientHeight', { configurable: true, get: () => 100 });
    const lockButton = () => view.getByRole('button', { name: /Turn Auto Scrolling (On|Off)/ });
    act(() => appendToOutputChannel('a', 'x\n'));
    expect(body.scrollTop).toBe(500);

    // 用户向上滚轮与下一次写入落在同一帧:程序滚动的 scroll 事件(仍在底部)排在滚轮之后才派发。
    fireEvent.wheel(body, { deltaY: -120 });
    fireEvent.scroll(body);
    expect(lockButton().getAttribute('aria-pressed')).toBe('true');
    body.scrollTop = 300; // 滚轮动画随后把视图往上带
    fireEvent.scroll(body);
    height = 800;
    act(() => appendToOutputChannel('a', 'y\n'));
    expect(body.scrollTop).toBe(300); // 已锁定:写入不再拉回底部
    expect(lockButton().getAttribute('aria-pressed')).toBe('true');

    // 向下滚轮滚回底部 → 解锁,之后写入照常跟到底
    fireEvent.wheel(body, { deltaY: 120 });
    body.scrollTop = 700;
    fireEvent.scroll(body);
    expect(lockButton().getAttribute('aria-pressed')).toBe('false');
    height = 900;
    act(() => appendToOutputChannel('a', 'z\n'));
    expect(body.scrollTop).toBe(900);
  });

  // VSCode outputView.ts 只有显式光标移动(CursorChangeReason.Explicit)才改 scrollLock。面板弹出到 popout 子窗 / 收回主窗、
  // 同组切走再切回时浏览器把 scrollTop 归零(或 keepScrollWhileHidden 写回),随之而来的 scroll 事件不是用户滚动。
  it('智能滚动:没有用户滚动输入的 scroll 事件(DOM 搬家 / 重新显示)不改锁;未锁定时回到底部', () => {
    ensureOutputChannel('a', 'Alpha', null);
    const view = render(<Output />);
    const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(body, 'clientHeight', { configurable: true, get: () => 100 });
    const lockButton = () => view.getByRole('button', { name: /Turn Auto Scrolling (On|Off)/ });
    act(() => appendToOutputChannel('a', 'x\n'));
    expect(body.scrollTop).toBe(500);
    expect(body.hasAttribute('data-keep-scroll-bottom')).toBe(true);

    body.scrollTop = 0; // 弹出 / 收回后视图归零
    fireEvent.scroll(body);
    expect(lockButton().getAttribute('aria-pressed')).toBe('false');
    expect(body.scrollTop).toBe(500);

    // 锁定时:同样不改锁(位置由 keepScrollWhileHidden 写回)
    fireEvent.click(lockButton());
    expect(body.hasAttribute('data-keep-scroll-bottom')).toBe(false);
    body.scrollTop = 0;
    fireEvent.scroll(body);
    expect(lockButton().getAttribute('aria-pressed')).toBe('true');
    body.scrollTop = 400;
    fireEvent.scroll(body); // 写回到底部附近也不解锁
    expect(lockButton().getAttribute('aria-pressed')).toBe('true');
  });

  it('智能滚动:滚动区聚焦时按 ↑ / PageUp / Home 即锁定', () => {
    ensureOutputChannel('a', 'Alpha', null);
    const view = render(<Output />);
    const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => 500 });
    Object.defineProperty(body, 'clientHeight', { configurable: true, get: () => 100 });
    act(() => appendToOutputChannel('a', 'x\n'));
    fireEvent.keyDown(body, { key: 'PageUp' });
    fireEvent.scroll(body);
    expect(view.getByRole('button', { name: 'Turn Auto Scrolling On' }).getAttribute('aria-pressed')).toBe('true');
  });

  // 键盘滚动(End / ⌘↓ / PageDown)是动画,目标在按键时确定;持续有输出时动画期间加了新行,停下时离新的底部差几行。
  // 停在按键时的底部也算滚回底部(VSCode repl.ts 同理按内容变化前的 scrollHeight 判断 lastElementWasVisible)。
  it('智能滚动:持续写入时按 End 滚回按键时的底部即解锁;PageUp / 没到底的 PageDown 仍锁定', () => {
    ensureOutputChannel('a', 'Alpha', null);
    const view = render(<Output />);
    const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
    let height = 500;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(body, 'clientHeight', { configurable: true, get: () => 100 });
    const pressed = () => view.getByRole('button', { name: /Turn Auto Scrolling (On|Off)/ }).getAttribute('aria-pressed');
    act(() => appendToOutputChannel('a', 'x\n'));
    fireEvent.keyDown(body, { key: 'PageUp' });
    body.scrollTop = 200;
    fireEvent.scroll(body);
    expect(pressed()).toBe('true');
    height = 800;
    act(() => appendToOutputChannel('a', 'y\n'));

    fireEvent.keyDown(body, { key: 'End' }); // 动画目标 = 此刻的底部(800)
    height = 1000; // 动画期间又写入
    act(() => appendToOutputChannel('a', 'z\n'));
    body.scrollTop = 700;
    fireEvent.scroll(body);
    expect(pressed()).toBe('false');
    height = 1100;
    act(() => appendToOutputChannel('a', 'w\n'));
    expect(body.scrollTop).toBe(1100);

    fireEvent.keyDown(body, { key: 'PageUp' });
    body.scrollTop = 900;
    fireEvent.scroll(body);
    expect(pressed()).toBe('true');
    fireEvent.keyDown(body, { key: 'PageDown' }); // 按键时底部 1100,停在 980:没到底
    height = 1200;
    act(() => appendToOutputChannel('a', 'v\n'));
    body.scrollTop = 980;
    fireEvent.scroll(body);
    expect(pressed()).toBe('true');
  });

  // 外层根(tabIndex=-1)之内滚动区本身可获焦:鼠标点进文字后焦点落在滚动区,↑ / PageUp / Home 的原生键盘滚动与上面的锁定才生效
  // (此前焦点落到外层根,按键到不了滚动区)。VSCode 输出视图点击后编辑器获焦。
  it('滚动区可获焦(鼠标点进文字后焦点落在它上面,不落到外层根)', () => {
    ensureOutputChannel('a', 'Alpha', null);
    appendToOutputChannel('a', 'x\n');
    const view = render(<Output />);
    const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
    expect(body.tabIndex).toBe(0);
    body.focus();
    expect(document.activeElement).toBe(body);
  });

  it('焦点在输出区时 ⌘A / Ctrl+A 只选中输出内容(不选中整个页面)', () => {
    const mac = detectPlatform() === 'mac';
    ensureOutputChannel('a', 'Alpha', null);
    appendToOutputChannel('a', 'one\ntwo\n');
    const view = render(<Output />);
    const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
    body.focus();
    expect(fireEvent.keyDown(body, { key: 'a', metaKey: mac, ctrlKey: !mac })).toBe(false);
    const range = document.getSelection()!.getRangeAt(0);
    expect(body.contains(range.commonAncestorContainer)).toBe(true);
    expect(range.toString()).toBe('onetwo');
    // 其它组合键不拦
    expect(fireEvent.keyDown(body, { key: 'a' })).toBe(true);
  });

  // 满 1 万行后每次写入都丢最早的行:锁定时正在看的行保持在视口里原位(VSCode 锁定后内容不动),按丢掉的行的实际高度补偿,
  // 折行的长行也精确。jsdom 没有排版:按行号给行高(每 10 行有一行折成 3 行)模拟行的位置 —— getBoundingClientRect 给精确
  // 位置(行高可以是小数),offsetTop 同浏览器取整到整数 px。jsdom 里渲染 1 万行约 1s,全量并发跑时给足时间。
  describe('锁定滚动:头部丢行时视口内容不动', { timeout: 20_000 }, () => {
    const PAD = 8;
    // 行高:每 10 行有一行(n % 10 === 3)折成 3 行(3 × lineHeight),其余 lineHeight(缺省 16px)。
    let lineHeight = 16;
    let restore: (() => void) | null = null;
    /** 元素(行 / 块取其第一行)相对内容顶部的精确位置;不含行的元素为 null。 */
    const exactTop = (node: HTMLElement): number | null => {
      const el = node.hasAttribute('data-line') ? node : node.querySelector<HTMLElement>('[data-line]');
      const first = document.querySelector<HTMLElement>('[data-line]');
      if (!el || !first) return null;
      // 行号连续:PAD + [first, n) 各行高之和(O(1) 闭式,免得每次读都遍历 1 万行)
      const n = Number(el.dataset['line']);
      const f = Number(first.dataset['line']);
      const tall = (x: number) => Math.floor((x + 6) / 10); // [0, x) 里 k % 10 === 3 的个数
      return PAD + lineHeight * (n - f) + 2 * lineHeight * (tall(n) - tall(f));
    };
    beforeEach(() => {
      lineHeight = 16;
      const offsetDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop')!;
      const rectDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect')!;
      // 脱离文档(dockview 卸下内容 DOM)的元素没有布局:位置全为 0。
      Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
        configurable: true,
        get(this: HTMLElement) {
          return this.isConnected ? Math.round(exactTop(this) ?? 0) : 0;
        },
      });
      Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
        configurable: true,
        value(this: Element) {
          // 只有行有位置;内容容器(滚动区第一个子元素)当作 0 —— 补偿只用两者之差,与滚动位置无关。
          const top = this instanceof HTMLElement && this.isConnected && this.hasAttribute('data-line') ? (exactTop(this) ?? 0) : 0;
          return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
        },
      });
      restore = () => {
        Object.defineProperty(HTMLElement.prototype, 'offsetTop', offsetDesc);
        Object.defineProperty(Element.prototype, 'getBoundingClientRect', rectDesc);
      };
    });
    afterEach(() => restore?.());

    /** 约 1 万字符的一行:约 200 行即达总字符上限(OUTPUT_MAX_CHARS),之后每写一行丢一行 —— 比 1 万短行快得多(jsdom 渲染 / 查询按元素数计)。 */
    const long = (tag: string) => `${tag}${'x'.repeat(9_990)}\n`;
    /** 通道写满(缺省 1 万短行;`long` 为 true 时按总字符上限写满约 200 行长行)并锁定自动滚动。 */
    const setup = ({ long: useLong = false, panelApi }: { long?: boolean; panelApi?: { readonly isVisible: boolean } } = {}) => {
      ensureOutputChannel('a', 'Alpha', null);
      if (useLong) for (let i = 0; i < Math.ceil(OUTPUT_MAX_CHARS / 9_990) + 5; i += 1) appendToOutputChannel('a', long(`l${i}`));
      else appendToOutputChannel('a', Array.from({ length: OUTPUT_MAX_LINES }, (_, i) => `l${i}\n`).join(''));
      const view = render(<Output panelApi={panelApi} />);
      const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
      Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => (body.isConnected ? 10_000_000 : 0) });
      Object.defineProperty(body, 'clientHeight', { configurable: true, get: () => (body.isConnected ? 300 : 0) });
      fireEvent.click(view.getByRole('button', { name: 'Turn Auto Scrolling Off' }));
      const lineEl = (n: number) => body.querySelector<HTMLElement>(`[data-line="${n}"]`);
      return { view, body, lineEl };
    };

    it('看着中间的行时写入(头部丢 37 行,含折行的长行)→ 同一行仍在视口顶部同一偏移', () => {
      const { body, lineEl } = setup();
      body.scrollTop = lineEl(5000)!.offsetTop + 5; // 用户滚到 l5000(scroll 事件尚未派发也成立)
      act(() => appendToOutputChannel('a', Array.from({ length: 37 }, (_, i) => `n${i}\n`).join('')));
      expect(lineEl(36)).toBeNull(); // 头部确实丢了
      expect(lineEl(5000)!.textContent).toBe('l5000');
      expect(body.scrollTop).toBe(lineEl(5000)!.offsetTop + 5);
      // 再写一批仍不动
      act(() => appendToOutputChannel('a', 'm\nm\n'));
      expect(body.scrollTop).toBe(lineEl(5000)!.offsetTop + 5);
    });

    // 行高是小数(编辑器行高 1.4 × 13px = 18.2px)而 offsetTop 取整、scrollTop 对齐到设备像素(2x 屏 0.5px):按取整的 offsetTop
    // 补偿每次差出不到 1px、正在看的行随写入上下抖动;从读回的 scrollTop 继续减则误差逐次累积、视图慢慢漂走。
    it('行高是小数、scrollTop 对齐设备像素:持续写入时正在看的行位置不抖动也不漂移(误差不超过半个设备像素)', () => {
      lineHeight = 18.2;
      const { body, lineEl } = setup({ long: true });
      let top = 0;
      Object.defineProperty(body, 'scrollTop', {
        configurable: true,
        get: () => top,
        set: (v: number) => {
          top = Math.round(v * 2) / 2;
        },
      });
      const viewportTop = () => exactTop(lineEl(150)!)! - body.scrollTop;
      body.scrollTop = exactTop(lineEl(150)!)! - 7.3;
      const at = viewportTop();
      for (let i = 0; i < 20; i += 1) {
        act(() => appendToOutputChannel('a', long('w').repeat(5))); // 头部丢 5 行
        expect(lineEl(150)!.textContent!.startsWith('l150x')).toBe(true);
        expect(Math.abs(viewportTop() - at)).toBeLessThanOrEqual(0.25 + 1e-6);
      }
      expect(lineEl(100)).toBeNull(); // 头部确实丢了上百行
    });

    it('正看着的最早几行本身被丢了 → 停在剩下的最早一行', () => {
      const { body, lineEl } = setup();
      body.scrollTop = lineEl(2)!.offsetTop;
      act(() => appendToOutputChannel('a', 'x\n'.repeat(5)));
      act(() => appendToOutputChannel('a', 'y\n'.repeat(5)));
      expect(lineEl(9)).toBeNull();
      expect(body.scrollTop).toBe(0);
    });

    // 第 226 轮 A1:同组切走(dockview 卸下内容 DOM,位置量出来全为 0)期间持续写入。旧实现隐藏期间照常记参照行(位置 0),
    // 显示后第一次写入按「0 − 真实位置」补偿 → 跳到通道末尾。补偿产生的 scroll 事件排在下一帧,卸下前没派发出去时
    // keepScrollWhileHidden 记的还是补偿前的位置 —— 重新显示后以隐藏前补偿设下的位置为准,不依赖它。
    /** 长行写满并锁定,接上 keepScrollWhileHidden;setShown(false) = 同组切走(卸下内容 DOM)。 */
    const hideable = () => {
      let shown = true;
      const listeners = new Set<(e: { isVisible: boolean }) => void>();
      const api = {
        get isVisible() {
          return shown;
        },
        onDidVisibilityChange: (fn: (e: { isVisible: boolean }) => void) => {
          listeners.add(fn);
          return { dispose: () => listeners.delete(fn) };
        },
      };
      const { view, body, lineEl } = setup({ long: true, panelApi: api });
      keepScrollWhileHidden(view.container, api);
      const setShown = (v: boolean) => {
        shown = v;
        if (v) document.body.appendChild(view.container);
        else view.container.remove();
        for (const fn of listeners) fn({ isVisible: v });
      };
      const viewportTop = () => exactTop(lineEl(150)!)! - body.scrollTop;
      return { view, body, lineEl, setShown, viewportTop };
    };

    it('隐藏期间持续写入(头部丢行)→ 重新显示后正在看的行仍在原位(不等下一次写入),之后照常补偿,仍锁定', async () => {
      const { view, body, lineEl, setShown, viewportTop } = hideable();
      body.scrollTop = exactTop(lineEl(150)!)! - 7;
      fireEvent.scroll(body); // keepScrollWhileHidden 记下位置
      act(() => appendToOutputChannel('a', long('a').repeat(5))); // 补偿;其 scroll 事件尚未派发
      expect(viewportTop()).toBe(7);
      setShown(false);
      body.scrollTop = 0; // 卸下归零
      act(() => appendToOutputChannel('a', long('b').repeat(5)));
      act(() => appendToOutputChannel('a', long('c').repeat(5)));
      expect(lineEl(15)).toBeNull(); // 隐藏期间头部确实丢了(隐藏前最早一行约为 11)
      await act(async () => setShown(true));
      expect(viewportTop()).toBe(7);
      act(() => appendToOutputChannel('a', long('d').repeat(5)));
      expect(viewportTop()).toBe(7);
      expect(view.getByRole('button', { name: 'Turn Auto Scrolling On' }).getAttribute('aria-pressed')).toBe('true');
    });

    it('补偿后 scroll 事件未派发就被遮住(隐藏期间没有写入)→ 重新显示仍在补偿后的位置', async () => {
      const { body, lineEl, setShown, viewportTop } = hideable();
      body.scrollTop = exactTop(lineEl(150)!)! - 7;
      fireEvent.scroll(body);
      act(() => appendToOutputChannel('a', long('a').repeat(5))); // 补偿;keepScrollWhileHidden 记的仍是补偿前的位置
      setShown(false);
      body.scrollTop = 0;
      await act(async () => setShown(true));
      expect(viewportTop()).toBe(7);
    });

    it('补偿后又滚动过(之后没有写入)再隐藏 → 重新显示停在滚到的位置', async () => {
      const { body, lineEl, setShown, viewportTop } = hideable();
      body.scrollTop = exactTop(lineEl(150)!)! - 7;
      fireEvent.scroll(body);
      act(() => appendToOutputChannel('a', long('a').repeat(5))); // 补偿
      body.scrollTop -= 40;
      fireEvent.scroll(body);
      setShown(false);
      body.scrollTop = 0;
      await act(async () => setShown(true));
      expect(viewportTop()).toBe(47);
    });

    // 第 227 轮 A1:参照行全被丢(写入超过整个缓冲)→ 同「正看着的最早几行被丢」,停在剩下的最早一行,不停在过时位置。
    it('一次写入超过整个缓冲(参照行全被丢)→ 停在剩下的最早一行', () => {
      const { body, lineEl } = setup();
      body.scrollTop = lineEl(5000)!.offsetTop + 5;
      act(() => appendToOutputChannel('a', 'z\n'.repeat(OUTPUT_MAX_LINES + 5)));
      expect(lineEl(OUTPUT_MAX_LINES - 1)).toBeNull(); // 旧行全被丢
      expect(body.scrollTop).toBe(0);
    });

    it('隐藏期间写入超过整个缓冲 → 重新显示停在剩下的最早一行', async () => {
      const { body, lineEl, setShown } = hideable();
      body.scrollTop = exactTop(lineEl(150)!)! - 7;
      fireEvent.scroll(body);
      setShown(false);
      body.scrollTop = 0;
      const total = Math.ceil(OUTPUT_MAX_CHARS / 9_990) + 5; // setup 写入的行数
      for (let i = 0; i < 3; i += 1) act(() => appendToOutputChannel('a', long('z').repeat(Math.ceil(total / 2))));
      await act(async () => setShown(true));
      expect(lineEl(total - 1)).toBeNull(); // 隐藏前的行全被丢
      expect(body.scrollTop).toBe(0);
    });

    // 补偿要设 scrollTop,会打断滚轮 / 键盘的平滑滚动动画:高频写入时用户就再也滚不到底部解锁。
    it('用户正在滚动(滚轮后 250ms 内)或已滚到底部 → 不补偿;停手后照常补偿', () => {
      const { body, lineEl } = setup();
      let now = 10_000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      body.scrollTop = lineEl(5000)!.offsetTop;
      fireEvent.wheel(body, { deltaY: 120 });
      const top = body.scrollTop;
      act(() => appendToOutputChannel('a', 'n\n'.repeat(10)));
      expect(body.scrollTop).toBe(top); // 滚动中:不动 scrollTop
      now += 300;
      const at = lineEl(5000)!.offsetTop - body.scrollTop;
      act(() => appendToOutputChannel('a', 'm\n'.repeat(10)));
      expect(lineEl(5000)!.offsetTop - body.scrollTop).toBe(at); // 停手后:锚定当前视图
      // 已在底部:不补偿(随后的 scroll 事件按位置解锁)
      Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => body.scrollTop + 300 });
      const bottom = body.scrollTop;
      act(() => appendToOutputChannel('a', 'k\n'.repeat(10)));
      expect(body.scrollTop).toBe(bottom);
    });

    it('未锁定:写入照常滚到底,不做补偿', () => {
      const { body } = setup();
      fireEvent.click(screen.getByRole('button', { name: 'Turn Auto Scrolling On' }));
      Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => 123_456 });
      act(() => appendToOutputChannel('a', 'z\n'));
      expect(body.scrollTop).toBe(123_456);
    });
  });

  // VSCode OutputEditor.setInput 末尾无条件 revealLastLine():锁定时切换通道也显示新通道末尾,锁定状态不变。
  it('锁定自动滚动后切换通道 → 新通道滚到末尾,仍锁定', () => {
    ensureOutputChannel('a', 'Alpha', 'alpha');
    ensureOutputChannel('b', 'Beta', 'beta');
    appendToOutputChannel('b', 'beta\n'.repeat(50));
    const view = render(<Output />);
    const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => 800 });
    fireEvent.click(view.getByRole('button', { name: 'Turn Auto Scrolling Off' }));
    body.scrollTop = 0;
    fireEvent.click(view.getByRole('button', { name: 'Output channel: Alpha' }));
    fireEvent.click(view.getByRole('menuitemradio', { name: 'Beta' }));
    expect(body.getAttribute('data-output-channel')).toBe('b');
    expect(body.scrollTop).toBe(800);
    expect(view.getByRole('button', { name: 'Turn Auto Scrolling On' }).getAttribute('aria-pressed')).toBe('true');
    // 之后的写入仍不跟随
    body.scrollTop = 100;
    act(() => appendToOutputChannel('b', 'more\n'));
    expect(body.scrollTop).toBe(100);
  });

  // 面板隐藏(dockview 卸下内容 DOM)期间当前通道被移除 / 换掉:卸下的元素上滚到末尾无效。VSCode 移除当前通道 showChannel(channels[0])
  // → setInput → revealLastLine;重新显示时也 setInput。→ 标一次性 data-keep-scroll-bottom-once,由 keepScrollWhileHidden 在重新显示时
  // 写到底部一次(不写回旧通道的位置)并清除 —— 不依赖 scroll 事件:新通道不足一屏时写到底部 scrollTop 不变、不派发 scroll 事件。
  // 之后照常按锁定写回(VSCode 不足一屏停在第 1 行,之后锁定位置不变)。
  it('隐藏期间当前通道被移除 → 重新显示时滚到新通道末尾一次(仍锁定),新通道不足一屏也不残留,之后按锁定写回', () => {
    ensureOutputChannel('a', 'Alpha', 'alpha');
    ensureOutputChannel('b', 'Beta', 'beta');
    appendToOutputChannel('a', 'alpha\n'.repeat(3));
    appendToOutputChannel('b', 'beta\n'.repeat(50));
    const view = render(<Output />);
    let visibility: ((e: { isVisible: boolean }) => void) | null = null;
    keepScrollWhileHidden(view.container, {
      isVisible: true,
      onDidVisibilityChange: (fn) => {
        visibility = fn;
        return { dispose: () => (visibility = null) };
      },
    });
    const setShown = (v: boolean) => {
      if (v) document.body.appendChild(view.container);
      else view.container.remove();
      visibility!({ isVisible: v });
    };
    fireEvent.click(view.getByRole('button', { name: 'Output channel: Alpha' }));
    fireEvent.click(view.getByRole('menuitemradio', { name: 'Beta' }));
    fireEvent.click(view.getByRole('button', { name: 'Turn Auto Scrolling Off' }));
    const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
    let height = 0; // jsdom 无布局:scrollHeight 手动给;0 = 不足一屏(写到底部 scrollTop 仍为 0)
    Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => height });
    body.scrollTop = 600; // 长通道 Beta 停在中段(记下位置)
    fireEvent.scroll(body);
    expect(body.hasAttribute('data-keep-scroll-bottom')).toBe(false);
    setShown(false); // 同组切到别的面板:内容 DOM 被卸下
    body.scrollTop = 0; // 卸下归零
    act(() => removeOutputChannel('b'));
    expect(body.getAttribute('data-output-channel')).toBe('a');
    expect(body.hasAttribute('data-keep-scroll-bottom-once')).toBe(true);
    setShown(true); // 重新显示:写到 3 行通道的底部(仍是第 1 行)并清除标记 —— 不派发 scroll 事件
    expect(body.scrollTop).toBe(0);
    expect(body.hasAttribute('data-keep-scroll-bottom-once')).toBe(false);
    expect(view.getByRole('button', { name: 'Turn Auto Scrolling On' }).getAttribute('aria-pressed')).toBe('true');
    // 锁定中写入 400 行,再遮住 / 显示:位置不变(不滚到底,也不写回旧通道的 600)
    height = 8000;
    act(() => appendToOutputChannel('a', 'more\n'.repeat(400)));
    setShown(false);
    body.scrollTop = 0;
    setShown(true);
    expect(body.scrollTop).toBe(0);
    expect(view.getByRole('button', { name: 'Turn Auto Scrolling On' }).getAttribute('aria-pressed')).toBe('true');
  });

  // 别的组最大化期间(dockview 只把本组隐藏,内容 DOM 仍在文档里;面板 api isVisible = false)当前通道被移除:同样标一次性到底,
  // 还原时写到新通道末尾,不写回旧通道的位置。
  it('别的组最大化期间当前通道被移除(DOM 仍在文档)→ 还原时滚到新通道末尾(仍锁定)', () => {
    ensureOutputChannel('a', 'Alpha', 'alpha');
    ensureOutputChannel('b', 'Beta', 'beta');
    appendToOutputChannel('a', 'alpha\n'.repeat(300));
    appendToOutputChannel('b', 'beta\n'.repeat(50));
    let shown = true;
    const panelApi = { get isVisible() { return shown; } };
    const view = render(<Output panelApi={panelApi} />);
    let visibility: ((e: { isVisible: boolean }) => void) | null = null;
    keepScrollWhileHidden(view.container, {
      get isVisible() { return shown; },
      onDidVisibilityChange: (fn) => {
        visibility = fn;
        return { dispose: () => (visibility = null) };
      },
    });
    const setShown = (v: boolean) => {
      shown = v;
      visibility!({ isVisible: v });
    };
    fireEvent.click(view.getByRole('button', { name: 'Output channel: Alpha' }));
    fireEvent.click(view.getByRole('menuitemradio', { name: 'Beta' }));
    fireEvent.click(view.getByRole('button', { name: 'Turn Auto Scrolling Off' }));
    const body = view.container.querySelector<HTMLElement>('[data-output-channel]')!;
    let height = 0;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, get: () => height });
    body.scrollTop = 600;
    fireEvent.scroll(body);
    setShown(false); // 另一组最大化:本组隐藏,DOM 不卸下
    height = 0; // 隐藏时无布局:写到底部无效
    act(() => removeOutputChannel('b'));
    expect(body.getAttribute('data-output-channel')).toBe('a');
    expect(body.hasAttribute('data-keep-scroll-bottom-once')).toBe(true);
    height = 6000;
    setShown(true); // 还原
    expect(body.scrollTop).toBe(6000);
    expect(body.hasAttribute('data-keep-scroll-bottom-once')).toBe(false);
    expect(view.getByRole('button', { name: 'Turn Auto Scrolling On' }).getAttribute('aria-pressed')).toBe('true');
  });

  // VSCode output.contribution.ts registerSwitchOutputAction:菜单分组 扩展通道 → 内置通道,组内按标题排序(MenuRegistry)。
  it('通道下拉按显示名排序(插件通道在前、宿主通道在后,各自按名称)', () => {
    ensureOutputChannel('z', 'Zeta', 'zeta');
    ensureOutputChannel('h', 'Host log', null);
    ensureOutputChannel('a', 'alpha', 'alpha');
    ensureOutputChannel('b', 'Beta', 'beta');
    const view = render(<Output />);
    fireEvent.click(view.container.querySelector<HTMLElement>('[data-output-channel-picker]')!);
    // 当前通道(首个建的 Zeta)带勾号
    expect(view.getAllByRole('menuitemradio').map((el) => el.textContent?.replace('✓', ''))).toEqual([
      'alpha',
      'Beta',
      'Zeta',
      'Host log',
    ]);
  });

  // VSCode 输出视图是编辑器,沿用 editor.fontFamily / editor.fontSize / editor.lineHeight 与编辑器字体缩放。
  it('输出内容使用编辑器字体族、字号(含缩放)与行高', () => {
    ensureOutputChannel('a', 'Alpha', 'alpha');
    appendToOutputChannel('a', 'x\n');
    const view = render(<Output />);
    const content = () => view.container.querySelector<HTMLElement>('[data-output-channel] > div')!;
    expect(content().className).toContain('var(--wm-editor-font-family,var(--wm-font-mono))');
    expect(content().className).toContain('var(--wm-editor-line-height,1.4)');
    expect(content().className.split(/\s+/)).not.toEqual(expect.arrayContaining(['text-xs']));
    expect(content().className.split(/\s+/)).not.toEqual(expect.arrayContaining(['font-mono']));
    expect(content().style.fontSize).toBe(`${zoomedEditorFontSize(EDITOR_FONT_SIZE.default, 0)}px`);
    act(() => setEditorZoomLevel(2));
    try {
      expect(content().style.fontSize).toBe(`${zoomedEditorFontSize(EDITOR_FONT_SIZE.default, 2)}px`);
    } finally {
      act(() => setEditorZoomLevel(0));
    }
  });
});

describe('通道内容:行分隔与单行上限', () => {
  it('单独的 \\r 也是换行(VSCode 文本模型同);\\r\\n 只算一个换行', () => {
    ensureOutputChannel('c', 'C', null);
    appendToOutputChannel('c', 'a\rb\r\nc\n\rd');
    expect(readOutputChannel('c').lines).toEqual(['a', 'b', 'c', '']);
    expect(text('c')).toBe('a\nb\nc\n\nd');
  });

  it('跨 append 边界的 \\r + \\n 合并为一个换行;\\r 后接其它内容照常换行', () => {
    ensureOutputChannel('c', 'C', null);
    appendToOutputChannel('c', 'a\r');
    expect(readOutputChannel('c').lines).toEqual(['a']);
    appendToOutputChannel('c', '\nb\r');
    appendToOutputChannel('c', 'c\n');
    expect(text('c')).toBe('a\nb\nc');
    expect(readOutputChannel('c').lines).toEqual(['a', 'b', 'c']);
    // 只吞紧跟 \r 的那一个 \n
    appendToOutputChannel('c', 'd\r');
    appendToOutputChannel('c', '\n');
    appendToOutputChannel('c', '\n');
    expect(readOutputChannel('c').lines).toEqual(['a', 'b', 'c', 'd', '']);
  });

  it('超长行分多次 append 与单次写入结果一致(超出上限的部分丢到换行为止)', () => {
    const long = 'x'.repeat(OUTPUT_LINE_MAX + 50);
    ensureOutputChannel('once', 'Once', null);
    appendToOutputChannel('once', `${long}\nnext\n`);
    ensureOutputChannel('split', 'Split', null);
    for (let i = 0; i < long.length; i += 3000) appendToOutputChannel('split', long.slice(i, i + 3000));
    appendToOutputChannel('split', '\nnext\n');
    expect(readOutputChannel('once').lines).toEqual([`${'x'.repeat(OUTPUT_LINE_MAX)}…`, 'next']);
    expect(readOutputChannel('split').lines).toEqual(readOutputChannel('once').lines);
  });
  it('截断不切开代理对(emoji 正好跨过单行上限 → 整个丢掉,不留半个字符)', () => {
    ensureOutputChannel('emoji', 'Emoji', null);
    appendToOutputChannel('emoji', `${'x'.repeat(OUTPUT_LINE_MAX - 1)}😀tail\nnext\n`);
    expect(readOutputChannel('emoji').lines).toEqual([`${'x'.repeat(OUTPUT_LINE_MAX - 1)}…`, 'next']);
  });
});

// 面板订阅着正在写入的通道时,每次写入的通知不再整份复制缓冲(循环写 N 行不再是 N × 缓冲大小;VSCode 输出模型同样不按行数平方变慢)。
describe('性能:面板显示着正在写入的通道', { timeout: 30_000 }, () => {
  it('同步循环逐行写 10 万行,与写一个未显示的通道同量级;面板显示最新内容,读取立即是最新内容', () => {
    ensureOutputChannel('a', 'Alpha', null);
    ensureOutputChannel('b', 'Beta', null);
    const view = render(<Output />);
    expect(view.container.querySelector('[data-output-channel]')!.getAttribute('data-output-channel')).toBe('a');
    const write = (id: string) => {
      const t0 = performance.now();
      act(() => {
        for (let i = 0; i < 100_000; i += 1) appendToOutputChannel(id, `line ${i}\n`);
      });
      return performance.now() - t0;
    };
    const hidden = write('b');
    const shown = write('a');
    expect(shown).toBeLessThan(hidden * 10 + 1500);
    expect(view.container.querySelector(`[data-line="${100_000 - 1}"]`)?.textContent).toBe('line 99999');
    appendToOutputChannel('a', 'tail');
    expect(readOutputChannel('a').partial).toBe('tail');
  });
});
