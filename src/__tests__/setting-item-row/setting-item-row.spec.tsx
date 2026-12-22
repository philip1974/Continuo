// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, cleanup, act } from '@testing-library/react';
import { SETTING_INPUT_COMMIT_DELAY_MS, SettingItemRow } from '../../plugins/settings/SettingItemRow';
import {
  SI_TEXT_VALUE_MAX,
  type SettingItemSpec,
} from '../../plugins/registries/SettingItemRegistry';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { coApp } from '../../plugins/co-app';
import { translate } from '@/i18n';
import { notifyLocaleChange, setLocale, t } from '../../i18n';
import { flushUserSettings } from '../_helpers/fake-user-settings-main';
import {
  EDITOR_LINE_HEIGHT,
  TERMINAL_LINE_HEIGHT,
  WINDOW_ZOOM_LEVEL,
  languageSettingSpec,
} from '../../plugins/settings/core-setting-specs';

// 设置值的权威存储在 main:在 values-store 模块创建(读 main 快照、订阅广播)之前装上内存版 main。
const fakeMain = await vi.hoisted(async () => {
  const { createFakeUserSettingsMain } = await import('../_helpers/fake-user-settings-main');
  const main = createFakeUserSettingsMain();
  main.install();
  return main;
});

const announceMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/announce', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/announce')>()),
  announce: announceMock,
}));

beforeEach(() => {
  useSettingsValuesStore.setState({ values: {} });
  announceMock.mockClear();
});

afterEach(() => cleanup());

function spec(over: Partial<SettingItemSpec>): SettingItemSpec {
  return {
    id: 'general.test',
    category: 'general',
    title: 'Test',
    type: 'boolean',
    default: false,
    ...over,
  };
}

describe('SettingItemRow — 通用', () => {
  it('reset icon 预创建,不随每个设置项重复创建 svg element', () => {
    const src = readFileSync(join(process.cwd(), 'src/plugins/settings/SettingItemRow.tsx'), 'utf8');

    expect(src).toMatch(/^const RESET_DEFAULT_ICON = \(?</m);
    expect(src).toContain('{RESET_DEFAULT_ICON}');
  });

  it('渲染 title + id chip + description', () => {
    const { container } = render(
      <SettingItemRow
        spec={spec({
          id: 'general.theme',
          title: '主题',
          description: '应用整体配色',
        })}
      />,
    );
    expect(container.textContent).toContain('主题');
    expect(container.textContent).toContain('general.theme');
    expect(container.textContent).toContain('应用整体配色');
  });

  // id 区分大小写:徽标不得 CSS 大写化(否则 general.theme 显示成 GENERAL.THEME 误导用户照抄);
  // 等宽(<code>)+ Badge 浅底与标题区分。
  it('id chip 按原大小写显示:Badge 不带 uppercase,内容是 <code>', () => {
    const { container } = render(
      <SettingItemRow spec={spec({ id: 'editor.fontSize', title: 'Font' })} />,
    );
    const code = Array.from(container.querySelectorAll('code')).find(
      (el) => el.textContent === 'editor.fontSize',
    )!;
    const badge = code.closest('.wm-badge')!;
    expect(badge).not.toBeNull();
    expect(badge.className).not.toMatch(/\buppercase\b/);
  });

  it('设置 / 快捷键 / 插件页的 id 徽标(Badge 包 <code>)都不 uppercase', async () => {
    const dir = join(process.cwd(), 'src/plugins/settings');
    for (const f of ['SettingItemRow.tsx', 'KeybindingsTabContent.tsx', 'PluginsTabContent.tsx']) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/<Badge[^>]*\buppercase\b[^>]*>\s*<code/);
    }
    const { KEYBINDING_ID_BADGE_CLASS_NAME } = await import(
      '../../plugins/settings/KeybindingsTabContent'
    );
    expect(KEYBINDING_ID_BADGE_CLASS_NAME).not.toMatch(/\buppercase\b/);
  });

  it('description 缺 → 不渲染描述行', () => {
    const { container } = render(
      <SettingItemRow spec={spec({ id: 'a', title: 'A' })} />,
    );
    expect(container.textContent).not.toMatch(/应用整体配色/);
  });

  // a11y(A12):未覆盖默认值时 reset 按钮仅 invisible 仍可 Tab 聚焦 → 须 disabled 从 tab
  // 顺序移除。覆盖后(store 有值)按钮启用。
  it('a11y · reset 按钮未覆盖时 disabled、覆盖后启用', () => {
    const { container } = render(
      <SettingItemRow spec={spec({ id: 'general.x', type: 'boolean', default: false })} />,
    );
    const resetBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.getAttribute('aria-label') === '恢复默认')!;
    expect(resetBtn).toBeDefined();
    expect(resetBtn.disabled).toBe(true); // 未覆盖 → 不可聚焦/不可点
    act(() => {
      useSettingsValuesStore.getState().setValue('general.x', true);
    });
    expect(resetBtn.disabled).toBe(false); // 覆盖后启用
  });
});

