# Quality contract

Every code change follows this order:

1. Inspect the relevant files and repository state.
2. Make the smallest change that satisfies the request.
3. Run the narrowest deterministic check that exercises the changed behavior.
4. Report the exact command and exit result.

Static inspection is evidence of source shape only. If a required check cannot run,
report `BLOCKED` and name the missing prerequisite. The `quality_snapshot` tool is
read-only and helps select checks; it does not replace them.
