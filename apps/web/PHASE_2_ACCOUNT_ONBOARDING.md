# Campus Guardian — Web + Backend Phase 2

## Phase scope delivered
This phase implements the institution-controlled account onboarding foundation:
- Admin/manager invitation creation (role restrictions enforced server-side).
- Seven-day, single-use, hashed invitation tokens.
- Public invitation acceptance with password creation (minimum 10 characters).
- Accepted invitations enter `PENDING_VERIFICATION`; they do not create a login-capable account.
- Authorized manager/admin manual approval creates the ACTIVE user.
- Rejection is recorded without creating an account.
- Resident invitations require exactly one active `ROOM` location.
- Manager invitations are limited to resident/maintenance worker roles and their own location scope.
- Global scope and administrator invitations are restricted to global administrators.
- Account directory, enable/disable actions, and session revocation on disable.
- Web login screen includes invitation acceptance; Accounts page supports invitation creation, manual approval/rejection, user listing and disable/enable.

## API routes
All paths below are relative to `/api/v1`:
- `POST /accounts/invitations/accept` — public; `{ token, password }`.
- `GET /accounts/users` — manager/admin, scope-filtered.
- `GET /accounts/invitations` — manager/admin, scope-filtered.
- `POST /accounts/invitations` — manager/admin; returns one-time token.
- `POST /accounts/invitations/:id/verify` — manual `APPROVE` or `REJECT`.
- `POST /accounts/users/:userId/disable` — disable and revoke sessions.
- `POST /accounts/users/:userId/enable` — re-enable account.

## Invitation delivery
No email provider exists in the supplied project. The create endpoint returns the raw invitation token once to the authorized administrator. The administrator must deliver it through an institution-approved secure channel. Only its SHA-256 hash is stored. Do not put invitation tokens in ordinary logs or tickets.

## Important limits
- This phase does not implement email/SMS delivery, password reset/change, MFA, room-transfer history, or a notification inbox/push delivery system.
- Room assignment is currently represented by the resident's single `scope.locationIds` room. A dedicated room assignment history model and transfer UI remain future work.
- The invitation acceptance form is in the web login screen. Expo invitation acceptance has not yet been updated.
- Existing `User` schema has no separate `INVITED` state; pending users are held in `AccountInvitation` and are not login-capable until approval creates an ACTIVE `User`.
- The API's pre-existing auth/session implementation remains in place.

## Security notes
- The uploaded API archive contained `.env`; it is intentionally excluded from this ZIP. Use `.env.example` and your local secrets.
- Rotate any real credentials contained in the uploaded `.env`.
- Manager role creation is intentionally blocked; only a global administrator may create ADMIN invitations. Manager/Warden accounts must be provisioned by a global administrator.
- Disabling an account revokes its active refresh sessions. Access tokens also check session/account state on each authenticated request.

## Validation performed
- ZIP integrity test passed.
- TypeScript transpile/syntax diagnostics passed for all modified `.ts` and `.tsx` source files.
- Full `tsc --noEmit`, dependency installation, unit tests, API integration tests, browser tests and Next.js production build were not run. Run these in the monorepo before deployment.
