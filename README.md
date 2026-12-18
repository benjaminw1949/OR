# OR

OR is an independent, local-first desktop automation and remote MCP project from ORQANTA. It is in development. See [provenance](docs/PROVENANCE.md) for third-party licensing and [status](docs/STATUS.md) for current verification.

## Quickstart

Install Node.js 22.18 or newer, then install the locked dependencies:

```sh
npm ci --ignore-scripts
mkdir -p workspace
OR_WORKSPACE="$PWD/workspace" npm start
```

The default server communicates over MCP stdio. A client launches this command and discovers the enabled tools. Set `OR_ALLOW_WRITE=1` for mutating file tools or `OR_ALLOW_TERMINAL=1` for contained macOS terminal tools. The workspace should be a dedicated directory you control.

## Development relay

```sh
export OR_OWNER_TOKEN="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))')"
npm start -- relay
```

Open `http://127.0.0.1:8765` and enter the owner token from your environment. Create a pairing code and enter it in the agent environment. The agent makes outbound requests to the relay, and the workspace remains on the device.

```sh
OR_RELAY=http://127.0.0.1:8765 OR_WORKSPACE="$PWD/workspace" OR_PAIR_CODE="$PAIR_CODE" npm start -- agent
```

The device management page issues a device-scoped client token and MCP endpoint. Use the token as a Bearer credential. Rotating or revoking it immediately prevents new authenticated requests. The relay uses a single owner credential and loopback bind by default, with optional durable state and OAuth client authorization. Off-loopback binding requires TLS key and certificate configuration. Sensitive remote actions require a local interactive approval and explicit permission at startup.

## Tests

`npm test` runs SDK-based stdio, terminal and loopback remote tests. The terminal test on macOS needs a process environment that allows the operating system's `sandbox-exec` to apply its own deny-by-default profile. See the status document for observed results and limitations.

Supported document operations include DOCX text creation and exact XML editing, XLSX JSON-array creation and cell-range editing (`edit_spreadsheet`), and plain-text PDF creation and extraction. Documents are size-bounded and processed in isolated scratch copies via worker threads. See the status page for remaining format gaps.

For the local device management interface, use `npm start -- desktop` with `OR_DESKTOP_TOKEN` and `OR_WORKSPACE`. The UI presents individual remote action approvals. See [self-hosting](docs/SELF_HOSTING.md), [architecture](docs/ARCHITECTURE.md), [security model](docs/SECURITY_MODEL.md), [parity matrix](PARITY_MATRIX.md), and [release process](docs/RELEASE.md).

On macOS, `npm run package:mac -- --smoke` builds an ad-hoc-signed native OR application bundle using the original local WebKit interface. See [native setup](docs/SELF_HOSTING.md#native-macos-application) for the required installed Node runtime and signing status.
