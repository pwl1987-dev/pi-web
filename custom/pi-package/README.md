# Pi Web Custom Package

This local Pi package adds a small evidence-oriented quality loop:

- a `quality_contract` system-prompt section for inspect → change → verify;
- `/quality`, a read-only Git and project snapshot command;
- `quality_snapshot`, a read-only model tool for choosing deterministic checks.
- `/aios <stage>`, a fixed-command gate for preflight, tests, lint, diff and reviewer input;
- the `aios-gate` executable for use from a repository or a CI adapter.

Install from the repository root with `pi install ./custom/pi-package`.

The gate reads `.aios/gate.json` from the current repository. It records the
entire tracked and untracked change set before any review input is generated.
It does not create commits, push branches or create pull requests.

Evidence defaults to the system temporary directory (`<tmp>/aios-gate/<task-id>`)
so gate output does not become a new repository change. Use `--evidence` when a
persistent artifact location is required.