describe('SettingItemRow — boolean', () => {
  it('点 toggle → setValue 翻转,aria-checked 同步', () => {
    const s = spec({ id: 'general.show', type: 'boolean', default: false });
    const { container } = render(<SettingItemRow spec={s} />);
    const toggle = container.querySelector(
      'button[role=switch]',
    ) as HTMLButtonElement;
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    expect(useSettingsValuesStore.getState().values['general.show']).toBe(true);
  });

  // race(R58):setting item 已被插件 unregister(isStillRegistered=false)→ 控件写入被跳过,
  // 不把 override 写到已不存在的 setting id(localStorage 残留 + 同 id 重注册意外继承)。
  it('R58 isStillRegistered=false → 点 toggle 不写 settings value', () => {
    const s = spec({ id: 'gone.flag', type: 'boolean', default: false });
    const { container } = render(
      <SettingItemRow spec={s} isStillRegistered={() => false} />,
    );
    const toggle = container.querySelector(
      'button[role=switch]',
    ) as HTMLButtonElement;
    fireEvent.click(toggle);
    expect(useSettingsValuesStore.getState().values['gone.flag']).toBeUndefined();
  });

  it('R58 isStillRegistered=true(默认)→ 正常写入(对照)', () => {
    const s = spec({ id: 'live.flag', type: 'boolean', default: false });
    const { container } = render(
      <SettingItemRow spec={s} isStillRegistered={() => true} />,
    );
    fireEvent.click(
      container.querySelector('button[role=switch]') as HTMLButtonElement,
    );
    expect(useSettingsValuesStore.getState().values['live.flag']).toBe(true);
  });

  // a11y(A4):role=switch 须有可访问名(= 设置标题),否则屏幕阅读器只读「switch checked」
  // 不知切换哪个设置。jsdom 断言 switch 的 aria-label == title。
  it('a11y · boolean switch 有可访问名(= 设置标题)', () => {
    const s = spec({ id: 'general.show', type: 'boolean', title: '显示隐藏文件' });
    const { container } = render(<SettingItemRow spec={s} />);
    const toggle = container.querySelector(
      'button[role=switch]',
    ) as HTMLButtonElement;
    expect(toggle.getAttribute('aria-label')).toBe('显示隐藏文件');
  });

  // 开关用 design Switch(不再在设置页手写原生 button + Tailwind 类;旧实现打开态 bg-accent 轨道 + bg-fg 滑块
  // 暗色对比 1.32:1 看不见滑块)。
  it('boolean 用 design Switch(wm-switch),data-checked 跟随值', () => {
    const s = spec({ id: 'general.show', type: 'boolean', default: true });
    const { container } = render(<SettingItemRow spec={s} />);
    const toggle = container.querySelector('button[role=switch]') as HTMLButtonElement;
    expect(toggle.classList.contains('wm-switch')).toBe(true);
    expect(toggle.dataset.checked).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.dataset.checked).toBe('false');
  });
});

// a11y(A21,A4 同族):number/text/select 控件须与设置标题建立可访问关联(aria-labelledby
// 指向标题 id,且该 id 元素文本 == 标题),否则 AT 聚焦只读「spinbutton/edit text/radiogroup」。
function expectLabelledByTitle(
  container: HTMLElement,
  el: HTMLElement | null,
  title: string,
): void {
  expect(el).not.toBeNull();
  const id = el!.getAttribute('aria-labelledby');
  expect(id).toBeTruthy();
  // id 含 '.'(如 setting-title-general.theme)→ 用属性选择器,避免 '#' 把 .x 当 class
  const labelEl = container.querySelector(`[id="${id}"]`);
  expect(labelEl).not.toBeNull();
  expect(labelEl!.textContent).toBe(title);
}

describe('SettingItemRow — a11y label 关联(A21)', () => {
  it('number 输入 aria-labelledby 指向标题', () => {
    const { container } = render(
      <SettingItemRow
        spec={spec({ id: 'editor.fontSize', type: 'number', title: '字号', default: 14 })}
      />,
    );
    expectLabelledByTitle(
      container,
      container.querySelector('input[type=number]'),
      '字号',
    );
  });

  it('text 输入 aria-labelledby 指向标题', () => {
    const { container } = render(
      <SettingItemRow
        spec={spec({ id: 'editor.font', type: 'text', title: '字体', default: 'mono' })}
      />,
    );
    expectLabelledByTitle(
      container,
      container.querySelector('input[type=text]'),
      '字体',
    );
  });

  it('select radiogroup aria-labelledby 指向标题', () => {
    const { container } = render(
      <SettingItemRow
        spec={spec({
          id: 'general.theme',
          type: 'select',
          title: '主题',
          default: 'dark',
          enum: [
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' },
          ],
        })}
      />,
    );
    expectLabelledByTitle(
      container,
      container.querySelector('[role=radiogroup]'),
      '主题',
    );
  });
});

describe('SettingItemRow — select', () => {
  it('显式写着默认值时点已选中的选项 → 不写入、「已修改」保留(此前被当改回默认删掉)', async () => {
    const s = spec({
      id: 'general.selSame',
      type: 'select',
      default: 'x',
      enum: [
        { value: 'x', label: 'X' },
        { value: 'y', label: 'Y' },
      ],
    });
    // 已登记(store 据登记的默认值判断「改回默认」)
    const off = coApp.settingItems.register(s);
    onTestFinished(() => off.dispose());
    act(() => fakeMain.externalUpdate('settings', { 'general.selSame': 'x' }));
    await act(flushUserSettings);
    const { container } = render(<SettingItemRow spec={s} />);
    const row = container.querySelector('[data-setting-row="general.selSame"]')!;
    expect(row.getAttribute('data-modified')).toBe('true');
    const x = [...row.querySelectorAll<HTMLElement>('[role=radio]')].find((b) => b.textContent === 'X')!;
    fireEvent.click(x);
    await act(flushUserSettings);
    expect(fakeMain.record('settings')['general.selSame']).toBe('x');
    expect(row.getAttribute('data-modified')).toBe('true');
  });

  it('select options 按 locale memoize,不在 JSX 中每次 render 裸 enum.map', () => {
    const src = readFileSync(join(process.cwd(), 'src/plugins/settings/SettingItemRow.tsx'), 'utf8');

    expect(src).toContain('const selectOptions = useMemo');
    expect(src).toContain('[locale, spec.enum, spec.type, t]');
    expect(src).not.toContain('options={spec.enum.map');
  });

  it('select options 用预分配数组构造,避免 enum.map callback 分配', () => {
    const src = readFileSync(join(process.cwd(), 'src/plugins/settings/SettingItemRow.tsx'), 'utf8');

    expect(src).not.toContain('return spec.enum.map');
    expect(src).toContain('new Array<SegmentedControlOption<string>>(spec.enum.length)');
  });

  it('SegmentedControl 列出 enum,点选项 setValue', () => {
    const s = spec({
      id: 'general.theme',
      type: 'select',
      default: 'dark',
      enum: [
        { value: 'dark', label: 'Dark' },
        { value: 'light', label: 'Light' },
      ],
    });
    const { container } = render(<SettingItemRow spec={s} />);
    const lightBtn = Array.from(
      container.querySelectorAll<HTMLElement>('button, [role=tab]'),
    ).find((el) => el.textContent === 'Light');
    expect(lightBtn).toBeDefined();
    fireEvent.click(lightBtn!);
    expect(useSettingsValuesStore.getState().values['general.theme']).toBe(
      'light',
    );
  });
});

