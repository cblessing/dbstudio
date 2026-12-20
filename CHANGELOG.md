# Changelog

All notable changes to **Database Studio** will be documented in this file.

## [1.5.5] - Pre-Release

### Fixed
- **Connection Test Result Auto-Scroll**: Clicking **Test** in the connection editor modal now automatically scrolls the status banner into view when a test starts or finishes so results are no longer hidden below the fold on long forms (such as SSH bastion configurations).

## [1.5.4] - Pre-Release

### Fixed
- **Credential Loading & Honest Save Verification**:
  - Added `getSshSecret` / `getLiveConnectionSshSecret` RPC and updated **Edit Connection Settings** so saved SSH bastion passwords and key passphrases pre-load and reveal cleanly alongside the DB password.
  - Cached secrets loaded from VS Code `SecretStorage` inside `LiveConnectionService` so repeated queries avoid unnecessary keychain reads while still preserving existing secrets when saving blank fields.
  - Replaced `persistLiveConnectionAndSchema`'s silent failure swallow with `persistAndVerifyLiveConnection`, which tests connectivity on Save: failed auth/SCRAM/network tests now save the connection as **`disconnected`** and show an error notification instead of falsely displaying **`connected`** with empty schemas.

## [1.5.3] - Pre-Release

### Added
- **Reactive Live-Connection Status & Stale Indicator**:
  - Live database connections now update reactively on every query, table fetch, and schema refresh: successful operations (and server-side SQL errors) refresh `lastVerifiedAt` and keep the dot green, while transport/network/auth errors immediately mark the connection **`disconnected`**.
  - Added a solid **yellow `stale` indicator** (without pulsing) in both the Database Navigator and Status Bar when a connected network database has not been verified for **15 minutes**, keeping the tree expanded.
  - Expanding a collapsed stale connection lazily re-verifies it quietly in the background without popping intrusive error dialogs.

## [1.5.2] - Pre-Release

### Fixed
- **Startup Live-Connection Verification & Schema Refresh**:
  - Live network database connections persisted with `status: 'connected'` now start in **`connecting`** state on extension activation instead of falsely displaying stale connected badges or cached empty schemas.
  - The extension host tests each previously connected live connection in parallel on startup, introspects its live schema on success, marks unreachable connections **`disconnected`**, and skips overriding any connection the user manually changes mid-probe.
  - Added a **`webviewReady`** sync handshake so webviews immediately receive any startup verification results that completed before mounting.

## [1.5.1] - Pre-Release

### Changed
- **Standard Database Navigator Collapse/Expand Defaults & `Alt+Click` Recursion**:
  - Never-expanded schemas (`main`, `public`, etc.) and object groups (`Tables`, `Collections`, `Keyspace`) now start collapsed so expanding unfolds one level at a time.
  - Normal collapse and re-expand of a parent node preserves the expanded/collapsed state of its children, while **Collapse All** resets all tree states so subsequent expansions start fresh and collapsed.
  - Added **`Alt+Click`** on connections, schemas, and object groups (`Tables`, `Views`, etc.) to recursively expand or collapse their entire subtree.

## [1.5.0] - Pre-Release

