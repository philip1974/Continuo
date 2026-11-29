// @vitest-environment jsdom
// BDD: editor-system-language / 繁体中文系统下编辑器内容区按系统语言设 lang(界面仍是简体);语言选项写明「中文(简体)」。
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { editorContentLang, getLocale, notifyLocaleChange, setLocale, type Locale } from '../../i18n';
import { GENERAL_LANGUAGE } from '../../plugins/settings/core-setting-specs';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

function setSystemLanguage(tag: string): void {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(tag);
}

let original: Locale;
let view: EditorView | null = null;
beforeEach(() => {
  original = getLocale();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
});
afterEach(() => {
  view?.destroy();
  view = null;
  vi.restoreAllMocks();
  act(() => {
    setLocale(original);
    notifyLocaleChange();
  });
});

async function waitFor<T>(probe: () => T | null | undefined): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const v = probe();
    if (v) return v;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error('等待超时');
}

function mountCode(): HTMLElement {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  view = new EditorView({ state: EditorState.create({ doc: '// 說明：繁體', extensions: [codeEditorBasicSetup, javascript()] }), parent });
  return view.contentDOM;
}

describe('内容区 lang 跟系统语言(只在繁体中文系统下设)', () => {
  it.each(['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW'])('%s 系统 → lang 为系统标签', (tag) => {
    expect(editorContentLang(tag)).toBe(tag);
  });

  it.each(['zh-CN', 'zh', 'zh-SG', 'zh-Hans', 'en-US', 'ja-JP', 'de', 'ar', '', 'not a tag!'])('%j 系统 → 不设', (tag) => {
    expect(editorContentLang(tag)).toBeNull();
  });

  it('代码编辑器:繁体系统 + 简体界面 → 内容区 lang=zh-TW,界面 <html lang> 仍是 zh-CN', () => {
    setLocale('zh');
    setSystemLanguage('zh-TW');
    expect(mountCode().getAttribute('lang')).toBe('zh-TW');
    expect(document.documentElement.lang).toBe('zh-CN');
  });

  it('代码编辑器:简体 / 日文系统不设 lang(继承界面语言)', () => {
    setSystemLanguage('zh-CN');
    expect(mountCode().hasAttribute('lang')).toBe(false);
    view!.destroy();
    setSystemLanguage('ja-JP');
    expect(mountCode().hasAttribute('lang')).toBe(false);
  });

  it.each([
    ['编辑', false],
    ['预览', true],
  ])('Markdown %s区(ProseMirror 根):繁体系统 lang=zh-HK,其它系统不设', async (_name, readonly) => {
    setSystemLanguage('zh-HK');
    const a = render(<MilkdownEditor tabId="/r/a.md" fileName="/r/a.md" readonly={readonly} defaultValue="# 標題" />);
    const pm = await waitFor(() => a.container.querySelector('.ProseMirror[aria-label]'));
    expect(pm.getAttribute('lang')).toBe('zh-HK');
    a.unmount();
    setSystemLanguage('en-US');
    const b = render(<MilkdownEditor tabId="/r/b.md" fileName="/r/b.md" readonly={readonly} defaultValue="# T" />);
    const pm2 = await waitFor(() => b.container.querySelector('.ProseMirror[aria-label]'));
    expect(pm2.hasAttribute('lang')).toBe(false);
    b.unmount();
  });
});

describe('语言选项', () => {
  it('中文写明简体:English / 中文(简体)/ 한국어(该语言自称,同 VSCode localizedLanguageName)', () => {
    expect(GENERAL_LANGUAGE.enum!.map((o) => o.label)).toEqual(['English', '中文(简体)', '한국어']);
  });
});
