# Self-hosting and device setup

## Local development

Run `npm ci --ignore-scripts` from the repository and create a dedicated workspace. Generate secrets with `node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))'`. Enter secrets through your environment or an OS password manager. Do not store them in Git.

```sh
export OR_OWNER_TOKEN="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))')"
mkdir -p .or-local/state workspace
chmod 700 .or-local/state
OR_STATE_FILE="$PWD/.or-local/state/relay.json" npm start -- relay
```

Open `http://127.0.0.1:8765`, enter the owner token, and create a pairing code. For the original local device management interface, start the device on the computer you want to authorize:

```sh
export OR_DESKTOP_TOKEN="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))')"
OR_WORKSPACE="$PWD/workspace" npm start -- desktop
```

Open `http://127.0.0.1:8766`, unlock with `OR_DESKTOP_TOKEN`, and enter the relay origin, device name and pairing code. Enable `OR_ALLOW_WRITE=1` or `OR_ALLOW_TERMINAL=1` at startup if required. The interface shows pending approval requests. For durable device identity, set `OR_DEVICE_STATE` to a file in a private directory and `OR_DEVICE_KEY` to a separately stored 32-byte base64url key. A later run with the same relay origin can reconnect without a pairing code. The CLI agent can use the same variables and `OR_PAIR_CODE` or a pre-provisioned `OR_DEVICE_ID`/`OR_DEVICE_TOKEN` environment pair. The encrypted state can be replaced by a successful new pairing.

## HTTPS configuration

The relay supports direct TLS. Supply your own certificate and key and set `OR_TLS_CERT`, `OR_TLS_KEY`, `OR_HOST`, `OR_PORT` and `OR_PUBLIC_ORIGIN` (canonical origin with scheme and port). An off-loopback listener requires TLS and an explicit public origin. Agent and client must trust the certificate. `OR_ALLOWED_HOSTS` and `OR_ALLOWED_ORIGINS` are optional comma-separated explicit allowlists; use exact expected browser origins. Default loopback HTTP is intended for local tests. No hosted deployment is required for core functionality.

Each device has an MCP endpoint `/mcp/<device-id>`. The owner dashboard issues a random device-scoped Bearer token. For OAuth-enabled clients, use the canonical endpoint URL with resource metadata discovery and complete owner consent in the relay browser. The server implements SDK 2025-11-25-compatible Streamable HTTP and OAuth DCR. OAuth registrations and tokens are transient, while manual client credential hashes and device registrations can survive relay restart when `OR_STATE_FILE` is set. Revoke a device in either UI to deny new calls. Stop the agent to take it offline without revocation. Use separate private state files for separate relay instances. A state-file lock prevents two live relays from sharing state. If a relay crashes, verify that the original process has stopped before removing its stale `.lock` file.

## MCP clients

The local installation commands were checked against the installed Codex CLI help. Example commands for the user's own configuration (run only where you intend to register the server):

```sh
codex mcp add or --env OR_WORKSPACE=/absolute/path/to/workspace -- node /absolute/path/to/OR/src/cli.mjs
codex mcp add or-remote --url https://relay.example/mcp/DEVICE_ID --bearer-token-env-var OR_CLIENT_TOKEN
```

Other MCP clients can configure a stdio command of `node` with argument `/absolute/path/to/OR/src/cli.mjs` and `OR_WORKSPACE` in the child's environment, or a Streamable HTTP URL with a scoped Bearer credential or supported OAuth flow. The integration tests use the official TypeScript SDK client. Actual Codex and third-party web client sessions and marketplace approval remain unverified.

## Native macOS application

With Node.js 22.18 or newer and Apple's Swift command-line tools installed, run `npm run package:mac -- --smoke` on macOS. This builds an ad-hoc-signed `OR.app` in an ignored build directory with the locked JavaScript runtime dependencies. Open the bundle, choose a workspace and explicitly enable write or terminal access if needed. The native WebKit window shows the original local device UI. It starts a loopback service with a fresh in-memory access token and stops that service when the app closes. The native app uses an installed Node executable (standard Homebrew/system installation locations or `OR_NODE_PATH`). The native UI currently requires fresh pairing after an app restart; CLI/desktop-service mode supports encrypted persistent identity. `--ui-smoke` additionally verifies the actual WebKit UI in a synthetic test mode.

The bundle is a development artifact with an ad-hoc signature. Apple Developer ID signing, notarization, distribution installer and native Windows/Linux desktop bundles remain release gates.