// 设置行显示与消费者(useSettingValue)同一 coerceSettingValue 规整后的有效值,
// 不显示篡改/旧版 localStorage 里的原始脏值。
describe('SettingItemRow — 显示规整后的有效值', () => {
  it('number 越界存储值 → 显示 clamp 后的值', () => {
    useSettingsValuesStore.setState({ values: { 'terminal.integrated.fontSize': 999 } });
    const s = spec({ id: 'terminal.integrated.fontSize', type: 'number', default: 13, min: 10, max: 24 });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input[type=number]') as HTMLInputElement;
    expect(input.value).toBe('24');
  });

  it('select 非法存储值 → 显示回退的 default', () => {
    useSettingsValuesStore.setState({ values: { 'general.theme': 'bogus' } });
    const s = spec({
      id: 'general.theme',
      type: 'select',
      default: 'dark',
      enum: [
        { value: 'dark', label: 'Dark' },
        { value: 'light', label: 'Light' },
      ],
    });
    const { container } = render(<SettingItemRow spec={s} />);
    const checked = container.querySelector('[role=radio][aria-checked=true]');
    expect(checked?.textContent).toBe('Dark');
  });
});

describe('SettingItemRow — number', () => {
  it('合法数字 → setValue', () => {
    const s = spec({
      id: 'editor.fontSize',
      type: 'number',
      default: 14,
      unit: 'px',
    });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector(
      'input[type=number]',
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '16' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useSettingsValuesStore.getState().values['editor.fontSize']).toBe(
      16,
    );
    expect(container.textContent).toContain('px');
  });

  // 把 13 改成 16:先键入 "1"(< min)。若每次按键都钳制回写,框内变 "10",再键 "6" 得 "106" → 24,
  // 永远输不进 16。越界的中间值只留在输入框,不钳制回写。
  it('键入过程中越界的中间值不被钳制回写;范围内的值提交后生效', () => {
    const s = spec({ id: 'terminal.integrated.fontSize', type: 'number', default: 13, min: 10, max: 24 });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input[type=number]') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '1' } });
    expect(input.value).toBe('1');
    expect(useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBeUndefined();

    fireEvent.change(input, { target: { value: '16' } });
    expect(input.value).toBe('16');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBe(16);
  });

  // 对齐 VSCode:越界 / 非法的草稿不保存、不静默改值,行内用 text-error 提示允许范围,输入框 aria-invalid +
  // aria-describedby 指向提示;改成合法值后提示消失并保存。
  it('越界草稿:行内提示允许范围,aria-invalid;失焦 / Enter 不钳制、不保存,保留草稿', () => {
    const s = spec({ id: 'terminal.integrated.fontSize', type: 'number', default: 13, min: 10, max: 24 });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input[type=number]') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '99' } });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const errId = input.getAttribute('aria-describedby');
    expect(errId).toBeTruthy();
    const err = container.ownerDocument.getElementById(errId!)!;
    expect(err.textContent).toBe('值须在 10–24 之间');
    expect(err.className).toContain('text-error');

    fireEvent.blur(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect('terminal.integrated.fontSize' in useSettingsValuesStore.getState().values).toBe(false);
    expect(input.value).toBe('99');
    expect(input.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(input, { target: { value: '20' } });
    expect(input.getAttribute('aria-invalid')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBe(20);
    // 不再指向错误提示(值已保存 → 只剩「已修改」说明)
    expect(input.getAttribute('aria-describedby')).toBe('setting-modified-terminal.integrated.fontSize');
    expect(container.ownerDocument.getElementById(errId!)).toBeNull();
  });

  it('只有下限 / 只有上限 / 无范围时的提示文案', () => {
    const cases = [
      [{ min: 8 }, '3', '值须不小于 8'],
      [{ max: 30 }, '31', '值须不大于 30'],
      [{}, '', '值须为数字'],
    ] as const;
    for (const [range, raw, msg] of cases) {
      const { container, unmount } = render(
        <SettingItemRow spec={spec({ id: 'x.n', type: 'number', default: 13, ...range })} />,
      );
      const input = container.querySelector('input[type=number]') as HTMLInputElement;
      fireEvent.change(input, { target: { value: raw } });
      const err = container.ownerDocument.getElementById(input.getAttribute('aria-describedby')!);
      expect(err?.textContent).toBe(msg);
      unmount();
    }
  });

  // 没键入过就失焦 / Enter(Tab 经过、点一下再点别处)不能写出 override:否则重置图标亮起,
  // 且存下一条等于默认值的 override,以后默认值变了该用户也不跟随。
  it('未键入就失焦或按 Enter → 不写 override', () => {
    const s = spec({ id: 'terminal.integrated.fontSize', type: 'number', default: 13, min: 10, max: 24 });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input[type=number]') as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.blur(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect('terminal.integrated.fontSize' in useSettingsValuesStore.getState().values).toBe(false);
  });

  // 草稿只在「值没被别处改过」时遮住显示:键入后点重置(或别的窗口改了该设置),输入框必须显示新值,
  // 不能继续显示键入的旧文本(真实应用 e2e 暴露:改成 22 → 点重置 → 输入框仍是 22)。
  it('键入后值被外部改掉(重置)→ 输入框显示新值,不被草稿遮住', () => {
    const s = spec({ id: 'terminal.integrated.fontSize', type: 'number', default: 13, min: 10, max: 24 });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input[type=number]') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '22' } });
    expect(input.value).toBe('22');
    // 真实点击重置按钮:按下即令输入框失焦 → 先提交草稿,再重置
    fireEvent.blur(input);
    expect(useSettingsValuesStore.getState().values['terminal.integrated.fontSize']).toBe(22);
    act(() => {
      useSettingsValuesStore.getState().reset('terminal.integrated.fontSize');
    });
    expect(input.value).toBe('13');
    // 之后失焦也不会把旧草稿重新提交
    fireEvent.blur(input);
    expect('terminal.integrated.fontSize' in useSettingsValuesStore.getState().values).toBe(false);
  });

  it('越界草稿期间值被外部改掉 → 同样显示新值', () => {
    const s = spec({ id: 'terminal.integrated.fontSize', type: 'number', default: 13, min: 10, max: 24 });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input[type=number]') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '99' } });
    act(() => {
      useSettingsValuesStore.getState().setValue('terminal.integrated.fontSize', 18);
    });
    expect(input.value).toBe('18');
  });

  it('作废的草稿不会在值变回原值时复活', () => {
    const s = spec({ id: 'terminal.integrated.fontSize', type: 'number', default: 13, min: 10, max: 24 });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input[type=number]') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '99' } }); // 越界草稿,对应的已知值是 13
    act(() => useSettingsValuesStore.getState().setValue('terminal.integrated.fontSize', 18)); // 别处改成 18
    expect(input.value).toBe('18');
    act(() => useSettingsValuesStore.getState().reset('terminal.integrated.fontSize')); // 又回到 13
    expect(input.value).toBe('13');
    fireEvent.blur(input);
    expect('terminal.integrated.fontSize' in useSettingsValuesStore.getState().values).toBe(false);
  });

  // VSCode settingsValidation:空值 / 非数字先报 expectedNumeric(「值必须是数字」),不报范围
  it('清空后失焦 → 不提交,保留空草稿并提示必须是数字', () => {
    const s = spec({ id: 'terminal.integrated.fontSize', type: 'number', default: 13, min: 10, max: 24 });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input[type=number]') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect('terminal.integrated.fontSize' in useSettingsValuesStore.getState().values).toBe(false);
    expect(input.value).toBe('');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(container.textContent).toContain(translate('settings.item.number_nan'));
  });

  it('NaN guard:onChange 给非 finite 字符串不抛(jsdom 会先剥非数字字符)', () => {
    const s = spec({ id: 'editor.fontSize', type: 'number', default: 14 });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector(
      'input[type=number]',
    ) as HTMLInputElement;
    expect(() =>
      fireEvent.change(input, { target: { value: 'abc' } }),
    ).not.toThrow();
  });
});

describe('SettingItemRow — 输入法组字中的 Enter', () => {
  it.each([
    ['number', spec({ id: 'general.n', type: 'number', default: 1 }), '12', 12],
    ['text', spec({ id: 'general.s', type: 'text', default: 'a' }), '你好', '你好'],
  ] as const)('%s:组字中(isComposing / keyCode 229)Enter 不立即提交,组字结束后 Enter 照常提交', (_type, s, typed, stored) => {
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(useSettingsValuesStore.getState().values[s.id]).toBeUndefined();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useSettingsValuesStore.getState().values[s.id]).toBe(stored);
  });
});

describe('SettingItemRow — text', () => {
  it('Input value 透传 setValue', () => {
    const s = spec({ id: 'editor.font', type: 'text', default: 'monospace' });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector(
      'input[type=text]',
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'JetBrains Mono' } });
    fireEvent.blur(input);
    expect(useSettingsValuesStore.getState().values['editor.font']).toBe(
      'JetBrains Mono',
    );
  });

  // 边界(E293,E290 同族 / before-store 输入截断):text 设置值 Input 加原生 maxLength + onChange slice
  // 到 SI_TEXT_VALUE_MAX(UI-transient 防御,持久层 values-store 另有截断 E142/E241)。
  it('E293 text Input 原生 maxLength = SI_TEXT_VALUE_MAX(neutralize 敏感:原无 maxLength → -1)', () => {
    const s = spec({ id: 'editor.font', type: 'text', default: 'monospace' });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector(
      'input[type=text]',
    ) as HTMLInputElement;
    expect(input.maxLength).toBe(SI_TEXT_VALUE_MAX);
  });

  it('E293 超长 paste → onChange slice + store 截断,最终值长度 ≤ SI_TEXT_VALUE_MAX(回归)', () => {
    const s = spec({ id: 'editor.font', type: 'text', default: 'monospace' });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector(
      'input[type=text]',
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: { value: 'x'.repeat(SI_TEXT_VALUE_MAX + 5000) },
    });
    fireEvent.blur(input);
    const stored = useSettingsValuesStore.getState().values['editor.font'];
    expect(typeof stored).toBe('string');
    expect((stored as string).length).toBe(SI_TEXT_VALUE_MAX);
  });
});

