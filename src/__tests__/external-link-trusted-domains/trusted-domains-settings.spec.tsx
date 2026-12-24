// @vitest-environment jsdom
// BDD: external-link-trusted-domains / 设置页「受信任的域」:列出默认项(只读)与用户项,可添加 / 移除(经 IPC 写到 main);
// 确认框里「信任 <域名>」等别处的变更经广播实时出现;命令「管理受信任的域」打开设置并只列出这一项。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  user: ['https://saved.test'] as readonly string[],
  persistBlocked: false,
  set: vi.fn(),
  changed: null as ((list: readonly string[]) => void) | null,
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    shell: {
      getTrustedDomains: vi.fn(async () => ({
        ok: true,
        data: { user: h.user, defaults: ['https://github.com/philip1974/Continuo'], persistBlocked: h.persistBlocked },
      })),
      setTrustedDomains: h.set,
      onTrustedDomainsChanged: (cb: (list: readonly string[]) => void) => {
        h.changed = cb;
        return () => {
          h.changed = null;
        };
      },
    },
  },
}));

import { TrustedDomainsSettingRow } from '../../plugins/settings/TrustedDomainsSettingRow';
import { WORKBENCH_TRUSTED_DOMAINS } from '../../plugins/settings/core-setting-specs';
import { notifyLocaleChange, setLocale, t } from '../../i18n';

beforeEach(() => {
  h.user = ['https://saved.test'];
  h.persistBlocked = false;
  h.set.mockReset();
  h.set.mockImplementation(async (list: readonly string[]) => ({ ok: true, data: list }));
});
afterEach(() => cleanup());

