// BDD:⌥ / ⇧ 组合按物理键取主键,录制与匹配同源。见同目录 README。
import { describe, expect, it } from 'vitest';
import { eventToCombo, selectKeybindingConflicts } from '../../plugins/keybindings/KeybindingCaptureModal';
import { matchesHotkey, winningCommandFor } from '../../plugins/command-palette/useCommandHotkeys';
import { eventHotkeyKey } from '../../plugins/command-palette/event-hotkey-key';
import { isPickerToggleKey } from '../../plugins/picker/use-picker-toggle-hotkey';
import type { CommandSpec } from '../../plugins/registries/CommandRegistry';

function ev(init: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...init,
  } as KeyboardEvent;
}

function spec(id: string, hotkey: string): CommandSpec {
  return { id, title: id, hotkey, fn: () => {} };
}

describe('录制:mac ⌥ / ⇧ 组合得到物理键', () => {
  it.each([
    [{ key: '˚', code: 'KeyK', altKey: true }, 'alt+k'],
    [{ key: 'Dead', code: 'KeyE', altKey: true }, 'alt+e'],
    [{ key: 'Dead', code: 'KeyU', altKey: true }, 'alt+u'],
    [{ key: 'Dead', code: 'KeyN', altKey: true }, 'alt+n'],
    [{ key: '!', code: 'Digit1', shiftKey: true }, 'shift+1'],
    [{ key: '?', code: 'Slash', shiftKey: true, metaKey: true }, 'mod+shift+/'],
    [{ key: '+', code: 'Equal', shiftKey: true, metaKey: true }, 'mod+shift+='],
    [{ key: '{', code: 'BracketLeft', shiftKey: true, metaKey: true }, 'mod+shift+['],
    [{ key: '–', code: 'Minus', altKey: true }, 'alt+-'],
    [{ key: '¬', code: 'KeyL', altKey: true, metaKey: true }, 'mod+alt+l'],
    [{ key: '¡', code: 'Digit1', altKey: true }, 'alt+1'],
  ])('%o → %s', (init, combo) => {
    expect(eventToCombo(ev(init), 'mac')).toBe(combo);
  });

  // 不按 ⇧ 打出 + 的布局(德语等,+ 在物理 BracketRight):此前录不进(+ 是分隔符)、Windows Ctrl++ 不放大。按 VSCode Windows 虚拟键码
  // 语义(VK_OEM_PLUS = Equal)取 =
  it('德语等布局不按 ⇧ 的 + 键:录成 mod+=,并触发 mod+= 的命令(放大)', () => {
    expect(eventToCombo(ev({ key: '+', code: 'BracketRight', metaKey: true }), 'mac')).toBe('mod+=');
    expect(eventToCombo(ev({ key: '+', code: 'BracketRight', ctrlKey: true }), 'other')).toBe('mod+=');
    // Windows / Linux 的 Alt 不改字符:同一物理键同样取 `=`(此前 Alt++ 录成 `alt+]`,与 Ctrl++ 不是同一个键)
    expect(eventToCombo(ev({ key: '+', code: 'BracketRight', altKey: true }), 'other')).toBe('alt+=');
    expect(eventToCombo(ev({ key: '+', code: 'BracketRight', ctrlKey: true, altKey: true }), 'other')).toBe('mod+alt+=');
    // 捷克 / 斯洛伐克布局数字行 Digit1 打出 `+`:是数字键 1(VSCode Windows VK_1;上一修复把 Alt+1 录成 alt+=)
    expect(eventToCombo(ev({ key: '+', code: 'Digit1', altKey: true }), 'other')).toBe('alt+1');
    expect(eventToCombo(ev({ key: '+', code: 'Digit1', ctrlKey: true }), 'other')).toBe('mod+1');
    const zoom = [spec('zoomIn', 'mod+=')];
    expect(winningCommandFor(ev({ key: '+', code: 'BracketRight', ctrlKey: true }), zoom, 'other')?.id).toBe('zoomIn');
  });

  it('死键之间不再互相冲突', () => {
    const e = eventToCombo(ev({ key: 'Dead', code: 'KeyE', altKey: true }), 'mac');
    const u = eventToCombo(ev({ key: 'Dead', code: 'KeyU', altKey: true }), 'mac');
    expect(e).not.toBe(u);
  });

  it('⇧ + 字母仍是小写字母(不走物理键也一致)', () => {
    expect(eventToCombo(ev({ key: 'K', code: 'KeyK', shiftKey: true, metaKey: true }), 'mac')).toBe('mod+shift+k');
  });

  it('非 US 布局:无 ⌥ 的字母取布局字符(德语 QWERTZ 物理 Y 键产出 z)', () => {
    expect(eventToCombo(ev({ key: 'z', code: 'KeyY', metaKey: true }), 'mac')).toBe('mod+z');
  });

  it('非 US 布局:无 ⌥ 的非 ASCII 字符保留(德语 ü)', () => {
    expect(eventToCombo(ev({ key: 'ü', code: 'BracketLeft', metaKey: true }), 'mac')).toBe('mod+ü');
  });

  // VSCode macLinuxKeyboardMapper missingLatinLettersOverride:布局不产出 a–z(俄语 / 希腊语)时字母键按扫描码 KeyA–KeyZ 取
  it('非拉丁字母布局(俄语 / 希腊语):字母键按物理键取,Ctrl+S / Ctrl+P 照常生效', () => {
    expect(eventToCombo(ev({ key: 'ы', code: 'KeyS', ctrlKey: true }), 'other')).toBe('mod+s');
    expect(eventToCombo(ev({ key: 'σ', code: 'KeyS', metaKey: true }), 'mac')).toBe('mod+s');
    expect(eventToCombo(ev({ key: 'Ы', code: 'KeyS', ctrlKey: true, shiftKey: true }), 'other')).toBe('mod+shift+s');
    expect(matchesHotkey('mod+s', ev({ key: 'ы', code: 'KeyS', ctrlKey: true }), 'other')).toBe(true);
    expect(isPickerToggleKey(ev({ key: 'з', code: 'KeyP', ctrlKey: true }), false)).toBe(true);
    // 拉丁扩展字母仍是布局字符(德语 ü 不在 Key* 上,土耳其语 ı 属拉丁文字)
    expect(eventToCombo(ev({ key: 'ı', code: 'KeyI', ctrlKey: true }), 'other')).toBe('mod+ı');
  });

  it('中日韩输入法开着(e.key 为 Process)→ 按物理键录;认不出的物理键不以字面键名录入', () => {
    expect(eventToCombo(ev({ key: 'Process', code: 'KeyA', ctrlKey: true }), 'other')).toBe('mod+a');
    expect(eventToCombo(ev({ key: 'Process', code: 'KeyA', shiftKey: true }), 'other')).toBe('shift+a');
    expect(eventToCombo(ev({ key: 'Unidentified', code: 'Lang9', ctrlKey: true }), 'other')).toBeNull();
    expect(eventToCombo(ev({ key: 'Process', code: '', ctrlKey: true }), 'other')).toBeNull();
  });

  // ISO / JIS 键盘上 US 布局没有的键:按扫描码名录(VSCode [IntlBackslash]),录下即按同一键触发,不与 ⇧. / ⇧\\ / ⇧- 混淆
  it.each([
    ['德语 ⇧⌘<', { key: '>', code: 'IntlBackslash' }, 'mod+shift+intlbackslash', { key: ':', code: 'Period' }],
    ['英式 ⇧⌘\\', { key: '|', code: 'IntlBackslash' }, 'mod+shift+intlbackslash', { key: '|', code: 'Backslash' }],
    ['JIS ⇧⌘ろ', { key: '_', code: 'IntlRo' }, 'mod+shift+intlro', { key: '_', code: 'Minus' }],
    ['JIS ⇧⌘¥', { key: '|', code: 'IntlYen' }, 'mod+shift+intlyen', { key: '|', code: 'Backslash' }],
  ])('%s → 按物理键录;同一键触发,另一个打出同符号的键不触发', (_name, keyInit, combo, otherInit) => {
    const press = ev({ ...keyInit, shiftKey: true, metaKey: true });
    expect(eventToCombo(press, 'mac')).toBe(combo);
    expect(matchesHotkey(combo, press, 'mac')).toBe(true);
    expect(matchesHotkey(combo, ev({ ...otherInit, shiftKey: true, metaKey: true }), 'mac')).toBe(false);
  });

  it('Windows Alt + 字母 e.key 本就是字母 → 不变', () => {
    expect(eventToCombo(ev({ key: 'k', code: 'KeyK', altKey: true, ctrlKey: true }), 'other')).toBe('mod+alt+k');
  });

  it('命名键不受影响', () => {
    expect(eventToCombo(ev({ key: 'ArrowRight', code: 'ArrowRight', altKey: true, metaKey: true }), 'mac')).toBe(
      'mod+alt+arrowright',
    );
    expect(eventHotkeyKey(ev({ key: 'F6', code: 'F6', shiftKey: true }))).toBe('f6');
  });

  it('e.code 不在映射表 → 退回 e.key', () => {
    expect(eventHotkeyKey(ev({ key: '§', code: 'IntlBackslash', shiftKey: true }))).toBe('§');
  });
});