describe('SettingItemRow — reset', () => {
  it('未 override → reset invisible(布局占位但不响应)', () => {
    const s = spec({ id: 'general.x', type: 'boolean', default: false });
    const { container } = render(<SettingItemRow spec={s} />);
    const resetBtn = container.querySelector(
      'button[aria-label=恢复默认]',
    ) as HTMLButtonElement;
    expect(resetBtn).not.toBeNull();
    expect(resetBtn.className).toContain('invisible');
  });

  it('已 override → 可见 + 点击 reset 删 override', () => {
    const s = spec({ id: 'general.x', type: 'boolean', default: false });
    useSettingsValuesStore.setState({ values: { 'general.x': true } });

    const { container } = render(<SettingItemRow spec={s} />);
    const resetBtn = container.querySelector(
      'button[aria-label=恢复默认]',
    ) as HTMLButtonElement;
    expect(resetBtn.className).not.toContain('invisible');
    fireEvent.click(resetBtn);
    expect(
      useSettingsValuesStore.getState().values['general.x'],
    ).toBeUndefined();
  });

  // 第 212 轮:布尔 / 空文本默认值不拼进悬停提示(此前显示「恢复默认(false)」/「恢复默认()」);数字照旧带原始值。
  it.each(['zh', 'en', 'ko'] as const)('%s:布尔默认值不以 true / false 字面量出现在重置提示里,空文本不带空括号', (locale) => {
    useSettingsValuesStore.setState({ values: { 'general.x': true, 'general.t': 'a', 'general.n': 20 } });
    try {
      act(() => {
        setLocale(locale);
        notifyLocaleChange();
      });
      const { container } = render(
        <>
          <SettingItemRow spec={spec({ id: 'general.x', type: 'boolean', default: false })} />
          <SettingItemRow spec={spec({ id: 'general.t', type: 'text', default: '' })} />
          <SettingItemRow spec={spec({ id: 'general.n', type: 'number', default: 14 })} />
        </>,
      );
      const resetAria = t('settings.item.reset_default_aria');
      const titles = Array.from(
        container.querySelectorAll(`button[aria-label="${resetAria}"]`),
        (b) => b.getAttribute('title')!,
      );
      expect(titles).toHaveLength(3);
      expect(titles[0]).not.toMatch(/true|false|[()（）]/);
      expect(titles[1]).not.toMatch(/[()（）]/);
      expect(titles[0]).toBe(titles[1]);
      expect(titles[2]).toContain('14');
    } finally {
      act(() => {
        setLocale('zh');
        notifyLocaleChange();
      });
    }
  });
});

