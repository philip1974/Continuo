import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type WheelEvent,
} from 'react';
import { Button, EmptyState, IconButton, MenuItem } from '@/design';
import { useT } from '@/i18n';
import { DropdownMenu } from '@/lib/dropdown-menu';
import { createUserScrollIntent, UP_SCROLL_KEYS } from '@/lib/user-scroll-intent';
import { selectAllWithin } from '@/lib/select-all-within';
import { ChevronDownIcon, ClearAllIcon, LockIcon } from '@/lib/ui-icons';
import { useEditorFontStyle } from '@/panels/Editor/editor-font-zoom';
import { KEEP_SCROLL_BOTTOM_ONCE } from '@/shell/dock/keep-scroll-while-hidden';
import {
  clearOutputChannel,
  type OutputChannelInfo,
  setActiveOutputChannel,
  setOutputAutoScroll,
  useActiveOutputChannelId,
  useOutputAutoScroll,
  useOutputChannelSnapshot,
  useOutputChannels,
} from '@/plugins/output/output-channels';

const CHEVRON = <ChevronDownIcon size={12} />;
const CLEAR_ICON = <ClearAllIcon size={14} />;
const LOCKED_ICON = <LockIcon size={14} locked />;
const UNLOCKED_ICON = <LockIcon size={14} locked={false} />;
/** 离底部不超过这么多像素算「在底部」(智能滚动:滚回底部即恢复自动滚动)。 */
const BOTTOM_SLACK_PX = 4;
/**
 * 每块的行数。按绝对行号分块渲染(块 k = 行 [k·N, (k+1)·N)):写入时只有末块(追加)与首块(环形缓冲丢最早的行)变,
 * 其余块的 DOM 原样不动 —— 不再像整段 `<pre>` 文本那样每次写入替换并重排全部 1 万行。
 */
export const OUTPUT_CHUNK_LINES = 100;

/**
 * 锁定滚动时的参照行(每次提交后记下):视口顶部所在行与最后一个完整行(绝对行号)及它们当时相对内容顶部的位置。下次提交丢了
 * 最早的行 → 参照行新旧位置之差就是它上方被丢掉的行的实际高度(含折行),scrollTop 减去它。优先用视口顶部那行
 *(其下方的排版变化不影响补偿);它本身已被丢掉(用户滚到了最早的几行)→ 用最后一个完整行。只用位移、不用「参照行相对
 * 视口的偏移」:用户滚动后、scroll 事件派发前就来了一次写入时,后者会把视图拽回滚动前的位置。
 */
interface ScrollReference {
  readonly channelId: string;
  readonly firstLine: number;
  readonly lines: ReadonlyArray<{ readonly line: number; readonly top: number }>;
}

