# Nextjs (React, Next.js & Vercel) (vercel-react-kit) — Verification Checklist

## 1. Workspace Diagnostic Verification

Run `scripts/setup-context.mjs --json` to confirm the workspace resolves cleanly before and after applying `nextjs` changes:

```bash
node .agents/skills/nextjs/scripts/setup-context.mjs --json || node .claude/skills/nextjs/scripts/setup-context.mjs --json || node .cursor/skills/nextjs/scripts/setup-context.mjs --json
```

- [ ] Resolver exits with status `0` and emits valid JSON output.
- [ ] Detected workspace root, runtime version, and `nextjs` rule bindings match the target project.
- [ ] Missing or conflicting configuration flags are resolved before finalizing code edits.

## 2. Architecture & Code Quality Checks

- [ ] Changes conform to `references/architecture-rules.md` with no circular imports or leaked side effects.
- [ ] External inputs, paths, and configuration values are validated at module boundaries.
- [ ] Error paths fail closed with clear, structured diagnostics and no stale state left behind.
- [ ] Hot paths avoid redundant allocations, unbounded loops, or blocking I/O where async work is expected.

## 3. Automated Testing & Static Analysis

- [ ] Unit tests cover happy paths, boundary conditions, and error modes for all modified `nextjs` code.
- [ ] Integration or end-to-end checks verify wiring across configuration, scripts, and runtime entry points.
- [ ] Linters, formatters, and type checkers pass with zero new warnings or errors.

## 4. Pre-Delivery Sign-Off

- [ ] `git diff` contains only intentional changes with no temporary files, debug logs, or secrets.
- [ ] Documentation and skill references accurately reflect any updated `nextjs` commands or flags.
- [ ] Final verification run of `scripts/setup-context.mjs --json` and project test suites succeeds.
