// 单个设置项的通用渲染器(M-Settings v6 / UI polish)。
// 视觉对齐 demo(Industrial IDE Dark):
//   - title 后 inline id chip(浅底 + 等宽,保留原大小写:id 区分大小写,大写化会误导照抄),取代独占一行
//   - boolean → design Switch(滑块,占空间小)
//   - select  → SegmentedControl(spec.enum)
//   - number  → Input + 单位 chip(右侧)
//   - text    → Input(number / text 停止键入后防抖提交,见 useSettingInputDraft)
//   - reset   → 始终占位的 ↺,override 时可见
//   - 右键 / Shift+F10 / 行上的「更多操作」齿轮(悬停 / 聚焦时显示)→ 菜单:重置设置 ─ 复制设置 ID / 将设置复制为 JSON
//     (VSCode settingsTree settingActions;外壳同 tab 右键菜单)。BDD: src/__tests__/list-context-menus/

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import {
  Badge,
  IconButton,
  Input,
  SegmentedControl,
  Switch,
  type SegmentedControlOption,
} from '@/design';
import { isImeComposing } from '@/design/ime';
import { sliceCodeUnits } from '../../../electron/shared/slice-code-units';
import { useLocale, useT } from '@/i18n';
import { announce } from '@/lib/announce';
import { dispatchContextMenuAt, isContextMenuKey, isEditableTarget } from '@/lib/context-menu-key';
import { TabContextMenu, type TabMenuEntry } from '@/lib/TabContextMenu';
import { ResetIcon } from '@/lib/ui-icons';
import { copyToClipboardOrNotify } from '@/panels/Explorer/copy-to-clipboard';
import { GeneralIcon } from './tab-icons';
import { WORKBENCH_TRUSTED_DOMAINS } from './core-setting-specs';
import { TrustedDomainsSettingRow } from './TrustedDomainsSettingRow';
import {
  clampSettingNumber,
  coerceSettingValue,
  SI_TEXT_VALUE_MAX,
  type SettingItemSpec,
  type SettingItemValue,
} from '../registries/SettingItemRegistry';
import { useSettingsValuesStore } from './values-store';
import { SETTING_ROW_CONTROL_SELECTOR } from './settings-list-keyboard';
import { ownValue } from '@shared/own-value';