describe('匹配:与录制同一个主键', () => {
  it.each([
    ['alt+k', { key: '˚', code: 'KeyK', altKey: true }],
    ['alt+e', { key: 'Dead', code: 'KeyE', altKey: true }],
    ['shift+1', { key: '!', code: 'Digit1', shiftKey: true }],
    ['mod+alt+l', { key: '¬', code: 'KeyL', altKey: true, metaKey: true }],
    ['mod+shift+=', { key: '+', code: 'Equal', shiftKey: true, metaKey: true }],
  ])('%s 被对应的 mac 按键触发', (combo, init) => {
    expect(matchesHotkey(combo, ev(init), 'mac')).toBe(true);
  });

  it('alt+e 不被 ⌥U 触发', () => {
    expect(matchesHotkey('alt+e', ev({ key: 'Dead', code: 'KeyU', altKey: true }), 'mac')).toBe(false);
  });
});

describe('兼容:旧写法照常生效', () => {
  it.each([
    ['mod+shift+?', { key: '?', code: 'Slash', shiftKey: true, metaKey: true }],
    ['shift+!', { key: '!', code: 'Digit1', shiftKey: true }],
    ['ctrl+shift+_', { key: '_', code: 'Minus', shiftKey: true, ctrlKey: true }],
  ])('上档符号旧值 %s 仍被触发', (combo, init) => {
    expect(matchesHotkey(combo, ev(init), 'mac')).toBe(true);
  });

  it('旧版录下的布局变形字符(alt+˚)仍按 e.key 兜底触发', () => {
    expect(matchesHotkey('alt+˚', ev({ key: '˚', code: 'KeyK', altKey: true }), 'mac')).toBe(true);
  });

  it('新主键优先于旧兜底:旧 alt+dead 在前也不抢新录的 alt+u', () => {
    const commands = [spec('legacy', 'alt+dead'), spec('fresh', 'alt+u')];
    const e = ev({ key: 'Dead', code: 'KeyU', altKey: true });
    expect(winningCommandFor(e, commands, 'mac', {})?.id).toBe('fresh');
    // 旧 alt+dead 是用户覆盖也不抢:死键不对应唯一物理键(⌥E / ⌥U / ⌥N 都是 Dead),「用户覆盖优先」只限数字行
    expect(winningCommandFor(e, commands, 'mac', { legacy: 'alt+dead' })?.id).toBe('fresh');
    // 没有新写法时旧值兜底仍生效
    expect(winningCommandFor(e, [spec('legacy', 'alt+dead')], 'mac', {})?.id).toBe('legacy');
  });

  it('冲突检测:shift+/ 与旧值 shift+? 视为同一个键', () => {
    const commands = [spec('old', 'mod+shift+?'), spec('other', 'mod+shift+.')];
    expect(selectKeybindingConflicts(commands, 'me', 'mod+shift+/').map((c) => c.id)).toEqual(['old']);
  });
});

