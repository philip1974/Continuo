import type { KeyboardEvent } from 'react';

export type SegmentedControlSize = 'sm' | 'md';

/**
 * A compact mutually exclusive string-literal option.
 *
 * Use with `SegmentedControl` options such as `{ id: 'preview', label: 'Preview' }`.
 */
export interface SegmentedControlOption<T extends string> {
  /** Stable option id returned by `onChange`. No default. */
  readonly id: T;
  /** Visible option label. No default. */
  readonly label: string;
  /** Longer explanation of the option, exposed as the radio's `aria-description`. Optional. */
  readonly description?: string;
}

/**
 * Props for a compact mutually exclusive segmented control.
 *
 * Use for mode switching such as:
 * `<SegmentedControl options={modes} value={mode} onChange={setMode} />`.
 */
export interface SegmentedControlProps<T extends string> {
  /** Ordered options. No default. */
  readonly options: readonly SegmentedControlOption<T>[];
  /** Currently selected option id. No default. */
  readonly value: T;
  /** Called with the selected option id. No default. */
  readonly onChange: (id: T) => void;
  /** Density preset. Defaults to `sm`. */
  readonly size?: SegmentedControlSize;
  /** Prevents interaction and dims every segment. Defaults to `false`. */
  readonly disabled?: boolean;
  // Continuo-local 微调(a11y):radiogroup 须有可访问名(否则 AT 只读「radiogroup」不知
  // 在选什么)。允许调用方传 aria-labelledby 指向可见标签 或 aria-label 直接命名。
  /** Id of an element labelling this radiogroup (a11y). Optional. */
  readonly ariaLabelledby?: string;
  /** Accessible name when no visible label element exists (a11y). Optional. */
  readonly ariaLabel?: string;
  /** Id(s) of elements describing this radiogroup (a11y), e.g. a "modified" note. Optional. */
  readonly ariaDescribedby?: string;
  /**
   * Called with the option under the pointer, and `null` when the pointer leaves the control or the keyboard moves the
   * selection — e.g. to preview that option's description. Optional.
   */
  readonly onHighlightChange?: (id: T | null) => void;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'sm',
  disabled = false,
  ariaLabelledby,
  ariaLabel,
  ariaDescribedby,
  onHighlightChange,
}: SegmentedControlProps<T>) {
  // Continuo-local 微调(a11y A24,A23 同族):role="radiogroup" 须配 WAI-ARIA radio 键盘模型。
  // radio group 是「自动激活」—— 方向键同时移焦并切换选中(配合 roving tabindex:仅选中项在
  // Tab 顺序内)。Home/End 跳首尾,左右/上下循环。
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // 带 ⌘ / Ctrl / Alt 的方向键不归 radiogroup:不处理也不 preventDefault,交给全局绑定
    if (disabled || e.metaKey || e.ctrlKey || e.altKey) return;
    const { key } = e;
    if (
      key !== 'ArrowRight' &&
      key !== 'ArrowDown' &&
      key !== 'ArrowLeft' &&
      key !== 'ArrowUp' &&
      key !== 'Home' &&
      key !== 'End'
    )
      return;
    if (options.length === 0) return;
    let cur = -1;
    for (let i = 0; i < options.length; i += 1) {
      if (options[i]?.id === value) {
        cur = i;
        break;
      }
    }
    let next: number;
    if (key === 'Home') next = 0;
    else if (key === 'End') next = options.length - 1;
    else if (key === 'ArrowRight' || key === 'ArrowDown')
      next = cur < 0 ? 0 : (cur + 1) % options.length;
    else next = cur <= 0 ? options.length - 1 : cur - 1; // ArrowLeft/ArrowUp
    const target = options[next];
    if (target == null) return;
    e.preventDefault();
    onChange(target.id);
    // 键盘移动后的高亮项是新选中项:清掉鼠标悬停留下的(否则说明停在悬停项上,与选中项对不上)
    onHighlightChange?.(null);
    // 焦点跟随选中项(radio group 自动激活语义)
    const radios = e.currentTarget.querySelectorAll<HTMLButtonElement>(
      '[role="radio"]',
    );
    radios[next]?.focus();
  };

  return (
    <div
      className="wm-segmented"
      role="radiogroup"
      aria-labelledby={ariaLabelledby}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedby}
      data-size={size}
      data-disabled={disabled}
      onKeyDown={onKeyDown}
      onMouseLeave={onHighlightChange && (() => onHighlightChange(null))}
    >
      {options.map((option) => {
        const active = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            className="wm-segmented-option"
            data-active={active}
            aria-checked={active}
            aria-description={option.description}
            onMouseEnter={onHighlightChange && (() => onHighlightChange(option.id))}
            // a11y(A24):roving tabindex —— 仅选中项在 Tab 顺序内(0),其余 -1,组内方向键导航。
            tabIndex={active ? 0 : -1}
            disabled={disabled}
            onClick={() => {
              onChange(option.id);
            }}
          >
            <span className="wm-segmented-label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