// 语言项默认值随系统语言(main 首启按 app.getLocale() 取默认):中文系统首启从未改过 → 不显示「已修改」;
// 用户改成 en → 显示,重置标签写系统默认语言名(中文)而非写死的 English / 原始值 'zh'。
describe('SettingItemRow — 语言项默认 = 系统语言', () => {
  it('languageSettingSpec(zh) 的 default 为 zh,其余与 GENERAL_LANGUAGE 一致', () => {
    const s = languageSettingSpec('zh');
    expect(s.default).toBe('zh');
    expect(s.id).toBe('general.language');
  });

  it('中文系统、未存值 → 选中中文且不显示已修改', () => {
    const { container } = render(<SettingItemRow spec={languageSettingSpec('zh')} />);
    const resetBtn = container.querySelector('button[aria-label=恢复默认]') as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(true);
    expect(container.querySelector('[aria-checked="true"]')?.textContent).toBe('中文(简体)');
  });

  it('中文系统、用户改成 en → 显示已修改,重置标签为系统默认语言名', () => {
    useSettingsValuesStore.setState({ values: { 'general.language': 'en' } });
    const { container } = render(<SettingItemRow spec={languageSettingSpec('zh')} />);
    const resetBtn = container.querySelector('button[aria-label=恢复默认]') as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(false);
    expect(resetBtn.title).toContain('中文(简体)');
    expect(resetBtn.title).not.toContain('English');
  });
});

// VSCode settingsTree:`.setting-item-modified-indicator`(is-configured 的行左侧主色竖线 + 悬停提示)+ 行 aria-label 的「Modified.」。
describe('SettingItemRow — 已修改指示', () => {
  it('有 override → 左侧主色竖条(语义 token)+ 读屏可读到「已修改」;无 override → 都没有', () => {
    const s = spec({ id: 'editor.fontSize', title: '字号', type: 'number', default: 13, min: 10, max: 24 });
    const { container } = render(<SettingItemRow spec={s} />);
    const row = container.querySelector('[data-setting-row="editor.fontSize"]')!;
    expect(row.querySelector('[data-testid="setting-modified-indicator"]')).toBeNull();
    expect(row.textContent).not.toContain('已修改');
    expect(row.hasAttribute('data-modified')).toBe(false);

    act(() => useSettingsValuesStore.getState().setValue('editor.fontSize', 16));
    const bar = row.querySelector('[data-testid="setting-modified-indicator"]')!;
    expect(bar).not.toBeNull();
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect(bar.className).toContain('border-accent');
    expect(bar.getAttribute('title')).toBe('此设置已修改。');
    expect(row.getAttribute('data-modified')).toBe('true');
    // 控件经 aria-describedby 读到 sr-only「已修改」;可访问名(标题)不变,改值不改控件名字
    const input = row.querySelector('input')!;
    expect(document.getElementById(input.getAttribute('aria-labelledby')!)!.textContent).toBe('字号');
    const note = document.getElementById(input.getAttribute('aria-describedby')!)!;
    expect(note.textContent).toBe('已修改');
    expect(note.className).toContain('sr-only');

    act(() => useSettingsValuesStore.getState().reset('editor.fontSize'));
    expect(row.querySelector('[data-testid="setting-modified-indicator"]')).toBeNull();
    expect(input.hasAttribute('aria-describedby')).toBe(false);
  });

  it('开关 / 分段控件 / 文本框同样经 aria-describedby 读到「已修改」', () => {
    useSettingsValuesStore.setState({ values: { 'a.bool': true, 'a.sel': 'y', 'a.txt': 'hi' } });
    const { container } = render(
      <>
        <SettingItemRow spec={spec({ id: 'a.bool', title: 'B' })} />
        <SettingItemRow
          spec={spec({
            id: 'a.sel',
            title: 'S',
            type: 'select',
            default: 'x',
            enum: [
              { value: 'x', label: 'X' },
              { value: 'y', label: 'Y' },
            ],
          })}
        />
        <SettingItemRow spec={spec({ id: 'a.txt', title: 'T', type: 'text', default: '' })} />
      </>,
    );
    for (const sel of ['[role="switch"]', '[role="radiogroup"]', 'input[type="text"]']) {
      const el = container.querySelector(sel)!;
      expect(document.getElementById(el.getAttribute('aria-describedby')!)!.textContent).toBe('已修改');
    }
  });
});