// Space(VSCode 键名 space):e.key 是空白(' ',mac ⌥Space 为不换行空格 U+00A0),此前录制被形态校验拒绝、
// 手写 ctrl+space 永不触发。归一为 space,录制与匹配同源。
describe('Space:录制与匹配统一为 space', () => {
  it.each([
    [{ key: ' ', code: 'Space', ctrlKey: true }, 'ctrl+space'],
    [{ key: ' ', code: 'Space', metaKey: true }, 'mod+space'],
    [{ key: ' ', code: 'Space', altKey: true }, 'alt+space'],
    [{ key: ' ', code: 'Space', shiftKey: true, metaKey: true }, 'mod+shift+space'],
  ])('mac %o → %s', (init, combo) => {
    expect(eventToCombo(ev(init), 'mac')).toBe(combo);
    expect(matchesHotkey(combo, ev(init), 'mac')).toBe(true);
  });

  it('缺 e.code 的合成事件按 e.key 空白同样归一', () => {
    expect(eventHotkeyKey(ev({ key: ' ', ctrlKey: true }))).toBe('space');
  });

  it('手写 ctrl+space 被 ⌃Space 触发', () => {
    expect(matchesHotkey('ctrl+space', ev({ key: ' ', code: 'Space', ctrlKey: true }), 'mac')).toBe(true);
    expect(matchesHotkey('mod+space', ev({ key: ' ', code: 'Space', ctrlKey: true }), 'other')).toBe(true);
  });

  it('单独 Space(无修饰)可录(VSCode 录键框同样可录任意键);运行时在输入框内不拦截(见 A64)', () => {
    expect(eventToCombo(ev({ key: ' ', code: 'Space' }), 'mac')).toBe('space');
  });
});

