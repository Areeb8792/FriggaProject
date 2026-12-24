# RepoLens Database & Session Ownership Design

## Engine & Connection

- **Database**: MongoDB 7 (local disposable rootless Podman container `repolens-mongo` on `127.0.0.1:27017`)
- **ODM**: Mongoose (`server/src/db.ts`, `server/src/models/Report.ts`)
- **Collection**: `reports`

Startup continues cleanly when `MONGODB_URI` is unset or unreachable; `GET /api/ready` reports `503` (`disconnected`) and `POST /api/reports` (`source: "sample"`) returns `200` with `saved: false`.

---

## `Report` Document Schema

| Field | Type | Notes |
|---|---|---|
| `_id` | `ObjectId` | MongoDB primary key |
| `sessionHash` | `String` (required) | SHA-256 hex digest of the `HttpOnly` `repolens_sid` cookie |
| `source` | `'sample' \| 'github'` | Analysis origin |
| `repository` | Subdocument | `owner`, `name`, `fullName`, `url`, `defaultBranch`, `commitSha`, `primaryLanguage`, `isPrivate: false`, `description` |
| `analysis` | `AnalysisResult` | Derived `nodes`, `edges`, `cycles`, diagnostics, warnings, `stats` only |
| `coverage` | `CoverageMetadata` | Tree/file counts, skip reasons, limit flags, rate-limit metadata |
| `engineVersion` | `String` | Analyzer contract version (`2.0.0`) |
| `analyzedAt` | `Date` | Analysis timestamp |
| `analysisDurationMs` | `Number` | Static analysis duration in milliseconds |
| `expiresAt` | `Date` (required) | `analyzedAt + REPORT_TTL_DAYS` (default 7 days) |
| `createdAt`, `updatedAt` | `Date` | Managed by Mongoose `timestamps: true` |

### Never Stored
- Raw repository source file contents
- GitHub personal access tokens (`GITHUB_TOKEN`) or credentials
- Raw `repolens_sid` session tokens (only SHA-256 `sessionHash` is persisted)
- Internal TypeScript AST (`ts.Node`, `ts.SourceFile`) objects

Document size is checked before `save()` against `MAX_REPORT_DOCUMENT_BYTES` (`4 MiB`), returning `413 REPORT_TOO_LARGE` if exceeded.

---

## Indexing & Retention Strategy

Defined in [server/src/models/Report.ts](../server/src/models/Report.ts):
1. `{ sessionHash: 1, createdAt: -1 }` — Fast session-scoped paginated history queries (`GET /api/reports`), returning newest reports first without fetching `analysis` graph data (projection excludes full `analysis` payload except `analysis.stats`).
2. `{ 'repository.owner': 1, 'repository.name': 1, 'repository.commitSha': 1 }` — Repository identity and commit SHA lookup index.
3. `{ expiresAt: 1 }` with `{ expireAfterSeconds: 0 }` — MongoDB TTL index for automatic expiration cleanup.

### Ownership & Expiration Enforcement
- Every query (`find`, `findOne`, `deleteOne`) filters by `{ sessionHash, expiresAt: { $gt: now } }` directly in MongoDB so:
  - Session B cannot view, impact-query, reanalyze, or delete Session A's reports (`404 REPORT_NOT_FOUND`).
  - Expired reports immediately become inaccessible even before MongoDB's background TTL monitor deletes them.
- **Bounded Session History**: After inserting a report, `createMongooseReportStore` deletes older reports for that `sessionHash` beyond `MAX_REPORTS_PER_SESSION` (default `20`).

---

## Local Podman MongoDB Commands

```bash
# Start existing rootless container
podman start repolens-mongo

# Check status and ping
podman ps --filter name=repolens-mongo
podman exec repolens-mongo mongosh --quiet --eval "db.runCommand({ ping: 1 })"
```

## Account ownership & `User` / `OAuthSession` models

With GitHub OAuth enabled, report `sessionHash` stores either the guest browser SHA-256 cookie digest (`REPORT_TTL_DAYS`, default `7` days) or `SHA-256("github:" + githubId)` keyed by immutable numeric GitHub user ID (`ACCOUNT_REPORT_TTL_DAYS`, default `30` days). Guest and authenticated histories never merge automatically.

- **`users` collection ([server/src/models/User.ts](../server/src/models/User.ts))**: stores minimal public profile metadata (`githubId` with a unique index, `login`, nullable `name`, nullable HTTPS `avatarUrl`, `lastLoginAt`, `createdAt`, `updatedAt`). Repeated logins update the existing document so GitHub username changes preserve report ownership seamlessly.
- **`oauthsessions` collection ([server/src/auth.ts](../server/src/auth.ts))**: stores SHA-256 hashed single-use 10-minute PKCE OAuth grants (`kind: 'grant'`) and opaque hashed `repolens_acct` session tokens (`kind: 'session'`, 7-day default expiry) with MongoDB TTL cleanup and runtime expiration checks.
- **Zero token storage**: GitHub OAuth access tokens are used once during callback `GET /user` verification and immediately discarded; they are never stored in MongoDB or cookies.
