# Contributing

Thank you for helping improve `uni-app-doctor`.

1. Use Node.js 18 or newer.
2. Install with `npm install` and run `npm test` plus `npm run check`.
3. Add a focused `node:test` fixture for every new rule or bug fix.
4. Keep the scanner read-only and dependency-free at runtime.
5. Diagnostics must use relative paths and must never include source snippets, configuration values, environment variables, or credentials.
6. Use `error` only for configurations that are clearly broken. Use `warning` when custom tooling or framework behavior could make the configuration valid, and `info` for detected context.

Please keep pull requests small and explain the uni-app layout and build targets covered by the change.