// 小键盘(VSCode 键名 numpad0…numpad9 / numpad_multiply / numpad_add / numpad_subtract / numpad_decimal /
// numpad_divide):与主键盘区是不同的键。此前 ⇧⌘ 小键盘 * 录成 mod+shift+*,编译时上档归一成 8、运行时主键仍是 *
// → 永不触发且被误判与 ⇧⌘8 冲突;⌘Numpad1 录成 mod+1。
describe('小键盘:按 VSCode numpad 键名录制与匹配,与主键盘区分', () => {
  it.each([
    [{ key: '*', code: 'NumpadMultiply', shiftKey: true, metaKey: true }, 'mod+shift+numpad_multiply'],
    [{ key: '+', code: 'NumpadAdd', metaKey: true }, 'mod+numpad_add'],
    [{ key: '-', code: 'NumpadSubtract', metaKey: true }, 'mod+numpad_subtract'],
    [{ key: '.', code: 'NumpadDecimal', metaKey: true }, 'mod+numpad_decimal'],
    [{ key: '/', code: 'NumpadDivide', metaKey: true }, 'mod+numpad_divide'],
    [{ key: '1', code: 'Numpad1', metaKey: true }, 'mod+numpad1'],
    [{ key: '0', code: 'Numpad0', altKey: true }, 'alt+numpad0'],
  ])('%o → %s,且被同一按键触发', (init, combo) => {
    expect(eventToCombo(ev(init), 'mac')).toBe(combo);
    expect(matchesHotkey(combo, ev(init), 'mac')).toBe(true);
  });

  it('⇧⌘ 小键盘 * 不与 ⇧⌘8 冲突,也不被 ⇧⌘8 触发', () => {
    const commands = [spec('eight', 'mod+shift+8')];
    expect(selectKeybindingConflicts(commands, 'me', 'mod+shift+numpad_multiply')).toEqual([]);
    expect(
      matchesHotkey('mod+shift+numpad_multiply', ev({ key: '*', code: 'Digit8', shiftKey: true, metaKey: true }), 'mac'),
    ).toBe(false);
  });

  it('⌘Numpad1 与 ⌘1 是不同的键(VSCode 同):互不触发', () => {
    expect(matchesHotkey('mod+1', ev({ key: '1', code: 'Numpad1', metaKey: true }), 'mac')).toBe(false);
    expect(matchesHotkey('mod+numpad1', ev({ key: '1', code: 'Digit1', metaKey: true }), 'mac')).toBe(false);
  });

  it('NumLock 关闭时小键盘产出的导航键(End / ArrowDown …)仍按命名键', () => {
    expect(eventHotkeyKey(ev({ key: 'End', code: 'Numpad1' }))).toBe('end');
  });
});

