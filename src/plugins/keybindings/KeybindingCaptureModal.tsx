// 用户改快捷键的按键捕获 modal(M-Settings v6.5)。
// 监听全局 keydown,实时把组合呈现成 'mod+shift+x' 形式;无修饰 Esc=取消,
// 无修饰 Backspace=清空(用户可保存空 = unbind;带修饰的 Esc / Backspace 照常录),无修饰 Enter=保存已录组合(VSCode 录键框同款,故 Enter 单键不可录),
// 其它键 = 当前组合。打开时焦点落在录制区(data-autofocus)。

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, KeyCap, Modal } from '@/design';
import {
  canonicalHotkey,
  formatHotkey,
  formatHotkeyParts,
  detectPlatform,
  type Platform,
} from '@/plugins/command-palette/format-hotkey';
import { defaultHotkeysOf, isValidHotkeyShape, type CommandSpec } from '@/plugins/registries/CommandRegistry';
import { getLocale, useT, useTWithFallback } from '@/i18n';
import { resolveEffectiveHotkey, resolveEffectiveHotkeys } from './keybindings-store';
import { eventHotkeyKey, isUnresolvedKeyName, physicalHotkeyKey } from '@/plugins/command-palette/event-hotkey-key';
import { useStableCallback } from '@/lib/use-stable-callback';
import { useAnnounceText } from '@/lib/use-announce-text';
import { renderTemplate } from '@/lib/render-template';
import {
  reservedHotkeyOfCommand,
  reservedPickerHotkeyOf,
  type ReservedPickerHotkey,
} from '@/plugins/picker/use-picker-toggle-hotkey';
import { selectHotkeyWinners, selectShadowedBindings } from '@/plugins/command-palette/useCommandHotkeys';
import { whenOverlaps } from '@/lib/editor-text-focus';

const PLATFORM = detectPlatform();
const EMPTY_CONFLICTS: readonly CommandSpec[] = [];
const EMPTY_OVERRIDES: Readonly<Record<string, string>> = {};

/** 提示行里的键帽:与同框录到的组合同一套符号(formatHotkeyParts,mac ↵ / ⌫ / ⎋)。 */
const HINT_KEYCAPS: Readonly<Record<string, ReactNode>> = {
  enter: <KeyCap>{formatHotkeyParts('enter', PLATFORM)}</KeyCap>,
  backspace: <KeyCap>{formatHotkeyParts('backspace', PLATFORM)}</KeyCap>,
  escape: <KeyCap>{formatHotkeyParts('escape', PLATFORM)}</KeyCap>,
};

function appendComboPart(combo: string, part: string): string {
  return combo ? `${combo}+${part}` : part;
}

interface KeybindingCaptureModalProps {
  readonly visible: boolean;
  readonly commandId: string;
  readonly commandTitle: string;
  readonly currentHotkey: string | undefined;
  readonly defaultHotkey: string | undefined;
  /** 全部命令快照,用于冲突检测. */
  readonly allCommands: readonly CommandSpec[];
  /** 用户快捷键 override 快照,用于冲突检测. */
  readonly overrides: Readonly<Record<string, string>>;
  /** 保存为新组合(空 = unbind);null 取消. */
  readonly onSave: (hotkey: string) => void;
  readonly onClose: () => void;
  readonly onResetToDefault: () => void;
  /** 点击冲突项:按该快捷键过滤列表(VSCode「显示相同的键绑定」);弹窗随即关闭、不保存。 */
  readonly onShowSameKeybindings?: (hotkey: string) => void;
}

/** 把 keyboard event 编成 'mod+shift+x' 形式. 单独修饰键 → null(等用户继续按).
 *  平台感知,与 matchesHotkey(R15)对称:mac 上 metaKey=主修饰键存 'mod'、ctrlKey 存 'ctrl';
 *  非 mac 上 ctrlKey=主修饰键存 'mod'、metaKey 存 'cmd'。否则塌缩成 'mod' 会让 mac 用户按
 *  Ctrl+K 存成 mod+k,而 R15 后 mod+k 只匹配 Cmd+K → 用户刚按的 Ctrl 绑定失效、冲突检测也
 *  拿错组合比对。(复审 loop R16,R15 捕获侧兄弟) */
