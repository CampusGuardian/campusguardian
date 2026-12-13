# Web UI/UX Master Plan — implementation coverage

| Plan area | Current web implementation |
|---|---|
| Information architecture | Monitor, Operations, Insights and Admin navigation groups |
| Dashboard | Device health counts, unresolved incidents, locations, work-order workload |
| Campus map | Backend location hierarchy rendered as an explicitly schematic map; no fabricated floorplan geometry |
| Room details | Device inventory, active incidents and maintenance history by location |
| Water / Energy / Environment | Domain pages; only backend-classified incidents and raw channels; sensor limitations stated |
| Devices | Scope-filtered registry, health, last-seen, hardware, profile, sensor capabilities and telemetry history |
| Incidents | Filters, details, evidence, timeline, acknowledge/start/resolve/verify/close/reopen, assignment |
| Maintenance | Workload, details, notes, transitions, verification, assignment and due-date view |
| Analytics | Descriptive aggregates and seven-day incident creation chart from actual returned records |
| History | 24h / 7d / 30d filter over currently returned incident, ticket and device events |
| Reports | Bounded CSV export of currently returned scope-filtered incidents and work orders |
| Real time | Authenticated Socket.IO subscriptions to scoped location/device rooms; runtime telemetry publisher patch supplied; REST polling fallback |
| Freshness / offline | Backend device ONLINE / STALE / OFFLINE / UNKNOWN state, last-seen age and API connection state |
| Simulator | Simulated incident records visibly marked when `isSimulated` is true |
| Authentication / authorization | HTTP-only refresh cookie, in-memory access token, backend JWT scope enforcement, role-gated UI actions |
| Responsive / accessibility | Responsive navigation and semantic tables/status labels; formal accessibility audit still required |

## Not implemented because the supplied backend contract does not expose it

- Authoritative campus/room health score or risk score.
- Floorplan coordinates or geographic map geometry.
- Dedicated energy readings/aggregates or calibrated water-flow/tank-level data models.
- Certified CO2 / PM2.5 readings from prototype MQ hardware.
- Historical analytics aggregation API, prediction engine or baseline visualization API.
- Scheduled report generation and report history.
- Staff directory API for assignee selection (assignment uses a manager-entered user ObjectId).
- Profile edit, password reset or settings mutation APIs.
- Simulator control API.

These are integration/backend contract gaps, not values the frontend should guess.
