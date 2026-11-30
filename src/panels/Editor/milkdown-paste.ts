// Markdown 编辑模式(Milkdown)的粘贴(BDD: src/__tests__/editor-clipboard/):
//  - 粘贴前后各断开撤销(VSCode 粘贴 shouldPushStackElementBefore / After;prosemirror-history 默认把 500ms 内相邻的改动并成一组,
//    粘贴后紧接着打字会与粘贴一起被撤销)。粘贴事件开始时断一次;粘贴处理(剪贴板插件 / 加链接 / 默认粘贴)都是同步派发,
//    事件结束后的微任务里再断一次。
//  - 从代码编辑器复制来的内容(带 EDITOR_CLIPBOARD_MIME):照旧按纯文本当 Markdown 解析,不用随附的语法高亮 HTML ——
//    否则从源码模式复制的 `# 标题` 粘回编辑模式成了普通段落。
//  - 粘贴网页 HTML:图片的 title 只取 title 属性(上游 preset-commonmark 缺省回落到 alt,保存成 `![x](a.png "x")`);
//    代码块语言按常见网页约定取(`<pre data-language>` / `data-lang`、`<code class="language-*">` / `lang-*`),此前只认
//    Milkdown 自己的 data-language,别处的代码块语言丢失。只认语言名形状的值(字母数字与 + # . - _),其余忽略。
//  - 粘贴 HTML 表格:没有对齐的列不写成显式左对齐 `:-`(见 withCellAlignment)。

import type { Ctx } from '@milkdown/kit/ctx';
import { parserCtx, schemaCtx } from '@milkdown/kit/core';
import { imageSchema } from '@milkdown/kit/preset/commonmark';
import { tableCellSchema, tableHeaderSchema } from '@milkdown/kit/preset/gfm';
import { isTextOnlySlice } from '@milkdown/kit/prose';
import { closeHistory } from '@milkdown/kit/prose/history';
import { DOMParser, DOMSerializer, type Slice } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { EDITOR_CLIPBOARD_MIME } from './codemirror-clipboard';

/** 粘贴前后断开撤销的 ProseMirror 插件。 */
export function createPasteHistoryPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('continuoPasteHistory'),
    props: {
      handleDOMEvents: {
        paste: (view) => {
          if (!view.editable) return false;
          view.dispatch(closeHistory(view.state.tr));
          queueMicrotask(() => {
            if (!view.isDestroyed) view.dispatch(closeHistory(view.state.tr));
          });
          return false;
        },
      },
    },
  });
}

export const pasteHistoryBoundary = $prose(() => createPasteHistoryPlugin());

function dispatchSlice(view: EditorView, slice: Slice): boolean {
  // 同 @milkdown/plugin-clipboard dispatchPasteSlice:无格式的单段纯文本 → 插入文字节点;否则替换选区
  const node = isTextOnlySlice(slice);
  if (node) {
    view.dispatch(view.state.tr.replaceSelectionWith(node, true));
    return true;
  }
  try {
    view.dispatch(view.state.tr.replaceSelection(slice));
    return true;
  } catch {
    return false;
  }
}

/** 粘贴的是代码编辑器复制的内容 → 按纯文本解析成 Markdown 插入(handlePaste;不归自己 → false)。 */
export function pasteEditorCopyAsMarkdown(ctx: Ctx, view: EditorView, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data || !view.editable || data.getData(EDITOR_CLIPBOARD_MIME) === '') return false;
  if (view.state.selection.$from.node().type.spec.code) return false; // 代码块里:交给默认粘贴(纯文本)
  const text = data.getData('text/plain');
  if (text === '') return false;
  const doc = ctx.get(parserCtx)(text);
  if (!doc || typeof doc === 'string') return false;
  const schema = ctx.get(schemaCtx);
  const dom = DOMSerializer.fromSchema(schema).serializeFragment(doc.content);
  return dispatchSlice(view, DOMParser.fromSchema(schema).parseSlice(dom));
}

