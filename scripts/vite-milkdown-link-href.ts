import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

// 修补 @milkdown/preset-commonmark(≥7.22)的 sanitizeLinkHref:它只放行 http/https/mailto/tel/ftp,
// 用 /^([a-z][a-z0-9+.-]*):/ 判 scheme → 盘符路径 `C:/a.md` 被当成 `C:` scheme。链接 mark 渲染(toDOM)、
// 链接气泡预览(<a href>)与气泡确认(confirmEdit)都走它:DOM href 为空(点击 / 复制失效),气泡不改内容回车
// → mark 的 href 被换成 "" → 保存成 `[x]()`。上游无配置项,故构建期修补产物:
// 1. preset-commonmark:sanitizeLinkHref 由「白名单放行」改为「只清空危险 scheme」(javascript: / data: /
//    vbscript: / file: 清空,盘符路径、co: / vscode: / obsidian: 等自定义 scheme 原样保留)—— 只用于 DOM 渲染。
// 2. components 的链接气泡:confirmEdit 不再 sanitize,存用户输入(trim 后)—— 地址是用户文件内容,不能因编辑器
//    不认识或不让渲染就在确认编辑时抹掉;输入与原 href 相同时照上游走 no-op 分支。危险 scheme 的 DOM href 仍由 1 清空。
// 打开与否另由 resolveLink 白名单决定(拒绝 file: 等;Milkdown 内链接点击一律 preventDefault 后交给它,DOM href
// 不会被直接导航)。见 src/__tests__/editor-markdown-link-href/README.md。
// 3. 输入法组合(IME):链接气泡输入框与 Crepe 斜杠菜单(window 捕获阶段)的 keydown 不判组合 → zh / ko 用户组合中按
//    Enter 上屏 / Esc 撤销拼音 / 方向键选候选会被当成确认 / 取消 / 移动高亮。两处 keydown 开头加组合判断(组合中直接返回,
//    交给输入法)。见 src/__tests__/editor-markdown-ime-composition/README.md。
// 4. 表格块(@milkdown/components table-block,第七十二轮审计 B2 / B6;见 src/__tests__/milkdown-table-editing/README.md):
//    - 点击另一个单元格:上游在下一帧把选区设成格内整段的节点选区(NodeSelection,无可见高亮,接着打字替换整格)→ 改为光标放在
//      点击处(posAtCoords,夹在格内段落里)。拖选 / 句柄 / 格选区的处理不变。
//    - 列 / 行句柄与其按钮(对齐、删除、加行 / 列)补 aria-label / title(文案由 MilkdownEditor 经 tableBlockConfig 的
//      continuoButtonLabel 提供,三语);只认 pointerdown 的按钮另接 click(仅 detail === 0:键盘 Enter / Space 与读屏激活,
//      鼠标点击已由 pointerdown 处理,不重复执行)。
// 5. 列表项(@milkdown/components list-item-block,B7):任务项的勾选框补 role="checkbox" / aria-checked / 可访问名称
//    (listItemBlockConfig 的 continuoTaskLabel),只读时 aria-disabled;同样接 detail === 0 的 click。
//    每个列表项的图标(圆点 / 勾选框)按图标字符串缓存 DOMPurify 的清洗结果:图标来自配置、只有几种,上游每个列表项挂载都重新
//    清洗一遍(长文档 Markdown 编辑模式首次挂载约 30ms,第八十五轮审计)。只缓存列表项自己的 Icon。
//    挂载后下一帧还原选区:只还原到挂载时那份文档上(这一帧里文档变了 —— 回车后很快按下的字 —— 就不还原,否则光标退回字前,
//    下一个字落到光标后;第九十四轮审计 B)。Ported from Milkdown/milkdown 7.23.1 `packages/components/src/list-item-block/view.ts`
//    (Milkdown/milkdown#2522,MIT)。
// 6. 序列化(@milkdown/transformer SerializerState,第九十四轮审计 A 组;见 src/__tests__/editor-milkdown-structure-writeback/README.md):
//    同一文字节点上新开的几个标记上游只按优先级排嵌套(加粗 / 斜体在外、链接在内),不看后面的节点 →
//    `[**bold** tail](url)` 写成 `**[bold](url)** [tail](url)`(链接拆成两个;紧贴前文时 `see**[` 开不了加粗,写不出)。
//    改为新开标记按「往后连续延续的节点数」从多到少排(延续更远的在外,同数照旧按优先级),行内代码等 `code` 标记照旧在最内
//    (它按值写出、不能包别的标记)。prosemirror-markdown 的 renderInline 同样只对已打开的标记重排、不看后面的节点,没有可照搬的实现。
// 7. 有序列表序号同步(preset-commonmark syncListOrderPlugin,第九十四轮审计 B;见 src/__tests__/milkdown-list-integrity/):
//    无序列表首项是有序项(拖动 / 移动 / 删除后)转成有序列表时,上游把列表内的相对位置当文档绝对位置改属性 —— 改到前面的标题
//    (`##` 变 `#`)等不相干的块,列表在文首时抛 `No node at given position`。改为绝对位置并把各项 listType 一并改成
//    ordered(Ported from Milkdown/milkdown 7.23.1 `packages/plugins/preset-commonmark/src/plugin/sync-list-order-plugin.ts`,
//    Milkdown/milkdown#2524,MIT)。另:无序列表里的非首项若是有序项(粘贴有序列表文字进无序列表项),改回无序项 —— 保存时
//    它本来就写成 `-` 项(序列化只看所在列表),上游却显示成 `2.`,之后移到首项会把整个列表静默改成有序。
// 8. micromark 4.0.2(lib/initialize/document.js;dev 构建同):缩进代码块之后的新容器被当成「打断段落」—— 空一行接起始号
//    非 1 的有序列表(`    code\n\n3. x`)、首行为空的列表项被解析成段落,编辑该段后写出 `3\.`(CommonMark 只在打断段落时限制)。
//    缩进代码块不算可打断的段落。Ported from micromark/micromark#228(MIT,修 micromark/micromark#272,尚未发版)。
// 升级 Milkdown / micromark 后锚点对不上直接报错:先看上游是否已修(修了就删对应补丁),没修再按新产物调整锚点。