describe('设置页「受信任的域」', () => {
  it('列出默认项(标「默认」、不可移除)与用户项', async () => {
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    expect(await screen.findByText('https://saved.test')).toBeTruthy();
    expect(screen.getByText('https://github.com/philip1974/Continuo')).toBeTruthy();
    expect(screen.getByText(t('settings.trusted_domains.default_badge'))).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /https:/ })).toHaveLength(1); // 只有用户项有移除按钮
  });

  it('添加:输入后回车 / 点「添加」→ 整体写回 main,输入框清空', async () => {
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://saved.test');
    const input = screen.getByRole('textbox', { name: t('settings.trusted_domains.input_label') });
    fireEvent.change(input, { target: { value: '  *.example.com ' } });
    fireEvent.click(screen.getByRole('button', { name: t('settings.trusted_domains.add') }));
    await waitFor(() => expect(h.set).toHaveBeenCalledWith(['https://saved.test', '*.example.com']));
    expect(await screen.findByText('*.example.com')).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe('');
  });

  // main 规整时丢掉无主机的模式 / 超出上限的项:此前照常提交、返回成功,输入框清空而列表不变,看起来像已添加
  it('添加 main 会丢掉的模式(无主机 / 列表已满)→ 不提交,保留输入并在行内说明;改输入即清除', async () => {
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://saved.test');
    const input = screen.getByRole('textbox', { name: t('settings.trusted_domains.input_label') }) as HTMLInputElement;
    for (const bad of ['http:', 'https://', 'ftp://']) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.click(screen.getByRole('button', { name: t('settings.trusted_domains.add') }));
      expect(document.querySelector('[data-trusted-domains-add-error]')?.textContent).toBe(t('settings.trusted_domains.invalid'));
      expect(input.value).toBe(bad);
      expect(input.getAttribute('aria-invalid')).toBe('true');
    }
    expect(h.set).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'https://ok.test' } });
    expect(document.querySelector('[data-trusted-domains-add-error]')).toBeNull();
    cleanup();
    h.user = Array.from({ length: 500 }, (_, i) => `https://d${i}.test`);
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://d0.test');
    const input2 = screen.getByRole('textbox', { name: t('settings.trusted_domains.input_label') }) as HTMLInputElement;
    fireEvent.change(input2, { target: { value: 'https://more.test' } });
    fireEvent.click(screen.getByRole('button', { name: t('settings.trusted_domains.add') }));
    expect(document.querySelector('[data-trusted-domains-add-error]')?.textContent).toBe(t('settings.trusted_domains.full', { max: 500 }));
    expect(input2.value).toBe('https://more.test');
    expect(h.set).not.toHaveBeenCalled();
    // 切换界面语言:说明跟着换(此前存的是译好的文字)
    act(() => {
      setLocale('en');
      notifyLocaleChange();
    });
    expect(document.querySelector('[data-trusted-domains-add-error]')?.textContent).toBe(t('settings.trusted_domains.full', { max: 500 }));
    act(() => {
      setLocale('zh');
      notifyLocaleChange();
    });
    // 别处移除一项后不改输入再点「添加」→ 添加成功,说明清掉(此前只有改输入才清)
    act(() => h.changed?.(h.user.slice(1)));
    fireEvent.click(screen.getByRole('button', { name: t('settings.trusted_domains.add') }));
    await waitFor(() => expect(h.set).toHaveBeenCalled());
    expect(document.querySelector('[data-trusted-domains-add-error]')).toBeNull();
    expect(input2.getAttribute('aria-invalid')).toBeNull();
  });

  // 第 101 轮复审:「已满」按已提交未应答的列表判断(此前按渲染时的列表,差一条满时连加两条,第二条被 main 拒成参数错误)
  it('差一条满时连加两条(第一条的应答未到)→ 第二条行内提示已满,不提交', async () => {
    h.user = Array.from({ length: 499 }, (_, i) => `https://d${i}.test`);
    h.set.mockImplementation(() => new Promise(() => {}));
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://d0.test');
    const input = screen.getByRole('textbox', { name: t('settings.trusted_domains.input_label') }) as HTMLInputElement;
    const add = screen.getByRole('button', { name: t('settings.trusted_domains.add') });
    fireEvent.change(input, { target: { value: 'https://one.test' } });
    fireEvent.click(add);
    fireEvent.change(input, { target: { value: 'https://two.test' } });
    fireEvent.click(add);
    expect(h.set).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-trusted-domains-add-error]')?.textContent).toBe(t('settings.trusted_domains.full', { max: 500 }));
  });

  it('移除用户项', async () => {
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://saved.test');
    fireEvent.click(screen.getByRole('button', { name: t('settings.trusted_domains.remove', { domain: 'https://saved.test' }) }));
    await waitFor(() => expect(h.set).toHaveBeenCalledWith([]));
    expect(await screen.findByText(t('settings.trusted_domains.empty'))).toBeTruthy();
  });

  // 第 100 轮:第一次写回的应答还没到就点第二项的 × —— 此前按渲染时的旧列表整体替换,第二次写回把第一项带回来
  it('连续移除两项(第一次的应答未到)→ 第二次写回不含第一项', async () => {
    h.user = ['https://a.test', 'https://b.test', 'https://c.test'];
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://a.test');
    const removeOf = (domain: string) => screen.getByRole('button', { name: t('settings.trusted_domains.remove', { domain }) });
    fireEvent.click(removeOf('https://a.test'));
    fireEvent.click(removeOf('https://b.test'));
    await waitFor(() => expect(h.set).toHaveBeenCalledTimes(2));
    expect(h.set.mock.calls[1]?.[0]).toEqual(['https://c.test']);
  });

  // a11y(settings-focus-after-action):被移除项连同获焦的移除按钮消失 → 焦点不掉到 body,移到下一项 / 上一项的移除按钮,
  // 用户项清空则移到添加输入框(VSCode settingsWidgets renderList 重绘后焦点交给选中行)。
  it('移除后焦点:下一项的移除按钮 → 没有下一项时上一项 → 清空后添加输入框', async () => {
    h.user = ['https://a.test', 'https://b.test', 'https://c.test'];
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://a.test');
    const removeOf = (d: string) =>
      screen.getByRole('button', { name: t('settings.trusted_domains.remove', { domain: d }) });

    removeOf('https://b.test').focus();
    fireEvent.click(removeOf('https://b.test'));
    await waitFor(() => expect(screen.queryByText('https://b.test')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(removeOf('https://c.test')));

    fireEvent.click(removeOf('https://c.test'));
    await waitFor(() => expect(screen.queryByText('https://c.test')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(removeOf('https://a.test')));

    fireEvent.click(removeOf('https://a.test'));
    await screen.findByText(t('settings.trusted_domains.empty'));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: t('settings.trusted_domains.input_label') })),
    );
  });

  it('移除写回期间焦点已移到列表外(如输入框)→ 不抢焦点;写回失败 → 焦点留在原按钮', async () => {
    h.user = ['https://a.test', 'https://b.test'];
    let resolve: (v: unknown) => void = () => {};
    h.set.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://a.test');
    const input = screen.getByRole('textbox', { name: t('settings.trusted_domains.input_label') });
    fireEvent.click(screen.getByRole('button', { name: t('settings.trusted_domains.remove', { domain: 'https://a.test' }) }));
    input.focus();
    await act(async () => resolve({ ok: true, data: ['https://b.test'] }));
    expect(screen.queryByText('https://a.test')).toBeNull();
    expect(document.activeElement).toBe(input);

    h.set.mockImplementationOnce(async () => ({ ok: false, error: { code: 'X', message: 'x' } }));
    const removeB = screen.getByRole('button', { name: t('settings.trusted_domains.remove', { domain: 'https://b.test' }) });
    removeB.focus();
    fireEvent.click(removeB);
    await waitFor(() => expect(h.set).toHaveBeenCalledTimes(2));
    expect(document.activeElement).toBe(removeB);
  });

  it('main 广播的变更(确认框里「信任 <域名>」)实时出现', async () => {
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://saved.test');
    act(() => h.changed?.(['https://saved.test', 'https://docs.example.com']));
    expect(await screen.findByText('https://docs.example.com')).toBeTruthy();
  });

  it('main 报告本次修改存不下来(读盘失败)→ 列表上方写明「不会保存」;正常时不显示', async () => {
    const view = render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://saved.test');
    expect(screen.queryByText(t('settings.trusted_domains.not_saved'))).toBeNull();
    view.unmount();
    h.persistBlocked = true;
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    // 挂载时读到的本会话静态状态:静态说明,不带 live 属性(随行一起出现的 live region 多数读屏也不播)
    const note = await screen.findByText(t('settings.trusted_domains.not_saved'));
    expect(note.matches('[role], [aria-live]')).toBe(false);
  });
});

