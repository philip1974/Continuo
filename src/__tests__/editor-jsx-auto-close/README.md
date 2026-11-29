# editor-jsx-auto-close(JSX / TSX 输入 `>` 补结束标签)

对齐 VSCode `javascript.autoClosingTags` / `typescript.autoClosingTags`(默认开;`extensions/typescript-language-features/src/languageFeatures/tagClosing.ts`
调 TypeScript `getJsxClosingTagAtPosition`,判定 `isUnclosedTag` / `isUnclosedFragment`)。实现:
`src/panels/Editor/codemirror-jsx-auto-close.ts`(`.js` / `.jsx` / `.tsx`,先于上游 `@codemirror/lang-javascript` 的 `autoCloseTags`)。

## 行为(`jsx-auto-close.spec.ts`)

- 输入开始标签的 `>`:新开的元素没有自己的结束标签就在光标后补 `</name>`,光标留在两者之间
- 在父元素结束标签前写子元素(`<main>|</main>` 里输入 `<p>`,含回车换行后再写)→ 补 `</p>`(第七十七轮审计:上游见光标后是 `</` 一律不补)
- 结束标签同名才算自己的:`<p>|</p>`、`<p>|foo</p>` 不再补(上游后者会补出第二个 `</p>`);同名嵌套 `<div><div>|</div>` 外层也未闭合 → 补
- 片段 `<>` 同理:没有自己的 `</>` 才补;自闭合 `<br/>`、属性值 / `{…}` 里的 `>`、比较运算的 `>` 不补
- `.ts` 不开 JSX,不补;多光标各自判定;补的结束标签可一次撤销

## 与 VSCode 的差异

- 按 CodeMirror 语法树判定(结束标签归属按名字配对),不调 TypeScript 语言服务;输入 `/` 补全 `</name>` 沿用上游