// VSCode settingsTree renderValue:`inputBox.step = valueType.includes('integer') ? '1' : 'any'` —— 非整数设置从 0 按 ↑ 得 1。
describe('SettingItemRow — number 步长', () => {
  it('未给 step → step="any"(↑ / ↓ 一次 ±1、小数合法);给了 step 照用', () => {
    const { container, rerender } = render(
      <SettingItemRow spec={spec({ id: 'x.n', type: 'number', default: 0, min: 0, max: 150 })} />,
    );
    expect(container.querySelector('input')!.getAttribute('step')).toBe('any');
    rerender(<SettingItemRow spec={spec({ id: 'x.n', type: 'number', default: 4, min: 1, max: 100, step: 1 })} />);
    expect(container.querySelector('input')!.getAttribute('step')).toBe('1');
  });

  it('行高 / 缩放这类非整数设置不带小数步长:editor.lineHeight 0 → ↑ 是 1(字号倍数)而不是 0.1(8px 行高文字重叠)', () => {
    for (const s of [EDITOR_LINE_HEIGHT, TERMINAL_LINE_HEIGHT, WINDOW_ZOOM_LEVEL]) {
      expect(s.step).toBeUndefined();
      const { container, unmount } = render(<SettingItemRow spec={s} />);
      expect(container.querySelector('input')!.getAttribute('step')).toBe('any');
      unmount();
    }
  });
});

