# Tailwind V4 Theme (shadcn/ui, Tailwind CSS & Design Tokens) (shadcn-tokens-ui) — Architecture Rules

## 1. Workspace Context & Rule Binding

Before modifying `tailwind-v4-theme` files or introducing new dependencies, resolve the active workspace topology and configuration contract with `scripts/audit-tokens.mjs --json`:

```bash
node .agents/skills/tailwind-v4-theme/scripts/audit-tokens.mjs --json || node .claude/skills/tailwind-v4-theme/scripts/audit-tokens.mjs --json || node .cursor/skills/tailwind-v4-theme/scripts/audit-tokens.mjs --json
```

Use the JSON payload returned by the resolver to confirm package boundaries, runtime versions, target directories, and repository-specific overrides.

## 2. Module Boundaries & Dependency Direction

- **Single Responsibility:** Keep `tailwind-v4-theme` modules focused on one domain concern; extract shared utilities rather than duplicating logic across entry points.
- **Acyclic Dependencies:** Enforce one-way imports from presentation or CLI layers toward core domain and infrastructure helpers; prohibit circular references.
- **Explicit Contracts:** Define typed inputs, outputs, and error shapes at module boundaries so callers never rely on implicit side effects.
- **Configuration Externalization:** Keep environment-specific paths, ports, timeouts, and credentials out of source literals; load and validate them at startup.

## 3. Reliability, Error Handling & Performance

- **Fail Closed at Boundaries:** Validate untrusted arguments, payloads, and external files before executing state-changing operations.
- **Structured Errors:** Propagate actionable error context rather than swallowing exceptions or returning silent partial state.
- **Bounded Execution:** Cap loop iterations, batch sizes, concurrency, and buffer allocations when processing external or user-supplied data.
- **Deterministic Teardown:** Close file handles, sockets, and background workers in reverse initialization order on both success and failure paths.

## 4. Refactoring & Review Guardrails

- Match existing `tailwind-v4-theme` naming, formatting, and test organization already established in the repository.
- Keep changes scoped to the active task; avoid speculative abstractions or unrelated reformatting.
- Pair every structural or behavioral change with targeted verification described in `references/verification-checklist.md`.
