import { defineConfig, type Plugin } from 'vitest/config';
import { resolve } from 'node:path';
import { milkdownLinkHrefPlugin } from './scripts/vite-milkdown-link-href';
import { codemirrorCloseBracketsPlugin } from './scripts/vite-codemirror-close-brackets';
import { codemirrorSearchPlugin } from './scripts/vite-codemirror-search';
import { codemirrorCommandsPlugin } from './scripts/vite-codemirror-commands';
import { findClusterBreakPlugin } from './scripts/vite-find-cluster-break';
import { codemirrorViewPlugin } from './scripts/vite-codemirror-view';
// @ts-expect-error mjs 共享配置,无 .d.ts
import { CONTRACT_INCLUDE, INTEGRATION_INCLUDE } from './scripts/test-categories.mjs';

// 历史:下列规范经 electron/main 服务间接 import electron,曾因 Actions 上缺 Electron 二进制
//(require('electron') 抛 "Electron failed to install correctly")在全部 CI 平台排除。
// 现状:根 postinstall 先跑 `install-electron`(CI 的 `pnpm install --frozen-lockfile` 会执行根
// lifecycle 脚本,仓库未设 ignore-scripts),且 Electron 45 的 index.js 缺二进制时还会自行下载,
// 故 ubuntu 已恢复运行。Windows 仍排除:这些规范从未在 Windows CI 跑过,其中不少依赖 POSIX
// shell / 路径语义,需先在 Windows runner 上逐个验证再放开。
const CI_WINDOWS_UNVERIFIED = Boolean(process.env.CI) && process.platform === 'win32';

const CI_ELECTRON_UNIT_EXCLUDE = CI_WINDOWS_UNVERIFIED
  ? [
      'src/__tests__/dock-layout-per-window-seq/safe-handle-ctx.spec.ts',
      'src/__tests__/fs-ipc-bridge/fs-ipc-bridge.spec.ts',
      'src/__tests__/ipc-safe-handle/safe-handle.spec.ts',
      'src/__tests__/migration-step2-buffer-merge/exited-session-replay.spec.ts',
      'src/__tests__/migration-step2-buffer-merge/replay-completeness.spec.ts',
      'src/__tests__/shell-service/shell-service.spec.ts',
      'src/__tests__/terminal-service/helpers.spec.ts',
      'src/__tests__/terminal-workspace-isolation/workspaceRoot-roundtrip.spec.ts',
      'src/__tests__/window-workspace-roots-map/cwd-fallback-error.spec.ts',
      'src/__tests__/i18n-set-locale-commit-gen/commit-gen.spec.ts',
      'src/__tests__/plugins-ipc-input-limits/plugins-ipc-input-limits.spec.ts',
      'src/__tests__/shell-exec-input-limits/exec-input-limits.spec.ts',
      'src/__tests__/terminal-create-cancel-orphan/create-cancel-orphan.spec.ts',
      // topic-49/50 打磨与安全审计新增:经 electron/main 服务间接 import electron
      'src/__tests__/49-polish-bugfixes/external-url-scheme-whitelist.spec.ts',
      'src/__tests__/49-polish-bugfixes/read-git-blob-bounds.spec.ts',
      'src/__tests__/49-polish-bugfixes/security-file-url-trust.spec.ts',
      'src/__tests__/49-polish-bugfixes/shell-exec-cjk-bytes.spec.ts',
      'src/__tests__/49-polish-bugfixes/shell-exec-timeout-clamp.spec.ts',
      'src/__tests__/49-polish-bugfixes/shell-stream-abort.spec.ts',
      'src/__tests__/49-polish-bugfixes/shell-stream-frame-trust.spec.ts',
      'src/__tests__/49-polish-bugfixes/shell-stream-reload-kills-children.spec.ts',
      'src/__tests__/49-polish-bugfixes/stdio-stale-window-binding.spec.ts',
      'src/__tests__/49-polish-bugfixes/stop-hook-window-close.spec.ts',
      'src/__tests__/49-polish-bugfixes/terminal-create-reserve-before-spawn.spec.ts',
    ]
  : [];