// VSCode settingsEditor2.updateChangedSetting:在设置编辑器里把值改回默认值 = 重置(写 undefined),
// 不留下「等于默认值的 override」—— 否则竖条 / 读屏「已修改」/ 重置按钮 / `@modified` 都还在。
// 设置页只渲染已注册的设置项;「等于默认值」按注册的 spec 判断(store.updateValue)。
describe('SettingItemRow — 改回默认值即重置', () => {
  const disposers: { dispose(): void }[] = [];
  const registered = (s: SettingItemSpec): SettingItemSpec => {
    disposers.push(coApp.settingItems.register(s));
    return s;
  };
  afterEach(() => {
    for (const d of disposers.splice(0)) d.dispose();
  });

  it('number:↑ 14 再改回默认 13 → 删除 override(main 记录里的键一并删除),已修改指示消失', async () => {
    const s = registered(spec({ id: 'editor.fontSize', title: '字号', type: 'number', default: 13, min: 10, max: 24 }));
    const { container } = render(<SettingItemRow spec={s} />);
    const row = container.querySelector('[data-setting-row="editor.fontSize"]')!;
    const input = row.querySelector('input[type=number]') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '14' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useSettingsValuesStore.getState().values['editor.fontSize']).toBe(14);
    expect(row.getAttribute('data-modified')).toBe('true');
    await act(flushUserSettings);
    expect(fakeMain.record('settings')['editor.fontSize']).toBe(14);

    fireEvent.change(input, { target: { value: '13' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(Object.hasOwn(useSettingsValuesStore.getState().values, 'editor.fontSize')).toBe(false);
    await act(flushUserSettings);
    expect(Object.hasOwn(fakeMain.record('settings'), 'editor.fontSize')).toBe(false);
    expect(Object.hasOwn(useSettingsValuesStore.getState().values, 'editor.fontSize')).toBe(false);
    expect(row.hasAttribute('data-modified')).toBe(false);
    expect(row.querySelector('[data-testid="setting-modified-indicator"]')).toBeNull();
    expect(input.value).toBe('13');
  });

  it('boolean / select / text 改回默认值同样删除 override', () => {
    useSettingsValuesStore.setState({ values: { 'a.bool': true, 'a.sel': 'y', 'a.txt': 'hi' } });
    const { container } = render(
      <>
        <SettingItemRow spec={registered(spec({ id: 'a.bool', title: 'B' }))} />
        <SettingItemRow
          spec={registered(
            spec({
              id: 'a.sel',
              title: 'S',
              type: 'select',
              default: 'x',
              enum: [
                { value: 'x', label: 'X' },
                { value: 'y', label: 'Y' },
              ],
            }),
          )}
        />
        <SettingItemRow spec={registered(spec({ id: 'a.txt', title: 'T', type: 'text', default: '' }))} />
      </>,
    );
    fireEvent.click(container.querySelector('[data-setting-row="a.bool"] [role="switch"]')!);
    fireEvent.click(
      Array.from(container.querySelectorAll('[data-setting-row="a.sel"] [role="radio"]')).find(
        (el) => el.textContent === 'X',
      )!,
    );
    const txt = container.querySelector('[data-setting-row="a.txt"] input')!;
    fireEvent.change(txt, { target: { value: '' } });
    fireEvent.blur(txt);
    expect(useSettingsValuesStore.getState().values).toEqual({});
  });

  it('写入值与默认值不同 → 照常保存 override(对照)', () => {
    const s = spec({ id: 'editor.fontSize', type: 'number', default: 13, min: 10, max: 24 });
    const { container } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input[type=number]')!;
    fireEvent.change(input, { target: { value: '15' } });
    fireEvent.blur(input);
    expect(useSettingsValuesStore.getState().values['editor.fontSize']).toBe(15);
  });

  it('store.setValue(插件 / 其它调用方)语义不变:写默认值仍保存 override', () => {
    act(() => useSettingsValuesStore.getState().setValue('editor.fontSize', 13));
    expect(useSettingsValuesStore.getState().values['editor.fontSize']).toBe(13);
  });
});

// VSCode settingsEditor2.onDidChangeSetting:number / string 设置经 SETTING_UPDATE_SLOW_DEBOUNCE(1000ms)Delayer 写入,
// 新键入重新计时;settingsTree renderValidations 失败不触发 onChange。此前每键即提交:键入 1000 到 10 时 10 已存盘、
// 所有窗口字号变 10,框里却显示 1000 + 越界红字。
describe('SettingItemRow — 输入框防抖提交', () => {
  const FS = 'terminal.integrated.fontSize';
  const fsSpec = spec({ id: FS, type: 'number', default: 13, min: 10, max: 24 });
  const stored = (id = FS) => useSettingsValuesStore.getState().values[id];
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const numberInput = (c: HTMLElement) => c.querySelector('input[type=number]') as HTMLInputElement;

  const realSetValue = useSettingsValuesStore.getState().setValue;
  /** 记录设置页对 store.setValue 的调用(照常写入)。 */
  const spySetValue = () => {
    const setValue = vi.fn(realSetValue);
    useSettingsValuesStore.setState({ setValue });
    return setValue;
  };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    useSettingsValuesStore.setState({ setValue: realSetValue });
  });

  it('提交延迟与 VSCode SLOW 防抖一致(1000ms)', () => {
    expect(SETTING_INPUT_COMMIT_DELAY_MS).toBe(1000);
  });

  it('键入 1000:中途合法前缀 10 不提交,停下越界也不提交,保留 1000 与范围提示', () => {
    const { container } = render(<SettingItemRow spec={fsSpec} />);
    const input = numberInput(container);
    for (const raw of ['1', '10', '100', '1000']) {
      fireEvent.change(input, { target: { value: raw } });
      wait(SETTING_INPUT_COMMIT_DELAY_MS - 1);
      expect(stored()).toBeUndefined();
    }
    wait(SETTING_INPUT_COMMIT_DELAY_MS * 5);
    expect(stored()).toBeUndefined();
    expect(input.value).toBe('1000');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(container.ownerDocument.getElementById(input.getAttribute('aria-describedby')!.split(' ')[0]!)!.textContent).toBe(
      '值须在 10–24 之间',
    );
    // 越界草稿没有待提交值 → 不显示「已修改」
    expect(container.querySelector('[data-testid="setting-modified-indicator"]')).toBeNull();
  });

  it('键入 20 停下:到时才提交;新键入重新计时', () => {
    const { container } = render(<SettingItemRow spec={fsSpec} />);
    const input = numberInput(container);
    fireEvent.change(input, { target: { value: '2' } }); // 越界中间值
    wait(500);
    fireEvent.change(input, { target: { value: '20' } });
    wait(SETTING_INPUT_COMMIT_DELAY_MS - 1);
    expect(stored()).toBeUndefined();
    wait(1);
    expect(stored()).toBe(20);
    expect(input.value).toBe('20');

    fireEvent.change(input, { target: { value: '21' } });
    wait(600);
    fireEvent.change(input, { target: { value: '22' } });
    wait(600);
    expect(stored()).toBe(20);
    wait(400);
    expect(stored()).toBe(22);
  });

  it('Enter / 失焦立即提交合法草稿,之后定时器不再重复写入', () => {
    const setValue = spySetValue();
    const { container } = render(<SettingItemRow spec={fsSpec} />);
    const input = numberInput(container);
    fireEvent.change(input, { target: { value: '016' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(stored()).toBe(16);
    expect(input.value).toBe('16');
    fireEvent.change(input, { target: { value: '18' } });
    fireEvent.blur(input);
    expect(stored()).toBe(18);
    wait(SETTING_INPUT_COMMIT_DELAY_MS * 2);
    expect(setValue).toHaveBeenCalledTimes(2);
  });

  it('防抖期间卸载(关闭设置页 / 切换类别)→ 合法草稿提交不丢;越界草稿卸载不提交', () => {
    const a = render(<SettingItemRow spec={fsSpec} />);
    fireEvent.change(numberInput(a.container), { target: { value: '17' } });
    a.unmount();
    expect(stored()).toBe(17);

    useSettingsValuesStore.setState({ values: {} });
    const b = render(<SettingItemRow spec={fsSpec} />);
    fireEvent.change(numberInput(b.container), { target: { value: '170' } });
    b.unmount();
    wait(SETTING_INPUT_COMMIT_DELAY_MS * 2);
    expect(stored()).toBeUndefined();
  });

  it('防抖期间窗口关闭 / 退出应用(pagehide,React 不卸载)→ 合法草稿提交', () => {
    const { container } = render(<SettingItemRow spec={fsSpec} />);
    fireEvent.change(numberInput(container), { target: { value: '19' } });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(stored()).toBe(19);
  });

  it('文本项同样防抖:每键不提交,停下只提交最终值一次', () => {
    const setValue = spySetValue();
    const { container } = render(<SettingItemRow spec={spec({ id: 'editor.font', type: 'text', default: 'mono' })} />);
    const input = container.querySelector('input[type=text]') as HTMLInputElement;
    for (const raw of ['J', 'Je', 'Jet']) {
      fireEvent.change(input, { target: { value: raw } });
      wait(300);
    }
    expect(setValue).not.toHaveBeenCalled();
    expect(input.value).toBe('Jet');
    wait(SETTING_INPUT_COMMIT_DELAY_MS);
    expect(setValue).toHaveBeenCalledTimes(1);
    expect(stored('editor.font')).toBe('Jet');
  });

  it('正在编辑(聚焦)时别处同步来的值不覆盖输入框;失焦后显示新值', () => {
    const { container } = render(<SettingItemRow spec={fsSpec} />);
    const input = numberInput(container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '99' } });
    act(() => useSettingsValuesStore.getState().setValue(FS, 18)); // 另一窗口改成 18
    expect(input.value).toBe('99');
    fireEvent.blur(input); // 越界草稿不提交;值被别处改过 → 显示新值
    expect(input.value).toBe('18');
    expect(stored()).toBe(18);
  });

  it('聚焦防抖期间点重置(焦点未离开输入框,如键盘 / 菜单)→ 丢弃草稿显示默认值,到时不再写回', () => {
    useSettingsValuesStore.setState({ values: { [FS]: 20 } });
    const { container } = render(<SettingItemRow spec={fsSpec} />);
    const input = numberInput(container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '16' } });
    fireEvent.click(container.querySelector('button[aria-label=恢复默认]')!);
    expect(input.value).toBe('13');
    wait(SETTING_INPUT_COMMIT_DELAY_MS * 2);
    expect(Object.hasOwn(useSettingsValuesStore.getState().values, FS)).toBe(false);
    expect(input.value).toBe('13');
  });

  it('防抖期间「已修改」与重置按钮按待提交值显示', () => {
    const reg = coApp.settingItems.register(fsSpec);
    onTestFinished(() => reg.dispose());
    const { container } = render(<SettingItemRow spec={fsSpec} />);
    const input = numberInput(container);
    const resetBtn = container.querySelector('button[aria-label=恢复默认]') as HTMLButtonElement;
    fireEvent.change(input, { target: { value: '16' } });
    expect(stored()).toBeUndefined();
    expect(resetBtn.disabled).toBe(false);
    expect(container.querySelector('[data-testid="setting-modified-indicator"]')).not.toBeNull();
    wait(SETTING_INPUT_COMMIT_DELAY_MS);
    // 改回默认值 13:待提交即「未修改」,提交时删除 override
    fireEvent.change(input, { target: { value: '13' } });
    expect(resetBtn.disabled).toBe(true);
    expect(container.querySelector('[data-testid="setting-modified-indicator"]')).toBeNull();
    wait(SETTING_INPUT_COMMIT_DELAY_MS);
    expect(Object.hasOwn(useSettingsValuesStore.getState().values, FS)).toBe(false);
  });
});

