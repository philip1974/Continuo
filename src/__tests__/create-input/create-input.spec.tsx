// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, fireEvent, render, cleanup } from '@testing-library/react';
import { CreateInput } from '../../panels/Explorer/CreateInput';
import { FILE_NAME_TEXT_CLASS } from '../../lib/untrusted-text';

afterEach(() => cleanup());

function setup(over: Partial<Parameters<typeof CreateInput>[0]> = {}) {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  const utils = render(
    <CreateInput
      type="file"
      parentDir="/proj"
      onSubmit={onSubmit}
      onCancel={onCancel}
      {...over}
    />,
  );
  const input = utils.container.querySelector('input')!;
  return { ...utils, input, onSubmit, onCancel };
}

function fireKey(input: HTMLInputElement, key: string, init: KeyboardEventInit = {}): void {
  input.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
  );
}

describe('CreateInput — 渲染', () => {
  it('type=file → placeholder「新建文件名…」+ 父目录显示', () => {
    const { container, input } = setup({ type: 'file', parentDir: '/proj' });
    expect(input.placeholder).toBe('新建文件名…');
    expect(container.textContent).toContain('在：/proj');
  });

  it('传 rootPath:父目录显示相对 workspace 的路径(根目录显示 workspace 名),完整路径放 title', () => {
    const nested = setup({ parentDir: '/home/u/proj/src/components', rootPath: '/home/u/proj' });
    const label = nested.getByText('在：src/components');
    expect(label.getAttribute('title')).toBe('/home/u/proj/src/components');
    // 路径开头 / 结尾 / 连续空格照原样显示(BDD: file-name-invisible-chars)
    expect(label.className.split(' ')).toEqual(expect.arrayContaining(FILE_NAME_TEXT_CLASS.split(' ')));
    expect(label.className.split(' ')).not.toContain('truncate');
    cleanup();
    const atRoot = setup({ parentDir: '/home/u/proj', rootPath: '/home/u/proj' });
    expect(atRoot.getByText('在：proj').getAttribute('title')).toBe('/home/u/proj');
  });

  it('type=dir → placeholder「新建文件夹名…」', () => {
    const { input } = setup({ type: 'dir' });
    expect(input.placeholder).toBe('新建文件夹名…');
  });
});

