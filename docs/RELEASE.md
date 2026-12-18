# Build and release process

`npm ci --ignore-scripts` installs the locked graph. `npm test` exercises isolated synthetic data. `npm audit --omit=dev` checks runtime advisories. `npm run package` stages the reviewed source and includes an npm shrinkwrap for locked installation, then creates an archive under ignored `.or-local/package`. No publish command is run. Install the extracted archive with `npm ci --ignore-scripts` and launch `node src/cli.mjs` or use its npm bin declaration.

For a future release, complete the parity and security gates, verify platform-specific native results and actual client interoperability, review changes and scanned package contents independently, generate a fresh SBOM and update the public evidence and changelog. Only then create a reviewed version tag, build a reproducible artifact and publish it with the owner's authorization. Do not represent marketplace approval or production readiness before those external checks pass.
