# Vercel performance audit

## Changes

- The proxy matcher covers workspace and legacy protected pages only. API endpoints retain their own authorization. Fonts, public files, shared pages, authentication callbacks and unrelated public routes skip the proxy. Tests cover every protected route family and the unauthenticated legacy-tool redirect.
- Live Sherlock streams disconnect when the tab becomes hidden and resume when it becomes visible. The server stops scheduling database reads on abort or cancellation. Active streams poll every three seconds, rather than 1.8 seconds, and retain their existing bounded lifetime and private/no-store headers.
- URL text retrieval retains its three-second deadline through redirects and body consumption. Bodies are limited to 200,000 streamed bytes and cancelled when rejected. Redirect destinations are validated before following them, with a three-redirect cap. This does not constitute a complete SSRF audit; existing hostname-to-IP validation has separate limitations.
- Text chunks are bounded to 800 characters even for long lines, preventing a single large document from bypassing the retrieval chunk budget.
- Vitest resolves the app alias and excludes the separate Node test runner script. The Forge assertions now reflect its existing documented v3 scoring behavior; production scoring weights are unchanged.

## Verification

Run `corepack pnpm exec vitest run`, `node --experimental-strip-types --test scripts/sherlock.test.mjs` and `corepack pnpm build`. New tests cover stream cancellation, hidden tabs, proxy coverage, response-body limits and text chunk limits. Database integration can use the isolated PGlite fixture documented in SHERLOCK.md.

The baseline `corepack pnpm exec tsc --noEmit` reports 117 pre-existing errors in legacy analysis/profile/Sherlock code. The optimization changes introduce no new errors in that comparison. The existing build configuration skips TypeScript validation; this audit does not weaken it further. `corepack pnpm lint` already fails because this app does not install ESLint or provide an ESLint configuration. The changed runtime files were linted with the adjacent landing application's existing ESLint toolchain (no new package dependency); one pre-existing unused-variable warning remains in the Sherlock route. Full type and lint cleanup remains separate work.

These changes reduce unnecessary work. Actual cost savings depend on traffic, database latency and the hosting configuration; they are not a spending guarantee.
