# Acceptance evidence

## Local host, 2026-12-18

Synthetic fixture runs on Darwin arm64 with Node 25.9.0 and npm 11.18.0. Ordinary Codex sandbox execution prevents applying an additional macOS Seatbelt profile and binding loopback sockets; the full tests were run in the authorized host process environment. No public listener or external service was involved.

| Command | Observed outcome |
|---|---|
| `npm ci --ignore-scripts` from extracted locked archive (offline cache) | Installed graph successfully; full final extracted-package suite passed 10/10 |
| `npm test` | 10 passed, 0 failed, 0 skipped after expanded local and relay tests |
| `node test/browser-smoke.mjs` | Passed real isolated Chrome UI: owner unlock, pair, device connect, token issue, deny then approve write, revoke |
| `npm audit --omit=dev` | Zero reported vulnerabilities after dependency remediation |
| `npm run package` | Built 56-file archive with shrinkwrap, tests, scripts, native sources and license notices; archive contents checked |
| SDK stdio `get_config` against extracted package | Passed |
| Gitleaks 8.30.1 staged scan | No leaks found; checksum-verified scanner |

The local terminal suite includes attempted reads/writes outside the fixture, network denial, interactive input, bounded output, repeated cancellation and a time limit. The remote suite includes separate TLS CLI processes with trusted certificate verification, expired/used/revoked credentials, distinct live devices, offline transition and reconnect, a leased job expiring before authorization, and OAuth discovery, consent, PKCE, audience binding, refresh and revocation. The browser screenshot is kept in the ignored local work area because the UI displays the selected workspace path.

## Public commits and CI

- Bootstrap: `4a4307996770befd756ab73428f5568c3640df25`.
- Local MCP and loopback relay: `573256c93cd48eb3cd6f4cda7bcc51516012542c`.
- Document processing: `e60f2b078dad00c3a6ec2af2c825a6d8d4aad8ad`.
- [Desktop and OAuth milestone](https://github.com/benjaminw1949/OR/commit/ae66fa125f3ff5f88061207fddf05daf16044c65).
- [Initial hosted CI](https://github.com/benjaminw1949/OR/actions/runs/50211934023): failed on all three OSes at the relay restart fixture (`fetch failed`); macOS had 8 passes and 1 failure, Windows/Linux each had 7 passes, 1 failure and 1 macOS-terminal skip. Install and audit steps passed. The fixture used a pooled fetch connection across deliberate shutdown/rebind and was corrected to use unpooled HTTP calls. No failing run is recorded as passing.

- [Corrected hosted CI](https://github.com/benjaminw1949/OR/actions/runs/50213046636) at `4076ea5d2db92f48052c14f88e25186d52752798`: success on macOS (9 passed, 0 failed, 0 skipped), Ubuntu and Windows (8 passed, 0 failed, 1 skipped each). The skipped test is the macOS Seatbelt terminal. All three locked installs, runtime audits and package builds passed.
- Native macOS package: Swift/AppKit/WebKit executable built, development ad-hoc code-signature verified, packaged loopback service and real WebKit unlock smoke passed. An intermittent WebKit initialization race on re-test was corrected by waiting for the JavaScript module's explicit readiness flag; two repeated bundle UI tests and the regular Chrome smoke passed afterward.
- Expanded local suite after state locking, OAuth access expiry/replay, rate limiting and fuzzy diagnostics: 10 passed, 0 failed, 0 skipped.
- Final local native and locked-source archive rebuild succeeded after adding the fuzzy algorithm, Saxes notice and state lock. The final extracted archive passed 10 of 10 tests. GitHub private vulnerability reporting was enabled and verified.

## Native-app and security milestone

[Commit 91ed8334d39a1d3fc83fe1d25830de978ac79b37](https://github.com/benjaminw1949/OR/commit/91ed8334d39a1d3fc83fe1d25830de978ac79b37) — [hosted matrix run 50214990352](https://github.com/benjaminw1949/OR/actions/runs/50214990352), completed successfully.

| OS | Passed | Failed | Skipped | Locked install / audit / archive | Native bundle |
|---|---:|---:|---:|---|---|
| macOS | 10 | 0 | 0 | Passed; zero reported vulnerabilities | Built and service smoke passed |
| Ubuntu | 9 | 0 | 1 | Passed; zero reported vulnerabilities | Pending |
| Windows | 9 | 0 | 1 | Passed; zero reported vulnerabilities | Pending |

The skipped test is the macOS-only contained terminal. The source archive was 56 files on all three platforms. The final local ad-hoc-signed macOS bundle additionally passed WebKit UI smoke; the full browser workflow passed in Chrome. The final Gitleaks scan covered all six reachable implementation-history commits and found no leaks. The internal development handoff and generated local state are absent from public Git tracking and source packages. No release tag, marketplace approval or production deployment is claimed.

The evidence-only checkpoint [9b3be7d](https://github.com/benjaminw1949/OR/commit/9b3be7dce23f3d601c408a01713cbaec7402b445) passed its [complete hosted matrix](https://github.com/benjaminw1949/OR/actions/runs/50215356827). The runners warned about the deprecated Node 20 runtime of the v4 GitHub Actions. The workflow was updated to immutable official checkout v7.0.1 and setup-node v7.2.0 revisions, both using Node 24 internally. The tested OR runtime continues to be Node 22.
