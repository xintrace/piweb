# AGENTS.md

Guidance for AI agents working in this repository.

## Commit Messages

All commit messages MUST be written in **English only**. Do not use Chinese or any other non-English language in commit subjects or bodies.

- Follow Conventional Commits: `<type>: <summary>`
- Allowed types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `chore`
- Use the imperative mood, lowercase the summary, and do not end it with a period
- Keep the summary on the first line; add details in a body separated by a blank line if needed
- When rewriting or squashing history, keep the resulting messages in English as well

Examples:

```
feat: file type icons, model error notifications, and generation speed display
fix: stabilize sidebar session order
chore: bump version to 0.0.2
```

## Tags

Release tags MUST follow the `v0.2.2` format: a lowercase `v` prefix followed by the semantic version (`vMAJOR.MINOR.PATCH`), for example `v0.2.1`, `v0.2.2`. Do not use bare versions (`0.2.2`), uppercase `V`, or a different prefix. Never prefix tags or release titles with the project name (`piweb-v0.2.2`, `piweb v0.2.2`); release titles must match the bare tag.

## Fonts

Use only the global font tokens declared in `src/styles.css` `:root`:

- `--font-sans` — all UI chrome and reading text (dialogs, sidebar, buttons, forms, chat/Markdown prose, Mermaid).
- `--font-mono` — machine content and aligned numbers (code, diff, paths, commands, tool args/output, IDs, tokens, costs, metrics).
- `--font-terminal` — xterm terminal; defaults to `--font-mono`.

Rules enforced by `test/font-usage.test.mjs`:

- Never hardcode a font stack in CSS or inline `fontFamily`; use `var(--font-sans)`, `var(--font-mono)`, `var(--font-terminal)`, or `inherit`.
- Do not reintroduce the old `--sans` / `--mono` aliases.
- All `font-size` / `font` values must keep scaling through `--ui-scale` (see `test/theme-prefs.test.mjs`).