type Rewrite = readonly [name: string, from: RegExp, to: string, expected?: number];

const SANITIZE_REWRITES: readonly Rewrite[] = [
  [
    '只清空危险 scheme',
    /if \(SAFE_PROTOCOLS\.has\(`\$\{scheme\.toLowerCase\(\)\}:`\)\) return trimmed;\s*return "";/,
    'return /^(?:javascript|data|vbscript|file)$/i.test(scheme) ? "" : trimmed;',
  ],
];

const LIST_ORDER_REWRITES: readonly Rewrite[] = [
  [
    '无序列表转有序:列表项按绝对位置改、listType 一并改;非首项的有序项改回无序项',
    /node\.descendants\(\(child, pos, _parent, index\) => \{\s*if \(child\.type === listItemType\) \{\s*const attrs = \{ \.\.\.child\.attrs \};\s*if \(handleNodeItem\(attrs, index\)\) tr = tr\.setNodeMarkup\(pos, void 0, attrs\);\s*\}\s*return false;\s*\}\);\s*\}/,
    `node.descendants((child, childOffset, _parent, index) => {
						if (child.type === listItemType) {
							const attrs = { ...child.attrs };
							if (handleNodeItem(attrs, index) || attrs.listType !== "ordered") {
								attrs.listType = "ordered";
								tr = tr.setNodeMarkup(pos + 1 + childOffset, void 0, attrs);
							}
						}
						return false;
					});
				} else node.descendants((child, childOffset) => {
					if (child.type === listItemType && child.attrs.listType !== "bullet") {
						needDispatch = true;
						tr = tr.setNodeMarkup(pos + 1 + childOffset, void 0, { ...child.attrs, listType: "bullet", label: "•" });
					}
					return false;
				});`,
  ],
];

const MICROMARK_DOCUMENT_REWRITES: readonly Rewrite[] = [
  [
    '缩进代码块不算可打断的段落',
    /self\.interrupt = Boolean\(\s*childFlow\.currentConstruct && !childFlow\._gfmTableDynamicInterruptHack\s*\)/,
    'self.interrupt = Boolean(childFlow.currentConstruct && childFlow.currentConstruct.name !== "codeIndented" && !childFlow._gfmTableDynamicInterruptHack)',
  ],
];

