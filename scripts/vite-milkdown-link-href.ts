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
//    气泡里的图标按钮(复制 / 编辑 / 删除链接、输入框的确认)是只带 SVG 的 <span>:补 role="button" 与 aria-label / title
//    (文案由 MilkdownEditor 经 linkTooltipConfig 的 continuoButtonLabel 提供,三语;Icon 声明了 props,其余属性透传到 span)。
//    见 src/__tests__/editor-milkdown-chrome-i18n/README.md。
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
// 6. 有序列表序号同步(preset-commonmark syncListOrderPlugin;见 src/__tests__/milkdown-list-integrity/):无序列表里的非首项若是
//    有序项(粘贴有序列表文字进无序列表项),改回无序项 —— 保存时它本来就写成 `-` 项(序列化只看所在列表),上游却显示成 `2.`,
//    之后移到首项会把整个列表静默改成有序。首项是有序项、整个无序列表转有序时保留原列表的松紧(上游一律设成松散,紧凑列表
//    保存后项间多出空行;第九十五轮审计 A 组)。
// 7. micromark 4.0.2(最新 4.0.3 同;lib/initialize/document.js,dev 构建同):缩进代码块之后的新容器被当成「打断段落」—— 空一行接起始号
//    非 1 的有序列表(`    code\n\n3. x`)、首行为空的列表项被解析成段落,编辑该段后写出 `3\.`(CommonMark 只在打断段落时限制)。
//    缩进代码块不算可打断的段落。Ported from micromark/micromark#228(MIT,修 micromark/micromark#272,尚未合并 / 发版)。
//    同一行上新开的容器之后仍按「打断段落」判 —— 段落后一行 `> -` / `- 2. x` 里引用 / 列表项开头的空项、起始号非 1 的子列表被读成
//    段落(`- item\n  > -\n  > - inner`)。容器开了之后其后的内容是它的首块,不打断段落。Ported from micromark/micromark#253
//   (MIT,修 micromark/micromark#252,尚未合并 / 发版)。
// 8. popout 子窗(第一百三十五轮审计 B 组;见 src/__tests__/milkdown-crepe-overlays/README.md):上游把浮层的全局监听挂在主窗的
//    `window` / `document` 上,编辑器移到子窗后收不到子窗的事件。改为用到时挂在编辑器 / 句柄所在的窗口(`ownerDocument`),
//    编辑器在主窗与子窗间移动后下一次打开 / 拖动即挂到新窗口:Crepe 斜杠菜单的 keydown(菜单打开时)、代码块语言选择器的
//    「点外面关闭」(选择器打开时)与列表 Enter 读的焦点元素、表格行 / 列拖放的 dragover / dragend / drop(拖动开始时)、链接气泡
//    的「点外面关闭」(编辑时)。
// 9. Crepe 斜杠菜单(同上 B4 / B5):每次打开、每次过滤后高亮回到第一项(上游只在越界时重置,再次打开直接回车执行上次的项);
//    「分隔线」插入后光标放在分隔线后的空段(没有则新建;上游落进下一块开头,Typora / Notion 停在分隔线后)。
//    第一百八十五轮 B 组:「公式」就地把当前块换成 LaTeX 代码块(上游 addBlockType 后光标落进下一块开头);表格单元格里不弹斜杠
//    菜单(格内放不进任何块);斜杠菜单 listbox / option 语义与编辑区 aria-activedescendant;块手柄「+」/ 拖动手柄 role=button +
//    名称、「+」接 detail === 0 的 click;选区工具条(主入口与 `feature/toolbar` 子路径入口)role=toolbar + 名称、aria-pressed、
//    detail === 0 的 click;代码块语言选择器 Esc 关闭(焦点回语言按钮)、选中后关闭(焦点进代码块编辑区)、option / aria-expanded。
// 10. 输入规则 `---` / `*** ` / `___ `(preset-commonmark insertHrInputRule,第一百六十一轮审计 B 组 1):同 9,转换后光标放在
//    分隔线后的空段(没有则新建,引用 / 列表项里建在容器内;段落 / 标题里光标后还有文字时停在那块开头,不另建空段)。上游替换后
//    不安放光标:落进下一块开头或文末成节点选区,接着打字改了下一块 / 吞掉分隔线。分隔线放不进该文本块所在的容器(表格单元格:
//    上游的替换把整张表拆开、把分隔线放到表外,事务被表格插件否决,吞掉第三个 `-`)时规则不匹配,字符照常输入(第一百六十二轮 A1)。
//    见 src/__tests__/editor-milkdown-structure-writeback/README.md。
// 曾回移的上游修复随 Milkdown 7.23.1 发版已删:列表转有序按绝对位置改项(Milkdown/milkdown#2524)、列表项挂载后只把选区还原到
// 挂载时的文档上(#2522)、新开标记延续更远的在外(#2537,链接里部分文字加粗时链接不拆)。
// 升级 Milkdown / micromark 后锚点对不上直接报错:先看上游是否已修(修了就删对应补丁),没修再按新产物调整锚点。

