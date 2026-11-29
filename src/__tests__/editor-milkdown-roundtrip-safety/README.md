# editor-milkdown-roundtrip-safety

Markdown files that contain syntax Milkdown cannot preserve byte-for-byte must not be rewritten behind the user's back: they stay on the CodeMirror Source path for editing unless the user explicitly opts into Edit mode for that file. Reading them rendered (Preview) is always allowed, because Preview never writes.

## Contracts

- `isMilkdownUnsafe` detects YAML frontmatter, wiki-links, reference-style link definitions and irregular tables (below), including BOM, CRLF, and EOF-terminated frontmatter variants.
- Math (`$…$`, `$$…$$`) is **not** unsafe: the Latex feature parses formulas into math nodes and writes unchanged formulas back byte-for-byte (see `src/__tests__/markdown-math/`). A doc with math is locked to Source only when it also contains another unsafe construct.
- Reference-style link definitions (`[label]: destination`, also inside quotes / list items; GFM footnotes `[^1]:` excluded) are unsafe: Milkdown inlines `[text][label]` and deletes the definition (its schema has no definition / linkReference nodes). Only line-start shapes outside top-level fences are matched; a paragraph line that merely looks like a definition is flagged too (errs toward unsafe).
- Irregular GFM tables — a body row with more or fewer cells than the header (commonly a `|` inside inline code, which GFM still splits on) — are unsafe: Milkdown's table normalization pads every row to the widest one when the table is touched, so saving an edit shifts unedited rows' cells into other columns (round 75 audit A1). Detection agrees with GFM parsing in both directions (round 76 audit A1): a linear text pre-check (header + delimiter row with the same cell count, every following non-blank line counted as a row, `>` markers stripped, header also tried without a list marker) finds candidates — a superset — and only then a real remark-gfm parse confirms them, counting cells of the parsed tables (also in quotes / list items). So a regular table directly followed by a heading, the next list item, a quote, a thematic break or an HTML block (`<br>`, `<!-- -->`) is not locked (a GFM table ends at a blank line or another block, spec 201/202), nor is an irregular table shown inside fenced code — also in docs that contain HTML lines. A paragraph line right after a table is still a one-cell row. Escaped `\|` does not split. The parse only covers the text up to the last candidate (later lines cannot change earlier block structure) and is memoized per prefix, so typing after a table does not re-parse a long doc. Fixing the table in Source (e.g. escaping the pipe) unlocks Edit again.
- `[[` inside top-level fenced code blocks is not a wiki-link (TOML `[[bin]]`, bash `if [[ … ]]`): such docs are not locked to Source, and typing such code in Edit does not swap the editor out. Errors may only lean toward *unsafe* (hiding a real wiki-link → judged safe → round-trip corruption), and guessing CommonMark block structure line-by-line has counterexamples everywhere, so only provable shapes are stripped: an opening fence at column 0 (always a top-level opener: it interrupts paragraphs, and list / quote continuation does not apply to it), closed by a column-0 fence of the same char and ≥ length. Any indented fence-like line, any line starting with `<` (HTML blocks may span blank lines) or `$$` disables stripping for the whole doc; unclosed fences and inline code are never stripped (inline code may span lines). A leading BOM is dropped first (CommonMark does), so a fence on the first line is still recognized. Single pass, linear (checked on every keystroke).
- Unsafe Markdown rendered through `EditorPanel` uses CodeEditor and shows the preservation banner when the requested mode is Edit.
- Preview mode renders unsafe Markdown through read-only Milkdown (no banner, no forced Source). Frontmatter is shown as a `yaml` code block instead of being mis-parsed as a rule + heading; the stored content is untouched.
- Choosing Edit on unsafe Markdown asks for confirmation; "switch anyway" opts that tab (only that tab) into Milkdown Edit. Other unsafe tabs stay on Source. The opt-in follows the tab through edits, external reloads and save-as, and ends when the tab is closed.
- `getEffectiveMode` is the single source of truth for the engine actually rendered (EditorPanel body, mode control, EditorHeader actions, SDK `editor.openFile`).
- Milkdown preview mode does not forward mount-time or later serializer emissions to the editor store.
- Milkdown edit mode ignores serializer emissions that only differ in trailing whitespace (the mount-time trailing-paragraph normalization), and forwards every real edit — including the very first one.
- Auto-save over an unsafe Markdown file does not write changed bytes after open.

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/milkdown-roundtrip-safety.ts` | Pure unsafe-markdown predicate + preview-only frontmatter transform |
| `src/stores/editor.store.ts` | `getEffectiveMode` + per-tab unsafe-edit opt-in |
| `src/panels/Editor/EditorPanel.tsx` | Effective-mode routing, unsafe banner, opt-in dialog |
| `src/panels/Editor/MilkdownEditor.tsx` | Readonly / normalization-only emission guard |