const TOOLTIP_CONFIRM_REWRITES: readonly Rewrite[] = [
  [
    'confirmEdit 存用户输入、不 sanitize',
    /const link = sanitizeLinkHref\(href\);/,
    'const link = typeof href === "string" ? href.trim() : "";',
  ],
  [
    '气泡输入框 keydown 组合中交给输入法',
    /const onKeydown = \(e\) => \{\s*e\.stopPropagation\(\);/,
    'const onKeydown = (e) => {\n      e.stopPropagation();\n      if (e.isComposing || e.keyCode === 229) return;',
  ],
];

const CREPE_SLASH_REWRITES: readonly Rewrite[] = [
  [
    '斜杠菜单 keydown 组合中交给输入法',
    /const onKeydown = \(e\) => \{\s*const \{ size, groups \} = groupInfo\.value;/,
    'const onKeydown = (e) => {\n      if (e.isComposing || e.keyCode === 229) return;\n      const { size, groups } = groupInfo.value;',
  ],
];

const KEYBOARD_CLICK = (handler: string): string => `onClick: (e) => { if (e.detail === 0) (${handler})(e); }`;

const TABLE_BLOCK_REWRITES: readonly Rewrite[] = [
  [
    '点击另一格:光标放在点击处(不选中整格)',
    /const \{ from \} = node;\s*const selection = NodeSelection\.create\(state\.doc, from \+ 1\);/,
    'const { from } = node;\n  const selection = TextSelection.create(state.doc, Math.min(Math.max(pos.pos, from + 2), from + node.node.nodeSize - 2));',
  ],
  [
    '对齐 / 删除按钮:aria-label + 键盘激活',
    /h\("button", \{ type: "button", onPointerdown: (onAlign\("\w+"\)|deleteSelected) \}, \/\* @__PURE__ \*\/ h\(Icon, \{ icon: config\.renderButton\("(\w+)"\) \}\)\)/g,
    `h("button", { type: "button", "aria-label": config.continuoButtonLabel?.("$2"), title: config.continuoButtonLabel?.("$2"), onPointerdown: $1, ${KEYBOARD_CLICK('$1')} }, /* @__PURE__ */ h(Icon, { icon: config.renderButton("$2") }))`,
    5,
  ],
  [
    '加行 / 加列按钮:aria-label',
    /h\("button", \{ type: "button", onClick: (onAdd(?:Row|Col)), class: "add-button" \}, \/\* @__PURE__ \*\/ h\(Icon, \{ icon: config\.renderButton\("(\w+)"\) \}\)\)/g,
    'h("button", { type: "button", "aria-label": config.continuoButtonLabel?.("$2"), title: config.continuoButtonLabel?.("$2"), onClick: $1, class: "add-button" }, /* @__PURE__ */ h(Icon, { icon: config.renderButton("$2") }))',
    2,
  ],
  [
    '列 / 行句柄:role=button + aria-label',
    /"data-role": "(col|row)-drag-handle",/g,
    '"data-role": "$1-drag-handle", role: "button", "aria-label": config.continuoButtonLabel?.("$1_drag_handle"),',
    2,
  ],
];

const LIST_ITEM_REWRITES: readonly Rewrite[] = [
  [
    '挂载后还原选区:只还原到挂载时的文档上(其间文档变了就不还原)',
    /const docSize = state\.doc\.content\.size;\s*let last;\s*for \(const capture2 of frameCaptures\.values\(\)\) \{\s*if \(capture2\.anchor <= docSize && capture2\.head <= docSize\) last = capture2;\s*\}\s*if \(!last\) return;\s*const anchorPos = state\.doc\.resolve\(last\.anchor\);\s*const headPos = state\.doc\.resolve\(last\.head\);\s*const selection = TextSelection\.between\(anchorPos, headPos\);\s*view\.dispatch\(state\.tr\.setSelection\(selection\)\);/,
    `let last;
      for (const entry of frameCaptures.values()) last = entry;
      if (!last || last.$anchor.doc !== state.doc) return;
      view.dispatch(state.tr.setSelection(last));`,
  ],
  [
    '挂载后还原选区:换了文档的旧记录丢掉',
    /captures\.delete\(item\);\s*captures\.set\(item, capture\);/,
    `const first = captures.values().next().value;
  if (first && first.$anchor.doc !== capture.$anchor.doc) captures.clear();
  captures.delete(item);
  captures.set(item, capture);`,
  ],
  [
    '挂载时记下整个选区(含文档)',
    /const \{ anchor, head \} = view\.state\.selection;(\s*div\.appendChild\(contentDOM\);\s*)scheduleRestore\(view, dom, \{ anchor, head \}\);/,
    'const { selection } = view.state;$1scheduleRestore(view, dom, selection);',
  ],
  [
    '图标清洗结果按图标字符串缓存',
    /function Icon\(\{ icon, class: className, onClick \}\) \{([\s\S]*?)innerHTML: icon \? DOMPurify\.sanitize\(icon\.trim\(\)\) : void 0/,
    `const continuoIconHtml = new Map();
function continuoSanitizeIcon(icon) {
  let html = continuoIconHtml.get(icon);
  if (html === void 0) {
    html = DOMPurify.sanitize(icon.trim());
    if (continuoIconHtml.size < 64) continuoIconHtml.set(icon, html);
  }
  return html;
}
function Icon({ icon, class: className, onClick }) {$1innerHTML: icon ? continuoSanitizeIcon(icon) : void 0`,
  ],
  [
    '任务勾选框:role=checkbox / aria-checked / 名称 / 键盘激活',
    /class: "label-wrapper",\s*onPointerdown: onClickLabel,\s*contenteditable: false/,
    `class: "label-wrapper",
            onPointerdown: onClickLabel,
            contenteditable: false,
            ...(checked.value == null ? {} : {
              role: "checkbox",
              "aria-checked": checked.value ? "true" : "false",
              "aria-label": config.continuoTaskLabel?.() ?? "Task",
              "aria-disabled": readonly.value ? "true" : void 0,
              ${KEYBOARD_CLICK('onClickLabel')}
            })`,
  ],
];

const SERIALIZER_MARK_ORDER_REWRITES: readonly Rewrite[] = [
  [
    '新开标记按往后延续的节点数排(远的在外)',
    /this\.#orderMarks = \(marks\) => \{\s*const getPriority = \(x\) => x\.type\.spec\.priority \?\? 50;\s*const rest = \[\.\.\.marks\]\.sort\(\(a, b\) => getPriority\(a\) - getPriority\(b\)\);/,
    `this.#orderMarks = (marks, nodes, index) => {
			const getPriority = (x) => x.type.spec.priority ?? 50;
			const rest = [...marks].sort((a, b) => getPriority(a) - getPriority(b));
			if (nodes) {
				const continuoReach = (m) => {
					if (m.type.spec.code) return -1;
					let n = 0;
					while (index + 1 + n < nodes.childCount && m.isInSet(nodes.child(index + 1 + n).marks)) n++;
					return n;
				};
				const reach = new Map(rest.map((m) => [m, continuoReach(m)]));
				rest.sort((a, b) => reach.get(b) - reach.get(a));
			}`,
  ],
  [
    'runNode 把兄弟节点与下标交给 orderMarks',
    /this\.#runNode = \(node, next\) => \{\s*if \(this\.#orderMarks\(node\.marks\)\.every/,
    'this.#runNode = (node, next, nodes, index) => {\n\t\t\tif (this.#orderMarks(node.marks, nodes, index).every',
  ],
  [
    'next 遍历片段时传兄弟节点与下标',
    /this\.#runNode\(node, nodes\.maybeChild\(index \+ 1\) \?\? void 0\);/,
    'this.#runNode(node, nodes.maybeChild(index + 1) ?? void 0, nodes, index);',
  ],
];

function applyRewrites(code: string, pkg: string, rewrites: readonly Rewrite[]): string {
  let out = code;
  for (const [name, from, to, expected = 1] of rewrites) {
    const hits = out.match(new RegExp(from.source, 'g'))?.length ?? 0;
    if (hits !== expected) {
      throw new Error(`[milkdown-patches] ${pkg} 产物里「${name}」锚点命中 ${hits} 次(应为 ${expected}),补丁需重新评估`);
    }
    out = out.replace(from, to);
  }
  return out;
}

export function patchSanitizeLinkHref(code: string): string {
  return applyRewrites(code, '@milkdown/preset-commonmark', SANITIZE_REWRITES);
}

export function patchSyncListOrder(code: string): string {
  return applyRewrites(code, '@milkdown/preset-commonmark syncListOrderPlugin', LIST_ORDER_REWRITES);
}

export function patchMicromarkDocument(code: string): string {
  return applyRewrites(code, 'micromark initialize/document', MICROMARK_DOCUMENT_REWRITES);
}

export function patchLinkTooltipConfirm(code: string): string {
  return applyRewrites(code, '@milkdown/components link-tooltip', TOOLTIP_CONFIRM_REWRITES);
}

export function patchCrepeSlashMenuKeydown(code: string): string {
  return applyRewrites(code, '@milkdown/crepe slash menu', CREPE_SLASH_REWRITES);
}

export function patchTableBlock(code: string): string {
  return applyRewrites(code, '@milkdown/components table-block', TABLE_BLOCK_REWRITES);
}

export function patchListItemBlock(code: string): string {
  return applyRewrites(code, '@milkdown/components list-item-block', LIST_ITEM_REWRITES);
}

export function patchSerializerMarkOrder(code: string): string {
  return applyRewrites(code, '@milkdown/transformer serializer', SERIALIZER_MARK_ORDER_REWRITES);
}

const PRESET_COMMONMARK_BUNDLE =/[\\/]@milkdown[\\/]preset-commonmark[\\/]lib[\\/]index\.js$/;
const LINK_TOOLTIP_BUNDLE = /[\\/]@milkdown[\\/]components[\\/]lib[\\/]link-tooltip[\\/]index\.js$/;
const TABLE_BLOCK_BUNDLE = /[\\/]@milkdown[\\/]components[\\/]lib[\\/]table-block[\\/]index\.js$/;
const LIST_ITEM_BUNDLE = /[\\/]@milkdown[\\/]components[\\/]lib[\\/]list-item-block[\\/]index\.js$/;
const TRANSFORMER_BUNDLE = /[\\/]@milkdown[\\/]transformer[\\/]lib[\\/]index\.js$/;
// `@milkdown/crepe` 主入口(内联了 block-edit)与子路径入口 `feature/block-edit` 各有一份斜杠菜单。
const CREPE_SLASH_BUNDLE = /[\\/]@milkdown[\\/]crepe[\\/]lib[\\/]esm[\\/](?:feature[\\/]block-edit[\\/])?index\.js$/;
// 默认产物与 `development` 条件下的 dev 产物(vite dev 解析到它)各一份。
const MICROMARK_DOCUMENT = /[\\/]micromark[\\/](?:dev[\\/])?lib[\\/]initialize[\\/]document\.js$/;
const PATCHED_BUNDLE = new RegExp(
  `${PRESET_COMMONMARK_BUNDLE.source}|${LINK_TOOLTIP_BUNDLE.source}|${CREPE_SLASH_BUNDLE.source}|${TABLE_BLOCK_BUNDLE.source}|${LIST_ITEM_BUNDLE.source}|${TRANSFORMER_BUNDLE.source}|${MICROMARK_DOCUMENT.source}`,
);

function patchBundle(code: string, id: string): string | null {
  if (PRESET_COMMONMARK_BUNDLE.test(id)) return patchSyncListOrder(patchSanitizeLinkHref(code));
  if (MICROMARK_DOCUMENT.test(id)) return patchMicromarkDocument(code);
  if (LINK_TOOLTIP_BUNDLE.test(id)) return patchLinkTooltipConfirm(code);
  if (CREPE_SLASH_BUNDLE.test(id)) return patchCrepeSlashMenuKeydown(code);
  if (TABLE_BLOCK_BUNDLE.test(id)) return patchTableBlock(code);
  if (LIST_ITEM_BUNDLE.test(id)) return patchListItemBlock(code);
  if (TRANSFORMER_BUNDLE.test(id)) return patchSerializerMarkOrder(code);
  return null;
}

/** renderer 构建(rollup)与 vitest(需把 @milkdown 设为 inline)用。 */
export function milkdownLinkHrefPlugin(): Plugin {
  return {
    name: 'continuo:milkdown-link-href',
    enforce: 'pre',
    transform(code, id) {
      const patched = patchBundle(code, id.split('?')[0]!);
      return patched === null ? null : { code: patched, map: null };
    },
  };
}

/** dev 预打包(optimizeDeps 走 esbuild,绕过 vite transform)用。 */
export function milkdownLinkHrefEsbuildPlugin() {
  return {
    name: 'continuo:milkdown-link-href',
    setup(build: { onLoad: (o: { filter: RegExp }, cb: (a: { path: string }) => Promise<{ contents: string; loader: 'js' }>) => void }) {
      build.onLoad({ filter: PATCHED_BUNDLE }, async ({ path }) => ({
        contents: patchBundle(await readFile(path, 'utf-8'), path)!,
        loader: 'js',
      }));
    },
  };
}