type Rewrite = readonly [name: string, from: RegExp, to: string, expected?: number];

/** 只认 pointerdown / pointerup 的控件另接 click:仅 detail === 0(键盘 Enter / Space 与读屏激活),鼠标点击不重复执行。 */
const KEYBOARD_CLICK = (handler: string): string => `onClick: (e) => { if (e.detail === 0) (${handler})(e); }`;

const SANITIZE_REWRITES: readonly Rewrite[] = [
  [
    '只清空危险 scheme',
    /if \(SAFE_PROTOCOLS\.has\(`\$\{scheme\.toLowerCase\(\)\}:`\)\) return trimmed;\s*return "";/,
    'return /^(?:javascript|data|vbscript|file)$/i.test(scheme) ? "" : trimmed;',
  ],
];

const LIST_ORDER_REWRITES: readonly Rewrite[] = [
  [
    '无序列表转有序:保留原列表的松紧',
    /tr\.setNodeMarkup\(pos, orderedListType, \{ spread: true \}\);/,
    'tr.setNodeMarkup(pos, orderedListType, { spread: node.attrs.spread });',
  ],
  [
    '无序列表里非首项的有序项改回无序项',
    /(tr = tr\.setNodeMarkup\(pos \+ 1 \+ childOffset, void 0, attrs\);\s*\}\s*\}\s*return false;\s*\}\);\s*\})/,
    `$1 else node.descendants((child, childOffset) => {
					if (child.type === listItemType && child.attrs.listType !== "bullet") {
						needDispatch = true;
						tr = tr.setNodeMarkup(pos + 1 + childOffset, void 0, { ...child.attrs, listType: "bullet", label: "•" });
					}
					return false;
				});`,
  ],
];

const HR_INPUT_RULE_REWRITES: readonly Rewrite[] = [
  [
    '输入 `---` / `*** ` / `___ ` 转分隔线:光标放在其后的空段(没有则新建)',
    /const \{ tr \} = state;\s*if \(match\[0\]\) tr\.replaceWith\(start - 1, end, hrSchema\.type\(ctx\)\.create\(\)\);\s*return tr;/,
    `const { tr } = state;
	if (!match[0]) return tr;
	const hr = hrSchema.type(ctx);
	const hasTail = end < state.doc.resolve(end).end();
	const depth = state.doc.resolve(start).depth - 1;
	tr.replaceWith(start - 1, end, hr.create());
	let after = -1;
	tr.doc.nodesBetween(tr.mapping.map(start - 1, -1), tr.mapping.map(end, 1), (node, pos) => {
		if (node.type === hr && tr.doc.resolve(pos).depth === depth) after = pos + node.nodeSize;
	});
	if (after < 0) return null;
	const $after = tr.doc.resolve(after);
	const paragraph = paragraphSchema.type(ctx);
	const next = $after.nodeAfter;
	const reuse = next?.isTextblock === true && (hasTail || (next.type === paragraph && next.content.size === 0));
	if (reuse || $after.parent.canReplaceWith($after.index(), $after.index(), paragraph)) {
		if (!reuse) tr.insert(after, paragraph.create());
		tr.setSelection(TextSelection.create(tr.doc, after + 1));
	}
	return tr;`,
  ],
];

