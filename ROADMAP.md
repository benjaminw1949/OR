# Roadmap

| Stage | Status | Exit condition |
|---|---|---|
| Provenance and public bootstrap | Complete | Immutable upstream revision, MIT notices, reviewed public history |
| Local MCP | Runnable, partial parity | SDK discovery and real calls, filesystem/document/process acceptance, remaining parity rows addressed |
| Secure relay and agent | Runnable, partial acceptance | TLS, per-device routing, pairing, revocation, restart and interruption tests, security review |
| Device management | Runnable browser-based UI | Onboarding, review, diagnostics, disconnect/revoke, actual browser smoke and signed native installer |
| Packaging and interoperability | In progress | Reproducible package, native platform CI, actual supported client sessions and current protocol conformance |
| Security hardening | In progress | Threat model, negative tests, dependency audit, OS containment across platforms, independent reviewer |
| Release | Pending | All claimed release gates demonstrated, documented remaining scope, independent review and owner-approved publication |

Next work expands the local search, process and preview contracts, makes cross-platform process containment fail closed with supported native backends, upgrades the MCP protocol and client registration support, and runs external interoperability tests on explicitly authorized infrastructure. No production release has been issued.
