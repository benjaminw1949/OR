# Contributing

Install Node.js 22.18 or newer. Run `npm ci --ignore-scripts`, `npm test`, `npm audit --omit=dev` and `npm run package`. Keep fixture data synthetic and use the ignored `.or-local` directory for generated state, test keys and packages.

Document new tools against the parity matrix and preserve the MIT notices for imported code. Include an acceptance test for security boundaries and a reproducible command for any claimed behavior. Review tracked changes for secrets and private paths before publishing. Prefer explicit permissions and narrowly scoped device operations.

Open issues for bugs or feature proposals. Use private reporting for vulnerabilities as described in SECURITY.md.