const CI_ELECTRON_CONTRACT_EXCLUDE = CI_WINDOWS_UNVERIFIED
  ? [
      'src/__tests__/agent-terminal-mcp-stdio-framing/framing.spec.ts',
      'src/__tests__/sdk-contract/integration/plugin-fs.service.spec.ts',
      'src/__tests__/sdk-contract/integration/shell.service.spec.ts',
      // 间接 import electron(plugin-shell-stream.service),与上两条同源
      'src/__tests__/sdk-contract/integration/plugin-shell-stream.service.spec.ts',
    ]
  : [];

const CI_ELECTRON_INTEGRATION_EXCLUDE = CI_WINDOWS_UNVERIFIED
  ? [
      'src/__tests__/terminal-ipc/read-history-ownership.spec.ts',
      'src/__tests__/terminal-ipc/terminal-ipc.spec.ts',
      'src/__tests__/terminal-window-isolation/terminal-window-isolation.spec.ts',
    ]
  : [];

const CI_WINDOWS_UNIT_EXCLUDE =
  process.env.CI && process.platform === 'win32'
    ? [
        'src/__tests__/ct-b3-socket-safety/socket-safety.spec.ts',
        'src/__tests__/i18n-strings-r2/hardcode-regression.spec.ts',
        'src/__tests__/migration-step2-buffer-merge/no-dangling-import.spec.ts',
        // POSIX-only 测试设定在 Windows 不成立:
        // - atomic:chmod 0o500 只读目录在 Windows 不阻止建 .tmp → 写成功不抛
        // - canonicalize:正斜杠分隔符 / symlink 需管理员 / 临时目录短名(RUNNER~1)
        // 产品代码于 macOS/Linux(应用运行平台)正确,ubuntu job 仍覆盖。
        'src/__tests__/49-polish-bugfixes/plugin-fs-writefile-atomic.spec.ts',
        'src/__tests__/49-polish-bugfixes/scope-grant-canonicalizes-path.spec.ts',
      ]
    : [];

// 三档语义见 scripts/test-categories.mjs:
//   contract:稳定外部契约层
//   integration:跨进程 / 多窗口 / IPC 纵向链路
//   unit:其余全部
//
// src/integration/ 是占位,future 纵向链路用例搬入。

// 需要 renderer 构建期补丁的 Milkdown 规范(真实 Crepe 跑打过补丁的 @milkdown 产物)。补丁只在 vite transform
// 里生效,@milkdown 须 inline,且要整组 inline —— 只 inline preset-commonmark 会与 Node 原生加载的
// kit / crepe 各持一份实例。inline 后首次加载 Crepe 明显变慢,故单独成 project,不拖慢其它用到 Crepe 的规范。
const MILKDOWN_PATCHED_INCLUDE = [
  'src/__tests__/editor-markdown-link-href/**/*.spec.ts',
  'src/__tests__/editor-markdown-ime-composition/**/*.spec.ts',
  // Crepe 浮层在 popout 子窗里的监听、斜杠菜单高亮重置 / 分隔线落点由补丁修
  'src/__tests__/milkdown-crepe-overlays/**/*.spec.ts',
  // 危险 scheme 链接的 DOM href 由补丁清空:点击仍交出原地址(须跑打过补丁的产物才有空 href)
  'src/__tests__/editor-external-link-feedback/blocked-scheme-milkdown.spec.tsx',
  'src/__tests__/milkdown-table-editing/table-block-patches.spec.tsx',
  // 链接气泡图标按钮的名称由补丁补上
  'src/__tests__/editor-milkdown-chrome-i18n/link-tooltip-button-names.spec.tsx',
  // 序列化补丁(新开标记的嵌套顺序)影响写出结果:普通编辑模糊测试同跑打过补丁的产物(同应用)
  'src/__tests__/editor-milkdown-structure-writeback/link-inner-marks.spec.tsx',
  'src/__tests__/editor-milkdown-structure-writeback/inline-edit-fuzz.spec.tsx',
  // 输入 `---` 转分隔线后的光标落点由补丁修
  'src/__tests__/editor-milkdown-structure-writeback/hr-input-rule.spec.tsx',
  // 列表序号同步 / 列表项选区还原 / micromark 补丁影响结构编辑与解析(源码模式安全判定同用 micromark):同跑打过补丁的产物
  'src/__tests__/milkdown-list-integrity/**/*.spec.tsx',
  'src/__tests__/editor-milkdown-structure-writeback/structure-edit-fuzz.spec.tsx',
  'src/__tests__/editor-milkdown-roundtrip-safety/milkdown-roundtrip-safety.spec.ts',
];

