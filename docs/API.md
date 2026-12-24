# RepoLens REST API Reference

Base URL (local development / production same-origin): `/api`

All `/api/reports*` endpoints share:
- **Session cookie (`repolens_sid`)**: Automatically issued as `HttpOnly; SameSite=Lax; Path=/` (and `Secure` when `NODE_ENV=production`). Never returned in JSON bodies.
- **Origin / CSRF protection**: State-changing requests (`POST`, `DELETE`) reject `Sec-Fetch-Site: cross-site` and mismatched `Origin` headers with `403 FORBIDDEN_ORIGIN`.
- **Rate limiting**: Default `20` analyze/reanalyze requests per minute and `120` general report requests per minute per session, returning `429 RATE_LIMIT_EXCEEDED` with `Retry-After`.
- **Error envelope** (`4xx` / `5xx`):
  ```json
  {
    "ok": false,
    "success": false,
    "error": {
      "code": "INVALID_REPOSITORY",
      "message": "Enter a valid public GitHub repository."
    }
  }
  ```

---

## Endpoints

### 1. `GET /api/health`
Process liveness check (independent of MongoDB).
- **200 OK**: `{ "ok": true, "service": "repolens", "status": "alive", "timestamp": "...", "uptimeSeconds": 12 }`

### 2. `GET /api/ready`
Database readiness check.
- **200 OK** when MongoDB `readyState === 1`; **503 Service Unavailable** otherwise.

---

### 3. `POST /api/reports`
Analyze the built-in 7-module sample or a public GitHub repository and persist the derived report when MongoDB is connected.

- **Request body (`sample`)**:
  ```json
  { "source": "sample" }
  ```
- **Request body (`github`)** (`https://github.com/owner/repo[.git][/]` or `owner/repo`):
  ```json
  {
    "source": "github",
    "repositoryUrl": "https://github.com/Areeb8792/Alg-eCom"
  }
  ```
- **201 Created** (persisted in MongoDB) or **200 OK** (`saved: false` transient fallback when MongoDB is unavailable):
  ```json
  {
    "success": true,
    "data": {
      "id": "6769a2f00000000000000001",
      "source": "github",
      "saved": true,
      "repository": {
        "owner": "Areeb8792",
        "name": "Alg-eCom",
        "fullName": "Areeb8792/Alg-eCom",
        "url": "https://github.com/Areeb8792/Alg-eCom",
        "defaultBranch": "main",
        "commitSha": "fc5645dab0ae1ca25f4fa8ead0891be555f4d5fc",
        "primaryLanguage": "TypeScript",
        "isPrivate": false,
        "description": null
      },
      "analysis": { "nodes": [], "edges": [], "cycles": [], "stats": {} },
      "coverage": {
        "complete": false,
        "totalTreeEntries": 376,
        "supportedSourceFiles": 78,
        "analyzedFiles": 30,
        "skippedFiles": 48,
        "limitReached": ["maxFiles=30"],
        "partialReason": "Partial coverage (30 of 78 supported files analyzed): ..."
      },
      "engineVersion": "2.0.0",
      "analyzedAt": "2026-12-23T15:12:08.000Z",
      "analysisDurationMs": 42,
      "expiresAt": "2026-12-30T15:12:08.000Z"
    },
    "warnings": [
      "Partial coverage (30 of 78 supported files analyzed): 48 file(s) skipped due to maxFiles=30. Unresolved relative imports may reference omitted files."
    ]
  }
  ```

---

### 4. `GET /api/reports?page=1&limit=10`
List lightweight saved report summaries owned by the caller's session, sorted newest first. Excludes `analysis` graph payloads.
- **Query bounds**: `page >= 1` (`default 1`), `1 <= limit <= 20` (`default 10`).
- **200 OK**:
  ```json
  {
    "success": true,
    "data": {
      "items": [
        {
          "id": "6769a2f00000000000000001",
          "source": "sample",
          "repositoryName": "sample-checkout",
          "repositoryFullName": "repolens/sample-checkout",
          "commitSha": "sample-fixture-v1",
          "analyzedAt": "2026-12-23T15:12:08.000Z",
          "fileCount": 7,
          "edgeCount": 7,
          "cycleCount": 1,
          "coverageComplete": true,
          "analyzedFiles": 7,
          "supportedSourceFiles": 7,
          "analysisDurationMs": 8
        }
      ],
      "page": 1,
      "limit": 10,
      "total": 1,
      "totalPages": 1
    },
    "warnings": []
  }
  ```
- **503 Service Unavailable** (`DATABASE_UNAVAILABLE`) if MongoDB is disconnected.

---