export function eventToCombo(e: KeyboardEvent, platform: Platform = PLATFORM): string | null {
  const key = e.key;
  // AltGr 也是修饰键(Windows 单按为 ctrlKey + altKey + AltGraph,Linux 为无修饰 AltGraph),单独按下不录
  if (key === 'Meta' || key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'AltGraph') {
    return null;
  }
  let combo = '';
  if (platform === 'mac') {
    if (e.metaKey) combo = appendComboPart(combo, 'mod');
    if (e.ctrlKey) combo = appendComboPart(combo, 'ctrl');
  } else {
    if (e.ctrlKey) combo = appendComboPart(combo, 'mod');
    if (e.metaKey) combo = appendComboPart(combo, 'cmd');
  }
  if (e.shiftKey) combo = appendComboPart(combo, 'shift');
  if (e.altKey) combo = appendComboPart(combo, 'alt');
  // 主键与运行时匹配同一函数:⌥ / ⇧ 变形的字符(mac ⌥K → ˚、死键 Dead、⇧1 → !)按物理键记(alt+k / shift+1)。
  // 死键 / 输入法处理中的键 e.code 认不出 → 不录(否则录成字面的 dead / process / unidentified)
  if (isUnresolvedKeyName(key) && physicalHotkeyKey(e) === undefined) return null;
  combo = appendComboPart(combo, eventHotkeyKey(e));
  // 边界(E145):只产出注册侧 isValidHotkeyShape 接受的合法形态。Space(e.key === ' ')→ 含空白、
  // 主键为 '+'(→ 'shift++' 空段)等会被 compileCombo trim/split 成空主键 → 永远不触发 + 显示异常。
  // 这类无法表示的组合直接拒绝(返 null,不捕获),与注册/写端校验一致。
  return isValidHotkeyShape(combo) ? combo : null;
}

export function selectKeybindingConflicts(
  allCommands: readonly CommandSpec[],
  commandId: string,
  captured: string | null,
  overrides: Readonly<Record<string, string>> = EMPTY_OVERRIDES,
): readonly CommandSpec[] {
  if (!captured) return EMPTY_CONFLICTS;
  // 两侧都归一到运行时语义(主键别名 mod+up ≡ mod+arrowup;修饰键顺序/别名 shift+mod+enter ≡
  // mod+shift+enter):运行时会触发同一次按键,不归一就会两条命令抢同一个键而不提示。
  const capturedCanonical = canonicalHotkey(captured, PLATFORM);
  // 同键命令不论上下文条件(when)一律列出(VSCode keybindingsEditor:DefineKeybindingWidget.printExisting 按键精确查询全部条目)。
  // 无条件的用户绑定在分发表里先于默认绑定,会在有条件默认绑定的上下文里盖住它(⌘F 绑给别的命令 → 编辑器里不再查找);
  // 保存后谁响应由下方说明(selectSaveOutcome,与分发 / 设置页「冲突」标注同一张表)交代。
  let conflicts: CommandSpec[] | null = null;
  let conflictCount = 0;
  for (const command of allCommands) {
    if (command.id === commandId) continue;
    // 保留键归属命令(转到文件… / 显示所有命令)的保留键与旧 override 不分发,不是冲突(保留键由上方保留键拒绝处理);
    // 其附加默认键(F1)照常分发,算冲突。多默认键命令任一键相同即冲突。
    const effective =
      reservedHotkeyOfCommand(command.id) !== undefined
        ? (command.secondaryHotkeys ?? [])
        : resolveEffectiveHotkeys(command, overrides);
    if (!effective.some((h) => canonicalHotkey(h, PLATFORM) === capturedCanonical)) continue;
    if (conflicts === null) conflicts = new Array<CommandSpec>(allCommands.length);
    conflicts[conflictCount] = command;
    conflictCount += 1;
  }
  if (conflicts === null) return EMPTY_CONFLICTS;
  conflicts.length = conflictCount;
  return conflicts;
}