// 数字行不出数字的布局(AZERTY:& é " ' ( …):VSCode macLinuxKeyboardMapper 把物理 Digit1–0 无条件注册为数字键码
// (「Handle all left-over available digits」),Windows 按虚拟键码同样是数字 → ⌃ / ⌘ + 物理数字照样触发 mod+1 等。
describe('数字行产出非数字字符的布局:按物理数字录制与匹配', () => {
  const azertyCtrl1 = ev({ key: '&', code: 'Digit1', ctrlKey: true });

  it('mac AZERTY ⌃&(物理 1)录成 ctrl+1,并触发 ctrl+1(打开第 1 个编辑器)', () => {
    expect(eventToCombo(azertyCtrl1, 'mac')).toBe('ctrl+1');
    expect(matchesHotkey('ctrl+1', azertyCtrl1, 'mac')).toBe(true);
    expect(winningCommandFor(azertyCtrl1, [spec('first', 'ctrl+1')], 'mac', {})?.id).toBe('first');
  });

  it.each([
    [{ key: 'é', code: 'Digit2', metaKey: true }, 'mac', 'mod+2'],
    [{ key: 'à', code: 'Digit0', ctrlKey: true }, 'mac', 'ctrl+0'],
    [{ key: '&', code: 'Digit1', ctrlKey: true }, 'other', 'mod+1'],
    [{ key: 'ě', code: 'Digit2', ctrlKey: true }, 'other', 'mod+2'],
  ] as const)('%o(%s)→ %s,且被同一按键触发', (init, platform, combo) => {
    expect(eventToCombo(ev(init), platform)).toBe(combo);
    expect(matchesHotkey(combo, ev(init), platform)).toBe(true);
  });

  it('旧版按 e.key 录下的 ctrl+& 仍兜底触发;物理数字绑定优先', () => {
    expect(matchesHotkey('ctrl+&', azertyCtrl1, 'mac')).toBe(true);
    expect(winningCommandFor(azertyCtrl1, [spec('legacy', 'ctrl+&'), spec('digit', 'ctrl+1')], 'mac', {})?.id).toBe(
      'digit',
    );
  });

  // 第 322 轮:用户在旧版 AZERTY 上录下的 mod+&(用户覆盖)与默认 mod+1 是同一物理键 —— VSCode 把 cmd+& 解析到 Digit1,
  // 同一键单表裁决用户条目在前。物理写法一律优先会让默认键抢走用户键位。
  it.each([
    ['mac', ev({ key: '&', code: 'Digit1', metaKey: true })],
    ['other', ev({ key: '&', code: 'Digit1', ctrlKey: true })],
  ] as const)('%s:用户覆盖的旧写法 mod+& 压过同一物理键上的默认 mod+1', (platform, e) => {
    const commands = [spec('workbench.action.focusFirstEditorGroup', 'mod+1'), spec('my.cmd', 'mod+k')];
    expect(winningCommandFor(e, commands, platform, { 'my.cmd': 'mod+&' })?.id).toBe('my.cmd');
    // 用户覆盖在物理写法上照旧优先;未覆盖时默认 mod+1 照常响应
    expect(winningCommandFor(e, commands, platform, {})?.id).toBe('workbench.action.focusFirstEditorGroup');
  });

  it('俄语布局:旧版按 e.key 录下的用户覆盖 ctrl+ы 压过同一物理键 KeyS 上的默认 mod+s;未覆盖时 mod+s 照常', () => {
    const e = ev({ key: 'ы', code: 'KeyS', ctrlKey: true });
    const commands = [spec('save', 'mod+s'), spec('my.cmd', 'mod+k')];
    expect(winningCommandFor(e, commands, 'other', { 'my.cmd': 'ctrl+ы' })?.id).toBe('my.cmd');
    expect(winningCommandFor(e, commands, 'other', {})?.id).toBe('save');
  });

  it('两者都是默认键 / 都是用户覆盖时仍物理写法优先(Win/Linux 法语 - 在物理 6 键归 mod+6)', () => {
    const frenchMinus = ev({ key: '-', code: 'Digit6', ctrlKey: true });
    const commands = [spec('zoomOut', 'mod+-'), spec('focus6', 'mod+6')];
    expect(winningCommandFor(frenchMinus, commands, 'other', {})?.id).toBe('focus6');
    expect(winningCommandFor(frenchMinus, commands, 'other', { zoomOut: 'mod+-', focus6: 'mod+6' })?.id).toBe('focus6');
    // 物理写法是用户覆盖、旧写法是默认键:用户覆盖照旧优先
    expect(winningCommandFor(frenchMinus, commands, 'other', { focus6: 'mod+6' })?.id).toBe('focus6');
  });

  it('US 布局不变:⌘1 → mod+1、⇧1 → shift+1、⇧⌘7 → mod+shift+7;小键盘仍是 numpad1', () => {
    expect(eventToCombo(ev({ key: '1', code: 'Digit1', metaKey: true }), 'mac')).toBe('mod+1');
    expect(eventToCombo(ev({ key: '!', code: 'Digit1', shiftKey: true }), 'mac')).toBe('shift+1');
    expect(eventToCombo(ev({ key: '&', code: 'Digit7', shiftKey: true, metaKey: true }), 'mac')).toBe('mod+shift+7');
    expect(eventToCombo(ev({ key: '1', code: 'Numpad1', metaKey: true }), 'mac')).toBe('mod+numpad1');
  });

  it('非数字行的布局字符不受影响(德语 ü 仍是 mod+ü)', () => {
    expect(eventToCombo(ev({ key: 'ü', code: 'BracketLeft', metaKey: true }), 'mac')).toBe('mod+ü');
  });
});