// 同 SettingItemRow(VSCode 行 aria-label 含描述):描述带 id,添加输入框经 aria-describedby 读到描述。
describe('设置页「受信任的域」— 描述与控件关联', () => {
  it('描述行带 id,添加输入框 aria-describedby 引用它', async () => {
    const { container } = render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://saved.test');
    const input = screen.getByRole('textbox', { name: t('settings.trusted_domains.input_label') });
    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id !== '');
    expect(ids.map((id) => container.ownerDocument.getElementById(id)?.textContent)).toEqual([
      t(WORKBENCH_TRUSTED_DOMAINS.descriptionKey!),
    ]);
  });
});

describe('命令「管理受信任的域」', () => {
  it('打开设置并以 @id:workbench.trustedDomains 过滤', async () => {
    const toggle = await import('../../lib/toggle-settings-panel');
    const spy = vi.spyOn(toggle, 'openSettingsWithQuery').mockImplementation(() => {});
    const { default: SettingsPanelPlugin } = await import('../../core-plugins/SettingsPanelPlugin');
    const commands: { id: string; fn: () => void }[] = [];
    const plugin = Object.create(SettingsPanelPlugin.prototype) as InstanceType<typeof SettingsPanelPlugin>;
    Object.assign(plugin, {
      registerPanel: () => {},
      addCommand: (c: { id: string; fn: () => void }) => commands.push(c),
    });
    plugin.onload();
    commands.find((c) => c.id === 'workbench.action.manageTrustedDomain')!.fn();
    expect(spy).toHaveBeenCalledWith('@id:workbench.trustedDomains');
  });
});
