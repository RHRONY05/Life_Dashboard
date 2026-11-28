# OWASP ZAP Baseline DAST & Header Audit — 2026-11-29

- **Target:** `https://dashboard.rhrony05.me` (root) and `https://dashboard.rhrony05.me/login`
- **Scan mode:** OWASP ZAP passive baseline only (`zap-baseline.py -m 2` — spider + passive scan rules, no active attacks, no login attempt)
- **ZAP version:** `2.17.0` (`ghcr.io/zaproxy/zaproxy:stable`, digest `sha256:9624669db72f54d86c4b46a7064518bd9bf79d8c61a4c31befa9923489f328af`)
- **Date:** 2026-11-29 (UTC+6; report timestamps `2026-11-28T19:18Z`–`19:19Z`)
- **Raw reports:** Written locally to `reports/zap/` (`zap-report.{html,json}` and `zap-login-report.{html,json}`), git-ignored via `/reports` in `.gitignore`.

## 1. Scan Summary

| Scan target | URLs spidered | Passive rules passed | High | Medium | Low | Informational |
|---|---:|---:|---:|---:|---:|---:|
| `https://dashboard.rhrony05.me` | 36 | 58 | 0 | 3 | 4 | 4 |
| `https://dashboard.rhrony05.me/login` | 37 | 58 | 0 | 3 | 4 | 4 |

*(Note: ZAP CLI stdout reports `WARN-NEW: 10` because it merges COEP `90004-2` and COOP `90004-3` into one `90004` line while listing `10049-2` and `10049-3` separately. The JSON reports contain the 11 distinct alert entries detailed below.)*

## 2. ZAP Passive Alerts

| Risk (Confidence) | Plugin / Ref | Alert | Root count | Login count | Example URLs | Disposition |
|---|---|---|---:|---:|---|---|
| **Medium** (High) | `10038-1` | Content Security Policy (CSP) Header Not Set | 2 | 3 | `https://dashboard.rhrony05.me/`, `https://dashboard.rhrony05.me/login`, `https://dashboard.rhrony05.me/login?next=%2F` | **Fixed** in `next.config.ts` |
| **Medium** (Medium) | `10020-1` | Missing Anti-clickjacking Header | 2 | 3 | `https://dashboard.rhrony05.me/`, `https://dashboard.rhrony05.me/login`, `https://dashboard.rhrony05.me/login?next=%2Fsitemap.xml` | **Fixed** in `next.config.ts` (`X-Frame-Options: DENY` + CSP `frame-ancestors 'none'`) |
| **Medium** (Medium) | `10098` | Cross-Domain Misconfiguration (`Access-Control-Allow-Origin: *`) | 4 | 5 | `https://dashboard.rhrony05.me/login`, `https://dashboard.rhrony05.me/robots.txt`, `https://dashboard.rhrony05.me/_next/static/immutable/media/*.woff2` | **Accepted** (see §4) |
| **Low** (Medium) | `10021` | X-Content-Type-Options Header Missing | 5 | 5 | `https://dashboard.rhrony05.me/`, `https://dashboard.rhrony05.me/login`, `https://dashboard.rhrony05.me/favicon.ico`, `https://dashboard.rhrony05.me/robots.txt` | **Fixed** in `next.config.ts` (`nosniff`) |
| **Low** (Medium) | `10063-1` | Permissions Policy Header Not Set | 5 | 5 | `https://dashboard.rhrony05.me/`, `https://dashboard.rhrony05.me/login`, `https://dashboard.rhrony05.me/_next/static/immutable/chunks/*.js` | **Fixed** in `next.config.ts` |
| **Low** (Medium) | `90004-3` | Cross-Origin-Opener-Policy Header Missing or Invalid | 2 | 3 | `https://dashboard.rhrony05.me/`, `https://dashboard.rhrony05.me/login`, `https://dashboard.rhrony05.me/login?next=%2Fsitemap.xml` | **Fixed** in `next.config.ts` (`same-origin`) |
| **Low** (Medium) | `90004-2` | Cross-Origin-Embedder-Policy Header Missing or Invalid | 2 | 3 | `https://dashboard.rhrony05.me/`, `https://dashboard.rhrony05.me/login`, `https://dashboard.rhrony05.me/login?next=%2F` | **Accepted** (see §4) |
| **Informational** (Medium) | `10109` | Modern Web Application | 2 | 3 | `https://dashboard.rhrony05.me/`, `https://dashboard.rhrony05.me/login` | **Accepted** (fingerprint only) |
| **Informational** (Low) | `10015` | Re-examine Cache-control Directives (`public, max-age=0, must-revalidate`) | 4 | 5 | `https://dashboard.rhrony05.me/`, `https://dashboard.rhrony05.me/manifest.json`, `https://dashboard.rhrony05.me/robots.txt` | **Accepted** (see §4) |
| **Informational** (Medium) | `10050-2` | Retrieved from Cache (`Age` header) | 5 | 5 | `https://dashboard.rhrony05.me/login`, `https://dashboard.rhrony05.me/favicon.ico`, `*.woff2` | **Accepted** (Vercel CDN edge cache) |
| **Informational** (Medium) | `10049-3` / `10049-2` | Storable and Cacheable / Non-Cacheable Content | 4 / 5 | 5 / 5 | `*.css`, `*.woff2` (`max-age=31536000`); `/`, `/login`, `/sitemap.xml` (`max-age=0`) | **Accepted** (expected Next.js caching) |