describe('CreateInput — 键盘行为', () => {
  it('以 / 结尾 → 建文件夹(VSCode fileActions:「新建文件」里输入 src/ 建出文件夹 src);只有分隔符 → 名字为空', async () => {
    const { createTargetOf } = await import('../../panels/Explorer/path-utils');
    expect(createTargetOf('src/', 'file')).toEqual({ name: 'src', type: 'dir' });
    expect(createTargetOf('a/b\\', 'file')).toEqual({ name: 'a/b', type: 'dir' });
    expect(createTargetOf('a/b.ts', 'file')).toEqual({ name: 'a/b.ts', type: 'file' });
    expect(createTargetOf('src', 'dir')).toEqual({ name: 'src', type: 'dir' });
    expect(createTargetOf('/', 'file')).toEqual({ name: '', type: 'dir' });
  });

  it('Enter + 非空 → onSubmit(trim 后),onCancel 不调', () => {
    const { input, onSubmit, onCancel } = setup();
    fireEvent.change(input, { target: { value: '  hello.ts  ' } });
    fireKey(input, 'Enter');
    expect(onSubmit).toHaveBeenCalledWith('hello.ts', undefined, expect.any(Function));
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('Enter + 全空白 → onCancel,onSubmit 不调', () => {
    const { input, onSubmit, onCancel } = setup();
    fireEvent.change(input, { target: { value: '   ' } });
    fireKey(input, 'Enter');
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  // race(R82):父层 setCreating(null)(卸载)等 React commit,快速双 Enter 会两次 onSubmit →
  // 并发两次 createFile/createDir(第二笔 EEXIST 报错)。submittedRef once 守卫:只提交一次。
  it('R82 快速双 Enter → onSubmit 只调一次(once 守卫)', () => {
    const { input, onSubmit, onCancel } = setup();
    fireEvent.change(input, { target: { value: 'a.ts' } });
    fireKey(input, 'Enter');
    fireKey(input, 'Enter'); // commit/卸载前的第二次 Enter
    fireKey(input, 'Enter');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('a.ts', undefined, expect.any(Function));
    expect(onCancel).not.toHaveBeenCalled();
  });

  // IME:拼音 / 日文输入法组合中按 Enter 是确认候选词、Esc 是取消组合,不是提交 / 取消新建。
  it('IME 组合中的 Enter / Esc(isComposing 或 keyCode 229)→ 不提交也不取消;组合结束后普通 Enter 照常提交', () => {
    const { input, onSubmit, onCancel } = setup();
    fireEvent.change(input, { target: { value: '中文' } });
    fireKey(input, 'Enter', { isComposing: true });
    fireKey(input, 'Escape', { isComposing: true });
    fireKey(input, 'Enter', { keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    fireKey(input, 'Enter');
    expect(onSubmit).toHaveBeenCalledWith('中文', undefined, expect.any(Function));
  });

  it('Enter + 空字符串 → onCancel', () => {
    const { input, onSubmit, onCancel } = setup();
    fireKey(input, 'Enter');
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Esc → onCancel,onSubmit 不调', () => {
    const { input, onSubmit, onCancel } = setup();
    fireEvent.change(input, { target: { value: 'hello' } });
    fireKey(input, 'Escape');
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('CreateInput — 超长名不截断(E290 改为就地提示)', () => {
  it('超长 paste → 输入原样保留(不静默截断成另一个名字),无原生 maxLength', () => {
    const { input } = setup();
    const long = `${'b'.repeat(252)}.txt`;
    fireEvent.change(input, { target: { value: long } });
    expect(input.value).toBe(long);
    expect(input.getAttribute('maxlength')).toBeNull();
  });

  it('超长名由 validate 判无效 → 提示,Enter 不提交', () => {
    const { input, onSubmit } = setup({ validate: (n: string) => (n.length > 255 ? 'too long' : null) });
    fireEvent.change(input, { target: { value: 'a'.repeat(256) } });
    fireKey(input, 'Enter');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('CreateInput — NFD 输入提交为 NFC', () => {
  it('粘贴 NFD 名 → onSubmit 收到 NFC(main 端只收 NFC)', () => {
    const { input, onSubmit } = setup();
    fireEvent.change(input, { target: { value: 'café.md' } });
    fireKey(input, 'Enter');
    expect(onSubmit).toHaveBeenCalledWith('café.md', undefined, expect.any(Function));
  });
});

describe('CreateInput — 关闭按钮', () => {
  it('点叉号 → onCancel', () => {
    const { container, onCancel } = setup();
    const cancelBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.getAttribute('aria-label') === '取消')!;
    fireEvent.click(cancelBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('CreateInput — 卸载', () => {
  it('卸载后 Enter 不再触发 onSubmit', () => {
    const { input, unmount, onSubmit } = setup();
    fireEvent.change(input, { target: { value: 'x.ts' } });
    unmount();
    fireKey(input, 'Enter');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('CreateInput — 提交失败可重试 + 内联错误', () => {
  it('onSubmit 结果为 false(创建失败)→ once 守卫复位,再按 Enter 重新提交', async () => {
    const onSubmit = vi.fn(async () => false);
    const { input } = setup({ onSubmit });
    fireEvent.change(input, { target: { value: 'a.ts' } });
    fireKey(input, 'Enter');
    await act(async () => {});
    fireKey(input, 'Enter');
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('onSubmit 结果为 true(成功,等父层卸载)→ 仍只提交一次', async () => {
    const onSubmit = vi.fn(async () => true);
    const { input } = setup({ onSubmit });
    fireEvent.change(input, { target: { value: 'a.ts' } });
    fireKey(input, 'Enter');
    await act(async () => {});
    fireKey(input, 'Enter');
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('error → 输入框下方 role=alert 显示原因,输入框 aria-invalid 并关联描述', () => {
    const { input, getByRole } = setup({ error: '已存在' });
    const alert = getByRole('alert');
    expect(alert.textContent).toBe('已存在');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(alert.id);
  });

  it('无 error → 不渲染提示,aria-invalid 缺省', () => {
    const { input, queryByRole } = setup();
    expect(queryByRole('alert')).toBeNull();
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });

  it('修改输入 → 回调 onEdit(父层据此清除错误)', () => {
    const onEdit = vi.fn();
    const { input } = setup({ error: '已存在', onEdit });
    fireEvent.change(input, { target: { value: 'b.ts' } });
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});

describe('CreateInput — 失焦(VSCode InlineEditInputBox 同款)', () => {
  const tick = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  function focusIn(input: HTMLInputElement) {
    act(() => input.focus());
    expect(document.activeElement).toBe(input);
  }
  function outsideButton(): HTMLButtonElement {
    return document.body.appendChild(document.createElement('button'));
  }

  it('有名字时焦点移到输入条之外 → onSubmit(trim 后)', async () => {
    const { input, onSubmit, onCancel } = setup();
    focusIn(input);
    fireEvent.change(input, { target: { value: '  b.ts ' } });
    const other = outsideButton();
    act(() => other.focus());
    await tick();
    // 第二参数标明是失焦提交:失败时父层直接放弃并 toast(不留无焦点的孤立输入条)
    expect(onSubmit).toHaveBeenCalledWith('b.ts', 'blur');
    expect(onCancel).not.toHaveBeenCalled();
    other.remove();
  });

  it('空名时焦点移到之外 → onCancel("blur")(父层据此不把焦点拉回树)', async () => {
    const { input, onSubmit, onCancel } = setup();
    focusIn(input);
    const other = outsideButton();
    act(() => other.focus());
    await tick();
    expect(onCancel).toHaveBeenCalledWith('blur');
    expect(onSubmit).not.toHaveBeenCalled();
    other.remove();
  });

  it('上次提交失败(错误提示还在)时失焦 → 放弃,不再重复提交', async () => {
    const { input, onSubmit, onCancel } = setup({ error: '已存在' });
    focusIn(input);
    fireEvent.change(input, { target: { value: 'dup.ts' } });
    const other = outsideButton();
    act(() => other.focus());
    await tick();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledWith('blur');
    other.remove();
  });

  it('焦点移到输入条里的 ✕ 按钮 → 继续编辑(随后点击 = 放弃,不先提交)', async () => {
    const { input, container, onSubmit, onCancel } = setup();
    focusIn(input);
    fireEvent.change(input, { target: { value: 'c.ts' } });
    const cancelBtn = container.querySelector<HTMLButtonElement>('button[aria-label="取消"]')!;
    act(() => cancelBtn.focus());
    await tick();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.click(cancelBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledWith();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('失焦但 activeElement 仍是输入框(窗口失焦:切应用 / 输入法切换)→ 继续编辑', async () => {
    const { input, onSubmit, onCancel } = setup();
    focusIn(input);
    fireEvent.change(input, { target: { value: 'd.ts' } });
    act(() => {
      input.dispatchEvent(new FocusEvent('blur'));
    });
    await tick();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('Enter 已提交 / Esc 已放弃之后的失焦不再处理', async () => {
    const a = setup();
    focusIn(a.input);
    fireEvent.change(a.input, { target: { value: 'e.ts' } });
    fireKey(a.input, 'Enter');
    const other = outsideButton();
    act(() => other.focus());
    await tick();
    expect(a.onSubmit).toHaveBeenCalledTimes(1);
    expect(a.onCancel).not.toHaveBeenCalled();
    cleanup();
    const b = setup();
    focusIn(b.input);
    fireKey(b.input, 'Escape');
    act(() => other.focus());
    await tick();
    expect(b.onCancel).toHaveBeenCalledTimes(1);
    expect(b.onCancel).toHaveBeenCalledWith();
    other.remove();
  });
});

// VSCode InlineEditInputBox + validateFileName:边输入边校验(如同目录已存在同名项),有错时 Enter 不提交、失焦放弃。
describe('CreateInput — 实时校验(validate)', () => {
  const tick = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  const validate = (name: string) => (name.trim() === 'dup.ts' ? '已存在 dup.ts' : null);

  it('输入即校验:无效 → 下方 role=alert 提示、aria-invalid;改正后提示消失', () => {
    const { input, queryByRole } = setup({ validate });
    fireEvent.change(input, { target: { value: 'dup.ts' } });
    expect(queryByRole('alert')?.textContent).toBe('已存在 dup.ts');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(input, { target: { value: 'dup2.ts' } });
    expect(queryByRole('alert')).toBeNull();
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });

  it('有校验错误时 Enter → 不提交也不取消,输入保留', () => {
    const { input, onSubmit, onCancel } = setup({ validate });
    fireEvent.change(input, { target: { value: 'dup.ts' } });
    fireKey(input, 'Enter');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(input.value).toBe('dup.ts');
  });

  it('有校验错误时失焦 → onCancel("blur"),不提交', async () => {
    const { input, onSubmit, onCancel } = setup({ validate });
    act(() => input.focus());
    fireEvent.change(input, { target: { value: 'dup.ts' } });
    const other = document.body.appendChild(document.createElement('button'));
    act(() => other.focus());
    await tick();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledWith('blur');
    other.remove();
  });

  it('提交失败的 error 优先于校验结果显示', () => {
    const { input, queryByRole } = setup({ validate, error: '权限不足' });
    fireEvent.change(input, { target: { value: 'dup.ts' } });
    expect(queryByRole('alert')?.textContent).toBe('权限不足');
  });
});

describe('CreateInput — 挂载即聚焦(VSCode InlineEditInputBox 构造时同步 focus)', () => {
  // rAF 永不自动触发 = 下一帧还没到:按钮 / 键盘打开后紧跟的按键须已进输入框,不先落到树上
  function holdFrames() {
    const frames: FrameRequestCallback[] = [];
    const noop: FrameRequestCallback = () => {};
    const spy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      if (frames[id - 1]) frames[id - 1] = noop;
    });
    return {
      frames,
      restore: () => {
        spy.mockRestore();
        cancelSpy.mockRestore();
      },
    };
  }

  it('从按钮 / 树行打开 → 挂载时同步聚焦输入框,不等下一帧', () => {
    const raf = holdFrames();
    const trigger = document.body.appendChild(document.createElement('button'));
    trigger.focus();
    try {
      const { input } = setup();
      expect(document.activeElement).toBe(input);
    } finally {
      raf.restore();
      trigger.remove();
    }
  });

  it('焦点还在右键菜单里(刚选了「新建文件」)→ 下一帧再聚焦,让菜单的焦点还原先跑完', () => {
    const raf = holdFrames();
    const menu = document.body.appendChild(document.createElement('div'));
    menu.setAttribute('role', 'menu');
    const item = menu.appendChild(document.createElement('button'));
    item.focus();
    try {
      const { input } = setup();
      expect(document.activeElement).toBe(item);
      // 菜单关闭后把焦点还给触发的树行(Radix focus restore)—— 下一帧仍要把焦点拿到输入框
      const row = document.body.appendChild(document.createElement('div'));
      row.tabIndex = 0;
      row.focus();
      act(() => {
        for (const cb of raf.frames.splice(0)) cb(0);
      });
      expect(document.activeElement).toBe(input);
      row.remove();
    } finally {
      raf.restore();
      menu.remove();
    }
  });

  // 挂载时焦点已丢失(body)→ 延到下一帧聚焦;下一帧之前用户已点进输入框又把焦点移走(点别处)→ 下一帧不再抢回焦点,
  // 失焦照常结算(否则输入框把焦点抢回,失焦判定见焦点在输入条里 → 既不提交也不放弃)。
  it('下一帧之前输入框已获焦又失焦(用户点了别处)→ 下一帧不抢回焦点,失焦照常提交', async () => {
    const raf = holdFrames();
    (document.activeElement as HTMLElement | null)?.blur();
    const other = document.body.appendChild(document.createElement('button'));
    try {
      const { input, onSubmit } = setup();
      expect(document.activeElement).toBe(document.body);
      act(() => input.focus());
      fireEvent.change(input, { target: { value: 'late.ts' } });
      act(() => other.focus());
      act(() => {
        for (const cb of raf.frames.splice(0)) cb(0);
      });
      expect(document.activeElement).toBe(other);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(onSubmit).toHaveBeenCalledWith('late.ts', 'blur');
    } finally {
      raf.restore();
      other.remove();
    }
  });
});

describe('createInputError(新建实时校验,VSCode validateFileName:新建与重命名同一校验)', () => {
  it('非法名(单段或嵌套路径任一段,与 main 端 splitRelativeName 同一规则)→ invalid,边输入边判', async () => {
    const { createInputError } = await import('../../panels/Explorer/path-utils');
    expect(createInputError('a:b.ts', [], true)).toEqual({ kind: 'invalid', name: 'a:b.ts' });
    expect(createInputError(' CON ', [], true)).toEqual({ kind: 'invalid', name: 'CON' });
    expect(createInputError('ok/..', [], true)).toEqual({ kind: 'invalid', name: 'ok/..' });
    expect(createInputError('/abs.ts', [], true)).toEqual({ kind: 'invalid', name: '/abs.ts' });
    expect(createInputError('a/b:c.ts', [], true)).toEqual({ kind: 'invalid', name: 'a/b:c.ts' });
    expect(createInputError('a/b/c.ts', [], true)).toBeNull();
    expect(createInputError('src/', [], true)).toBeNull();
    expect(createInputError('a/b\\', [], true)).toBeNull();
    expect(createInputError('/', [], true)).toEqual({ kind: 'invalid', name: '/' });
    expect(createInputError(' \\ ', [], true)).toEqual({ kind: 'invalid', name: '\\' });
  });

  it('与已加载子项同名 → exists(规范化后的名字);平台感知大小写;空名不判;嵌套名不判重名', async () => {
    const { createInputError } = await import('../../panels/Explorer/path-utils');
    const siblings = ['bravo.ts', 'alpha'];
    expect(createInputError('  bravo.ts ', siblings, true)).toEqual({ kind: 'exists', name: 'bravo.ts' });
    expect(createInputError('ALPHA', siblings, true)).toEqual({ kind: 'exists', name: 'ALPHA' });
    expect(createInputError('ALPHA', siblings, false)).toBeNull();
    expect(createInputError('delta.ts', siblings, true)).toBeNull();
    expect(createInputError('   ', siblings, true)).toBeNull();
    expect(createInputError('alpha/new.ts', siblings, true)).toBeNull();
    // NFD 输入先转 NFC 再校验:不判非法;任一段超 255 字符(VSCode isValidBasename)→ invalid
    expect(createInputError('café.md', [], true)).toBeNull();
    expect(createInputError('dir/café.md', [], true)).toBeNull();
    expect(createInputError('b'.repeat(255), [], true)).toBeNull();
    expect(createInputError('b'.repeat(256), [], true)).toEqual({ kind: 'invalid', name: 'b'.repeat(256) });
    expect(createInputError(`a/${'b'.repeat(256)}`, [], true)?.kind).toBe('invalid');
    // NFD(Finder 给的名字)与 NFC 视为同名(合法名,有 name 即 exists;提示里的名字是转 NFC 后的)
    expect((createInputError('café.ts', ['café.ts'], true) as { name?: string } | null)?.name).toBe('café.ts');
  });
});
