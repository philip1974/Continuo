# 在文件中查找 / Quick Open 遵从忽略文件(VSCode `search.useIgnoreFiles`)

VSCode 的在文件中查找与 Quick Open(⌘P)默认遵从 `.gitignore` / `.ignore`(`search.useIgnoreFiles` 默认 true;ripgrep 传
`--no-require-git`,非 git 仓库同样读;`search.useParentIgnoreFiles` 默认 false,不读工作区之上的)。搜索视图排除框里的
「使用排除设置与忽略文件」开关(默认开)关掉时,本次搜索既不用排除设置也不用忽略文件。旧实现只有固定的工作区排除表
(`WORKSPACE_SCAN_EXCLUDE`),`.gitignore` 里的产物 / 日志 / 本地配置照样出现在结果与 ⌘P 里。

默认排除表(`SEARCH_DEFAULT_EXCLUDE`,在文件中查找与 ⌘P 共用)= VSCode `files.exclude` + `search.exclude` 默认:`.git` / `.svn` /
`.hg` / `CVS` / `.DS_Store` / `Thumbs.db` + `node_modules` / `bower_components`(第八十四轮审计 B 前还硬排除任意层级的 `dist` /
`out` / `build` / `.next` / `.nuxt` / `.cache` / `.vite`,被跟踪的 `build/` 源码搜不到、⌘P 也打不开)。构建产物靠 `.gitignore` 排除。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/main/ipc/fs/list-dir.ts` | `scanDir({ useIgnoreFiles })`:递归时逐层读 `.gitignore` / `.ignore`(`ignore` 包,gitignore 语法),被忽略的不列出、目录不下钻 |
| `electron/main/search/text-search.ts` | 查询的 `disregardIgnoreFiles` / `disregardExcludeSettings` → 扫描选项 |
| `src/plugins/quick-open/walk-files.ts` · `QuickOpenModal.tsx` | 按设置传 `useIgnoreFiles`,设置变化重扫 |
| `src/panels/Search/search-store.ts` · `SearchPanel.tsx` | 「使用排除设置与忽略文件」开关(持久化随搜索输入)、按设置与开关组装查询 |
| `src/plugins/settings/core-setting-specs.ts` | `search.useIgnoreFiles`(默认开,三语,资源管理器设置页「搜索」组) |

## 行为(`search-ignore-files.spec.ts`)

- 规则语法:通配(`*.log`)、目录(`tmp/`,只匹配目录)、锚定(`/root-only.txt` 只在该忽略文件所在目录)、`**`、否定(`!keep.log`)
- 嵌套:子目录的 `.gitignore` 作用于其下,并可用 `!` 取消上层的忽略;同一目录 `.ignore` 优先于 `.gitignore`
- 被忽略的目录不下钻(其下的 `!` 不能重新包含,git 同);不要求是 git 仓库;不读工作区根之上的忽略文件
- 未被忽略的 `build/` 等目录照常搜;`.gitignore` 里写了的(如 `dist/`)由忽略文件排除
- 包含框命中的路径不受忽略文件约束(VSCode 把包含 glob 作 ripgrep `-g` 传入,`-g` 盖过忽略规则):包含 `dist` / `*.local` 能搜到
  被忽略的 `dist/`、`config.local`;搜索路径(`./dist/sub`)的上级目录同样放行(VSCode `spreadGlobComponents`);没命中的被忽略目录仍不下钻(`*.js` 不进 `dist/`、
  不以 `./` 开头的 `dist/sub` 同 VSCode 也不进);排除 glob 与默认排除表照旧
- 关闭(`useIgnoreFiles: false` / 设置关 / 视图开关关)→ 忽略文件里的文件照常出现;视图开关关时 `bower_components` 也照常搜,
  `.git` / `node_modules` 等版本控制与依赖目录仍排除(`LIST_DIR_DEFAULT_EXCLUDE`)
- 已打开编辑器的内容照常在内存里搜(VSCode `getLocalResults` 同,不看忽略文件)
- 忽略文件过大(> 1 MiB)/ 读不了 → 视作没有规则

## 性能

扫描每个目录多两次 open 尝试(`.gitignore` / `.ignore`,多为 ENOENT)。实测见提交说明。