const LANGUAGE_NAME = /^[\w+#.-]{1,64}$/;

function languageToken(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v && LANGUAGE_NAME.test(v) ? v : null;
}

function classLanguage(el: Element | null): string | null {
  if (!el) return null;
  for (const cls of Array.from(el.classList)) {
    const m = /^(?:language|lang)-(.+)$/.exec(cls);
    const lang = m ? languageToken(m[1]) : null;
    if (lang) return lang;
  }
  return null;
}

/** 网页 `<pre>` 代码块的语言(纯函数;取不到 → '')。 */
export function codeBlockLanguageFromDom(pre: HTMLElement): string {
  const code = pre.querySelector(':scope > code');
  return (
    languageToken(pre.dataset.language) ??
    languageToken(pre.getAttribute('data-lang')) ??
    languageToken(code?.getAttribute('data-language')) ??
    languageToken(code?.getAttribute('data-lang')) ??
    classLanguage(code) ??
    classLanguage(pre) ??
    ''
  );
}

/** 图片 parseDOM:title 只取 title 属性(不回落到 alt)。 */
export const imagePasteSchema = imageSchema.extendSchema((prev) => (ctx) => {
  const base = prev(ctx);
  return {
    ...base,
    parseDOM: [
      {
        tag: 'img[src]',
        getAttrs: (dom) => {
          if (!(dom instanceof HTMLElement)) return false;
          return {
            src: dom.getAttribute('src') || '',
            alt: dom.getAttribute('alt') || '',
            title: dom.getAttribute('title') || '',
          };
        },
      },
    ],
  };
});

/** 网页 / 剪贴板 HTML 单元格的对齐:style 的 text-align 或 align 属性;都没有 → null(写成 `---`,不是显式左对齐 `:-`)。 */
export function cellAlignmentFromDom(dom: HTMLElement): string | null {
  const value = (dom.style.textAlign || dom.getAttribute('align') || '').toLowerCase();
  return value === 'left' || value === 'center' || value === 'right' ? value : null;
}

type CellSpec = ReturnType<ReturnType<Parameters<typeof tableCellSchema.extendSchema>[0]>>;

/**
 * 单元格 parseDOM / toDOM 的对齐(第七十二轮审计 B10):上游(preset-gfm 的 tableNodes 配置)解析 HTML 时没有对齐就记成 left、
 * 渲染时无对齐也写 `text-align: left` —— 粘贴网页表格(及从编辑器自身复制的表格)每列都保存成 `:-`。改为没有对齐 → null,
 * 无对齐的格不写 text-align(显示同样是左对齐)。
 */
function withCellAlignment(base: CellSpec): CellSpec {
  return {
    ...base,
    // 新建 / 补出的格(prosemirror-tables 的 fixTables 补格、插入表格、替换时重建的格)默认无对齐(上游默认 left,写成 `:--`;
    // 第九十一轮审计 B)
    attrs: { ...base.attrs, alignment: { ...base.attrs?.alignment, default: null } },
    parseDOM: base.parseDOM?.map((rule) => ({
      ...rule,
      getAttrs: (dom: HTMLElement | string) => {
        const attrs = typeof rule.getAttrs === 'function' ? rule.getAttrs(dom as HTMLElement) : rule.attrs;
        if (attrs === false || typeof dom === 'string') return attrs ?? null;
        return { ...(attrs ?? {}), alignment: cellAlignmentFromDom(dom) };
      },
    })),
    toDOM: (node) => {
      const out = base.toDOM!(node) as [string, Record<string, string>, 0];
      if (node.attrs.alignment == null && out[1]?.style) {
        const style = out[1].style.replace(/text-align:\s*left;?/, '').trim();
        const attrs = { ...out[1] };
        if (style) attrs.style = style;
        else delete attrs.style;
        return [out[0], attrs, 0];
      }
      return out;
    },
  };
}

export const tableCellAlignmentSchema = tableCellSchema.extendSchema((prev) => (ctx) => withCellAlignment(prev(ctx)));
export const tableHeaderAlignmentSchema = tableHeaderSchema.extendSchema((prev) => (ctx) => withCellAlignment(prev(ctx)));
