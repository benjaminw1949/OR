# Source provenance

The public upstream reference is [DesktopCommanderMCP](https://github.com/wonderwhy-er/DesktopCommanderMCP), pinned to [31b85a4d8aee5ff63b35ba0b48a6de2d958ee410](https://github.com/wonderwhy-er/DesktopCommanderMCP/tree/31b85a4d8aee5ff63b35ba0b48a6de2d958ee410). Its LICENSE was retrieved directly by immutable revision and confirms MIT. The original copyright and license are preserved in `licenses/DesktopCommanderMCP-MIT.txt`.

OR is independent. Public product documentation provides functional reference for remote workflows. OR develops its own relay, device agent and management interface. New OR code is MIT licensed.

## Imported implementation

`src/vendor/lineEndingHandler.ts` is the upstream `src/utils/lineEndingHandler.ts` at the pinned commit, with trailing whitespace removed. OR uses `detectLineEnding` and `normalizeLineEndings` for exact edits. The MIT notice above applies. The upstream `package.json`, lockfile (lockfile v3, 1,087 package records), `src/server.ts`, tool schemas, local file handlers and tests inventory were inspected. The upstream dependency graph includes MIT, BSD, ISC, Apache-2.0, LGPL and other license expressions. OR has its own much smaller package graph and does not redistribute that complete upstream dependency tree.

`src/vendor/documents/{base,docx,excel}.ts` derive from the corresponding upstream `src/utils/files/` modules. Adaptations use type-only local imports and Node's cached package loading, remove an upstream-specific client reference and an inapplicable terminal hint, and remove the temporary path from spreadsheet responses. OR invokes these handlers against isolated scratch copies, bounds ZIP expansion, limits worker time and memory, and atomically commits successful document mutations. The original MIT notice applies.

OR uses PizZip under its offered MIT license, ExcelJS (MIT), unpdf (MIT) and pdf-lib (MIT). Dependency overrides select patched versions of UUID, unzipper and glob. The package lock and [SBOM](SBOM.cyclonedx.json) enumerate the runtime package graph; dual-licensed MIT alternatives are selected. Installation retrieves packages with their own notices. The OR source distribution includes the upstream MIT notice.

The checked-out upstream repository contains 1,490 commits reachable from the pin. Original Git blob identifiers are `7df95b4d42b57c20113f36c4c4a9c34c707d5e14` (line endings), `2801631c033541c3085b705fd5d645c7701155f1` (file interfaces), `e38de23aeb5af10e08da0073df18c2ef1db84c0f` (DOCX) and `ac10ecc3ca19fd6a627824e97b0486d9639b160a` (XLSX). Public upstream history remains available at the pinned links above. The selected MIT source imports are traceable to those blobs and preserved with their license; the independently developed OR history begins with its own bootstrap commit.

The native macOS bundle preserves the installed npm packages' license/README files and OR's `licenses/` directory. Four nested isarray packages carry their MIT notice in README.md. Saxes 5.0.1's npm archive omits a separate license file; its ISC and historic MIT notices are retained in `licenses/Saxes-5.0.1-ISC.txt`, retrieved from [the exact upstream release](https://github.com/lddubeau/saxes/blob/v5.0.1/LICENSE). The bundle uses the user's installed Node runtime and does not redistribute it.

`src/vendor/fuzzySearchCore.ts` is the upstream `src/tools/fuzzySearchCore.ts` (blob `22a6b541744ccfa732eb22e601afe524c1811078`) with trailing whitespace removed. OR uses its MIT-licensed algorithm and MIT-licensed fastest-levenshtein 1.0.16 for bounded suggestions when an exact edit cannot be located. A time- and memory-limited worker returns the suggestion without applying a fuzzy mutation or recording file content in audit.