### 5. `GET /api/reports/:id`
Retrieve the full saved `ReportDetail` for `:id` (valid 24-hex ObjectId) if owned by the current session and unexpired.
- **200 OK**: `ApiSuccessResponse<ReportDetail>`
- **400 Bad Request**: `INVALID_REPORT_ID`
- **404 Not Found**: `REPORT_NOT_FOUND` (missing, expired, or owned by another session)
- **503 Service Unavailable**: `DATABASE_UNAVAILABLE`

---

### 6. `GET /api/reports/:id/impact?file=pricing.ts`
Compute reverse-import impact using `computeReverseImpact()` against the stored report without re-fetching GitHub or re-parsing files.
Also accepts `:id = sample` or `sample-transient` so sample impact tracing continues working when MongoDB is unavailable.
- **Query**: `file` (required, 1–500 chars, URL-encoded repository-relative path).
- **200 OK**:
  ```json
  {
    "success": true,
    "data": {
      "reportId": "6769a2f00000000000000001",
      "source": "sample",
      "saved": true,
      "impact": {
        "target": "pricing.ts",
        "direct": [],
        "indirect": [],
        "directPaths": ["Cart.tsx", "Checkout.tsx", "tax.ts"],
        "indirectPaths": ["App.tsx", "analytics.ts"],
        "excludedSelf": true,
        "truncated": false,
        "note": "Static import evidence only; not a runtime guarantee."
      }
    },
    "warnings": []
  }
  ```
- **400 Bad Request**: `INVALID_REPORT_ID`, `VALIDATION_ERROR`, `INVALID_FILE_PATH`
- **404 Not Found**: `REPORT_NOT_FOUND`, `FILE_NOT_FOUND`

---

### 7. `DELETE /api/reports/:id`
Delete a saved report owned by the caller's session.
- **204 No Content** on deletion; **404 `REPORT_NOT_FOUND`** if missing, expired, or owned by another session.

---

### 8. `POST /api/reports/:id/reanalyze`
Reanalyze a saved `github` report against the latest commit on its default branch, saving a new snapshot and preserving the original report.
- **201 Created** (or **200 OK** transient fallback if DB offline)
- **400 Bad Request**: `CANNOT_REANALYZE_SAMPLE` if `:id` is a `sample` report

---

## Machine-Readable Error Codes

| HTTP | Code | Meaning |
|---|---|---|
| `400` | `VALIDATION_ERROR` / `INVALID_JSON` | Malformed JSON, missing/extra fields, bad query args |
| `400` | `INVALID_REPOSITORY` | Non-GitHub, non-HTTPS, or malformed repo URL |
| `400` | `INVALID_REPORT_ID` / `INVALID_FILE_PATH` | Invalid ObjectId or escaping/empty file path |
| `400` | `EMPTY_REPOSITORY` / `NO_SUPPORTED_FILES` | No commits or no `.js/.jsx/.ts/.tsx` files |
| `400` | `CANNOT_REANALYZE_SAMPLE` | Reanalyze attempted on built-in sample report |
| `403` | `FORBIDDEN_ORIGIN` | Cross-site `Origin` or `Sec-Fetch-Site: cross-site` |
| `403` | `PRIVATE_REPOSITORY` / `GITHUB_FORBIDDEN` | Private repository or denied upstream access |
| `404` | `REPOSITORY_NOT_FOUND` / `REPORT_NOT_FOUND` / `FILE_NOT_FOUND` | Missing/inaccessible resource |
| `413` | `FILE_SIZE_LIMIT_EXCEEDED` / `PAYLOAD_BUDGET_EXCEEDED` / `REPORT_TOO_LARGE` / `UPSTREAM_RESPONSE_TOO_LARGE` | Safety size limits exceeded |
| `429` | `RATE_LIMIT_EXCEEDED` / `GITHUB_RATE_LIMIT` | Local session limiter or GitHub rate limit |
| `502` | `UPSTREAM_GITHUB_ERROR` / `UPSTREAM_REDIRECT_BLOCKED` | Upstream GitHub failure or blocked redirect |
| `503` | `DATABASE_UNAVAILABLE` | MongoDB connection unavailable for saved history |
| `504` | `GITHUB_TIMEOUT` | GitHub retrieval exceeded configured timeout |

## GitHub sign-in

- GET /api/auth/me returns { enabled, login } with a nullable GitHub handle. Guest-only installations expose only this auth endpoint.
- GET /api/auth/github starts the browser redirect with random state, browser binding and S256 PKCE.
- GET /api/auth/github/callback consumes the grant once and redirects to /?auth=success on success or /?auth=failed or /?auth=cancelled on failure. Exclude callback query strings from proxy and monitoring logs.
- POST /api/auth/logout requires the configured Origin and X-RepoLens: logout. Returns 204 after revoking this browser's account session. Other devices stay signed in.

All report routes enforce the active account owner when authenticated. Guests retain their separate browser history. A rejected account session can return 401 and an unreachable account store can return 503. Reload to refresh identity.