// 需要 @codemirror/autocomplete 构建期补丁(closeBrackets 多光标记录 / 退格只成对删自动补上的)与 @codemirror/search 补丁的规范。同理整组 inline:
// basicSetup(codemirror 包)与各 @codemirror/* 都 import autocomplete,只 inline 它会与 Node 原生加载的那份各持一份实例。
const CODEMIRROR_PATCHED_INCLUDE = [
  'src/__tests__/editor-close-brackets-multicursor/**/*.spec.ts',
  'src/__tests__/editor-auto-closing/**/*.spec.ts',
  // @codemirror/search 补丁(跨行正则在游标起点的空匹配不再被跳过)
  'src/__tests__/editor-find-widget/multiline-empty-at-start.spec.ts',
  // @codemirror/search 补丁(正则全字匹配的词边界同非正则)
  'src/__tests__/editor-find-widget/regex-whole-word.spec.ts',
  // @codemirror/search 补丁(跨行游标的判定同 VSCode isMultilineRegexSource):分块计数对照整篇游标,须与产物同一游标
  'src/__tests__/editor-find-widget/find-match-scan.spec.ts',
  'src/__tests__/editor-find-widget/regex-multiline.spec.tsx',
  // @codemirror/commands 补丁(回车的缩进 / 空白只认空格与 tab)
  'src/__tests__/editor-indentation/enter-whitespace.spec.ts',
  // @codemirror/commands 补丁(左括号后隔着空白、光标后紧跟右括号也拆成三行)
  'src/__tests__/editor-language-config/bracket-enter-space-before-cursor.spec.ts',
  'src/__tests__/editor-language-config/bracket-enter-space-after-cursor.spec.ts',
  'src/__tests__/editor-language-config/bracket-enter-in-string-comment-not-exploded.spec.ts',
  'src/__tests__/editor-language-config/bracket-enter-in-quoted-attribute-not-exploded.spec.ts',
  'src/__tests__/editor-language-config/bracket-enter-in-yaml-cdata-inline-code-not-exploded.spec.ts',
  'src/__tests__/editor-language-config/bracket-enter-ini-quote-pairing.spec.ts',
  'src/__tests__/editor-language-config/bracket-enter-ini-section-header-quote.spec.ts',
  'src/__tests__/editor-language-config/bracket-enter-adjacent-in-string-not-exploded.spec.ts',
  'src/__tests__/editor-indentation/enter-in-string-keeps-space-before-bracket.spec.ts',
  // @codemirror/commands 补丁(Home 的首个非空白只认空格 / tab、整行空白到第 1 列、不限 100 列)
  'src/__tests__/editor-word-navigation/home-first-non-whitespace.spec.ts',
  'src/__tests__/editor-indentation/backspace-indentation-tab-stop.spec.ts',
  // @codemirror/commands 补丁(回车时「光标前只有空白」按行内偏移判断,与行在文档里的位置无关)
  'src/__tests__/editor-indentation/enter-in-indentation-independent-of-line-position.spec.ts',
  'src/__tests__/editor-indentation/enter-at-document-start-keeps-indentation.spec.ts',
  'src/__tests__/editor-indentation/enter-in-leading-whitespace-keeps-cursor-column.spec.ts',
  'src/__tests__/editor-indentation/enter-in-deep-indentation-clears-whitespace-before-cursor.spec.ts',
  'src/__tests__/editor-indentation/enter-in-leading-whitespace-keeps-visible-column.spec.ts',
  'src/__tests__/editor-close-brackets-multicursor/overtype-multicursor-all-or-nothing.spec.ts',
  'src/__tests__/editor-text-commands/delete-right-grapheme-cluster.spec.ts',
  'src/__tests__/editor-text-commands/delete-right-indic-conjunct.spec.ts',
  'src/__tests__/editor-text-commands/cursor-right-grapheme-cluster.spec.ts',
  'src/__tests__/editor-text-commands/cursor-myanmar-spacing-mark-exception.spec.ts',
  'src/__tests__/editor-text-commands/delete-right-cluster-control-break.spec.ts',
  'src/__tests__/editor-text-commands/delete-right-cluster-format-control-break.spec.ts',
  'src/__tests__/editor-text-commands/cursor-tag-character-spacing-mark.spec.ts',
  'src/__tests__/editor-text-commands/control-then-extend-break.spec.ts',
  'src/__tests__/editor-text-commands/cursor-prepend-across-bidi-level.spec.ts',
  'src/__tests__/editor-text-commands/cursor-prepend-cluster-three-bidi-spans.spec.ts',
  'src/__tests__/editor-text-commands/delete-right-brahmic-linker.spec.ts',
  'src/__tests__/editor-text-commands/backspace-emoji-component.spec.ts',
  // @codemirror/autocomplete 补丁(completeFromList 单词含 $ 与非 ASCII 字母)
  'src/__tests__/editor-completion-keys/explicit-completion-word-with-non-ascii-or-dollar.spec.ts',
  'src/__tests__/editor-completion-keys/explicit-completion-dollar-not-word-char-in-python-go.spec.ts',
  'src/__tests__/editor-completion-keys/explicit-completion-word-with-combining-mark-or-symbol.spec.ts',
];