const MICROMARK_DOCUMENT_REWRITES: readonly Rewrite[] = [
  [
    '缩进代码块不算可打断的段落',
    /self\.interrupt = Boolean\(\s*childFlow\.currentConstruct && !childFlow\._gfmTableDynamicInterruptHack\s*\)/,
    'self.interrupt = Boolean(childFlow.currentConstruct && childFlow.currentConstruct.name !== "codeIndented" && !childFlow._gfmTableDynamicInterruptHack)',
  ],
  [
    '新容器之后的内容不再打断段落',
    /(stack\.push\(\[self\.currentConstruct, self\.containerState\]\));?(\s*\/\/ Try another\.)/,
    '$1; self.interrupt = undefined;$2',
  ],
];

const TOOLTIP_CONFIRM_REWRITES: readonly Rewrite[] = [
  [
    'confirmEdit 存用户输入、不 sanitize',
    /const link = sanitizeLinkHref\(href\);/,
    'const link = typeof href === "string" ? href.trim() : "";',
  ],
  [
    'confirmEdit 空地址 = 去掉链接 / 不加链接(原本就是空地址的链接确认也去掉)',
    /if \(mark && mark\.attrs\.href === link\) \{(\s*([\w$]+\(this, _reset\)\.call\(this\);)\s*return;\s*)\}([\s\S]*?)\} else \{\s*tr\.addMark\(from, to, type\.create\(\{ href: link \}\)\);\s*\}/,
    'if (mark && link && mark.attrs.href === link) {$1}$3} else if (link) {\n        tr.addMark(from, to, type.create({ href: link }));\n      } else if (!mark) {\n        $2\n        return;\n      }',
  ],
  [
    '气泡输入框 keydown 组合中交给输入法',
    /const onKeydown = \(e\) => \{\s*e\.stopPropagation\(\);/,
    'const onKeydown = (e) => {\n      e.stopPropagation();\n      if (e.isComposing || e.keyCode === 229) return;',
  ],
  [
    '气泡图标按钮(复制 / 编辑 / 删除 / 确认):role=button + aria-label / title',
    /class: "button (link-icon|link-edit-button|link-remove-button|confirm)",/g,
    'class: "button $1", role: "button", "aria-label": config.value.continuoButtonLabel?.("$1"), title: config.value.continuoButtonLabel?.("$1"),',
    4,
  ],
];