/** 把输入框文本解析成可提交的数字;空串 / 非有限数 → null。 */
function parseSettingNumber(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** 允许范围提示(对齐 VSCode 设置的校验文案);合法值返回 null。 */
function numberRangeError(
  spec: SettingItemSpec,
  n: number | null,
  t: ReturnType<typeof useT>,
): string | null {
  if (n !== null && clampSettingNumber(spec, n) === n) return null;
  // 空 / 不是数字 → 先报「必须是数字」,再看范围(VSCode settingsValidation createValidator:expectedNumeric 先于 min / max)
  if (n === null) return t('settings.item.number_nan');
  const { min, max } = spec;
  if (typeof min === 'number' && typeof max === 'number') return t('settings.item.number_range', { min, max });
  if (typeof min === 'number') return t('settings.item.number_min', { min });
  if (typeof max === 'number') return t('settings.item.number_max', { max });
  return t('settings.item.number_nan');
}

/**
 * number / text 输入框停止键入多久后提交(VSCode settingsEditor2 SETTING_UPDATE_SLOW_DEBOUNCE:数字 / 字符串
 * 设置走 1000ms Delayer,开关 / 枚举走 200ms)。每键提交会让中途的合法前缀生效(键入 1000 时 10 已存盘、
 * 所有窗口字号变 10),文本项每键重排所有编辑器 / 终端。导出供规范断言。
 */
export const SETTING_INPUT_COMMIT_DELAY_MS = 1000;

interface SettingDraft {
  readonly text: string;
  /** 草稿对应的「已知值」:value 不再等于它 → 被别处改了(重置、别的窗口)。 */
  readonly forValue: SettingItemValue;
  /** 待提交的合法值(防抖中);undefined = 无待提交(已提交 / 草稿非法)。 */
  readonly pending: SettingItemValue | undefined;
}

/**
 * number / text 设置项输入框的草稿(对齐 VSCode 设置编辑器):键入的文本放本地草稿,合法值停止键入
 * SETTING_INPUT_COMMIT_DELAY_MS 后提交(新键入重新计时);失焦 / Enter / 卸载(关闭设置页、切换类别)立即提交。
 * 非法草稿(parse 返回 null:越界 / 非数字)不提交,并取消此前待提交的合法前缀(VSCode 校验失败只是不触发
 * onChange,已排队的前缀仍会写入 —— 刻意不照搬);也不静默钳制改值,而是保留草稿由调用方显示提示。
 */
function useSettingInputDraft(
  spec: SettingItemSpec,
  value: SettingItemValue,
  parse: (raw: string) => SettingItemValue | null,
  onCommit: (v: SettingItemValue) => void,
) {
  const [draftState, setDraftState] = useState<SettingDraft | null>(null);
  const [focused, setFocused] = useState(false);
  // 值被别处改了 → 草稿作废显示新值(否则键入的旧文本一直遮住它),在渲染期就清掉(只派生为 null 的话值
  // 变回 forValue 时旧文本会复活)。正在编辑(聚焦)时不作废:别的窗口同步来的值不覆盖正在键入的框
  //(VSCode renderTree 跳过聚焦中的设置控件),失焦后再显示新值。
  if (draftState !== null && !focused && !Object.is(draftState.forValue, value)) setDraftState(null);
  const draft = draftState !== null && (focused || Object.is(draftState.forValue, value)) ? draftState : null;

  const commit = (d: SettingDraft): void => {
    if (d.pending === undefined) return;
    onCommit(d.pending);
    setDraftState({ text: d.text, forValue: coerceSettingValue(spec, d.pending), pending: undefined });
  };
  // 定时器 / 卸载清理里读最新的草稿与提交函数(提交函数含 isStillRegistered 等每次渲染的闭包)。
  const latestRef = useRef({ draft, commit });
  useLayoutEffect(() => {
    latestRef.current = { draft, commit };
  });
  useEffect(() => {
    if (draft?.pending === undefined) return;
    const timer = setTimeout(() => latestRef.current.commit(draft), SETTING_INPUT_COMMIT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft]);
  // 防抖中卸载(关闭设置页、切换类别、搜索过滤掉本行)或窗口关闭 / 退出应用(pagehide,React 不卸载)→ 合法草稿
  // 立即提交,不丢(写入同步发给 main)。
  useEffect(() => {
    const flush = (): void => {
      const { draft: d, commit: c } = latestRef.current;
      if (d !== null) c(d);
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);
  // 失焦 / Enter:提交待提交的合法草稿并丢弃草稿,回显规整后的值(「016」→「16」);非法草稿保留(连同提示)。
  const settle = (): void => {
    if (draft === null || parse(draft.text) === null) return;
    if (draft.pending !== undefined) onCommit(draft.pending);
    setDraftState(null);
  };
  return {
    draftText: draft?.text ?? null,
    pending: draft?.pending,
    /** 丢弃草稿(含待提交值):重置等显式改值后显示新值,聚焦中也不再提交旧草稿。 */
    discard: () => setDraftState(null),
    inputProps: {
      value: draft?.text ?? String(value),
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        const raw = e.target.value;
        setDraftState({ text: raw, forValue: value, pending: parse(raw) ?? undefined });
      },
      onFocus: () => setFocused(true),
      onBlur: () => {
        setFocused(false);
        settle();
      },
      onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
        // 输入法组字中的 Enter 是确认候选词,不提交组字中途的文字
        if (e.key === 'Enter' && !isImeComposing(e.nativeEvent)) settle();
      },
    },
  };
}

const EMPTY_SETTING_SELECT_OPTIONS: readonly SegmentedControlOption<string>[] = [];
const RESET_DEFAULT_ICON = <ResetIcon size={12} />;
const MORE_ACTIONS_ICON = <GeneralIcon />;
/**
 * 设置项主体布局:窄于 32rem(行自身宽度)上下排列,否则左右并排(控件靠右)。并排时允许换行:文字列至少占 16rem
 *(SETTING_ROW_TEXT_CLASS_NAME),控件放不下(如选项很多的分段控件)就整块换到文字下方(VSCode 设置项本就是上下排列),
 * 不再把文字列挤成几像素宽、标题一字一行。导出供规范断言。
 */
export const SETTING_ROW_LAYOUT_CLASS_NAME =
  'flex flex-col items-start gap-3 @lg:flex-row @lg:flex-wrap @lg:justify-between @lg:gap-x-6 @lg:gap-y-3';
/** 设置项文字列(标题 / id / 描述):并排时的伸缩基准 16rem,见 SETTING_ROW_LAYOUT_CLASS_NAME。 */
export const SETTING_ROW_TEXT_CLASS_NAME = 'min-w-0 max-w-full flex-1 @lg:basis-64';

interface SettingItemRowProps {
  readonly spec: SettingItemSpec;
  /**
   * race(R58):写 settings value 前复查该 setting item 仍注册(用户操作前可能被插件 unregister)。
   * 默认恒真(单测 / 不关心场景);渲染行的父组件(CategoryTabContent / SettingsSearchResults)
   * 注入 live 检查 `(id) => coApp.settingItems.get(id) !== undefined`,使已移除 setting 的旧控件
   * 不再把 override 写到不存在的 id(localStorage 残留 + 同 id 重注册意外继承)。
   */
  readonly isStillRegistered?: (id: string) => boolean;
}

export function SettingItemRow(props: SettingItemRowProps) {
  // 外链受信域名的值在 main(不进设置值 store),用专门的行(见 WORKBENCH_TRUSTED_DOMAINS)
  if (props.spec.id === WORKBENCH_TRUSTED_DOMAINS.id) return <TrustedDomainsSettingRow spec={props.spec} />;
  return <ValueSettingItemRow {...props} />;
}

function ValueSettingItemRow({
  spec,
  isStillRegistered = () => true,
}: SettingItemRowProps) {
  const t = useT();
  const locale = useLocale();
  const title = spec.titleKey ? t(spec.titleKey) : spec.title;
  const description = spec.descriptionKey
    ? t(spec.descriptionKey)
    : spec.description;
  const stored = useSettingsValuesStore((s) => ownValue(s.values, spec.id));
  const updateValue = useSettingsValuesStore((s) => s.updateValue);
  const resetRaw = useSettingsValuesStore((s) => s.reset);
  // race(R58):所有写入经此包装,写前复查 setting 仍注册;已移除则跳过(不写不报)。
  // 改回默认值 = 重置(VSCode settingsEditor2.updateChangedSetting / configurationService.updateValue:新值 === 默认值时写
  // undefined):store.updateValue 按 spec 规整后比较,等于默认即走 reset(删键 + 本窗重置通知,语言项据此把默认语言推给 main),
  // 不留「等于默认值的 override」,否则竖条 / 读屏「已修改」/ 重置按钮 / `@modified` 都还在。内置命令 / 选择器共用同一入口。
  const setValue = (id: string, v: SettingItemValue): void => {
    if (!isStillRegistered(id)) return;
    updateValue(id, v);
  };
  // 重置后按钮立刻 disabled + invisible,焦点会掉到 body → 提交后把焦点移到同行编辑控件(select 须等重渲后
  // 新选中项才是 tabindex=0,故在 layout effect 里聚焦)。
  const controlsRef = useRef<HTMLDivElement>(null);
  const focusControlAfterResetRef = useRef(false);
  useLayoutEffect(() => {
    if (!focusControlAfterResetRef.current) return;
    focusControlAfterResetRef.current = false;
    controlsRef.current?.querySelector<HTMLElement>(SETTING_ROW_CONTROL_SELECTOR)?.focus();
  });
  const reset = (id: string): void => {
    if (!isStillRegistered(id)) return;
    focusControlAfterResetRef.current = true;
    // 显式重置优先于输入框里待提交的草稿(VSCode manualReset 立即写入并强制重绘):否则焦点仍在输入框时
    // (键盘 / 菜单触发)草稿不作废,防抖到时又把旧值写回。
    inputDraft.discard();
    resetRaw(id);
  };
  // 与消费者(useSettingValue)同一 coerceSettingValue 规整:越界 number clamp、非法
  // select 回退 default —— 否则设置页显示篡改/旧版 localStorage 原始脏值,与实际生效值不一致。
  const value = coerceSettingValue(spec, stored ?? spec.default);
  // number / text 草稿(其它类型不用,hook 须无条件调用):合法值防抖提交,number 越界不提交并行内提示
  const inputDraft = useSettingInputDraft(
    spec,
    value,
    (raw) => {
      if (spec.type !== 'number') return sliceCodeUnits(raw, SI_TEXT_VALUE_MAX);
      const n = parseSettingNumber(raw);
      return n !== null && clampSettingNumber(spec, n) === n ? n : null;
    },
    (v) => setValue(spec.id, v),
  );
  const numberError =
    spec.type === 'number' && inputDraft.draftText !== null
      ? numberRangeError(spec, parseSettingNumber(inputDraft.draftText), t)
      : null;
  // 用户键入出现新的校验错误(或错误文本变化)时播报(VSCode settingsTree renderValidations:输入时 aria.status(错误),
  // 渲染初始值不播)。错误只来自键入的草稿,挂载时为 null;同一错误继续键入不重播(VSCode 每键都播)。只在草稿文本变化时播:
  // 切换语言 / 插件改 min·max 让失焦后保留的非法草稿的错误文本变了,但不是用户输入,不播。
  const rowRef = useRef<HTMLDivElement>(null);
  const lastValidationRef = useRef<{ error: string | null; text: string | null }>({ error: null, text: null });
  useEffect(() => {
    const last = lastValidationRef.current;
    if (numberError !== null && numberError !== last.error && inputDraft.draftText !== last.text) {
      announce(numberError, { doc: rowRef.current?.ownerDocument });
    }
    lastValidationRef.current = { error: numberError, text: inputDraft.draftText };
  }, [numberError, inputDraft.draftText]);
  // values 中存在 override → 显示 reset;undefined 表示走 default,无需 reset。防抖中按待提交值判断(提交时改回
  // 默认值即重置),不必等一秒才亮起;点重置时输入框先失焦提交草稿,再重置。
  const isOverridden =
    inputDraft.pending !== undefined
      ? coerceSettingValue(spec, inputDraft.pending) !== spec.default
      : stored !== undefined;
  // 重置提示里的默认值:select 显示选项文案(如语言「中文」),数字 / 文本显示原始值;布尔(开关本身即值,
  // 不显示 true / false 字面量)与空文本不带括注,只写「恢复默认」。
  const defaultOption =
    spec.type === 'select' ? spec.enum?.find((o) => o.value === spec.default) : undefined;
  const defaultLabel =
    spec.type === 'boolean'
      ? ''
      : defaultOption
        ? defaultOption.labelKey
          ? t(defaultOption.labelKey)
          : defaultOption.label
        : String(spec.default);
  // a11y(A21,A4 同族):把设置标题与控件建立可访问关联 —— 标题给稳定 id,number/text/select
  // 控件 aria-labelledby 指向它,否则 AT 聚焦只读「spinbutton/edit text/radiogroup」不知编辑哪项。
  const titleId = `setting-title-${spec.id}`;
  const numberErrorId = `setting-error-${spec.id}`;
  const modifiedId = `setting-modified-${spec.id}`;
  const descriptionId = `setting-description-${spec.id}`;
  // 控件的可访问描述(VSCode 行 aria-label 的 ariaLabelSections:「已修改.」在描述之前):已修改说明 + 设置描述;
  // 数字框出错时错误提示排最前(VSCode 把校验错误设在输入框外层 aria-label 上,先于行描述读到)。
  const describedBy = (...ids: Array<string | false>): string | undefined =>
    ids.filter((id) => id !== false).join(' ') || undefined;
  const controlDescribedBy = describedBy(isOverridden && modifiedId, !!description && descriptionId);
  const numberDescribedBy = describedBy(
    numberError !== null && numberErrorId,
    isOverridden && modifiedId,
    !!description && descriptionId,
  );
  const selectOptions = useMemo<
    readonly SegmentedControlOption<string>[]
  >(() => {
    void locale; // deps:t 内部按当前 locale 翻译 labelKey
    if (spec.type !== 'select' || !spec.enum) {
      return EMPTY_SETTING_SELECT_OPTIONS;
    }
    const options = new Array<SegmentedControlOption<string>>(spec.enum.length);
    for (let i = 0; i < spec.enum.length; i += 1) {
      const o = spec.enum[i]!;
      const optionDescription = o.descriptionKey ? t(o.descriptionKey) : o.description;
      options[i] = {
        id: o.value,
        label: o.labelKey ? t(o.labelKey) : o.label,
        ...(optionDescription ? { description: optionDescription } : {}),
      };
    }
    return options;
  }, [locale, spec.enum, spec.type, t]);
  // 枚举选项说明(VSCode enumDescriptions,BDD: setting-enum-descriptions):说明区显示悬停中的选项、否则当前值的说明
  //(VSCode SelectBox 详情区:打开时显示选中项、键盘 / 悬停移动聚焦项时换成聚焦项;分段控件方向键即选中,聚焦项 = 选中项)。
  const [hoveredOption, setHoveredOption] = useState<string | null>(null);
  const hasEnumDescriptions = selectOptions.some((o) => o.description !== undefined);
  const shownOption = hoveredOption ?? String(value);

  // 右键菜单(VSCode settingsTree settingActions 同序):重置设置(未覆盖时置灰)─ 复制设置 ID / 将设置复制为 JSON
  //(`"id": 值`,值为当前生效值)。跳过:复制为 URL(无 URL 协议入口)、应用到所有配置文件 / 同步(无配置文件 / 同步)。
  const moreRef = useRef<HTMLButtonElement>(null);
  const menuEntries = (): TabMenuEntry[] => {
    const copyFailed = t('panels.terminal.ctx.copy_failed');
    return [
      { label: t('settings.item.ctx.reset'), onSelect: () => reset(spec.id), disabled: !isOverridden },
      'separator',
      { label: t('settings.item.ctx.copy_id'), onSelect: () => void copyToClipboardOrNotify(spec.id, copyFailed) },
      {
        label: t('settings.item.ctx.copy_json'),
        onSelect: () => void copyToClipboardOrNotify(`"${spec.id}": ${JSON.stringify(value, undefined, '  ')}`, copyFailed),
      },
    ];
  };

  // 窄宽(设置面板被挤到几百像素)时按行自身宽度(容器查询 @container)改为上下排列:标题 / 描述在上、控件
  // 在下(VSCode 设置项本就是上下排列);宽于 32rem 才左右并排。左右并排时控件区 shrink-0,文字列至少 16rem,
  // 放不下时控件整块换到下一行(否则左侧只剩几像素 → 标题一字一行)。标题行可换行;id 徽标过长时省略号截断而不撑破行。
  // 行可聚焦(tabIndex=-1,不进 Tab 序):右键按下即聚焦本行,菜单 Esc 关闭后焦点回到本行;↑↓ 在行间移动
  //(BDD: settings-list-keyboard)。role=group + 标题 / 描述:读屏到行即读出是哪项(VSCode 设置行 aria-label)。
  // 键盘回焦(Esc)时 focus-visible 画内嵌 focus-ring 轮廓(同搜索结果树 / 资源管理器行);鼠标点击不画。
  return (
    <TabContextMenu entries={menuEntries} keyboardAnchor={() => moreRef.current}>
      <div
        ref={rowRef}
        tabIndex={-1}
        role="group"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        data-setting-row={spec.id}
        data-modified={isOverridden ? 'true' : undefined}
        className="group/setting @container relative border-b border-line/50 py-5 outline-none focus-visible:outline-solid focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-focus-ring last:border-b-0"
      >
        {/* 已修改指示条(VSCode .setting-item-modified-indicator:有 override 的行左侧一道主色竖线,悬停提示「已修改」),
            画在内容区左内边距里;读屏用标题后的 sr-only「已修改」。 */}
        {isOverridden && (
          <span
            aria-hidden="true"
            data-testid="setting-modified-indicator"
            title={t('settings.item.modified_hint')}
            className="absolute inset-y-5 -left-3 w-1.5 border-l-2 border-accent"
          />
        )}
        <div className={SETTING_ROW_LAYOUT_CLASS_NAME}>
          <div className={SETTING_ROW_TEXT_CLASS_NAME}>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span id={titleId} className="min-w-0 break-words text-sm text-fg">
                {title}
              </span>
              {/* VSCode 设置行 aria-label 的「Modified.」:控件经 aria-describedby 指向它,读屏聚焦即读到「已修改」;
                  不放进标题(可访问名),否则改值后控件的名字跟着变。 */}
              {isOverridden && (
                <span id={modifiedId} className="sr-only">
                  {t('settings.item.modified')}
                </span>
              )}
              {/* id chip:design Badge xs(浅底)+ <code> 等宽紧贴 title 显示,取代独占一行;不 uppercase —— id 区分大小写 */}
              <Badge size="xs" className="min-w-0 max-w-full">
                <code className="min-w-0 truncate" title={spec.id}>
                  {spec.id}
                </code>
              </Badge>
              {/* 「更多操作」(VSCode 设置项左侧齿轮):悬停 / 行内有焦点 / 菜单打开时显示,点击在按钮处打开同一菜单 */}
              <IconButton
                ref={moreRef}
                size="xs"
                title={t('settings.item.more_actions')}
                aria-label={t('settings.item.more_actions_aria', { setting: title })}
                aria-haspopup="menu"
                onClick={(e) => dispatchContextMenuAt(e.currentTarget)}
                className="self-center opacity-0 focus-visible:opacity-100 group-hover/setting:opacity-100 group-focus-within/setting:opacity-100 group-data-[state=open]/setting:opacity-100"
              >
                {MORE_ACTIONS_ICON}
              </IconButton>
            </div>
            {description && (
              <div id={descriptionId} className="mt-1 text-xs text-fg-muted">
                {description}
              </div>
            )}
            {/* 所有说明叠放在同一格、只显示一条(其余 invisible,不进可访问树):高度取最高的那条,悬停切换不跳动
                (VSCode selectBoxCustom measureMaxDetailsHeight)。读屏经各选项的 aria-description 读到说明。 */}
            {hasEnumDescriptions && (
              <div data-setting-enum-description="" className="mt-1 grid text-xs text-fg-muted">
                {selectOptions.map((o) =>
                  o.description === undefined ? null : (
                    <div key={o.id} className={o.id === shownOption ? '[grid-area:1/1]' : 'invisible [grid-area:1/1]'}>
                      {o.description}
                    </div>
                  ),
                )}
              </div>
            )}
            {numberError !== null && (
              <div id={numberErrorId} className="mt-1 text-xs text-error">
                {numberError}
              </div>
            )}
          </div>
          {/* 输入框里右键 / Shift+F10 留给原生编辑菜单(剪切 / 复制 / 粘贴),不打开设置项菜单 */}
          <div
            ref={controlsRef}
            className="flex min-w-0 max-w-full shrink-0 flex-wrap items-center gap-2"
            onContextMenu={(e) => {
              if (isEditableTarget(e.target)) e.stopPropagation();
            }}
            onKeyDown={(e) => {
              if (isEditableTarget(e.target) && isContextMenuKey(e.nativeEvent)) e.stopPropagation();
            }}
          >
          {spec.type === 'boolean' && (
            // a11y(A4):role=switch 须有可访问名(= 设置标题),否则 AT 只读「switch checked」不知切换哪个设置。
            <Switch
              checked={Boolean(value)}
              onCheckedChange={(v) => setValue(spec.id, v)}
              aria-label={title}
              aria-describedby={controlDescribedBy}
            />
          )}
          {spec.type === 'select' && spec.enum && (
            <SegmentedControl
              size="sm"
              ariaLabelledby={titleId}
              ariaDescribedby={controlDescribedBy}
              options={selectOptions}
              value={String(value)}
              // 点已选中的选项不写入(VSCode settingsTree 的 SelectBox 只在选择变化时 onDidSelect):否则显式写着默认值时被当「改回默认」删掉
              onChange={(id) => {
                if (id !== String(value)) setValue(spec.id, id);
              }}
              onHighlightChange={hasEnumDescriptions ? setHoveredOption : undefined}
            />
          )}
          {spec.type === 'number' && (
            <div className="flex min-w-0 max-w-full items-center gap-1">
              <Input
                type="number"
                size="sm"
                aria-labelledby={titleId}
                aria-invalid={numberError !== null ? true : undefined}
                aria-describedby={numberDescribedBy}
                min={spec.min}
                max={spec.max}
                // 未给 step → "any"(VSCode settingsTree:非整数设置 inputBox.step='any'):↑ / ↓ 一次 ±1、任意小数合法。
                step={spec.step ?? 'any'}
                {...inputDraft.inputProps}
                className="w-24 min-w-0 max-w-full text-right"
              />
              {spec.unit && (
                <Badge size="xs" className="select-none uppercase tracking-wider">
                  {spec.unit}
                </Badge>
              )}
            </div>
          )}
          {spec.type === 'text' && (
            <Input
              type="text"
              size="sm"
              aria-labelledby={titleId}
              aria-describedby={controlDescribedBy}
              // 边界(E293,E290 同族 / before-store 输入截断):text 设置值截断到 SI_TEXT_VALUE_MAX。
              // values-store.setValue 虽已截断(E142/E241,持久层安全),maxLength 原生拦键入/paste,
              // 草稿 parse slice 兜底(与 CreateInput leaf 名 E290 同款 UI-transient 防御)。
              maxLength={SI_TEXT_VALUE_MAX}
              {...inputDraft.inputProps}
              className="w-48 max-w-full"
            />
          )}
          {/* 常驻占位避免 reset 时 Input 等控件位置跳动;非 override 状态下
           *  invisible + pointer-events-none 保留布局但不响应 */}
          <IconButton
            size="xs"
            onClick={() => isOverridden && reset(spec.id)}
            // a11y(A12):未覆盖时仅 invisible 仍可 Tab 聚焦到不可见无效按钮 → disabled 从 tab
            // 顺序移除 + 不可点(常驻占位保留布局不跳动,但键盘/AT 不再触达)。
            disabled={!isOverridden}
            title={
              defaultLabel === ''
                ? t('settings.item.reset_default_aria')
                : t('settings.item.reset_default', { default: defaultLabel })
            }
            aria-label={t('settings.item.reset_default_aria')}
            className={isOverridden ? '' : 'pointer-events-none invisible'}
          >
            {RESET_DEFAULT_ICON}
          </IconButton>
          </div>
        </div>
      </div>
    </TabContextMenu>
  );
}
