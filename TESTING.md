# Testing Guide — Database Studio

This guide documents all testing layers, isolation practices, and step-by-step procedures for verifying **Database Studio**.

## Testing Layers Overview

| Layer | Command | Scope | Requires Containers / VS Code? |
|---|---|---|---|
| **1. Static Analysis** | `npm run lint` | TypeScript strict type-checking (`tsc --noEmit`) + ESLint (complexity `<= 10`, file length `< 500` lines) | No |
| **2. Unit & Component Logic** | `npm test` | Fast deterministic tests for SQL dialect translation, pagination, EXPLAIN parsers, connection URI/profile sanitization, export helpers, and extension activation/persistence | No |
| **3. Live DB Integration** | `npm run test:integration` | Real `LiveConnectionService` tests against local Podman DB containers + SSH bastion + embedded SQLite (connect, schema introspection, queries, `EXPLAIN`, DDL round-trip) | Podman containers (`compose.yaml`) — auto-skips stopped containers unless `INTEGRATION_STRICT=1` |
| **4. Webview UI E2E** | `npm run test:ui` | Playwright headless Chromium tests exercising connection creation/deletion, confirmation dialogs, SQL Console execute/format/EXPLAIN/error handling, Data Grid search/sort/copy/CSV export, ER Diagram, and VS Code Dark/Light/High-Contrast themes | No (runs against local `vite preview`) |
| **5. Isolated VS Code Host E2E** | `npm run test:vscode` | `@vscode/test-electron` running in a disposable `--user-data-dir` and `--extensions-dir` to test real VS Code activation, command registration, Webview panel opening, and `vscode.workspace.fs` file export round-trip | Downloads disposable VS Code binary into `.vscode-test/` (cached after first run) |

---

## Running Fast Local Checks (Always Run Before Committing)

```powershell
npm run lint
npm run build
npm test
```

These run automatically in GitHub Actions (`.github/workflows/ci.yml`) on every push and pull request to `main` and `pre-release`.

---

## Running Layer 3: Live Database Integration Tests

The live integration suite (`tests/integration/liveDrivers.integration.test.ts`) reads connection targets from `podman-connections.json` and reads the local dev password from `DB_DEV_PASSWORD` (in your shell environment or local `.env` file).

### 1. Configure `.env`
Copy `.env.example` to `.env` (git-ignored) and set `DB_DEV_PASSWORD`:
```ini
DB_DEV_PASSWORD=YourLocalDevPassword1!
```

### 2. Start Desired Podman Containers
Start all containers (or only the specific engines you want to test):
```powershell
podman compose up -d
# Or start a subset, e.g.:
podman compose up -d postgres mariadb redis
```

### 3. Run the Integration Suite
- **Flexible mode** (runs against any currently running containers, skips stopped ones):
  ```powershell
  npm run test:integration
  ```
- **Strict mode** (fails if *any* profile in `podman-connections.json` is unreachable — use for full regression sign-off):
  ```powershell
  $env:INTEGRATION_STRICT="1"; npm run test:integration; Remove-Item Env:INTEGRATION_STRICT
  ```

### What Each Engine Test Verifies
1. **Connection & SecretStorage**: Saves profile + secret, runs `testConnection()`, verifies success and version metadata.
2. **Schema Introspection**: Runs `introspectSchema()` and verifies structured table/collection/keyspace results.
3. **Live Query Execution**: Executes a dialect-appropriate smoke query (`SELECT 1`, `SELECT 1 FROM DUAL`, `PING`, `db.getCollectionNames()`).
4. **Live `EXPLAIN`**: Runs `{ explain: true }` on PostgreSQL, MySQL, MariaDB, and ClickHouse and verifies execution plan steps are parsed.
5. **DDL & DML Round-Trip**: Creates a temporary table `dbstudio_it_smoke`, inserts a row, queries it back, and drops the table in `finally`.
6. **Cleanup**: Deletes the connection and verifies credentials are removed.

---

## Running Layer 4: Webview UI E2E Tests (Playwright)

```powershell
# First time only (downloads headless Chromium):
npx playwright install chromium

# Run full UI E2E regression suite:
npm run test:ui
```

Playwright automatically starts `vite preview` on `127.0.0.1:4173`, runs all specs in `tests/ui/`, and saves screenshots/traces to `test-results/` on failure.

---

## Running Layer 5: Isolated VS Code Extension Host E2E Tests

```powershell
npm run test:vscode
```

`tests/vscode/runTest.mjs` uses `@vscode/test-electron` to download a standalone VS Code binary into `.vscode-test/` (cached after the first run) and launches it with disposable `--user-data-dir`, `--extensions-dir`, and `--disable-extensions` flags. Your personal VS Code settings, extensions, `globalState`, and `SecretStorage` are never touched, and the temporary profile directory is deleted after each run.

---

## Isolation Principle (Keeping Your Dev Environment Clean)

- **Never test against your daily VS Code profile**: Layer 5 (`@vscode/test-electron`, Phase 3) launches a separate VS Code instance with temporary `--user-data-dir` and `--extensions-dir` directories under `.vscode-test/` so your personal settings, installed extensions, `globalState`, and `SecretStorage` are untouched.
- **No hardcoded secrets**: Integration tests read `DB_DEV_PASSWORD` from `.env` or environment variables and use in-memory secret storage.
- **Clean database state**: Every live SQL DDL test drops its temporary `dbstudio_it_smoke` table in a `finally` block.

---

## Manual Smoke Checklist (~5 Minutes Before Stable Releases)

Two platform-specific behaviors require a quick manual check outside automated runners:
1. **VS Code Remote - WSL Export**: In a WSL-connected VS Code window (with and without an open folder), run a query and export to CSV/JSON/SQL/Markdown to confirm the native save dialog writes cleanly across the WSL/Windows bridge.
2. **Marketplace Pre-Release Flow**: Verify `Switch to Pre-Release Version`, `Auto Update`, and `Switch to Release Version` work cleanly on a fresh Marketplace install.
