# Development status

OR is a runnable development build with verified local and remote workflows and incomplete documented parity. The [parity matrix](../PARITY_MATRIX.md) links features to tests and open gates. No release tag or production deployment has been made.

## Observed macOS acceptance

- Node 25.9.0, npm 11.18.0, Darwin arm64. `npm test` executed 10 tests: 10 passed, 0 failed, 0 skipped, including expanded cancellation, simultaneous device routing, interrupted-job assertions, state locking, fuzzy diagnostics and rate limiting. The SDK stdio contract, filesystem boundaries, document round-trips and PDF page operations, macOS shell interaction and cancellation, remote agent, relay, desktop approval, encrypted state and audit, OAuth, and separate-process TLS are exercised.
- Separate CLI relay and agent connected over trusted synthetic TLS to a separate SDK client. Untrusted certificate rejection and revocation were exercised.
- Initially reported dependency vulnerabilities were addressed with patched Zod, UUID, unzipper and glob. The final runtime audit after OAuth integration reported zero vulnerabilities.
- `npm run package` produced a 56-file source archive with `npm-shrinkwrap.json` and MIT notices. Extracted archive: `npm ci --ignore-scripts --offline`, then a real SDK stdio `get_config` call against the installed package passed. The final extracted package ran the complete ten-test suite with no failures or skips.
- Gitleaks 8.30.1 staged source scan reported no leaks. The private development handoff is ignored and absent from the staged files and package.
- Full upstream clone and MIT license checked at immutable revision; upstream lockfile and test inventory examined. Upstream full test suite was not run because OR imports selected components and implements independent security and remote boundaries.

## Open acceptance gates

Current protocol migration from SDK 2025-11-25 to 2026-07-28, CIMD, full local tool and schema parity, rich file previews and production-signed native installer, OS containment for Linux and Windows, additional adversarial tests, independent security review, actual Codex and third-party web-client sessions, and marketplace/production acceptance remain open. The actual Chrome smoke check passed in a fresh OR-local profile. The first hosted matrix failed at the restart fixture; the corrected [hosted matrix](https://github.com/benjaminw1949/OR/actions/runs/50213046636) passed on macOS (9/9), Ubuntu and Windows (8 passed, 1 macOS-only terminal skip each). Audit and package steps passed on all three. The [native-app and security matrix](https://github.com/benjaminw1949/OR/actions/runs/50214990352) then passed on macOS (10 passed, no skips), Ubuntu and Windows (9 passed, 1 macOS-only terminal skip each), with clean dependency audits, successful source archive builds, and a successful hosted macOS native bundle build/service smoke. The native bundle also passed local WebKit UI smoke checks after a module readiness fix. Release signing/notarization and Windows/Linux native desktop bundles remain pending. See [acceptance evidence](evidence/ACCEPTANCE.md) for exact runs.

The next engineering stage is a fail-closed Linux process containment backend with native negative tests, followed by Windows process containment and native packages. External client onboarding requires authorized HTTPS infrastructure and actual client access; Apple Developer ID signing/notarization and independent review require their respective external approvals and reviewers.
