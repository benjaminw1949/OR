# Security model and limitations

## Assumptions and boundaries

OR operates as the authorized OS user. Startup requires a dedicated existing workspace. Write and terminal capabilities are opt-in. Relative file paths are validated component by component, symlinks, hardlinks and special files are rejected, regular files are read with final-component no-follow where supported, and mutations use bounded atomic replacement. The workspace must be controlled by the owner. A concurrent same-user attacker able to replace ancestor directories can race portable pathname checks; stronger directory-handle traversal or OS isolation remains a hardening gate.

The macOS terminal uses a deny-by-default Seatbelt profile with scoped workspace reads/writes, limited system bootstrap and executable permissions, no general network permission, reduced environment, bounded output and process-group cancellation. Linux/Windows terminals currently fail closed. Shell commands can change workspace contents and code can consume CPU/memory or detach from a process group; complete process-tree/resource containment and native cross-platform backends remain open. Terminal opt-in independently grants workspace write capability. The deprecated macOS `sandbox-exec` mechanism must be reviewed before a production release.

Document processing bounds compressed/expanded ZIP sizes, validates ZIP records, uses copies in a private scratch directory, limits worker memory and time, and commits results only after checking the original has not changed. Worker threads are resource isolation within the OS user, with no separate OS security principal. Complex document parser vulnerabilities remain a reason to use trusted documents and independent security review.

## Remote access

The default relay and desktop control interface bind loopback. Non-loopback relay binding requires explicitly supplied TLS and public origin. Agent requests refuse redirects and off-loopback plaintext. Pairing uses cryptographically random, short-lived single-use codes. The agent, owner, and selected-device MCP client have distinct credentials. Credentials are compared by hash; optional relay persistence stores hashes in a private file guarded by an exclusive lock. Encrypted device identity uses AES-256-GCM with a key supplied through the environment and authenticated relay-origin binding. No automatic startup, root access or background service installation is performed. Remote writes and terminal mutations require local approval immediately before job authorization.

Host and Origin checks protect local endpoints. Additional web origins must be explicitly configured. The relay bounds request sizes, device/job/token capacities and request rate. OAuth uses the MCP SDK authorization handlers, exact redirect binding, S256 PKCE, resource-specific tokens, explicit owner consent, expiry and refresh rotation. OAuth registrants and tokens are transient across relay restart. DCR is supported for the SDK's protocol revision; CIMD and the 2026-07-28 migration remain open. Multiple independent owners, fine-grained per-client tool roles, OAuth production conformance, agent token rotation and TLS certificate lifecycle automation remain open.

Revocation prevents new routing, cancels queued requests, and causes the agent to stop when it polls. No relay can undo a side effect already committed before a revocation or connection loss. Job leases limit late execution; the client receives an explicit uncertain-outcome failure for an expired request.

## Audit and data

Audit events contain operation names, outcome, timestamps, sequence and optional device ID. Arguments, contents and credentials are omitted. Bounded hash-chained history detects modified retained records on reload. A local attacker with write access to the state file can rewrite and recompute the entire chain or remove records, so this is not an externally anchored tamper-proof log. The single-owner relay trusts the host OS and owner. Local review may display tool arguments to the approving user. Use environment-provided high-entropy secrets and private state directories, and keep them out of source control.

The security gate is partial. Independent review, open-network penetration testing on authorized infrastructure, stronger file and process containment, OS keychain integrations, resource exhaustion fault injection and automated credential rotation remain before production acceptance.

The native macOS app requires the user to choose a workspace and opt in to mutation and terminal rights. It starts an ephemeral loopback device service with a random in-memory access token, restricts WebKit navigation to that service, uses a nonpersistent browser data store, and terminates the service on app close. The bundle is ad-hoc signed for development and still needs release signing/notarization.
