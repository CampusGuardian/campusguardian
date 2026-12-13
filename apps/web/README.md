# Campus Guardian Web Operations Console

This package extends the supplied Next.js App Router foundation and follows the Web UI/UX Master Plan's core workflow: campus context → room/area investigation → evidence → incident action → maintenance → history.

## Implemented

- Authenticated web sign-in using the backend `/auth/login` endpoint.
- HTTP-only refresh-cookie session restoration and access-token refresh. Access tokens are held in memory, not localStorage.
- Role/scope-aware navigation; backend authorization remains authoritative.
- Dashboard with backend device status counts, unresolved incidents, work-order workload and campus location summaries.
- Schematic campus hierarchy/room map based on the actual Location records. It is explicitly not represented as a surveyed floorplan because the API does not provide coordinates or floorplan geometry.
- Room/utility-area investigation with associated devices, active incidents and maintenance records.
- Room and Water operational views. The Water view includes only ACTIVE WATER-profile sensing nodes; unclaimed devices and ROOM nodes are excluded. Energy and Environment are not exposed as operational pages until those node profiles and sensor contracts are implemented.
- Device health registry, last-seen age, hardware/profile/firmware details, registered sensor capability data, latest raw channels and authenticated telemetry history.
- Incident register with severity/status/search filters, evidence, timeline, role-gated transitions, verification, assignment and work-order creation.
- Maintenance workload with status/priority, due dates, work entries, lifecycle transitions, verification and assignment.
- Analytics based on descriptive aggregates from returned backend records, including a seven-day incident-creation count. No predictive score is fabricated.
- Operational history with 24-hour, 7-day and 30-day filters over returned incident, maintenance and device events.
- CSV export of the currently returned, scope-filtered incident and maintenance records.
- Socket.IO subscriptions to permitted locations/devices for device, incident and ticket events; a minimal runtime-ingestion publisher patch is included to enable `telemetry.updated`. REST polling is retained as a fallback.
- Loading, error, empty, simulated, live/polling/offline and stale/offline device states.
- Responsive desktop/tablet/small-screen navigation and accessible semantic tables/status labels.

## Backend contracts used

The web client uses the actual API prefix `/api/v1` and these routes from the supplied backend:
- `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`
- `GET /devices`, `GET /devices/health/summary`, `GET /devices/:deviceId`
- `GET /devices/:deviceId/telemetry`, `GET /devices/locations`
- `GET /incidents`, `GET /incidents/:incidentId`
- `POST /incidents/:incidentId/:action`
- `POST /incidents/:incidentId/work-orders`
- `GET /maintenance/tickets`, `GET /maintenance/tickets/:ticketId`
- `POST /maintenance/tickets/:ticketId/entries`
- `POST /maintenance/tickets/:ticketId/:action`
- Socket.IO `/socket.io` with authenticated `subscribe` to `locationIds` and `deviceIds`.

`GET /devices/locations` was added as a scope-filtered read route in the earlier App Operations Expansion v2 backend package. If your running backend does not have it, merge the additive route from `backend-integration/required-device-locations-route.ts.txt` before running this web app. The supplied runtime ingestion service persists telemetry but does not yet publish `telemetry.updated`; apply `backend-integration/runtimeFrameService.realtime.patch.md` to activate telemetry push updates. Do not replace your backend with an older copy.

## Deliberate limitations

- The backend does not currently expose campus health-score calculation, authoritative water-flow/tank-level domain models, calibrated energy values, certified air-quality measurements, room floorplan geometry, long-range analytics aggregates, report scheduling, or profile-edit/password-change endpoints. The UI does not invent these.
- The current API does not provide a staff directory. Assignment accepts a backend user ObjectId entered by an authorized manager/admin; this is less convenient than a staff picker, but avoids inventing users or adding an insecure arbitrary assignment endpoint.
- The CSV export is a bounded client-side extract of currently returned records, not a scheduled report engine.
- The campus map is a hierarchy schematic, not a geographical/floorplan map.
- The mobile app remains the BLE commissioning/provisioning interface. The web console focuses on campus-wide monitoring and operations as specified by the plan.

## Run locally

```bash
cd web
cp .env.example .env.local
# Set NEXT_PUBLIC_API_URL to the backend origin, e.g. http://localhost:4000
npm install
npm run typecheck
npm run dev
```

The API must allow the web origin in `CORS_ORIGINS` with credentials enabled. For production, serve the web app and API on the same site (for example through a reverse proxy) so the backend's `SameSite=Strict` refresh cookie is sent reliably. Do not expose secrets in `NEXT_PUBLIC_*` variables.

## Validation performed

- TypeScript/TSX syntax transpilation: passed for all project source files.
- Full `tsc --noEmit`, Next.js production build, browser testing, authenticated API integration, Socket.IO integration and physical deployment: not run. The telemetry event patch is supplied but has not been merged or runtime-tested against your backend. Dependency installation could not complete in this environment, so these are still required.


## Integration fixes (latest package)
- Resident data loading skips the maintenance list endpoint, which the API intentionally forbids for residents.
- Reports page now includes issue submission via `POST /api/v1/reports` and a scope-appropriate reported-issues list.
- Telemetry rendering accepts named values from the current top-level MQTT snapshot or legacy `readings` object. Raw runtime-frame channels are never guessed into sensor units.
- See `IMPLEMENTATION_COVERAGE.md` for implemented versus still-missing workflows.

## Build
Run `npm install`, configure `NEXT_PUBLIC_API_URL` (see `.env.example`), then `npm run typecheck` and `npm run build`. The supplied source package has not been verified with a completed production build in this environment.