// 非 US 布局要按 ⇧ 才打出的 ASCII 符号:精确物理键无命中时,按「去掉 ⇧、以该符号为键」再试(VSCode mac_de_ch 把
// CtrlCmd+/ 解析为 ⇧⌘7,macLinuxKeyboardMapper.test.ts)。
describe('非 US 布局:⇧ 打出的符号按符号本身匹配', () => {
  const germanSlash = ev({ key: '/', code: 'Digit7', shiftKey: true, metaKey: true });
  const frenchSlash = ev({ key: '/', code: 'Period', shiftKey: true, metaKey: true });

  it.each([
    ['德语 ⇧⌘7', germanSlash],
    ['法语 ⇧⌘.', frenchSlash],
  ])('%s(e.key 为 /)触发 mod+/', (_name, e) => {
    expect(matchesHotkey('mod+/', e, 'mac')).toBe(true);
    expect(winningCommandFor(e, [spec('comment', 'mod+/')], 'mac', {})?.id).toBe('comment');
  });

  it('精确物理键优先:同时绑了 mod+shift+7 时德语 ⇧⌘7 归它', () => {
    const commands = [spec('comment', 'mod+/'), spec('seven', 'mod+shift+7')];
    expect(winningCommandFor(germanSlash, commands, 'mac', {})?.id).toBe('seven');
  });

  it('录制仍记物理键(德语 ⇧⌘7 录成 mod+shift+7)', () => {
    expect(eventToCombo(germanSlash, 'mac')).toBe('mod+shift+7');
  });

  it('US 布局 ⇧⌘/(e.key 为 ?)不触发 mod+/,也不触发无 ⇧ 的 mod+?', () => {
    const e = ev({ key: '?', code: 'Slash', shiftKey: true, metaKey: true });
    expect(matchesHotkey('mod+/', e, 'mac')).toBe(false);
    expect(matchesHotkey('mod+?', e, 'mac')).toBe(false);
  });

  it('US 布局 ⇧⌘7(e.key 为 &)仍是 mod+shift+7,不触发 mod+/', () => {
    const e = ev({ key: '&', code: 'Digit7', shiftKey: true, metaKey: true });
    expect(eventToCombo(e, 'mac')).toBe('mod+shift+7');
    expect(winningCommandFor(e, [spec('comment', 'mod+/'), spec('seven', 'mod+shift+7')], 'mac', {})?.id).toBe('seven');
    expect(winningCommandFor(e, [spec('comment', 'mod+/')], 'mac', {})).toBeUndefined();
  });

  it('按着 ⌥ 时不产生该候选(⌥ 层符号不支持,见 README 取舍)', () => {
    expect(
      matchesHotkey('mod+/', ev({ key: '/', code: 'Digit7', shiftKey: true, altKey: true, metaKey: true }), 'mac'),
    ).toBe(false);
  });
});