// 根配置的 resolve / test 选项由各 project 经 `extends: true` 继承(vitest 4 移除了 workspace 文件,改用 test.projects)。
export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@shared': resolve(__dirname, 'electron/shared'),
    },
  },
  test: {
    // 默认 node;需要 DOM / localStorage 的 spec 在文件首行用 `// @vitest-environment jsdom` 声明
    //(vitest 4 移除了 environmentMatchGlobs)。
    environment: 'node',
    setupFiles: ['src/__tests__/design-system/setup.ts'],
    // vitest 3 默认伪造全部计时 API(含 requestAnimationFrame / performance)。现有用例按 vitest 2
    // 的默认集合编写(rAF / performance.now 由用例自行 stub),显式沿用该集合以保持语义不变。
    fakeTimers: {
      toFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'Date'],
    },
    globals: false,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.{spec,test}.{ts,tsx}'],
          exclude: [
            ...INTEGRATION_INCLUDE,
            ...CONTRACT_INCLUDE,
            ...MILKDOWN_PATCHED_INCLUDE,
            ...CODEMIRROR_PATCHED_INCLUDE,
            ...CI_ELECTRON_UNIT_EXCLUDE,
            ...CI_WINDOWS_UNIT_EXCLUDE,
          ],
        },
      },
      {
        extends: true,
        // 补丁插件按应用构建的 vite 5 类型编写(只用 name / enforce / transform),vitest 4 自带 vite 7:仅类型不同,运行时通用
        plugins: [milkdownLinkHrefPlugin()] as unknown as Plugin[],
        test: {
          name: 'milkdown-patched',
          include: MILKDOWN_PATCHED_INCLUDE,
          // micromark 补丁:连同把它引进来的 remark-parse → mdast-util-from-markdown 一起 inline(Node 原生加载的模块不经 transform)
          server: { deps: { inline: [/[\\/]@milkdown[\\/]/, /[\\/](?:remark-parse|mdast-util-from-markdown|micromark)[\\/]/] } },
        },
      },
      {
        extends: true,
        plugins: [codemirrorCloseBracketsPlugin(), codemirrorSearchPlugin(), codemirrorCommandsPlugin(), findClusterBreakPlugin(), codemirrorViewPlugin()] as unknown as Plugin[],
        test: {
          name: 'codemirror-patched',
          include: CODEMIRROR_PATCHED_INCLUDE,
          server: { deps: { inline: [/[\\/](?:@codemirror[\\/][^\\/]+|codemirror|@replit[\\/]codemirror-[^\\/]+|@marijn[\\/]find-cluster-break)[\\/]/] } },
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: INTEGRATION_INCLUDE,
          exclude: CI_ELECTRON_INTEGRATION_EXCLUDE,
        },
      },
      {
        extends: true,
        test: {
          name: 'contract',
          include: CONTRACT_INCLUDE,
          exclude: CI_ELECTRON_CONTRACT_EXCLUDE,
        },
      },
      {
        extends: true,
        test: {
          name: 'electron',
          include: ['electron/**/*.{spec,test}.{ts,tsx}', 'electron/**/*.bench.ts'],
        },
      },
    ],
  },
});