## 3. Fixes Applied (`next.config.ts`)

Added `poweredByHeader: false` and a `headers()` rule matching `/:path*` in `next.config.ts`:

- `Content-Security-Policy`:
  `base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; font-src 'self'; img-src 'self' data: blob: <NEXT_PUBLIC_SUPABASE_URL origin> https:; connect-src 'self' <NEXT_PUBLIC_SUPABASE_URL origin>`
- `Strict-Transport-Security`: `max-age=63072000; includeSubDomains`
- `X-Content-Type-Options`: `nosniff`
- `X-Frame-Options`: `DENY`
- `Referrer-Policy`: `strict-origin-when-cross-origin`
- `Permissions-Policy`: `camera=(), microphone=(), geolocation=(), browsing-topics=()`
- `Cross-Origin-Opener-Policy`: `same-origin`

### Why `script-src` and `style-src` were not restricted yet
`src/app/layout.tsx` includes a small inline theme-initialization `<script>` and Next.js App Router emits inline RSC hydration scripts, while TipTap, Tailwind, Radix UI, and `CanvasImageView` use inline `style` attributes. Setting `script-src 'self'` or `default-src 'self'` without per-request nonces in `src/proxy.ts` breaks hydration; setting `'unsafe-inline'` gives false confidence. The structural directives above (`frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `font-src 'self'`, `img-src`, `connect-src`) protect against clickjacking, plugin injection, base-tag hijacking, and off-origin form posts without breaking the app.

## 4. Accepted Alerts & Rationale

- **`10098` Cross-Domain Misconfiguration (`Access-Control-Allow-Origin: *`):** Emitted by Vercel's edge/static layer on unauthenticated public/prerendered resources (`/login`, `/manifest.json`, `/robots.txt`, and immutable `.woff2` font files). Verified via `curl` that dynamic/authenticated paths (`GET /` redirect, `POST /api/mcp`, `GET /api/*`) do **not** send `Access-Control-Allow-Origin: *`. Browsers disallow credentialed cross-origin reads when `*` is used without `Access-Control-Allow-Credentials: true`, and fonts/login shell/manifest contain no private data.
- **`90004-2` Missing COEP (`Cross-Origin-Embedder-Policy`):** Enabling `require-corp` would break Canvas images loaded from external `https:` URLs or Supabase Storage signed URLs unless remote origins return `Cross-Origin-Resource-Policy: cross-origin`. The app does not use `SharedArrayBuffer`.
- **`10015`, `10049`, `10050`, `10109` (Informational):** Normal Next.js + Vercel Edge CDN behavior (`max-age=31536000` on hashed `/_next/static/immutable/*` bundles, `max-age=0, must-revalidate` on `/login`, `/manifest.json`, `/robots.txt`, and `Cache-Control: private, max-age=300` on private `/api/notes/images/*`).

## 5. Manual `curl` Security Header & Endpoint Checks (Before / After)

> **Note:** "Before" reflects live `https://dashboard.rhrony05.me` before this PR; "After" reflects the headers verified locally against `next build && next start` with the updated `next.config.ts` (live production must be re-scanned after deploy).

| Header / Check | `/login` (Before → After) | `/` (Before → After) | `POST /api/mcp` 401 (Before → After) | `/manifest.json` (Before → After) |
|---|---|---|---|---|
| `Content-Security-Policy` | Missing → Set (safe baseline) | Missing → Set (safe baseline) | Missing → Set (safe baseline) | Missing → Set (safe baseline) |
| `Strict-Transport-Security` | `max-age=63072000` (Vercel) → `max-age=63072000; includeSubDomains` | `max-age=63072000` → `max-age=63072000; includeSubDomains` | `max-age=63072000` → `max-age=63072000; includeSubDomains` | `max-age=63072000` → `max-age=63072000; includeSubDomains` |
| `X-Content-Type-Options` | Missing → `nosniff` | Missing → `nosniff` | Missing → `nosniff` | Missing → `nosniff` |
| `X-Frame-Options` | Missing → `DENY` | Missing → `DENY` | Missing → `DENY` | Missing → `DENY` |
| `Referrer-Policy` | Missing → `strict-origin-when-cross-origin` | Missing → `strict-origin-when-cross-origin` | Missing → `strict-origin-when-cross-origin` | Missing → `strict-origin-when-cross-origin` |
| `Permissions-Policy` | Missing → `camera=(), microphone=(), geolocation=(), browsing-topics=()` | Missing → Same | Missing → Same | Missing → Same |
| `Cross-Origin-Opener-Policy` | Missing → `same-origin` | Missing → `same-origin` | Missing → `same-origin` | Missing → `same-origin` |

Additional endpoint checks on live `https://dashboard.rhrony05.me`:
- **`POST /api/mcp` without key:** `401 Unauthorized`, `Www-Authenticate: Bearer realm="life-dashboard"`, JSON body `{"error":"unauthorized"}` — no stack trace or internal error details leaked.
- **Unknown `/api` route (`GET /api/does-not-exist-v16`):** `401 Unauthorized`, JSON body `{"error":"unauthorized"}` — `src/lib/supabase/proxy.ts` rejects unauthenticated `/api/*` requests before Next.js route matching, preventing route enumeration and returning zero framework details (`X-Powered-By` absent).
- **`Set-Cookie` flags:** No `Set-Cookie` headers were emitted on unauthenticated `GET /`, `GET /login`, `POST /api/mcp`, or `GET /manifest.json` (and ZAP cookie checks `10010`, `10011`, `10054`, `90033` passed). Caveat from inspecting `node_modules/@supabase/ssr/dist/module/utils/constants.js`: authenticated Supabase SSR sessions use `DEFAULT_COOKIE_OPTIONS` (`path: "/"`, `sameSite: "lax"`, `httpOnly: false`, `maxAge: 400d`) without forcing `httpOnly: true` or `secure: true`.

## 6. Follow-up Recommendations

1. **Deploy & re-scan:** After merging and deploying to Vercel, re-run the two ZAP baseline commands in `.agent/09-TESTING.md` to confirm `10038`, `10020`, `10021`, `10063`, and `90004-3` clear on production.
2. **Nonce-based CSP (`script-src` / `style-src`):** Add per-request nonces in `src/proxy.ts` (making pages dynamic and reading `x-nonce` for the inline theme script in `src/app/layout.tsx`) to achieve strict XSS script-execution protection.
3. **Authenticated session cookie check:** Verify `Set-Cookie` flags (`Secure`, `SameSite`, `HttpOnly` tradeoff with `@supabase/ssr`) on a local or e2e-authenticated login response.