// VSCode settingsTree renderValidations:用户输入出现校验错误时 aria.status(错误),渲染初始值(calledOnStartup)不播。
describe('SettingItemRow — 数字校验错误播报', () => {
  const s = spec({ id: 'x.size', type: 'number', default: 13, min: 10, max: 24 });

  it('挂载 / 初始值不播;键入越界播一次错误,同一错误继续键入不重播;清除后再出现再播', () => {
    const { container } = render(<SettingItemRow spec={s} />);
    expect(announceMock).not.toHaveBeenCalled();
    const input = container.querySelector('input[type=number]') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '99' } });
    expect(announceMock).toHaveBeenCalledTimes(1);
    expect(announceMock.mock.calls[0]![0]).toBe('值须在 10–24 之间');
    expect(announceMock.mock.calls[0]![1]).toMatchObject({ doc: document });

    fireEvent.change(input, { target: { value: '999' } });
    expect(announceMock).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: '20' } });
    expect(announceMock).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: '5' } });
    expect(announceMock).toHaveBeenCalledTimes(2);
    expect(announceMock.mock.calls[1]![0]).toBe('值须在 10–24 之间');
  });

  it('只有下限:3 → 2 同一错误只播一次', () => {
    const { container } = render(<SettingItemRow spec={spec({ id: 'x.min', type: 'number', default: 13, min: 8 })} />);
    const input = container.querySelector('input[type=number]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.change(input, { target: { value: '2' } });
    expect(announceMock.mock.calls.map((c) => c[0])).toEqual(['值须不小于 8']);
  });

  // VSCode 只在用户输入(onDidChange)时播:切换语言 / 插件改 min·max 让错误文本变化,但草稿没动 → 不播。
  it('失焦后保留的非法草稿:切换语言 / 改范围不重播;再键入同一错误不播,改合法后再非法才播', () => {
    const { container, rerender } = render(<SettingItemRow spec={s} />);
    const input = container.querySelector('input[type=number]') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '99' } });
    fireEvent.blur(input);
    expect(announceMock).toHaveBeenCalledTimes(1);
    try {
      act(() => {
        setLocale('en');
        notifyLocaleChange();
      });
      expect(container.textContent).toContain('Value must be between 10 and 24.');
      expect(announceMock).toHaveBeenCalledTimes(1);
      rerender(<SettingItemRow spec={{ ...s, max: 30 }} />);
      expect(container.textContent).toContain('Value must be between 10 and 30.');
      expect(announceMock).toHaveBeenCalledTimes(1);

      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: '98' } });
      expect(announceMock).toHaveBeenCalledTimes(1);
      fireEvent.change(input, { target: { value: '20' } });
      fireEvent.change(input, { target: { value: '97' } });
      expect(announceMock).toHaveBeenCalledTimes(2);
    } finally {
      act(() => {
        setLocale('zh');
        notifyLocaleChange();
      });
    }
  });
});

// VSCode settingsTree 行的 aria-label 含描述(ariaLabelSections:标题. 已修改. 描述);此处控件经 aria-describedby 读到描述。
describe('SettingItemRow — 描述与控件关联', () => {
  const describedTexts = (el: Element): string[] =>
    (el.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .filter((id) => id !== '')
      .map((id) => document.getElementById(id)?.textContent ?? `<missing ${id}>`);

  it('开关 / 分段控件 / 数字框 / 文本框都经 aria-describedby 读到描述', () => {
    const { container } = render(
      <>
        <SettingItemRow spec={spec({ id: 'd.bool', title: 'B', description: '开关说明' })} />
        <SettingItemRow
          spec={spec({
            id: 'd.sel',
            title: 'S',
            type: 'select',
            default: 'x',
            description: '分段说明',
            enum: [
              { value: 'x', label: 'X' },
              { value: 'y', label: 'Y' },
            ],
          })}
        />
        <SettingItemRow spec={spec({ id: 'd.num', title: 'N', type: 'number', default: 13, description: '数字说明' })} />
        <SettingItemRow spec={spec({ id: 'd.txt', title: 'T', type: 'text', default: '', description: '文本说明' })} />
      </>,
    );
    expect(describedTexts(container.querySelector('[role="switch"]')!)).toEqual(['开关说明']);
    expect(describedTexts(container.querySelector('[role="radiogroup"]')!)).toEqual(['分段说明']);
    expect(describedTexts(container.querySelector('input[type="number"]')!)).toEqual(['数字说明']);
    expect(describedTexts(container.querySelector('input[type="text"]')!)).toEqual(['文本说明']);
  });

  it('数字框:错误在前、已修改、描述在后;无描述时不引用', () => {
    useSettingsValuesStore.setState({ values: { 'd.n2': 16 } });
    const { container } = render(
      <SettingItemRow spec={spec({ id: 'd.n2', title: 'N', type: 'number', default: 13, min: 10, max: 24, description: '数字说明' })} />,
    );
    const input = container.querySelector('input[type=number]') as HTMLInputElement;
    expect(describedTexts(input)).toEqual(['已修改', '数字说明']);
    fireEvent.change(input, { target: { value: '99' } });
    expect(describedTexts(input)).toEqual(['值须在 10–24 之间', '已修改', '数字说明']);
    cleanup();

    const { container: c2 } = render(<SettingItemRow spec={spec({ id: 'd.none', title: 'B' })} />);
    expect(c2.querySelector('[role="switch"]')!.hasAttribute('aria-describedby')).toBe(false);
  });
});
