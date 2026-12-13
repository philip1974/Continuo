# terminal-drag-drop

Behavior contract for issue #39: dropping OS files, images, or directories onto a terminal panel inserts their shell-quoted paths at the cursor without submitting the command.

## Scope

External BDD:

- `drag-drop.spec.tsx` covers user-visible terminal drop behavior, PTY writes, focus, warning notifications, and propagation blocking.

Internal TDD:

- `@/lib/terminal-drop-quote` wraps the sibling package with Continuo-side injection hardening; `@continuo-terminal/shell-quote (shell-quote)` covers the pure quoting and control-character rejection rules used by the drop behavior.

## Scenarios

- S1 single-file drop on macOS/zsh inserts a POSIX-quoted path plus one trailing space.
- S2 multi-file drop joins quoted paths with single spaces plus one trailing space.
- S3 path with spaces (`/Users/a b/c.txt`) is single-quoted on POSIX.
- S4 path with a single quote (`/Users/o'reilly.md`) becomes `'/Users/o'\''reilly.md'` on POSIX.
- S5 directory drop on terminal inserts the directory path instead of switching workspace, and calls `stopPropagation`.
- S6 web drag with synthetic `File` and no OS path performs no PTY write and shows `panels.terminal.drag_drop.no_os_path`.
- S7 path with a control character (`evil\nrm`) is rejected and counted in `panels.terminal.drag_drop.partial_skip`.
- S8 PowerShell session on Win32 uses single quotes with `''` escaping when the path has no cmd metacharacters (`& | < > ^`), `"` or a reference to a cwd-derived cmd variable (`%CD%`, `%__CD__%`, `%=C:%`, `%CMDCMDLINE%`) (see S11 for the double-quote form).
- S9 (security, `drop-quote-injection.spec.ts`) POSIX-family paths containing `\` keep `\` and `'` outside the quotes (`\\`, `\'`), so the inserted text parses back to the original single argument in bash, zsh (incl. `RC_QUOTES`) and fish — fish treats `\'`/`\\` inside single quotes as escapes, so the plain `'\''` splice let `a\'; touch pwned #` break out.
- S10 (security, `drop-quote-powershell.spec.ts`) PowerShell sessions double every single-quote-class character (`'` and U+2018–U+201B), because PowerShell treats `‘ ’ ‚ ‛` as single-quote delimiters too; `a’;calc;’.txt` must stay one literal argument.
- S11 (security, `drop-quote-windows-nested.spec.ts`) the shell family comes from the PTY's startup shell, so a user who runs `cmd` inside a PowerShell terminal (or `powershell` inside a cmd terminal) is not detected. Windows-family output must therefore execute nothing in **both** cmd and PowerShell, and parse back to the original path in the startup shell:
  - `"…"` is used when the path contains none of `"` `%` `!` `$` `` ` `` and U+201C–U+201E — inside cmd double quotes `& | < > ^ ( )` are literal (only `"` toggles, `%`/`!` expand); inside PowerShell double-quoted strings only `$`, `` ` `` and `"`/U+201C–U+201E are special (about_Quoting_Rules).
  - PowerShell sessions keep the S8/S10 single-quote form when the path has no `& | < > ^ "`: cmd sees plain text (no execution), so `$`, backticks and smart double quotes still work there. `!` is allowed in this form because cmd delayed expansion runs after command parsing (value change only, never execution). `%` is allowed too (`a%20b.pdf`, `a%20b%20c.pdf`, URL-encoded CJK names like `%E4%B8%AD.txt` are common downloads): in interactive cmd an undefined `%xyz%` stays literal and only defined variables expand, and the attacker controls only file and directory names. The exception is a reference (case-insensitive, optionally with a `:~n,m` substring or `:a=b` substitution suffix) to a variable derived from the current directory — `%CD%`, `%__CD__%`, `%=<drive>:%`, `%CMDCMDLINE%`: cmd expands it before parsing and the current directory can come from an untrusted repository (directory `x&calc&y` + file `%CD%.txt`, dropped after nesting cmd in PowerShell → the expanded `&` executes `calc`), so such paths leave the single-quote form. Residual risk: a user-defined variable whose value contains `&` could still inject via `%thatvar%`, but its value is not attacker-controlled.
  - Otherwise the path is skipped (`cmd_unrepresentable`, counted in `partial_skip`). E.g. PowerShell `x&calc&.txt` → `"…x&calc&.txt"`; cmd `a$(calc).txt` / `a“;calc;“.txt` → skipped. Spaces, parentheses, `&`, `'` and CJK names are never skipped in either family; PowerShell `a%20b.pdf` stays `'…a%20b.pdf'`, `a%20b%20c.pdf` / `%E4%B8%AD.txt` / `%TEMP%.txt` also stay single-quoted, while PowerShell `%CD%.txt` / `%cd:~0,3%.txt` / `%__CD__%.txt` / `%=C:%.txt` are skipped; cmd sessions still skip any `%`. PowerShell paths containing `%`/`$`/`` ` ``/`!`/smart double quotes together with `& | < > ^` are skipped.

- S20 (`drag-drop.spec.tsx`) the drop point is inside the terminal's box but another layer is on top there (an editor group floated over the terminal): the terminal does not take the drag — no `preventDefault`, no write, the event keeps propagating so the floating group opens the file. Like VSCode `TerminalInstanceDragAndDropController` (attached to the terminal container, it only sees drags over the terminal's own DOM), the capture-phase listener takes over only when the topmost element at the point (`ownerDocument.elementFromPoint`, per document so popouts work) is inside the terminal wrapper. dockview drop indicators are `pointer-events: none` and do not count. E2E: `explorer-drag-out.spec.ts` / `os-file-drop.spec.ts` (⇧-press the editor dock tab to float it over the terminal, drop onto the floating group).
- S21 (`drag-drop.spec.tsx`) the topmost element is a descendant of the terminal (the xterm canvas) → taken over and written as usual (the topic-24 capture-phase fix stays intact).
- S22 (`drag-drop.spec.tsx`, round 198) drop highlight: while a file drag (Finder or explorer tree) is over the terminal (same take-over test as S20/S21), an overlay `[data-terminal-drop-overlay]` covers the whole terminal (`absolute inset-0`, `pointer-events: none`, `bg-drop` = `--md-drop-background`, the dockview drop colour), like VSCode `TerminalInstanceDragAndDropController` `.terminal-drop-overlay` (`terminal.dropBackground` → `editorGroup.dropBackground`). It is removed when a `dragover` lands outside the terminal or on a layer covering it, on `drop` (anywhere), `dragend`, `dragleave` without `relatedTarget` (leaving the window / Esc cancel), window `blur`, rebind to another document and unmount; `dragleave` between elements inside the window does not remove it (no flicker). Created in the terminal's own document (popout). Non-file drags (dock tabs) show nothing. Split terminals in one document (round 199): at most one terminal is highlighted — the terminal that takes a `dragover` over removes the other terminals' overlays before showing its own (the taking-over terminal's `stopImmediatePropagation` keeps the others from seeing that `dragover` / `drop`, and a Finder drop has no `dragend`), so moving from one terminal to another leaves only the new one highlighted and nothing remains after the drop; VSCode gets the same result from each instance's own `DragAndDropObserver`. Deliberate differences: no fade transition; HC dark has no fill (`editorGroup.dropBackground` hcDark null, same as VSCode). E2E: `explorer-drag-out.spec.ts` (overlay present while hovering, gone after release); `os-file-drop.spec.ts` (split terminals: one highlight at a time while moving A → B → A, none after a Finder drop).
- A Radix modal context menu is open (e.g. the terminal context menu) when a Finder drag enters the window: the menu closes on `dragenter` (round 139 A2, replaces the round-138 S22/S23 body re-hit-test), so `body` gets its pointer events back and the terminal takes the drop over itself as usual (previously hit testing only returned `<html>` and the drop fell through to the window-level drop: files opened in the active editor group, folders replaced the workspace). VSCode on macOS uses native modal context menus, which are already closed when an external drag starts. Spec: `os-file-drop/menu-open-drag.spec.tsx`; E2E: `os-file-drop.spec.ts` (right-click the terminal, then drag in beside the menu).

## Notes

- The terminal drop handlers should use `{ capture: true }` or an equivalent capture-phase upgrade if a future xterm.js version adds its own internal drop handler that swallows events before the panel wrapper sees them.
- `shellFamily` on `TerminalSession` is a known stub unless main-side shell-family population is wired. The renderer fallback is platform-based: Win32 uses PowerShell, other platforms use POSIX.

## Manual smoke test checklist

- [ ] Drag a file from Finder onto active terminal pane -> quoted path in PTY + trailing space + cursor stays in terminal
- [ ] Drag a directory onto terminal pane -> directory path inserted, NOT workspace switch
- [ ] Drag 2 files -> both paths space-joined + trailing space
- [ ] Drag a path with space in name -> single-quoted on POSIX
- [ ] devtools console shows `[terminal-drag-drop] capture drop` (DEV only)
- [ ] dockview tab-drag still works (drag terminal tab between groups)
- [ ] Terminal popout drop: open terminal in dockview popout BrowserWindow -> drag a file -> path inserted correctly
- [ ] Off-terminal directory drop: drag a directory onto explorer sidebar / status bar -> workspace switches (App.tsx path still works)

## Multi-document discipline

Terminal drag/drop listeners are bound to the terminal wrapper's current `ownerDocument`, not always the main window `document`. When dockview moves a group into or out of a popout BrowserWindow, `panel.api.onDidLocationChange` is the transition signal and the hook must re-read `ref.current.ownerDocument` after the move settles. Rebinds must be idempotent, must unbind the previous document, and must tolerate `ref.current` becoming null before a queued rebind runs. Future document-level terminal drag/drop changes should preserve this pattern so main-window, popout, and popout-to-grid round trips do not leak listeners across documents.
