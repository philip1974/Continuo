# editor-close-brackets-multicursor(多光标输入右引号 / 右括号跳过自动补上的那个)

对齐 VSCode `editor.autoClosingOvertype`(默认 `auto`:只跳过自己自动补上的右括号 / 引号;
`src/vs/editor/common/cursor/cursorTypeEditOperations.ts` 的 `AutoClosingOvertypeOperation` / `isAutoClosingOvertype`
对**每个光标**分别判定其后的字符是否在自动补上的范围 `autoClosedCharacters` 里)。

## 现象(第九十八轮审计 B 组)

`const a = |\nconst b = |\n` 两行行尾各一个光标,输入 `"x";` → 得到 `const a = "x";"`(两行同),应为 `const a = "x";`。

## 根因(`@codemirror/autocomplete` 6.20.1;最新 6.20.4 与 main 分支同)

closeBrackets 把自动补上的右括号 / 引号记在 `bracketState`(`src/closebrackets.ts`)里,每当选区变化只保留**主光标所在行**
的记录。多光标时其它光标那一行的记录随第一次输入就被丢掉;输入右引号时那些光标「跳过」判定失败,整次输入退回普通插入,
各光标都再插一个引号。

## 修复

构建期修补产物(`scripts/vite-codemirror-close-brackets.ts`,沿用 `vite-milkdown-link-href.ts` 的 transform + 锚点守护;renderer
构建、dev 预打包与 vitest 的 `codemirror-patched` project 都经过):选区变化时保留**所有光标所在行**的记录。锚点对不上直接报错。

## 行为(`close-brackets-multicursor.spec.ts`,真实 `codeEditorBasicSetup`)

- 两行行尾各一光标输入 `"x";` → 两行都是 `"x";`,光标在 `;` 之后
- 同样输入 `(x);` → 两行都是 `(x);`
- 单光标照旧:输入 `"x";` → `"x";`
- 不在自动补上的引号前(用户自己写的 `"`)输入 `"` 不跳过(上游语义不变)
- 补丁接线:renderer 插件、dev 预打包 esbuild 插件、vitest project 与 CI 单测入口都包含它;锚点对不上报错

## 与 VSCode 的差异

- 记录按「光标所在行」保留(上游粒度),光标移到别的行后该行记录丢弃 —— 与上游单光标行为一致;VSCode 光标离开自动补上的范围即失效,效果相近

- 多光标越过自动补上的右括号 / 引号「全部或全不」(VSCode isAutoClosingOvertype 逐个选区要求):右括号不再只看主光标(次光标越过文件里原有的 `)`、少输入一个字符),引号不再一处越过、一处又补一对;不是全部能越过就都按普通输入 / 闭合判断(构建期补丁 overtypeCloseAllCursors / overtypeSameAllCursors)。(边界审计第 335 轮,`overtype-multicursor-all-or-nothing.spec.ts`)