/** 视口顶部所在的行元素(二分:先块、后块内的行;块 / 行的 offsetTop 相对滚动区递增)。 */
function lineAtTop(body: HTMLElement): HTMLElement | null {
  const content = body.firstElementChild;
  if (!content) return null;
  const top = body.scrollTop;
  const lastAtOrAbove = (list: HTMLCollection): HTMLElement | null => {
    let lo = 0;
    let hi = list.length - 1;
    let found = (list[0] as HTMLElement | undefined) ?? null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const el = list[mid] as HTMLElement;
      if (el.offsetTop <= top) {
        found = el;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found;
  };
  const chunk = lastAtOrAbove(content.children);
  if (!chunk) return null;
  return chunk.hasAttribute('data-line') ? chunk : lastAtOrAbove(chunk.children);
}

/**
 * 行相对滚动区内容顶部的位置(小数 px)。补偿位移不用 offsetTop:它取整到整数 px,而行高常是小数(编辑器行高 1.4 × 13px =
 * 18.2px),每次补偿差出不到 1px、锁定时正在看的行随每次写入上下抖动。
 */
function contentTop(body: HTMLElement, el: HTMLElement): number {
  const content = body.firstElementChild;
  return el.getBoundingClientRect().top - (content ? content.getBoundingClientRect().top : 0);
}

function captureReference(body: HTMLElement, channelId: string, firstLine: number, lastLine: number): ScrollReference {
  const lines: Array<{ line: number; top: number }> = [];
  const top = lineAtTop(body);
  const topLine = top ? Number(top.dataset['line']) : NaN;
  if (top && Number.isFinite(topLine)) lines.push({ line: topLine, top: contentTop(body, top) });
  const last = lastLine >= firstLine ? body.querySelector<HTMLElement>(`[data-line="${lastLine}"]`) : null;
  if (last && lastLine !== topLine) lines.push({ line: lastLine, top: contentTop(body, last) });
  return { channelId, firstLine, lines };
}

function renderLines(lines: readonly string[], firstLine: number, from: number, to: number): ReactNode[] {
  const out = new Array<ReactNode>(to - from);
  for (let n = from; n < to; n += 1) {
    const text = lines[n - firstLine];
    out[n - from] = (
      <div key={n} data-line={n} className="min-h-[1lh]">
        {/* 空行放 <br>(同 contenteditable 的空行):空 div 在选区 / 复制文本里不产生换行,跨空行复制会丢掉空行。 */}
        {text ? text : <br />}
      </div>
    );
  }
  return out;
}

/** 一块行(绝对行号 [from, to))。行一经写入不再改变(清除后行号也不复用),同通道同 from / to 的块内容必然相同 → 只比 from / to。 */
// 通道实例 → 渲染 key:同名通道移除后重建,id 不变但行号从 0 重新编号(块按行号区间判等)→ 按实例而非 id 重建
const channelInstanceKeys = new WeakMap<OutputChannelInfo, number>();
let channelInstanceSeq = 0;
function channelInstanceKey(info: OutputChannelInfo): number {
  let k = channelInstanceKeys.get(info);
  if (k === undefined) {
    k = ++channelInstanceSeq;
    channelInstanceKeys.set(info, k);
  }
  return k;
}

const OutputChunk = memo(
  function OutputChunk({ lines, firstLine, from, to }: { lines: readonly string[]; firstLine: number; from: number; to: number }) {
    return <div>{renderLines(lines, firstLine, from, to)}</div>;
  },
  (a, b) => a.from === b.from && a.to === b.to,
);

/**
 * 输出面板(BDD: src/__tests__/plugin-output-channel/)。对齐 VSCode 输出视图(src/vs/workbench/contrib/output/browser/
 * outputView.ts、output.contribution.ts):标题栏的通道下拉切换通道,「清除输出」,「自动滚动」开关(锁);内容变化时
 * 未锁定则滚到最后一行,手动向上滚即锁定、滚回底部即解锁(output.smartScroll;高频写入时也成立)。没有任何通道时只显示空状态。
 */
/** 按绝对行号分块渲染;末尾未换行的部分作为最后一行(行号 = 下一个完整行的行号)。 */
function renderChunks({ lines, firstLine, partial }: { lines: readonly string[]; firstLine: number; partial: string }): ReactNode[] {
  const end = firstLine + lines.length;
  const out: ReactNode[] = [];
  for (let k = Math.floor(firstLine / OUTPUT_CHUNK_LINES); k * OUTPUT_CHUNK_LINES < end; k += 1) {
    const from = Math.max(k * OUTPUT_CHUNK_LINES, firstLine);
    const to = Math.min((k + 1) * OUTPUT_CHUNK_LINES, end);
    out.push(<OutputChunk key={k} lines={lines} firstLine={firstLine} from={from} to={to} />);
  }
  if (partial.length > 0) {
    out.push(
      <div key="partial" data-line={end} className="min-h-[1lh]">
        {partial}
      </div>,
    );
  }
  return out;
}

/** 所在 dock 面板的可见性(dockview 面板 api:同组切走、别的组最大化时为 false)。 */
export interface OutputPanelVisibility {
  readonly isVisible: boolean;
  onDidVisibilityChange?(cb: (event: { readonly isVisible: boolean }) => void): { dispose(): void };
}

/** 量得到布局:在文档里、所在 dock 面板可见、有高度。 */
function measurable(body: HTMLElement, panelApi: OutputPanelVisibility | undefined): boolean {
  return body.isConnected && panelApi?.isVisible !== false && body.clientHeight > 0;
}

export function Output({ panelApi }: { readonly panelApi?: OutputPanelVisibility }) {
  const t = useT();
  const channels = useOutputChannels();
  const activeId = useActiveOutputChannelId();
  const active = channels.find((c) => c.id === activeId) ?? channels[0] ?? null;
  const snapshot = useOutputChannelSnapshot(active?.id ?? null);
  const autoScroll = useOutputAutoScroll();
  const [menuOpen, setMenuOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  /**
   * 本组件最近一次程序滚动后的 scrollTop(用户输入后清空)。其 scroll 事件回声只用来区分「程序滚到底」与「用户滚到底」,
   * 不再像旧实现那样吞掉下一个 scroll 事件:高频写入时程序滚动与用户滚轮落在同一帧,被吞的就是用户那一下。
   */
  const programmaticTop = useRef<number | null>(null);
  /**
   * 满 1 万行后每次写入都丢最早的行:锁定时按参照行(见 ScrollReference)的位移把 scrollTop 补回去,正在看的内容不动
   *(VSCode 锁定后同)。浏览器自带的 scroll anchoring 关掉(overflow-anchor: none),只由这里补偿,免得两边叠加。
   */
  const referenceRef = useRef<ScrollReference | null>(null);
  /**
   * 用户滚动输入(滚轮 / 按键 / 指针及其接力的 scroll 事件,见 user-scroll-intent)。期间不做丢行补偿:补偿要设 scrollTop,会打断
   * Chromium 的滚轮 / 键盘平滑滚动动画,高频写入时用户就再也滚不到底部解锁。也只有用户滚动才改锁(VSCode 只认显式光标移动)。
   */
  const [intent] = useState(createUserScrollIntent);
  /** 最近一次向下(非上滚)滚动输入时的 scrollHeight:滚到这个底部也算滚回底部(见 onScroll)。上滚 / 指针输入清空。 */
  const inputScrollHeight = useRef<number | null>(null);
  /** 补偿设下的 scrollTop:它的 scroll 事件回声不算用户滚动。 */
  const compensatedTop = useRef<number | null>(null);
  /** 上次补偿要设的精确 scrollTop(小数)与写入后读回的值(已对齐设备像素);用户 / 其它途径滚动后为滚到的位置。 */
  const compensationRef = useRef<{ readonly ideal: number; readonly actual: number } | null>(null);
  /** 上次可见的提交之后面板隐藏过(期间量不到布局、不补偿;重新显示时 keepScrollWhileHidden 写回的位置可能过时)。 */
  const hiddenRef = useRef(false);
  /** 面板重新显示的次数:变化即补一次提交(补偿隐藏期间丢的行)。 */
  const [shownCount, setShownCount] = useState(0);
  const activeChannelId = active?.id ?? null;
  /** 上次提交时显示的通道:换了通道(含首次显示)→ 无论是否锁定都滚到末尾(VSCode OutputEditor.setInput 末尾 revealLastLine,锁定状态不变)。 */
  const shownChannelRef = useRef<string | null>(null);
  const fontStyle = useEditorFontStyle();

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || activeChannelId === null) return;
    const switched = shownChannelRef.current !== activeChannelId;
    shownChannelRef.current = activeChannelId;
    // 换通道时面板隐藏着(同组切走:dockview 卸下了内容 DOM;别的组最大化:DOM 仍在文档、本组不显示),如隐藏期间当前通道被移除:
    // 隐藏的元素上滚到末尾无效 → 标一次性的 data-keep-scroll-bottom-once,重新显示时由 keepScrollWhileHidden 写到底部一次(而非旧通道的
    // 位置)并清除,之后照常按锁定处理(VSCode 移除当前通道 showChannel → setInput → revealLastLine;不足一屏停在第 1 行,之后锁定位置不变)。
    if (switched && (!body.isConnected || panelApi?.isVisible === false)) body.setAttribute(KEEP_SCROLL_BOTTOM_ONCE, '');
    if (autoScroll || switched) {
      body.scrollTop = body.scrollHeight;
      programmaticTop.current = body.scrollTop;
      referenceRef.current = null;
      if (autoScroll) return;
    }
    // 隐藏期间(同组切走:内容 DOM 被卸下;别的组最大化:本组不显示)量不到布局(位置全为 0,按它补偿会跳到通道末尾):不补偿,
    // 也不改参照行 —— 重新显示后(可见性变化后补一次提交)按隐藏前的参照行一并补偿隐藏期间丢掉的行。
    if (!measurable(body, panelApi)) {
      hiddenRef.current = true;
      return;
    }
    const wasHidden = hiddenRef.current;
    hiddenRef.current = false;
    const ref = referenceRef.current;
    // 用户正在滚动 / 已滚到底部(下一个 scroll 事件据此解锁)→ 不补偿。
    const userScrolling = intent.recent();
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight <= BOTTOM_SLACK_PX;
    if (!userScrolling && !atBottom && ref !== null && ref.channelId === activeChannelId && (snapshot.firstLine > ref.firstLine || wasHidden)) {
      const survivor = ref.lines.find((r) => r.line >= snapshot.firstLine);
      const el = survivor ? body.querySelector<HTMLElement>(`[data-line="${survivor.line}"]`) : null;
      if (survivor && el) {
        // 从记下的精确值(而非读回的 scrollTop)继续减:浏览器把 scrollTop 对齐到设备像素,读回值逐次累积误差,
        // 锁定久了视图会一点点漂移。scrollTop 已被用户 / 其它途径改过(≠ 记下时的读回值)→ 以当前值为准。刚重新显示 → 以隐藏前
        // 记下的为准:keepScrollWhileHidden 写回的可能是上次补偿之前的位置(补偿的 scroll 事件排在下一帧,卸下前没派发出去)。
        const prev = compensationRef.current;
        const base = prev !== null && (wasHidden || body.scrollTop === prev.actual) ? prev.ideal : body.scrollTop;
        const ideal = Math.max(0, base - (survivor.top - contentTop(body, el)));
        body.scrollTop = ideal;
        compensatedTop.current = body.scrollTop;
        compensationRef.current = { ideal, actual: body.scrollTop };
      } else if (!survivor && ref.lines.length > 0) {
        // 参照行全被丢(隐藏期间或一次写入超过整个缓冲):同「正看着的最早几行被丢」,停在剩下的最早一行。
        body.scrollTop = 0;
        compensatedTop.current = body.scrollTop;
        compensationRef.current = { ideal: 0, actual: body.scrollTop };
      }
    }
    // 与参照行一起记下当前精确位置(未补偿时:scrollTop 未被改过沿用记下的小数值,否则取当前值)—— 重新显示时据此补偿;
    // 不能留着之前的(如换通道、写到底部未派发 scroll 事件)。
    const exact = compensationRef.current;
    if (exact === null || body.scrollTop !== exact.actual) compensationRef.current = { ideal: body.scrollTop, actual: body.scrollTop };
    const lastLine = snapshot.firstLine + snapshot.lines.length - 1;
    referenceRef.current = captureReference(body, activeChannelId, snapshot.firstLine, lastLine);
  }, [snapshot.version, snapshot.firstLine, snapshot.lines.length, autoScroll, activeChannelId, intent, panelApi, shownCount]);

  // 重新显示后补一次提交(见上:隐藏期间丢的行不等下一次写入就补偿)。微任务:排在 keepScrollWhileHidden 同步写回之后。
  useLayoutEffect(() => {
    const sub = panelApi?.onDidVisibilityChange?.(({ isVisible }) => {
      if (isVisible) queueMicrotask(() => setShownCount((n) => n + 1));
      else hiddenRef.current = true;
    });
    return () => sub?.dispose();
  }, [panelApi]);

  const onScroll = () => {
    const body = bodyRef.current;
    if (!body) return;
    // 用户 / 其它途径滚动后的位置即精确位置(重新显示时据此补偿,见上);隐藏期间(卸下归零等)的不算。
    if (measurable(body, panelApi) && body.scrollTop !== compensationRef.current?.actual) {
      compensationRef.current = { ideal: body.scrollTop, actual: body.scrollTop };
    }
    // 程序滚到底的回声:不据此改锁(用户刚滚轮上滚锁定时,同帧排队的这个回声仍停在底部,不能把锁解掉)。
    if (programmaticTop.current !== null && body.scrollTop === programmaticTop.current) return;
    const compensated = compensatedTop.current !== null && body.scrollTop === compensatedTop.current;
    compensatedTop.current = null;
    if (compensated) return;
    if (!intent.isUserScroll()) {
      // 不是用户滚动(弹出到 popout 子窗 / 收回主窗、同组切回时 scrollTop 归零或被写回):不改锁;未锁定 → 回到底部
      //(锁定时的位置由 keepScrollWhileHidden 写回)。
      if (autoScroll) {
        body.scrollTop = body.scrollHeight;
        programmaticTop.current = body.scrollTop;
      }
      return;
    }
    // 停在当前底部,或停在最近一次向下滚动输入时的底部也算(键盘 End / ⌘↓ / PageDown 是动画、目标在按键时定,持续写入时
    // 停下离新的底部差几行;VSCode repl.ts 同理按内容变化前的 scrollHeight 判断 lastElementWasVisible)。
    const viewBottom = body.scrollTop + body.clientHeight;
    const inputHeight = inputScrollHeight.current;
    const atBottom =
      body.scrollHeight - viewBottom <= BOTTOM_SLACK_PX || (inputHeight !== null && inputHeight - viewBottom <= BOTTOM_SLACK_PX);
    body.removeAttribute(KEEP_SCROLL_BOTTOM_ONCE); // 用户滚过:不再需要一次性到底
    setOutputAutoScroll(atBottom);
  };

  // 用户滚动意图直接看输入事件,不等 scroll 事件:Chromium 的滚轮 / 键盘滚动是动画,下一次写入的程序滚动会取消它,
  // scroll 事件里根本看不到「离开底部」。往上滚的输入 → 立即锁定(保留回声标记:同帧排队的回声停在底部,不能把锁解掉);
  // 其余滚动输入 → 清掉回声标记,之后的 scroll 事件按位置判定(滚回底部即解锁)。
  const lockOrRelease = (up: boolean, target: HTMLElement) => {
    intent.input();
    inputScrollHeight.current = up ? null : target.scrollHeight;
    if (up && target.scrollTop > 0) setOutputAutoScroll(false);
    else programmaticTop.current = null;
  };
  const onWheel = (e: WheelEvent<HTMLDivElement>) => lockOrRelease(e.deltaY < 0, e.currentTarget);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (selectAllWithin(e, e.currentTarget.firstElementChild)) return;
    lockOrRelease(UP_SCROLL_KEYS.has(e.key), e.currentTarget);
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    intent.pointerDown(e.currentTarget.ownerDocument);
    inputScrollHeight.current = null; // 拖滚动条按当前底部判断
    programmaticTop.current = null;
  };

  if (active === null) {
    return (
      // 没有任何控件:根是打开 / 显示输出后的焦点落点(只经脚本聚焦,不进 Tab 顺序;BDD: open-panel-focus)。
      <div tabIndex={-1} data-panel-focus-root="" className="flex h-full w-full overflow-auto outline-none keyboard-focus:outline-solid keyboard-focus:outline-1 keyboard-focus:-outline-offset-1 keyboard-focus:outline-focus-ring">
        <EmptyState>{t('panels.output.empty')}</EmptyState>
      </div>
    );
  }

  const channelTitle = t('common.label_detail', { label: t('panels.output.channel'), detail: active.name });
  const autoScrollLabel = t(autoScroll ? 'panels.output.auto_scroll_off' : 'panels.output.auto_scroll_on');
  return (
    <div tabIndex={-1} data-panel-focus-root="" className="flex h-full w-full flex-col outline-none keyboard-focus:outline-solid keyboard-focus:outline-1 keyboard-focus:-outline-offset-1 keyboard-focus:outline-focus-ring">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-line px-2">
        <Button
          ref={triggerRef}
          variant="ghost"
          size="sm"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={channelTitle}
          // 频道名在窄面板里被截断:悬停显示当前频道全名(VSCode 输出视图 selectBox 悬停显示选中项)
          title={channelTitle}
          data-output-channel-picker=""
          onClick={() => setMenuOpen((v) => !v)}
          className="min-w-0 max-w-[60%] !gap-1"
        >
          <span className="truncate">{active.name}</span>
          <span aria-hidden="true" className="shrink-0 text-fg-muted">
            {CHEVRON}
          </span>
        </Button>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} triggerRef={triggerRef}>
          {({ closeAndRestore }) =>
            channels.map((c) => (
              <MenuItem
                key={c.id}
                checked={c.id === active.id}
                checkKind="radio"
                title={c.ownerId ?? undefined}
                onClick={() => {
                  closeAndRestore();
                  setActiveOutputChannel(c.id);
                }}
              >
                {c.name}
              </MenuItem>
            ))
          }
        </DropdownMenu>
        <div className="flex-1" />
        <IconButton
          size="xs"
          title={t('panels.output.clear')}
          aria-label={t('panels.output.clear')}
          onClick={() => clearOutputChannel(active.id)}
        >
          {CLEAR_ICON}
        </IconButton>
        <IconButton
          size="xs"
          title={autoScrollLabel}
          aria-label={autoScrollLabel}
          aria-pressed={!autoScroll}
          onClick={() => {
            bodyRef.current?.removeAttribute(KEEP_SCROLL_BOTTOM_ONCE);
            setOutputAutoScroll(!autoScroll);
          }}
        >
          {/* VSCode registerToggleAutoScrollAction:未锁定 icon = lock(点了即锁上),锁定(toggled)icon = unlock。 */}
          {autoScroll ? LOCKED_ICON : UNLOCKED_ICON}
        </IconButton>
      </div>
      <div
        ref={bodyRef}
        onScroll={onScroll}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        role="document"
        aria-label={active.name}
        // 滚动区自身可获焦:鼠标点进文字后焦点落在这里(不落到外层根),↑ / PageUp / Home 原生键盘滚动与 onKeyDown 锁定、⌘A 才生效
        //(VSCode 输出视图点击后编辑器获焦)。
        tabIndex={0}
        // 面板焦点落点(⇧⌘U「显示输出」/ F6 / 点 tab,panel-focus 按 data-editor-focus-target 先于首个可 Tab 控件):落到输出内容区,
        // 不落到标题栏的通道下拉(VSCode OutputViewPane.focus() 聚焦输出编辑器)。
        data-editor-focus-target=""
        data-output-channel={active.id}
        // 未锁定:重新显示 / 弹出到子窗 / 收回主窗后回到底部(keepScrollWhileHidden;锁定时写回原位置);隐藏期间换了通道见上方一次性标记
        data-keep-scroll-bottom={autoScroll ? '' : undefined}
        className="relative min-h-0 flex-1 overflow-auto [overflow-anchor:none] outline-none keyboard-focus:outline-solid keyboard-focus:outline-1 keyboard-focus:-outline-offset-1 keyboard-focus:outline-focus-ring"
      >
        {/* key = 通道实例:块按「绝对行号区间」判等,不同通道的同号区间内容不同,切换通道时整体重建。
            字体族 / 字号(含编辑器字体缩放)/ 行高同编辑器(VSCode 输出视图是编辑器,沿用 editor.fontFamily / fontSize / lineHeight)。 */}
        <div
          key={channelInstanceKey(active)}
          style={fontStyle}
          className="whitespace-pre-wrap break-words px-3 py-2 [font-family:var(--wm-editor-font-family,var(--wm-font-mono))] [line-height:var(--wm-editor-line-height,1.4)] text-fg"
        >
          {renderChunks(snapshot)}
        </div>
      </div>
    </div>
  );
}
