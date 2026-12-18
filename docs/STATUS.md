# Development status

OR is a runnable development build with verified local and remote workflows and incomplete documented parity. The [parity matrix](../PARITY_MATRIX.md) links features to tests and open gates. No release tag or production deployment has been made.

## Observed macOS acceptance

- Node 25.9.0, npm 11.18.0, Darwin arm64. `npm test` executed 9 tests: 9 passed, 0 failed, 0 skipped, including expanded cancellation, simultaneous device routing and interrupted-job assertions. The SDK stdio contract, filesystem boundaries, document round-trips and PDF page operations, macOS shell interaction and cancellation, remote agent, relay, desktop approval, encrypted state and audit, OAuth, and separate-process TLS are exercised.
- Separate CLI relay and agent connected over trusted synthetic TLS to a separate SDK client. Untrusted certificate rejection and revocation were exercised.
- Initially reported dependency vulnerabilities were addressed with patched Zod, UUID, unzipper and glob. The final runtime audit after OAuth integration reported zero vulnerabilities.
- `npm run package` produced a 49-file source archive with `npm-shrinkwrap.json` and MIT notices. Extracted archive: `npm ci --ignore-scripts --offline`, then a real SDK stdio `get_config` call against the installed package passed. The expanded extracted package ran the full test suite with 9 passes and no failures or skips.
- Gitleaks 8.30.1 staged source scan reported no leaks. The private development handoff is ignored and absent from the staged files and package.
- Full upstream clone and MIT license checked at immutable revision; upstream lockfile and test inventory examined. Upstream full test suite was not run because OR imports selected components and implements independent security and remote boundaries.

## Open acceptance gates

Current protocol migration from SDK 2025-11-25 to 2026-07-28, CIMD, full local tool and schema parity, rich file previews and native installer, OS containment for Linux and Windows, additional adversarial tests, independent security review, actual Codex and third-party web-client sessions, and marketplace/production acceptance remain open. A three-OS CI matrix is configured; observed results will be recorded separately. The actual Chrome smoke check passed in a fresh OR-local profile. The first hosted CI run failed at the restart fixture on macOS, Windows and Linux. The restart fixture now uses unpooled HTTP connections; the repeated local suite passed. Hosted rerun results remain pending.
