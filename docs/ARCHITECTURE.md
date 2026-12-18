# Architecture

```mermaid
flowchart LR
  L[Local MCP client] -->|stdio| C[Device tool core]
  W[Remote MCP client] -->|HTTPS / MCP| R[OR relay]
  A[Outbound device agent] -->|HTTPS poll and results| R
  A --> C
  C --> F[Scoped workspace]
  C --> T[Contained macOS processes]
  M[Owner management browser] --> R
  D[Local device browser] --> A
```

`src/tools.mjs` defines the shared schema, permission classification and tool dispatch. `workspace.mjs`, `searches.mjs`, `documents.mjs` and `terminal.mjs` implement local capabilities. The MCP SDK handles stdio and Streamable HTTP. The remote endpoint is stateless at the transport level, while device-side search and process handles remain stateful. The SDK currently negotiates protocol revision 2025-11-25.

`relay.mjs` owns pairing, identity, scoped client authentication, job lifecycles and audit. `agent.mjs` polls outward, obtains per-job authorization immediately before invoking the local core, and returns a result. Jobs expire and are never automatically replayed. A lost response can leave the result uncertain, which is surfaced to the client. The agent polls with its device credential; the remote client has a distinct device-scoped credential. `oauth.mjs` uses the SDK's authorization router and an OR-owned consent and token store. Optional persisted relay state stores hashed credentials and redacted history, while encrypted agent state binds credentials to their original relay origin.

`desktop.mjs` provides a loopback-only local control surface with interactive review. The relay serves a separate owner dashboard. Both interfaces use original HTML/CSS/JS, scoped token entry and text-only rendering of user-controlled values. They require no proprietary service.

The native macOS application in `native/macos` wraps the original local control surface in WebKit. It obtains an explicit workspace selection and permission opt-in, launches the Node device service, and embeds its loopback page in a nonpersistent, origin-restricted view. The same service is also usable in a regular browser on supported platforms.
