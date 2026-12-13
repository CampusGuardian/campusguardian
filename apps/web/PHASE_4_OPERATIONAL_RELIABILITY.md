# Campus Guardian — Phase 4 Operational Reliability

## Included

- Request correlation IDs are validated (8–100 safe characters) or replaced with server-generated UUIDs.
- Every response receives `x-request-id`; Express/Pino request logs use the same ID.
- Unhandled API errors log the correlation ID and return it in the error response.
- Audit-producing routes now use the validated request ID rather than persisting an untrusted raw header.
- Added `/health/live` as a process liveness endpoint.
- `/ready` reports MongoDB and MQTT readiness separately and returns HTTP 503 when either required dependency is unavailable.
- Startup explicitly initializes audit, notification, auth-session and account-invitation indexes before accepting traffic. This is important for notification idempotency and session/invitation uniqueness.
- Added unit tests for safe and unsafe request-ID handling.

## Existing reliability mechanisms retained

- MQTT client reconnect period remains 2 seconds; connection, subscription failure, offline, close and error states are logged.
- Pending command retry scheduler remains active.
- Device health refresh remains active.
- Socket.IO authentication and periodic session revalidation remain active.
- Notification persistence remains the durable source; Socket.IO is a low-latency hint and REST polling remains the recovery path.
- Existing AuditEvent writes and device/incident lifecycle logic are retained.

## Operational endpoints

- `GET /health` — lightweight process response (compatibility endpoint).
- `GET /health/live` — liveness probe; does not claim dependencies are healthy.
- `GET /ready` — readiness probe; HTTP 200 only when MongoDB and MQTT are connected, otherwise HTTP 503.

## Deployment checks still required

1. Confirm MongoDB unique indexes can be built on the existing data. Startup intentionally fails if a required unique index cannot be created due to duplicates.
2. Test `/ready` while MongoDB is stopped and while MQTT is unavailable.
3. Restart MQTT broker and confirm subscriptions are restored and `ready` returns to HTTP 200.
4. Restart the API during pending commands and confirm retry behavior.
5. Verify audit records include the same request ID returned in `x-request-id`.
6. Verify notification creation remains idempotent under duplicate incident/work-order retries.
7. Run API and web typechecks, all tests, production builds and browser-level workflows.

## Scope boundary

This phase does not add external alerting (PagerDuty/email/SMS), a distributed queue, MongoDB replica-set transactions, automated backups, or Expo push delivery. Those require infrastructure and operational decisions that are not present in the current repository. `/ready` currently treats MQTT as required because the current system depends on MQTT for device operations.
