// @vitest-environment jsdom
// BDD: external-link-trusted-domains / 设置页「受信任的域」:添加写回 main 在途时用户已在输入框里输入下一项,写回应答到达后不得清空这段新输入
//(此前应答到达即 setDraft(''),把提交之后键入的文字一并抹掉 —— 迟到应答覆盖了用户更新的输入)(边界审计第 221 轮)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({
  replies: [] as Array<() => void>,
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    shell: {
      getTrustedDomains: vi.fn(async () => ({
        ok: true,
        data: { user: ['https://saved.test'], defaults: [], persistBlocked: false },
      })),
      setTrustedDomains: vi.fn(
        (list: readonly string[]) =>
          new Promise((resolve) => {
            h.replies.push(() => resolve({ ok: true, data: list }));
          }),
      ),
      onTrustedDomainsChanged: () => () => {},
    },
  },
}));

import { TrustedDomainsSettingRow } from '@/plugins/settings/TrustedDomainsSettingRow';
import { WORKBENCH_TRUSTED_DOMAINS } from '@/plugins/settings/core-setting-specs';
import { t } from '@/i18n';

afterEach(() => {
  cleanup();
  h.replies.length = 0;
});

describe('受信任的域:添加应答迟到', () => {
  it('提交后、应答前键入的下一项在应答到达后仍保留在输入框', async () => {
    render(<TrustedDomainsSettingRow spec={WORKBENCH_TRUSTED_DOMAINS} />);
    await screen.findByText('https://saved.test');
    const input = screen.getByRole('textbox', { name: t('settings.trusted_domains.input_label') }) as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'https://a.test' } });
    fireEvent.click(screen.getByRole('button', { name: t('settings.trusted_domains.add') }));
    expect(h.replies).toHaveLength(1);

    // 写回在途时用户接着输入下一项
    fireEvent.change(input, { target: { value: 'https://b.test' } });

    await act(async () => {
      h.replies.shift()!();
    });

    expect(await screen.findByText('https://a.test')).toBeTruthy();
    expect(input.value).toBe('https://b.test');
  });
});