const CREPE_SLASH_REWRITES: readonly Rewrite[] = [
  [
    '斜杠菜单 keydown 组合中交给输入法',
    /const onKeydown = \(e\) => \{\s*const \{ size, groups \} = groupInfo\.value;/,
    'const onKeydown = (e) => {\n      if (e.isComposing || e.keyCode === 229) return;\n      const { size, groups } = groupInfo.value;',
  ],
  [
    '斜杠菜单 keydown 挂在编辑器所在窗口(popout 子窗)',
    /watchEffect\(\(\) => \{\s*const isShown = show\.value;\s*if \(isShown\) \{\s*window\.addEventListener\("keydown", onKeydown, \{ capture: true \}\);\s*\} else \{\s*window\.removeEventListener\("keydown", onKeydown, \{ capture: true \}\);\s*\}\s*\}\);\s*onUnmounted\(\(\) => \{\s*window\.removeEventListener\("keydown", onKeydown, \{ capture: true \}\);\s*\}\);/,
    `let continuoKeyWin = null;
    const continuoUnbindKeys = () => {
      continuoKeyWin?.removeEventListener("keydown", onKeydown, { capture: true });
      continuoKeyWin = null;
    };
    watchEffect(() => {
      const isShown = show.value;
      continuoUnbindKeys();
      if (!isShown) return;
      try {
        continuoKeyWin = ctx.get(editorViewCtx).dom.ownerDocument.defaultView ?? window;
      } catch {
        continuoKeyWin = window;
      }
      continuoKeyWin.addEventListener("keydown", onKeydown, { capture: true });
    });
    onUnmounted(continuoUnbindKeys);`,
  ],
  [
    '斜杠菜单每次打开 / 过滤后高亮回到第一项',
    /if \(size === 0 && show\.value\) hide\(\);\s*else if \(hoverIndex\.value >= size\) hoverIndex\.value = 0;/,
    `if (size === 0 && show.value) hide();
      else {
        hoverIndex.value = 0;
        const continuoScroll = host.value?.querySelector(".menu-groups");
        if (continuoScroll) continuoScroll.scrollTop = 0;
      }`,
  ],
  [
    '分隔线:插入后光标放在其后的空段(没有则新建)',
    /const hr = hrSchema\.type\(ctx2\);\s*commands\.call\(clearTextInCurrentBlockCommand\.key\);\s*commands\.call\(addBlockTypeCommand\.key, \{\s*nodeType: hr\s*\}\);/,
    `const hr = hrSchema.type(ctx2);
          commands.call(clearTextInCurrentBlockCommand.key);
          const view = ctx2.get(editorViewCtx);
          const { state } = view;
          let tr;
          try {
            tr = state.tr.replaceSelectionWith(hr.create());
          } catch {
            commands.call(addBlockTypeCommand.key, { nodeType: hr });
            return;
          }
          const after = tr.mapping.map(state.selection.to, 1);
          const $after = tr.doc.resolve(after);
          if ($after.nodeBefore?.type === hr) {
            const paragraph = paragraphSchema.type(ctx2);
            const next = $after.nodeAfter;
            const emptyNext = next?.type === paragraph && next.content.size === 0;
            if (emptyNext || $after.parent.canReplaceWith($after.index(), $after.index(), paragraph)) {
              if (!emptyNext) tr.insert(after, paragraph.create());
              tr.setSelection(TextSelection.create(tr.doc, after + 1));
            }
          }
          view.dispatch(tr.scrollIntoView());`,
  ],
  [
    '公式:就地把当前块换成公式块(光标在块内)',
    /commands\.call\(clearTextInCurrentBlockCommand\.key\);\s*commands\.call\(addBlockTypeCommand\.key, \{\s*nodeType: codeBlock,\s*attrs: \{ language: "LaTeX" \}\s*\}\);/,
    `commands.call(clearTextInCurrentBlockCommand.key);
          commands.call(setBlockTypeCommand.key, {
            nodeType: codeBlock,
            attrs: { language: "LaTeX" }
          });`,
  ],
  [
    '表格单元格里不弹斜杠菜单',
    /if \(isInCodeBlock\(view2\.state\.selection\) \|\| isInList\(view2\.state\.selection\)\)/,
    `if (isInCodeBlock(view2.state.selection) || isInList(view2.state.selection) || ((sel) => {
          for (let d = sel.$from.depth; d > 0; d--) {
            const role = sel.$from.node(d).type.spec.tableRole;
            if (role === "cell" || role === "header_cell") return true;
          }
          return false;
        })(view2.state.selection))`,
  ],
  [
    '斜杠菜单 ARIA:编辑区 aria-activedescendant / aria-controls 指向列表与高亮项',
    /(const groupInfo = computed\(\(\) => getGroups(?:\$\d)?\(filter\.value, config, ctx\)\);\s*const hoverIndex = ref\(0\);)/,
    `$1
    const continuoMenuId = \`milkdown-slash-\${Math.random().toString(36).slice(2, 10)}\`;
    const continuoAriaAttrs = ["aria-haspopup", "aria-autocomplete", "aria-controls", "aria-activedescendant"];
    const continuoEditorDom = () => {
      try {
        return ctx.get(editorViewCtx).dom;
      } catch {
        return null;
      }
    };
    watchEffect(() => {
      // 先读响应式依赖:菜单挂载时编辑器视图尚未就绪,之后打开 / 移高亮须重跑
      const open = show.value && groupInfo.value.size > 0;
      const index = hoverIndex.value;
      const dom = continuoEditorDom();
      if (!dom?.setAttribute) return;
      if (open) {
        dom.setAttribute("aria-haspopup", "listbox");
        dom.setAttribute("aria-autocomplete", "list");
        dom.setAttribute("aria-controls", continuoMenuId);
        dom.setAttribute("aria-activedescendant", \`\${continuoMenuId}-\${index}\`);
      } else {
        for (const name of continuoAriaAttrs) dom.removeAttribute(name);
      }
    });
    onUnmounted(() => {
      const dom = continuoEditorDom();
      if (dom?.getAttribute?.("aria-controls") === continuoMenuId) for (const name of continuoAriaAttrs) dom.removeAttribute(name);
    });`,
  ],
  [
    '斜杠菜单 ARIA:分组标签栏只供指针(键盘用 ←→),对读屏隐藏',
    /h\("nav", \{ class: "tab-group" \}/,
    'h("nav", { class: "tab-group", "aria-hidden": "true" }',
  ],
  [
    '斜杠菜单 ARIA:列表 role=listbox、分组 role=group、项 role=option + aria-selected',
    /h\("div", \{ class: "menu-groups", onPointermove: onPointerMove \}, groupInfo\.value\.groups\.map\(\(group\) => \/\* @__PURE__ \*\/ h\("div", \{ key: group\.key, class: "menu-group" \}, \/\* @__PURE__ \*\/ h\("h6", null, group\.label\), \/\* @__PURE__ \*\/ h\("ul", null, group\.items\.map\(\(item\) => \/\* @__PURE__ \*\/ h\(\s*"li",\s*\{\s*key: item\.key,\s*"data-index": item\.index,/,
    `h("div", { class: "menu-groups", onPointermove: onPointerMove, id: continuoMenuId, role: "listbox", "aria-label": config == null ? void 0 : config.continuoMenuLabel }, groupInfo.value.groups.map((group) => /* @__PURE__ */ h("div", { key: group.key, class: "menu-group", role: "group", "aria-label": group.label }, /* @__PURE__ */ h("h6", { "aria-hidden": "true" }, group.label), /* @__PURE__ */ h("ul", { role: "none" }, group.items.map((item) => /* @__PURE__ */ h(
        "li",
        {
          key: item.key,
          id: \`\${continuoMenuId}-\${item.index}\`,
          role: "option",
          "aria-selected": hoverIndex.value === item.index ? "true" : "false",
          "data-index": item.index,`,
  ],
  [
    '块手柄:名称经 BlockEdit 配置的 continuoHandleLabels 传入',
    /handleIcon: \(_b = config == null \? void 0 : config\.handleDragIcon\) != null \? _b : menuIcon/,
    `handleIcon: (_b = config == null ? void 0 : config.handleDragIcon) != null ? _b : menuIcon,
      continuoLabels: config == null ? void 0 : config.continuoHandleLabels`,
  ],
  [
    '块手柄:声明 continuoLabels 属性',
    /(handleIcon: \{\s*type: String,\s*required: true\s*\})(\s*\},\s*setup\(props\) \{\s*const addButton = ref\(\);)/,
    '$1,\n    continuoLabels: {\n      type: Object,\n      required: false\n    }$2',
  ],
  [
    '块手柄「+」:role=button + aria-label + 键盘 / 读屏激活',
    /ref: addButton,\s*class: "operation-item",/,
    `ref: addButton,
          class: "operation-item",
          role: "button",
          "aria-label": props.continuoLabels?.add,
          title: props.continuoLabels?.add,
          ${KEYBOARD_CLICK('() => props.onAdd()')},`,
  ],
  [
    '块拖动手柄:role=button + aria-label',
    /h\("div", \{ class: "operation-item" \}, \/\* @__PURE__ \*\/ h\(Icon, \{ icon: props\.handleIcon \}\)\)/,
    'h("div", { class: "operation-item", role: "button", "aria-label": props.continuoLabels?.drag, title: props.continuoLabels?.drag }, /* @__PURE__ */ h(Icon, { icon: props.handleIcon }))',
  ],
];

const CREPE_TOOLBAR_REWRITES: readonly Rewrite[] = [
  [
    '选区工具条按钮:aria-pressed + 键盘 / 读屏激活(click 仅 detail === 0)',
    /"aria-keyshortcuts": item\.ariaKeyshortcuts,\s*onPointerdown: onClick\(item\.onRun\)/,
    `"aria-keyshortcuts": item.ariaKeyshortcuts,
              "aria-pressed": ctx && checkActive(item.active) ? "true" : "false",
              onPointerdown: onClick(item.onRun),
              onClick: (e) => {
                if (e.detail === 0) onClick(item.onRun)(e);
              }`,
  ],
  [
    '选区工具条容器:role=toolbar + aria-label',
    /content\.className = "milkdown-toolbar";/,
    `content.className = "milkdown-toolbar";
    content.setAttribute("role", "toolbar");
    if (config == null ? void 0 : config.continuoToolbarLabel) content.setAttribute("aria-label", config.continuoToolbarLabel);`,
  ],
];

const CODE_BLOCK_REWRITES: readonly Rewrite[] = [
  [
    'vue 导入:补 nextTick(语言选择后聚焦要等预览重算)',
    /import \{ h, Fragment, defineComponent, ref, watch,/,
    'import { nextTick as continuoNextTick, h, Fragment, defineComponent, ref, watch,',
  ],
  [
    '语言选择器点外面关闭:监听挂在编辑器所在窗口(popout 子窗),打开时才挂',
    /onMounted\(\(\) => \{\s*window\.addEventListener\("click", clickHandler\);\s*\}\);\s*onUnmounted\(\(\) => \{\s*window\.removeEventListener\("click", clickHandler\);\s*\}\);/,
    `let continuoClickWin = null;
    const continuoUnbindClick = () => {
      continuoClickWin?.removeEventListener("click", clickHandler);
      continuoClickWin = null;
    };
    watch(showPicker, (shown) => {
      continuoUnbindClick();
      if (!shown) return;
      continuoClickWin = triggerRef.value?.ownerDocument?.defaultView ?? window;
      continuoClickWin.addEventListener("click", clickHandler);
    });
    onUnmounted(continuoUnbindClick);`,
  ],
  [
    '语言列表 Enter:按事件所在文档的焦点元素(popout 子窗)',
    /if \(e\.key === "Enter"\) \{\s*const active = document\.activeElement;/,
    'if (e.key === "Enter") {\n              const active = (e.target?.ownerDocument ?? document).activeElement;',
  ],
  [
    '语言选择器:Esc 关闭、焦点回到语言按钮;选中后关闭、焦点进代码块编辑区;组字中 Esc 交给输入法(不清过滤词)',
    /const onSearchKeydown = \(e\) => \{/,
    // 等 Vue 按新语言重算预览、更新代码区的 hidden 之后再聚焦(仅预览时代码区隐藏,聚焦无效会掉到 body);
    // 代码区仍隐藏(新语言也有预览)则退回语言按钮,同 Esc
    `const continuoFocusCode = () => {
      const trigger = triggerRef.value;
      continuoNextTick(() => {
        const host = trigger?.closest(".milkdown-code-block")?.querySelector(".codemirror-host");
        const content = host?.querySelector(".cm-content");
        if (content && !host.classList.contains("hidden")) content.focus();
        else trigger?.focus();
      });
    };
    const continuoPickerKeydown = (e) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      showPicker.value = false;
      triggerRef.value?.focus();
    };
    const onSearchKeydown = (e) => {
      if (e.isComposing || e.keyCode === 229) return;`,
  ],
  [
    '语言选择器:Esc 在搜索框与语言项上都生效',
    /h\("div", \{ class: "list-wrapper" \}/,
    'h("div", { class: "list-wrapper", onKeydown: continuoPickerKeydown }',
  ],
  [
    '语言列表 Enter:选中后关闭,焦点进代码块编辑区',
    /if \(active instanceof HTMLElement && active\.dataset\.language\)\s*setLanguage\(active\.dataset\.language\);/,
    `if (active instanceof HTMLElement && active.dataset.language) {
                e.preventDefault();
                setLanguage(active.dataset.language);
                showPicker.value = false;
                continuoFocusCode();
              }`,
  ],
  [
    '语言项点击:关闭后焦点进代码块编辑区(不掉到 body)',
    /setLanguage\(languageInfo\.name\);\s*showPicker\.value = false;/,
    'setLanguage(languageInfo.name);\n              showPicker.value = false;\n              continuoFocusCode();',
  ],
  [
    '语言按钮:aria-haspopup=listbox + aria-expanded',
    /"data-expanded": String\(showPicker\.value\)/,
    '"data-expanded": String(showPicker.value),\n          "aria-haspopup": "listbox",\n          "aria-expanded": String(showPicker.value)',
  ],
  [
    '语言项:role=option(listbox 的子项)',
    /role: "listitem",/,
    'role: "option",',
  ],
  [
    '无结果项:role=option + aria-disabled',
    /h\("li", \{ class: "language-list-item no-result" \}/,
    'h("li", { class: "language-list-item no-result", role: "option", "aria-disabled": "true" }',
  ],
];

const LINK_TOOLTIP_OUTSIDE_REWRITES: readonly Rewrite[] = [
  [
    '链接气泡点外面关闭:监听挂在编辑器所在文档(popout 子窗)',
    /__privateAdd\$1\(this, _startOutsideClickListener, \(\) => \{\s*document\.addEventListener\("pointerdown", __privateGet\$1\(this, _onOutsidePointerDown\), true\);\s*\}\);\s*__privateAdd\$1\(this, _stopOutsideClickListener, \(\) => \{\s*document\.removeEventListener\(\s*"pointerdown",\s*__privateGet\$1\(this, _onOutsidePointerDown\),\s*true\s*\);\s*\}\);/,
    `__privateAdd$1(this, _startOutsideClickListener, () => {
      __privateGet$1(this, _stopOutsideClickListener).call(this);
      let doc = document;
      try {
        doc = this.ctx.get(editorViewCtx).dom.ownerDocument ?? document;
      } catch {}
      this.continuoOutsideDoc = doc;
      doc.addEventListener("pointerdown", __privateGet$1(this, _onOutsidePointerDown), true);
    });
    __privateAdd$1(this, _stopOutsideClickListener, () => {
      (this.continuoOutsideDoc ?? document).removeEventListener("pointerdown", __privateGet$1(this, _onOutsidePointerDown), true);
      this.continuoOutsideDoc = null;
    });`,
  ],
];

const TABLE_BLOCK_REWRITES: readonly Rewrite[] = [
  [
    '点击另一格:光标放在点击处(不选中整格)',
    /const \{ from, to \} = node;\s*const selection = NodeSelection\.create\(state\.doc, from \+ 1\);/,
    'const { from, to } = node;\n  const selection = TextSelection.create(state.doc, Math.min(Math.max(pos.pos, from + 2), from + node.node.nodeSize - 2));',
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
    '行 / 列拖放:dragover / dragend / drop 挂在句柄所在窗口(popout 子窗),拖动开始时挂',
    /onMounted\(\(\) => \{\s*window\.addEventListener\("dragover", onDragOver\);\s*window\.addEventListener\("dragend", onDragEnd\);\s*window\.addEventListener\("drop", onDrop\);\s*\}\);\s*onUnmounted\(\(\) => \{\s*window\.removeEventListener\("dragover", onDragOver\);\s*window\.removeEventListener\("dragend", onDragEnd\);\s*window\.removeEventListener\("drop", onDrop\);\s*\}\);\s*return \{\s*dragRow,\s*dragCol\s*\};/,
    `let continuoDragWin = null;
  const continuoUnbindDrag = () => {
    if (!continuoDragWin) return;
    continuoDragWin.removeEventListener("dragover", onDragOver);
    continuoDragWin.removeEventListener("dragend", onDragEnd);
    continuoDragWin.removeEventListener("drop", onDrop);
    continuoDragWin = null;
  };
  const continuoBindDrag = (e) => {
    const win = e.target?.ownerDocument?.defaultView ?? window;
    if (win === continuoDragWin) return;
    continuoUnbindDrag();
    continuoDragWin = win;
    win.addEventListener("dragover", onDragOver);
    win.addEventListener("dragend", onDragEnd);
    win.addEventListener("drop", onDrop);
  };
  onUnmounted(continuoUnbindDrag);
  return {
    dragRow: (e) => {
      continuoBindDrag(e);
      dragRow(e);
    },
    dragCol: (e) => {
      continuoBindDrag(e);
      dragCol(e);
    }
  };`,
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

export function patchHrInputRule(code: string): string {
  return applyRewrites(code, '@milkdown/preset-commonmark insertHrInputRule', HR_INPUT_RULE_REWRITES);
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

export function patchCrepeToolbar(code: string): string {
  return applyRewrites(code, '@milkdown/crepe toolbar', CREPE_TOOLBAR_REWRITES);
}

export function patchCodeBlockPicker(code: string): string {
  return applyRewrites(code, '@milkdown/components code-block', CODE_BLOCK_REWRITES);
}

export function patchLinkTooltipOutside(code: string): string {
  return applyRewrites(code, '@milkdown/components link-tooltip', LINK_TOOLTIP_OUTSIDE_REWRITES);
}

export function patchTableBlock(code: string): string {
  return applyRewrites(code, '@milkdown/components table-block', TABLE_BLOCK_REWRITES);
}

export function patchListItemBlock(code: string): string {
  return applyRewrites(code, '@milkdown/components list-item-block', LIST_ITEM_REWRITES);
}


const PRESET_COMMONMARK_BUNDLE =/[\\/]@milkdown[\\/]preset-commonmark[\\/]lib[\\/]index\.js$/;
const LINK_TOOLTIP_BUNDLE = /[\\/]@milkdown[\\/]components[\\/]lib[\\/]link-tooltip[\\/]index\.js$/;
const TABLE_BLOCK_BUNDLE = /[\\/]@milkdown[\\/]components[\\/]lib[\\/]table-block[\\/]index\.js$/;
const LIST_ITEM_BUNDLE = /[\\/]@milkdown[\\/]components[\\/]lib[\\/]list-item-block[\\/]index\.js$/;
const CODE_BLOCK_BUNDLE = /[\\/]@milkdown[\\/]components[\\/]lib[\\/]code-block[\\/]index\.js$/;
// `@milkdown/crepe` 主入口(内联了 block-edit)与子路径入口 `feature/block-edit` 各有一份斜杠菜单。
const CREPE_SLASH_BUNDLE = /[\\/]@milkdown[\\/]crepe[\\/]lib[\\/]esm[\\/](?:feature[\\/]block-edit[\\/])?index\.js$/;
// 选区工具条同理:主入口与子路径入口 `feature/toolbar`。
const CREPE_TOOLBAR_BUNDLE = /[\\/]@milkdown[\\/]crepe[\\/]lib[\\/]esm[\\/](?:feature[\\/]toolbar[\\/])?index\.js$/;
// 默认产物与 `development` 条件下的 dev 产物(vite dev 解析到它)各一份。
const MICROMARK_DOCUMENT = /[\\/]micromark[\\/](?:dev[\\/])?lib[\\/]initialize[\\/]document\.js$/;
const PATCHED_BUNDLE = new RegExp(
  `${PRESET_COMMONMARK_BUNDLE.source}|${LINK_TOOLTIP_BUNDLE.source}|${CREPE_SLASH_BUNDLE.source}|${CREPE_TOOLBAR_BUNDLE.source}|${TABLE_BLOCK_BUNDLE.source}|${LIST_ITEM_BUNDLE.source}|${CODE_BLOCK_BUNDLE.source}|${MICROMARK_DOCUMENT.source}`,
);

function patchBundle(code: string, id: string): string | null {
  if (PRESET_COMMONMARK_BUNDLE.test(id)) return patchHrInputRule(patchSyncListOrder(patchSanitizeLinkHref(code)));
  if (MICROMARK_DOCUMENT.test(id)) return patchMicromarkDocument(code);
  if (LINK_TOOLTIP_BUNDLE.test(id)) return patchLinkTooltipOutside(patchLinkTooltipConfirm(code));
  // 主入口同时含选区工具条与斜杠菜单:先打工具条补丁
  if (CREPE_TOOLBAR_BUNDLE.test(id)) code = patchCrepeToolbar(code);
  if (CREPE_SLASH_BUNDLE.test(id)) return patchCrepeSlashMenuKeydown(code);
  if (CREPE_TOOLBAR_BUNDLE.test(id)) return code;
  if (TABLE_BLOCK_BUNDLE.test(id)) return patchTableBlock(code);
  if (LIST_ITEM_BUNDLE.test(id)) return patchListItemBlock(code);
  if (CODE_BLOCK_BUNDLE.test(id)) return patchCodeBlockPicker(code);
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