/** 两个快捷键(空串 / undefined = 未绑定)运行时语义是否相同。 */
function sameHotkey(a: string | undefined, b: string | undefined, platform: Platform): boolean {
  if (!a || !b) return !a && !b;
  return canonicalHotkey(a, platform) === canonicalHotkey(b, platform);
}

export type HotkeyEdit = 'reset' | 'none' | 'set';

/** 按 hotkeyEditOf 的分支落盘后的 overrides(reset 删本命令覆盖 / none 不变 / set 写 combo)。 */
export function overridesAfterHotkeyEdit(
  edit: HotkeyEdit,
  commandId: string,
  combo: string,
  overrides: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  if (edit === 'none') return overrides;
  if (edit === 'set') return { ...overrides, [commandId]: combo };
  const next: Record<string, string> = {};
  for (const [id, hotkey] of Object.entries(overrides)) if (id !== commandId) next[id] = hotkey;
  return next;
}

/**
 * 录键保存 / 删除快捷键(combo 空串 = 解绑)该怎么写:
 * - 'reset':已有用户覆盖且 combo 等于默认键(唯一默认键,或无默认键时解绑),且删掉覆盖后本命令不冲突落败 → 删覆盖,同「恢复默认」
 *  (同设置页「改回默认值即重置」)。多默认键命令录回主键不算:恢复默认会连附加默认键一起恢复,与只绑主键不等价;
 *   删覆盖后本命令落回默认层,被占用该键的另一命令压过(对方的用户绑定,或先注册的默认绑定 —— 分发表用户层在前、同层按注册顺序,
 *   见 buildCompiledBindings)也不算:生效命令会换成另一个,写覆盖才能保住;
 * - 'none':combo 等于当前生效键 → 不写(VSCode keybindingsEditor.updateKeybinding `currentKey !== key` 才编辑),不标「已修改」;
 * - 'set':写覆盖。
 */
export function hotkeyEditOf(
  cmd: Pick<CommandSpec, 'id' | 'hotkey' | 'secondaryHotkeys'>,
  combo: string,
  overrides: Readonly<Record<string, string>>,
  platform: Platform,
  allCommands: readonly CommandSpec[],
): HotkeyEdit {
  const defaults = defaultHotkeysOf(cmd);
  if (
    Object.hasOwn(overrides, cmd.id) &&
    defaults.length <= 1 &&
    sameHotkey(combo, defaults[0], platform) &&
    !selectShadowedBindings(allCommands, platform, overridesAfterHotkeyEdit('reset', cmd.id, combo, overrides)).has(
      cmd.id,
    )
  ) {
    return 'reset';
  }
  return sameHotkey(combo, resolveEffectiveHotkey(cmd, overrides), platform) ? 'none' : 'set';
}

export interface SaveOutcome {
  readonly edit: HotkeyEdit;
  /** 保存后在本命令全部上下文里压过它、实际响应所录按键的命令;本命令(至少在部分上下文)响应 → null。 */
  readonly winner: CommandSpec | null;
  /** 保存后仍(在部分上下文里)响应所录按键的冲突命令:条件只与本命令部分重叠,本命令压不过。 */
  readonly stillResponding: readonly CommandSpec[];
  /** 保存后仍响应所录按键、生效条件与本命令互斥的冲突命令(终端获焦 / 编辑器正文获焦):各自在自己的上下文响应。 */
  readonly respondingElsewhere: readonly CommandSpec[];
  /** 保存前是否有冲突命令(至少在部分上下文里)响应所录按键;没有 → 说明不能写「不再响应」。 */
  readonly conflictsRespondedBefore: boolean;
  /** 保存前本命令是否(至少在部分上下文里)响应所录按键;不响应 → 不能写「仍由本命令响应」。 */
  readonly selfRespondedBefore: boolean;
}

/**
 * 保存 captured 实际走的分支(hotkeyEditOf:恢复默认 / 不写 / 写覆盖),以及保存前后各命令对「所录按键」的裁决
 *(用户绑定优先于默认、同层先注册者优先、上下文条件按覆盖关系 —— 与分发同一判定,见 selectHotkeyWinners)。
 * 只看所录按键:多键命令别的键落败与此无关。
 */
