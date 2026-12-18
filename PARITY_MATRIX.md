# Feature parity matrix

Reference revision [31b85a4](https://github.com/wonderwhy-er/DesktopCommanderMCP/tree/31b85a4d8aee5ff63b35ba0b48a6de2d958ee410), upstream version 0.3.7-alpha.4. Tool names and capabilities were inventoried from its [tool registrations](https://github.com/wonderwhy-er/DesktopCommanderMCP/blob/31b85a4d8aee5ff63b35ba0b48a6de2d958ee410/src/server.ts), [schemas](https://github.com/wonderwhy-er/DesktopCommanderMCP/blob/31b85a4d8aee5ff63b35ba0b48a6de2d958ee410/src/tools/schemas.ts), [feature documentation](https://github.com/wonderwhy-er/DesktopCommanderMCP/blob/31b85a4d8aee5ff63b35ba0b48a6de2d958ee410/README.md) and [remote workflow guide](https://github.com/wonderwhy-er/DesktopCommanderMCP/blob/31b85a4d8aee5ff63b35ba0b48a6de2d958ee410/src/remote-device/README.md). The statuses describe OR's independently verified scope. A partial row has gaps even when some operations pass a test.

## Local tools (complete registered upstream inventory)

| Upstream tool | OR behavior and source | Test/evidence | Status |
|---|---|---|---|
| `get_config` | Scope and permission reporting, `src/tools.mjs` | local SDK | Partial: fewer settings |
| `set_config_value` | Bounded file-read limit only, owner opt-in | local SDK rejects scope changes | Partial: permission/shell changes require startup |
| `read_file` | Relative UTF-8, tail, images, DOCX/XLSX/PDF, `workspace.mjs`, `documents.mjs` | local SDK and documents | Partial: URL fetching, large files, legacy formats and PDF images open |
| `read_multiple_files` | Bounded sequential batch | local SDK batch test | Verified basic capability |
| `write_file` | Atomic creation, explicit overwrite/append, DOCX/XLSX/PDF | local SDK and documents | Partial: legacy formats and large files open |
| `write_pdf` | Plain-text pagination, insert and delete pages from text or scoped PDF | documents | Partial: HTML/CSS, full Markdown layout and source-PDF insertion test open |
| `create_directory` | Workspace directory creation | local SDK | Verified basic capability |
| `list_directory` | Bounded recursive listing with link filtering | local SDK direct listing | Partial: lazy tree UX open |
| `move_file` | Within-scope move to unused destination | local SDK | Verified basic capability |
| `start_search` | Background bounded literal content or filename/glob search, document extraction | local SDK | Partial: regex, ripgrep-scale and Office search verification open |
| `get_more_search_results` | Page retained results and progress state | local SDK | Verified basic capability |
| `stop_search` | Cancel scan and retain bounded results | local SDK and direct-core cancellation | Verified bounded scan cancellation |
| `list_searches` | Enumerate retained handles and status | direct-core search test | Verified basic capability |
| `get_file_info` | Type, size, modification time | local SDK | Partial: full format-specific metadata open |
| `edit_block` | Exact bounded replacements with upstream line-ending utility, upstream-style parameter aliases, DOCX XML and XLSX ranges | local SDK and documents | Verified exact edits and bounded fuzzy suggestions; broader upstream edit semantics open |
| `start_process` | Opt-in macOS contained shell with timeout and background handle | macOS process test | Partial: Linux/Windows containment, PTY, prompt detection and arbitrary shells open |
| `read_process_output` | Bounded incremental and retained-window output | macOS process test | Partial: full absolute offset/prompt semantics open |
| `interact_with_process` | Send input to managed process | macOS process test | Verified basic pipe interaction |
| `force_terminate` | Kill OR-managed process group | macOS process test | Verified basic cancellation |
| `list_sessions` | List OR-managed session handles | macOS process test | Verified managed session listing |
| `list_processes` | OR-managed processes only | macOS process test | Partial: unrestricted system listing intentionally unavailable |
| `kill_process` | Kill OR-managed group by UUID | macOS repeated cancellation test | Verified managed-handle termination; OS PID semantics open |
| `get_usage_stats` | Aggregate recent redacted tool activity | local SDK | Partial: lifetime statistics open |
| `get_recent_tool_calls` | Bounded redacted hash-chained metadata | local SDK audit test | Partial: argument/output recovery intentionally unavailable |
| `give_feedback_to_desktop_commander` | Upstream service interaction outside OR scope; GitHub issues for OR | N/A | Independent alternative |

Additional OR tool `edit_spreadsheet` provides a dedicated range API. The original comparison also covers structured CSV/JSON as text, office document handling, in-memory shell execution, long-running processes, configuration, output bounds, directory trees, markdown editing, preview UI, URL reads, installer integration, client UI resources, telemetry/history and container packaging. CSV/JSON text workflows work within the file cap; rich previews, MCP Apps resources and a live markdown editor remain pending. Network-enabled terminal workflows (SSH, remote databases) remain outside current containment policy. Telemetry is absent by design.

## Remote, desktop and interoperability

| Public workflow or requirement | OR behavior | Evidence/status |
|---|---|---|
| Install and start local device | Node CLI `agent` or local `desktop` UI, explicit workspace | separate-process TLS test; macOS native bundle builds and its service/WebKit smoke pass; signed installer pending |
| Authorize pairing | Owner-minted short-lived single-use code, explicit local connection | remote and desktop tests pass |
| Account and device identity | Single owner token, per-device credentials and inventory, optional encrypted device state | state and remote tests pass; multi-account/SSO open |
| Device selection and online/offline | One scoped MCP resource per device, heartbeat and inventory | remote test verifies simultaneous distinct-device routing and cross-device denial |
| Remote transport | Outbound HTTPS polling, authenticated Streamable HTTP MCP | SDK remote and separate CLI TLS tests pass; public deployment unverified |
| Client authorization | Device bearer credentials; OAuth resource metadata, owner consent, PKCE, DCR, rotation/revocation | OAuth contract passes; SDK revision 2025-11-25, CIMD/2026-07-28 migration and external clients open |
| Disconnect and reconnect | Stop agent, reuse in-memory or encrypted origin-bound identity | remote/state/desktop tests pass |
| Resume and interruption | Durable device state, pending jobs expire, no automatic replay of uncertain actions | state restart and interrupted-job expiry tests pass; additional fault injection open |
| Revoke | Owner dashboard or self-revoke, invalidate authorization | remote/state/desktop tests pass |
| Approval visibility and boundaries | Explicit startup permissions, local CLI or browser approval for sensitive actions | desktop test approval/denial/replay passes |
| History and diagnostics | Bounded redacted audit chain, permission/status/connection UI | state tamper test and desktop test pass |
| Management UX | Original local browser UI and relay dashboard | HTTP, real Chrome and native WebKit smoke pass; notarized distribution and rich file-preview UX open |
| Standard local MCP clients | SDK stdio discovery and actual tool calls | local test passes; Codex CLI config syntax checked, actual Codex/Claude session pending |
| Web MCP clients | OAuth-protected Streamable HTTP, no proprietary dependency | local OAuth and TLS contracts pass; ChatGPT/Claude external integration and marketplace approval unverified |
| macOS, Windows, Linux | macOS interactive terminal and cross-platform Node file/remote code | macOS: 10/10; Ubuntu and Windows: 9 passed, 1 macOS-terminal skip each ([CI](https://github.com/benjaminw1949/OR/actions/runs/50214990352)) |
| Packaging | Locked source and npm archive with shrinkwrap | archive build and extracted locked install verified; native macOS development bundle smoke passed |
