# Campus Guardian Web Dashboard Refresh — MQ Sensor Alerts & Notifications

## Changes
- Added a sensor-first dashboard section for room environment readings using named telemetry keys such as `temperatureC` and `humidityPct`. The frontend reads the current MQTT path (`latestTelemetry` top-level named keys) and the legacy nested `latestTelemetry.readings` shape. It does not map raw authenticated runtime channels to sensor units.
- Added water-node summary using `flowRateLMin`, `totalVolumeL`, `tankFloatState`, and `rainDetected`. Float switch remains a point state; no tank percentage is inferred.
- Added a gas/smoke incident panel based on backend-returned active incident records. It does not display MQ sensor ADC values or invent an AQI score.
- Added an opt-in browser desktop notification permission control. When the authenticated Socket.IO `notification.created` event arrives with title/body details, the browser displays a desktop notification. The existing in-app notification inbox remains available.

## Important MQ calibration limitation
The frozen telemetry contract currently defines `airQualityRaw` as raw/uncalibrated and says an `airQualityIndex` may only be used after its algorithm, scale, and validation are documented. It does not define a calibrated MQ-2 gas/smoke status field or calibration record. The final hardware allocation document also lists MQ-135 modules in the current baseline, with MQ-2 as optional in an earlier approach document.

Therefore this frontend does **not** convert ADC readings into warning levels. The gas/smoke panel surfaces backend-classified incidents only and explicitly reports that no active case is not proof of normal air. A true calibrated MQ-2 status requires the actual installed sensor to be confirmed and the backend to expose an authoritative calibrated status/alert produced by its validated calibration and threshold logic. Firmware/backend were not modified.

## Notification limitation
Browser notifications require the user to grant permission and the dashboard tab to remain open with its authenticated realtime connection. This is not background Web Push. Background notifications require a service worker, push subscription, server-side push delivery, and configured credentials; those are outside this frontend-only change.

## Validation
- TypeScript/TSX transpilation syntax check passed for `app/page.tsx`.
- Full Next.js typecheck/build was not run: the supplied `web.zip` contains only 11 source files and does not include `package.json`, lockfile, or dependencies.

## API integration fixes in this package
- Resident dashboard loading no longer calls `GET /maintenance/tickets`, which the backend intentionally rejects for `RESIDENT`; resident views continue loading devices, locations, incidents, health and notifications.
- Added a report-an-issue form using the backend's authenticated `POST /reports` contract. It supplies the required site/location context and only includes a device when it is assigned to the selected location.
- Added a reported-issues list. For residents, the backend's `/incidents` response is already restricted to incidents reported by that resident.
- Named sensor readings are read from either the current MQTT top-level snapshot or the older nested `readings` object. Raw `channel1`/`channel2`/`channel3` values remain raw and are not relabelled as temperature, humidity, gas concentration or water units.

## Validation
- Source archive structure and API routes were inspected against the supplied `api.zip`.
- TypeScript compiler parsing found no TSX syntax errors. A full dependency-backed Next.js build could not be run because dependency installation timed out in this environment.