export function selectSaveOutcome(
  allCommands: readonly CommandSpec[],
  commandId: string,
  captured: string,
  overrides: Readonly<Record<string, string>>,
  conflicts: readonly CommandSpec[],
): SaveOutcome {
  const cmd = allCommands.find((c) => c.id === commandId);
  const edit = cmd ? hotkeyEditOf(cmd, captured, overrides, PLATFORM, allCommands) : 'set';
  const after = selectHotkeyWinners(
    allCommands,
    PLATFORM,
    overridesAfterHotkeyEdit(edit, commandId, captured, overrides),
    captured,
  );
  const before = edit === 'none' ? after : selectHotkeyWinners(allCommands, PLATFORM, overrides, captured);
  const responding = conflicts.filter((c) => after.get(c.id) === null);
  // 无条件(when 缺省)与任何条件都重叠
  const overlapsSelf = (c: CommandSpec) =>
    cmd?.when === undefined || c.when === undefined || whenOverlaps(cmd.when, c.when);
  return {
    edit,
    winner: after.get(commandId) ?? null,
    stillResponding: responding.filter(overlapsSelf),
    respondingElsewhere: responding.filter((c) => !overlapsSelf(c)),
    conflictsRespondedBefore: conflicts.some((c) => before.get(c.id) === null),
    selfRespondedBefore: before.get(commandId) === null,
  };
}

/** 本命令保存后胜出时的冲突说明:写覆盖 → 用户设置优先;恢复默认 → 本命令先注册;不写 → 本来就由本命令响应。 */
const SELF_WINS_ADVICE_KEYS: Readonly<Record<HotkeyEdit, string>> = {
  set: 'keybindings.modal.conflict_advice_override',
  reset: 'keybindings.modal.conflict_advice_reset',
  none: 'keybindings.modal.conflict_advice_unchanged',
};

/** 按界面语言把并列项连成「A 和 B」(同 MarketplaceTab updateCheckFailure 的 Intl.ListFormat conjunction)。 */
function formatConjunction(items: readonly string[]): string {
  return new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(items);
}

/**
 * 本命令保存后胜出时取哪条说明(及说明里点名的命令):仍有条件部分重叠的冲突命令在部分上下文响应 → partial;
 * 否则仍有条件互斥的冲突命令在它自己的上下文响应 → disjoint(多个命令都用复数句式);
 * 本命令保存前已响应、冲突命令保存前就不响应 → still_self(不写「不再」)。本命令保存前不响应时按保存分支说明。
 */
function selfWinsAdvice(outcome: SaveOutcome): { readonly key: string; readonly named: readonly CommandSpec[] } {
  const { stillResponding: partial, respondingElsewhere: disjoint } = outcome;
  if (partial.length > 0) {
    const key = partial.length > 1 ? 'keybindings.modal.conflict_advice_partial_other' : 'keybindings.modal.conflict_advice_partial';
    return { key, named: partial };
  }
  // 条件互斥的冲突命令仍在它自己的上下文响应:如实说明各自响应(不说「部分重叠」,也不说「不再 / 不响应」)
  if (disjoint.length > 0) {
    const key = disjoint.length > 1 ? 'keybindings.modal.conflict_advice_disjoint_other' : 'keybindings.modal.conflict_advice_disjoint';
    return { key, named: disjoint };
  }
  if (outcome.edit !== 'none' && outcome.selfRespondedBefore && !outcome.conflictsRespondedBefore) {
    return { key: 'keybindings.modal.conflict_advice_still_self', named: [] };
  }
  return { key: SELF_WINS_ADVICE_KEYS[outcome.edit], named: [] };
}

export type { ReservedPickerHotkey } from '@/plugins/picker/use-picker-toggle-hotkey';

const RESERVED_MESSAGE_KEYS: Readonly<Record<ReservedPickerHotkey, string>> = {
  quick_open: 'keybindings.modal.reserved_quick_open',
  command_palette: 'keybindings.modal.reserved_command_palette',
};