### Added
- **Universal Database Script Support, Dialect Detection & Run CodeLens (#1)**:
  - Added **Open `.sql`** and **Save `.sql`** toolbar actions in the SQL Console (using native VS Code file dialogs/filesystem APIs when hosted, with browser file input/download fallback) supporting SQL dialects, Redis, and MongoDB scripts.
  - Added **`Run on <connection>`** | **`Change connection`** | **`Explain`** CodeLens actions (Run + Change connection only for Redis/MongoDB, updating live when the target connection changes) across all supported database file extensions (`.sql`, `.dsql`, `.plsql`, `.pls`, `.pks`, `.pkb`, `.pck`, `.pgsql`, `.psql`, `.mysql`, `.tsql`, `.bqsql`, `.chsql`, `.redis`, `.mongodb`, `.mql`, `.mongodb.js`) and language IDs (`sql`, `plsql`, `oraclesql`, `oracle`, `pgsql`, `postgres`, `postgresql`, `mysql`, `tsql`, `mssql`, `sqlite`, `duckdb`, `clickhouse`, `snowflake`, `bigquery`, `redshift`, `redis`, `mongodb`), plus **`Run SQL File / Selection`** and **`Select Connection for SQL File`** buttons in the `editor/title` bar.
  - Added dialect detection from file extension, language ID, and high-confidence content heuristics (PL/SQL, PostgreSQL, T-SQL) with a **non-blocking warning-colored status bar alert** (e.g., `Warning: PL/SQL detected for MS SQL connection`) using `statusBarItem.warningBackground` when the active connection conflicts with the detected file type.
  - Added dialect-aware statement splitting for PL/SQL `BEGIN ... END;` blocks, Oracle `q'[...]'` quotes, standalone `/` and T-SQL `GO` batch separators, Redis line commands, and MongoDB JSON command objects.
  - Added a status bar connection picker (`database-studio.selectSqlConnection`) persisted in `globalState` that prioritizes recommended connections for the detected dialect and updates immediately when files open, edit, or switch tabs.
  - Reuses a side-by-side results panel (`ViewColumn.Beside`) when running or explaining statements from database script files.
  - Added context-aware **Connect / Disconnect** hover icon buttons on root connection rows (with a visible spinner while connecting) and corresponding **Connect** / **Disconnect** actions in the connection right-click context menu, with inline error banners (including an **Edit Settings** action) and VS Code error notifications when a connection attempt fails.
  - Persists Database Navigator expanded/collapsed tree state across VS Code window reloads (`globalState`) and standalone browser reloads (`localStorage`), removing the forced auto-expansion of the first connection on reload.

### Fixed
- **SQL Server (`mssql`) Loading in Packaged VSIX**: Replaced the externalized `@azure/identity` require inside `tedious` with a lightweight build-time stub so SQL Server connections work without `node_modules/` in installed VSIX packages.
- **Redis Failed-Connection Cleanup**: Disabled infinite `ioredis` retries (`retryStrategy: () => null`), attached an error listener, and moved `connect()` inside `try/finally` so failed Redis connects close cleanly without leaking sockets or unhandled error events.

## [1.4.0] - Stable Release

Promotes all verified features and hardening from the `1.3.0` pre-release channel.

### Added
- **DBeaver-Style Staged Data Grid Editing (#7)**: Bottom status bar **Save**, **Cancel**, **Edit Cell**, **Add Row**, **Duplicate Row**, and **Delete Row** controls (disabled until a cell is selected in an editable grid), cell right-click **Edit Cell**, `onBlur` auto-staging, and `Tab` / `Shift+Tab` cell navigation.
- **Safer Database Navigator Click Behavior**: Single-clicking Tables, Views, or Routines expands/collapses columns inline without auto-running queries; double-click or hover/context-menu actions open Data or SQL Console tabs.

### Fixed
- **Cross-Webview ContextMenu Dismissal**: Right-click popups now close automatically on `window.blur`, outside `focusin`, `visibilitychange`, and capture-phase `mousedown`.
- **Embedded SQLite Persistence & Cross-Connection Isolation**: Resolved SQLite assets via `document.baseURI`, added deterministic `ddlHistory` replay inside `databaseManager.init()` with `globalState` persistence, isolated embedded SQLite instances and DDL history per `connectionId`, scoped Navigator DDL and `Edit Columns` to the clicked connection, prevented live DB and failed queries from leaking into SQLite history, and cleared stale SQL Console results when switching connections.

## [1.3.0] - Pre-Release

### Added
- **DBeaver-Style Staged Data Grid Editing (#7)**:
  - Removed **Add Row**, **Delete**, and **Copy** from the top results toolbar (keeping Search, Refresh, and Export; copy remains available via right-click cell/row context menu).
  - Added **Save**, **Cancel**, **Edit Cell**, **Add Row**, **Duplicate Row**, and **Delete Row** controls to the bottom status/action bar — disabled by default until a cell is selected in an editable grid (`TableDetailsView` or single-table `SELECT` queries in SQL Console).
  - Added **Edit Cell** to the cell right-click context menu, `onBlur` auto-staging, and `Tab` / `Shift+Tab` cell navigation.
  - Staged inline cell edits, schema-default/auto-increment **Add Row**, auto-increment-aware **Duplicate Row**, and **Delete Row** locally with visual indicators and an unsaved change counter before committing on **Save** (with error surfacing & automatic table refresh) or discarding on **Cancel**.
- **Safer Database Navigator Click Behavior**: Single-clicking Tables, Views, or Routines no longer auto-runs queries — single-click expands/collapses columns inline, while double-click (or hover/context-menu actions) opens Data or SQL Console tabs.

### Fixed
- **Context Menu Dismissal**: Right-click popups now close automatically on `window.blur`, outside `focusin`, `visibilitychange`, and capture-phase `mousedown` across VS Code webview panels.
- **Embedded SQLite Persistence & Cross-Connection Isolation**: Resolved SQLite assets via `document.baseURI`, replayed per-connection `ddlHistory` deterministically inside `databaseManager.init()`, persisted history in `globalState`, isolated embedded SQLite instances per `connectionId`, scoped Navigator DDL & `Edit Columns` to the clicked connection, prevented live DB and failed queries from leaking into SQLite history, and cleared stale SQL Console results when switching connections.

## [1.2.0] - Stable Release

Promotes all verified fixes and hardening from the `1.1.x` pre-release channel after completing the full 45-point v1 functional regression suite (#4).

### Fixed
- **WSL & Remote Data Export**: Switched file export writes from synchronous `fs.writeFileSync` to VS Code's async `vscode.workspace.fs.writeFile` with a safe `os.homedir()` fallback when no workspace folder is open, plus `BigInt`- and circular-reference-safe JSON serialization.
- **SQL Console View Query Freeze (#6)**: Fixed an infinite auto-execute loop in `SqlEditor` when opening views or tables via `SELECT * FROM ...`, stabilized `TableDetailsView` data loading, and fixed unhandled `Error: Webview is disposed` errors when closing SQL Console or ER Diagram tabs.
- **Primary-Key Row Updates & Deletes**: Replaced `LIMIT 1 OFFSET` row targeting with primary-key `WHERE` clauses (`buildUpdateRowSql`, `buildDeleteRowSql`) so inline edits and row deletes always modify the exact selected row across all SQL dialects, and automatically refresh `TableDetailsView` after mutations.
- **Read-Only SQL Console Grid & Clipboard Guard**: Disabled inline double-click cell editing and hid **Add Row** / **Duplicate Row** controls on read-only SQL Console result grids, and guarded `navigator.clipboard.writeText` rejections cleanly.

### Testing & CI/CD
- Added 5-layer automated regression suite: ESLint/TypeScript (`npm run lint`), 81 unit tests with coverage (`npm test` / `npm run test:coverage`), 14 live multi-database + SSH bastion integration tests (`npm run test:integration`), 17 Playwright UI E2E tests (`npm run test:ui`), and 2-launch isolated VS Code extension host tests (`npm run test:vscode`).
- Automated VS Code Marketplace publishing via GitHub Actions OIDC Trusted Publishing (`.github/workflows/ci.yml`).

## [1.1.2] - Pre-Release

### Fixed
- **Primary-Key Row Updates & Deletes**: Replaced `LIMIT 1 OFFSET` row targeting with primary-key `WHERE` clauses (`buildUpdateRowSql`, `buildDeleteRowSql`) so inline edits and row deletes always modify the exact selected row across all SQL dialects, and automatically refresh `TableDetailsView` after mutations.
- **Read-Only SQL Console Grid**: Disabled inline double-click cell editing and hid **Add Row** / **Duplicate Row** controls on read-only SQL Console result grids.
- **Clipboard Rejection Guard**: Handled `navigator.clipboard.writeText` rejections cleanly to prevent unhandled promise errors in restricted contexts.

### Testing
- Expanded Playwright UI E2E suite to **17 tests** covering full Data Grid CRUD, multi-page pagination, Edit Columns, Truncate Table, Command Palette, keyboard shortcuts, and read-only grid guards.
- Added unit tests for `liveBridge`, `rpcHandler`, `exportData`, and `tableManagement` (80 unit tests total) plus `npm run test:coverage`.

## [1.1.1] - Pre-Release

### Fixed
- **SQL Console View Query Freeze (#6)**: Fixed an infinite auto-execute loop in `SqlEditor` when opening views or tables via `SELECT * FROM ...` that caused VS Code to become unresponsive, and aligned auto-execute loading/Stop state with manual execution.
- **Table Details Redundant Refetch**: Stabilized `TableDetailsView` data loading using a callback ref and added proper loading state on initial open.
- **Webview Panel Disposal**: Fixed an unhandled `Error: Webview is disposed` error when closing SQL Console or ER Diagram editor tabs.

## [1.1.0] - Pre-Release

### Fixed
- **WSL & Remote Data Export**: Switched file export writes from synchronous `fs.writeFileSync` to VS Code's async `vscode.workspace.fs.writeFile`, added a safe `os.homedir()` fallback when no workspace folder is open, and wrapped save dialog handling in `try/catch` so exports work reliably in WSL, Remote-SSH, and Dev Containers.
- **Safe Result Serialization & UI Feedback**: Added `BigInt`- and circular-reference-safe JSON serialization for CSV/JSON/SQL/Markdown exports and non-blocking UI status feedback in the result grid.

## [1.0.1] - Bug Fix Release

### Fixed
- **Connection Persistence Across Restarts**: Connection profiles are now persisted in VS Code `globalState` (stripped of passwords and SSH secrets, which remain in `SecretStorage`) and automatically restored along with live driver registrations when reopening VS Code.

## [1.0.0] - Initial Release

### Added
- **Universal Live Drivers**: Support for PostgreSQL, MySQL, MariaDB, Microsoft SQL Server, Oracle (Thin Mode), ClickHouse, MongoDB, Redis, DuckDB, and embedded SQLite.
- **SSH Tunnel (Bastion Host)**: Built-in SSH port forwarding for all network databases with Private Key, SSH Agent, and Password authentication.
- **Security**: OS-backed credential persistence via VS Code `SecretStorage`, TLS/SSL toggles with self-signed certificate option, and Connection URI parsing/copying.
- **Database Navigator**: Multi-schema introspection and grouping, engine-accurate object folders (`Tables`, `Collections`, `Keyspace`, `Views`, `Procedures`, `Functions`, `Packages`), Oracle-maintained table visibility toggle, hover shortcuts, and confirmation dialogs for destructive actions.
- **SQL Console**: Dialect-aware autocomplete, SQL formatting, selection execution, and live `EXPLAIN` execution plan visualization.
- **Paginated Data Grid**: Automatic 1,000-row batch pagination on both local and live SQL connections, configurable page sizes (`10`, `25`, `50`, `100`, `500`, `1000`), inline editing, and CSV/JSON/SQL/Markdown export.
- **Visual Tools & Theming**: Visual Table Designer, interactive schema ER Diagram viewer, and full VS Code Dark, Light, and High Contrast theme support.
