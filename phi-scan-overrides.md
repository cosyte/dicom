# phi-scan bypass log

This file logs every `--allow-fixture <path>` bypass invocation of `scripts/phi-scan.ts`. The scanner rejects a `--allow-fixture <path>` flag unless this file contains an entry referencing the same path, and a bypass it accepts still refuses the run (exit 2), because a scan that did not open a file has no verdict about it. The committed log is intentionally annoying: it discourages bypass and creates an audit trail.

## Format

Each entry is a markdown subsection:

```
### <path>

- **Date:** <YYYY-MM-DD>
- **Reason:** <one-line justification>
- **Approved by:** <committer name>
- **Expires:** <YYYY-MM-DD or "permanent">
```

## Entries

(none yet)