/**
 * captured 是否撞上 Quick Open / 命令面板的保留键(⌘P / ⌘⇧P,平台感知)。这两个键是 document 级写死监听、
 * 不在 CommandRegistry:与命令挂在同一 document,stopPropagation 拦不住 → 一键两动作;编辑器焦点下
 * 又只弹 picker、命令永不执行。故作为保留键拒绝保存(不是可覆盖的警告)。
 */
export function selectReservedPickerHotkey(
  captured: string | null,
  platform: Platform = PLATFORM,
): ReservedPickerHotkey | null {
  return reservedPickerHotkeyOf(captured, platform);
}

export function KeybindingCaptureModal({
  visible,
  ...props
}: KeybindingCaptureModalProps) {
  if (!visible) return null;
  return <KeybindingCaptureModalBody {...props} />;
}

function KeybindingCaptureModalBody({
  commandId,
  commandTitle,
  currentHotkey,
  defaultHotkey,
  allCommands,
  overrides,
  onSave,
  onClose,
  onResetToDefault,
  onShowSameKeybindings,
}: Omit<KeybindingCaptureModalProps, 'visible'>) {
  const t = useT();
  const tk = useTWithFallback();
  // null = 还没捕获到完整组合(显示 currentHotkey 占位)
  // ''  = 显式 unbind(用户按了 Backspace)
  // string non-empty = 新组合
  const [captured, setCaptured] = useState<string | null>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  // keydown 监听只挂一次:Enter 保存经 ref 读最新的 captured / 保留键 / 冲突(赋值见下方 reserved 之后)。
  const acceptFromEnterRef = useRef<() => void>(() => {});
  const captureAreaRef = useRef<HTMLDivElement>(null);
  // 录到组合 / 清空那一刻的焦点元素:提交后若它已卸载 / 变 disabled / 在冲突列表内,焦点交回录制区(见下方 layout effect)。
  const focusBeforeCaptureRef = useRef<Element | null>(null);

  // Body 只在弹窗可见时挂载(外层 visible=false 直接不渲染)→ 每次打开都是全新 state,无需手动复位。
  useEffect(() => {
    // 弹窗所在文档(popout 子窗时是子窗 document,见下方 addEventListener 注释)。
    const doc = statusRef.current?.ownerDocument ?? document;
    const handler = (e: KeyboardEvent) => {
      const hasComboModifier = e.metaKey || e.ctrlKey || e.altKey;
      // VSCode DefineKeybindingWidget:只有无修饰的 Esc 取消、(Continuo)无修饰的 Backspace 清空(equals(KeyCode.Escape));
      // 带修饰的 Esc / Backspace(⌥Esc、⇧Esc、⌥⌫ …)照常录成组合 —— 下面 capture 阶段 stopPropagation,Modal 的 Esc 关闭监听收不到。
      const unmodified = !hasComboModifier && !e.shiftKey;
      if (e.key === 'Escape' && unmodified) {
        // 让 Modal 自己的 Esc 关闭逻辑接(我们传 onClose 给 Modal)
        return;
      }
      if (e.key === 'Tab' && !hasComboModifier) {
        // a11y(A62):不拦截 Tab / Shift+Tab。否则 eventToCombo 会把它们当成组合捕获并
        // preventDefault → 弹窗内键盘用户无法在 取消/重置/保存 间移动焦点(捕获组合后 Save
        // 启用却到达不了),形成键盘陷阱。放行让 Modal focus trap / 浏览器默认 Tab 处理焦点移动。
        // 带 Ctrl / Cmd / Alt 的 Tab(⌃Tab 切换编辑器等)不是焦点导航键,照常录成组合(VSCode 录键框连 Tab 都录,
        // 这里只为键盘可达性让出无修饰的 Tab / ⇧Tab)。
        return;
      }
      // a11y(A63,A62 同族):焦点已能 Tab 到 取消/重置/保存(A62)后,若仍把 Enter/Space 当组合
      // 捕获并 preventDefault,键盘用户无法激活聚焦的按钮 → 键盘断点仍在。当事件目标位于原生
      // 交互控件(按钮/链接/输入等)内且是「无修饰」激活键(Enter/Space)时放行,让控件激活;
      // 带 ctrl/meta/alt 的 Enter(如 mod+enter)按钮不会激活,仍按组合捕获,不影响绑定能力。
      const isActivationKey = e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar';
      if (isActivationKey && !hasComboModifier) {
        const target = e.target as Partial<Pick<Element, 'closest'>> | null;
        if (
          typeof target?.closest === 'function' &&
          target.closest('button, a[href], input, select, textarea, [role="button"]')
        ) {
          return;
        }
      }
      // VSCode 录键框(DefineKeybindingWidget):无修饰 Enter = 接受已录组合并关闭,不录成按键;
      // Shift/Ctrl/Cmd/Alt+Enter 仍按组合录。焦点在按钮上的 Enter 已在上面放行给按钮。
      if (e.key === 'Enter' && !hasComboModifier && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        acceptFromEnterRef.current();
        return;
      }
      if (e.key === 'Backspace' && unmodified) {
        e.preventDefault();
        e.stopPropagation();
        focusBeforeCaptureRef.current = doc.activeElement;
        setCaptured('');
        return;
      }
      const combo = eventToCombo(e);
      if (combo !== null) {
        e.preventDefault();
        e.stopPropagation();
        focusBeforeCaptureRef.current = doc.activeElement;
        setCaptured(combo);
      }
    };
    // capture 阶段拦截,避免 useCommandHotkeys 抢先 dispatch。挂在弹窗所在文档:Settings 面板弹出到
    // dockview popout 子窗时弹窗在子窗 DOM,按键只派发到子窗 document(全局 document 是主窗)。
    doc.addEventListener('keydown', handler, true);
    return () => doc.removeEventListener('keydown', handler, true);
  }, []);

  // VSCode DefineKeybindingWidget 焦点始终在录键输入框(冲突提示不可获焦)。这里冲突项是可 Tab 到的按钮:录到新组合后
  // 冲突列表重渲染(原按钮卸载)或「保存」/「重置」变 disabled,焦点会掉到 body → 之后按键 / Enter 不再在弹窗里。
  // 提交后焦点若在冲突列表内(内容已换成新组合的冲突)、已卸载或已 disabled,交回录制区;仍可用的「取消」等保持不动。
  useLayoutEffect(() => {
    const prev = focusBeforeCaptureRef.current;
    focusBeforeCaptureRef.current = null;
    const area = captureAreaRef.current;
    if (prev === null || area === null || prev === area) return;
    const lost =
      !prev.isConnected || prev.matches(':disabled') || prev.closest('[data-keybinding-conflicts]') !== null;
    if (lost) area.focus();
  }, [captured]);

  const display = captured ?? currentHotkey ?? '';
  const isUnbind = captured === '';
  const hasPending = captured !== null;
  const displayHotkeyParts = useMemo(() => {
    return formatHotkeyParts(display, PLATFORM);
  }, [display]);
  const defaultHotkeyLabel = useMemo(() => {
    return defaultHotkey ? formatHotkey(defaultHotkey, PLATFORM) : '';
  }, [defaultHotkey]);

  // 冲突检测:只在用户已捕获新组合(captured 非空)时检查;扫描其它命令的
  // effective hotkey 与新组合相同的(VSCode 同款 — 允许保存,只显示警告)
  const conflicts = useMemo(() => {
    return selectKeybindingConflicts(allCommands, commandId, captured, overrides);
  }, [captured, allCommands, commandId, overrides]);

  const reserved = useMemo(() => selectReservedPickerHotkey(captured), [captured]);
  // 有冲突时:保存走的分支与保存后实际响应该键的命令(本命令胜出 → null),决定冲突说明文案。
  const saveOutcome = useMemo(
    () =>
      captured && conflicts.length > 0
        ? selectSaveOutcome(allCommands, commandId, captured, overrides, conflicts)
        : null,
    [captured, conflicts, allCommands, commandId, overrides],
  );
  const winnerAfterSave = saveOutcome?.winner ?? null;
  // 胜出方有用户绑定 → 「也是你设置的且优先」;只是先注册的默认绑定(录到当前生效键、不写覆盖时)→ 「先注册」;
  // 本命令胜出 → selfWinsAdvice(条件部分重叠 / 互斥的冲突命令仍响应 / 保存前就不响应 / 按保存分支给理由)
  const selfAdvice = !winnerAfterSave && saveOutcome ? selfWinsAdvice(saveOutcome) : null;
  const conflictAdvice = winnerAfterSave
    ? t(
        Object.hasOwn(overrides, winnerAfterSave.id)
          ? 'keybindings.modal.conflict_advice_still_other'
          : 'keybindings.modal.conflict_advice_still_other_default',
        { command: tk(winnerAfterSave.titleKey, winnerAfterSave.title) },
      )
    : selfAdvice
      ? t(selfAdvice.key, {
          command: formatConjunction(selfAdvice.named.map((c) => tk(c.titleKey, c.title))),
          // 多个命令:逐个加引号再按界面语言连接(en “A” and “B” / “A”, “B”, and “C”;单个命令的引号在文案模板里)
          commands: formatConjunction(
            selfAdvice.named.map((c) =>
              t('keybindings.modal.conflict_command_quoted', { command: tk(c.titleKey, c.title) }),
            ),
          ),
        })
      : '';
  // a11y:冲突警告与内容同次出现(自身作 live region 多数读屏不播)→ 只静态显示,每次录到有冲突的组合经常驻播报区 assertive
  // 播一次(VSCode DefineKeybindingWidget.printExisting:aria.alert「N 个现有命令具有此键绑定」)。弹窗内的播报写进模态里的区域。
  useAnnounceText(
    conflicts.length > 0
      ? [
          t('keybindings.modal.conflict_title'),
          formatConjunction(conflicts.map((c) => tk(c.titleKey, c.title))),
          conflictAdvice,
        ].join(' ')
      : null,
    { politeness: 'assertive', docRef: statusRef, trigger: captured },
  );

  // 保留键(保存被禁用)与冲突(会让出 / 抢走别的命令的键)时 Enter 不保存 —— 冲突须用户看过警告后显式点「保存」(提示行同步改写)。
  // 未录到组合时 Enter 关闭且不做修改(VSCode DefineKeybindingWidget onEnter → hide,define 以 null 结束)。
  acceptFromEnterRef.current = () => {
    if (captured === null) {
      onClose();
      return;
    }
    if (reserved !== null || conflicts.length > 0) return;
    onSave(captured);
    onClose();
  };

  // 引用必须稳定(同 ConfirmDialog):调用方传内联 onClose,命令注册表变化等重渲会让 Modal 焦点 / 键盘栈
  // effect 重跑,把捕获中的焦点拉回、叠在上层的弹窗被挤下栈顶。
  const handleModalClose = useStableCallback(onClose);

  return (
    <Modal
      visible
      onClose={handleModalClose}
      className="w-[420px] p-5"
      aria-labelledby="keybinding-capture-title"
    >
      {/* a11y(A13):dialog 关联标题。 */}
      <h2 id="keybinding-capture-title" className="text-sm font-medium text-fg">
        {t('keybindings.modal.title')}
      </h2>
      {/* 标签与命令名之间、提示文案与键帽之间是整句模板里的文本空格 / 标点(不是 flex gap):视觉与读屏连读都不粘连。 */}
      <div className="mt-1 text-xs text-fg-muted">
        {renderTemplate(t('keybindings.modal.command_line'), {
          command: <span className="text-fg">{commandTitle}</span>,
        })}
      </div>

      {/* a11y(A61,A52 同族:捕获结果框本身):按键由 document capture 处理,焦点不在此框上,
          框内容随每次按键在「按下新组合」/组合键/「未绑定」间动态切换。无 live region 时 AT
          用户按下组合后听不到是否已捕获/清空,只能盲目保存。捕获结果是中性进度 → role=status
          (polite,不打断);A52 修的是冲突警告(下方),这是捕获结果框本身。 */}
      {/* 录制区可获焦并是初始焦点(data-autofocus):否则 Modal 把初始焦点给第一个按钮「取消」,用户按 Enter
          想确认却等于点了取消。焦点在这里时无修饰 Enter = 保存(VSCode 录键框的输入框同款)。 */}
      <div
        ref={captureAreaRef}
        data-testid="keybinding-capture-area"
        role="group"
        aria-label={t('keybindings.modal.press_combo')}
        tabIndex={0}
        data-autofocus
        className="mt-4 rounded border border-line bg-panel-soft/50 outline-none focus-visible:border-focus-ring"
      >
      <div
        ref={statusRef}
        role="status"
        className="flex min-h-[60px] items-center justify-center p-4"
      >
        {isUnbind ? (
          <span className="text-xs text-fg-dim">{t('keybindings.modal.unbound')}</span>
        ) : display ? (
          <span className="flex items-center gap-1">
            {displayHotkeyParts.map((p) => (
              <KeyCap key={p}>{p}</KeyCap>
            ))}
          </span>
        ) : (
          <span className="text-xs text-fg-dim">{t('keybindings.modal.press_combo')}</span>
        )}
      </div>
      </div>

      <div data-testid="keybinding-capture-hints" className="mt-2 text-2xs leading-5 text-fg-dim">
        {/* 有冲突时 Enter 不保存(见 acceptFromEnterRef),提示行与行为一致:改为点「保存」确认。 */}
        {renderTemplate(
          t(conflicts.length > 0 ? 'keybindings.modal.hint_keys_conflict' : 'keybindings.modal.hint_keys'),
          HINT_KEYCAPS,
        )}
        {defaultHotkey && t('keybindings.modal.hint_default', { hotkey: defaultHotkeyLabel })}
      </div>

      {reserved !== null && (
        // 保留键拒绝保存(下方保存按钮 disabled):用 role=alert 立即播报,区别于可覆盖的冲突警告。
        <div
          role="alert"
          className="mt-2 rounded border border-warning/40 bg-warning/10 p-2 text-[11px] text-warning"
        >
          {t(RESERVED_MESSAGE_KEYS[reserved])}
        </div>
      )}

      {conflicts.length > 0 && (
        // 只静态显示;读屏播报见上方 useAnnounceText(捕获后才出现,自身作 live region 多数读屏不播)。
        <div
          data-keybinding-conflict-warning=""
          className="mt-2 rounded border border-warning/40 bg-warning/10 p-2 text-[11px] text-warning"
        >
          <div className="font-medium">
            {/* a11y(A89,A84 同族):conflict_title catalog 已去 ⚠️,视觉警告 emoji 在 JSX 用
                aria-hidden 单独渲染,读屏不读成符号名。 */}
            <span aria-hidden="true">⚠️</span> {t('keybindings.modal.conflict_title')}
          </div>
          <ul data-keybinding-conflicts className="mt-1 space-y-0.5">
            {conflicts.map((c) => (
              <li key={c.id}>
                {/* 点击:关弹窗并按该快捷键过滤列表(VSCode「显示相同的键绑定」)。行内链接式紧凑按钮,design Button 的
                    内边距 / 底色不适用;复用语义 token。 */}
                <button
                  type="button"
                  className="cursor-pointer rounded-sm text-left text-warning underline-offset-2 outline-none hover:underline focus-visible:outline-solid focus-visible:outline-1 focus-visible:outline-focus-ring"
                  title={t('keybindings.modal.conflict_show_same')}
                  onClick={() => {
                    if (!captured) return;
                    onShowSameKeybindings?.(captured);
                    onClose();
                  }}
                >
                  {tk(c.titleKey, c.title)} <code className="text-2xs text-warning/70">{c.id}</code>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-1 text-warning/80">{conflictAdvice}</div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          // 恢复默认 = 删除用户覆盖(同设置页行内重置):有覆盖才可用
          disabled={!Object.hasOwn(overrides, commandId)}
          onClick={() => {
            onResetToDefault();
            onClose();
          }}
        >
          {t('keybindings.modal.reset_default')}
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={!hasPending || reserved !== null}
          onClick={() => {
            if (captured === null || reserved !== null) return;
            onSave(captured);
            onClose();
          }}
        >
          {t('common.save')}
        </Button>
      </div>
    </Modal>
  );
}
