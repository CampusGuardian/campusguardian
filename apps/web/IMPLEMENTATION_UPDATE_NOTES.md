# Campus Guardian Web + API update

## Source basis
Built from the supplied `web.zip` and `api.zip`.

## Changes in this update
- Removed a `console.log(req.body)` from the login route that would have logged submitted credentials.
- Added authenticated session listing: `GET /api/v1/auth/sessions`.
- Added per-session revocation: `DELETE /api/v1/auth/sessions/:sessionId`.
- Added all-session revocation: `POST /api/v1/auth/logout-all`.
- Added resident ownership filtering to incident/report list and detail reads.
- Prevented resident access to maintenance work-order listing.
- Added a session-management section to Web > Settings.

## Existing behavior retained
- Existing device registry, telemetry, MQTT, realtime, incidents and maintenance routes.
- Existing login, refresh rotation, refresh reuse detection, access-token validation and logout.
- Existing web dashboard and operations pages.

## Frozen rules still requiring implementation
The supplied API does not yet implement the complete invitation/manual-verification workflow, resident account administration, notification persistence/delivery, password recovery/change, MFA, or full admin user management. These are not represented as working features in this package. They require additional backend models/routes, an email or invitation delivery mechanism, and UI workflows.

Resident room assignment currently relies on the user's backend location scope. The admin workflow to create/transfer those assignments is not yet provided in the supplied API.

## Security note
The uploaded `api.zip` included `.env`. It has intentionally been excluded from this output. Copy configuration from `.env.example` and populate secrets locally. Rotate any real secrets that were included in the uploaded `.env`.

## Validation
ZIP integrity checked. No dependency installation, TypeScript typecheck, unit tests, API integration tests, browser test or production build was run in this environment. Run from the monorepo root:
- `pnpm --filter @campus-guardian/api typecheck`
- `pnpm --filter @campus-guardian/web typecheck`
- `pnpm --filter @campus-guardian/api test`
- `pnpm --filter @campus-guardian/web build`

Review API auth CORS/cookie settings for same-site production deployment before release.
