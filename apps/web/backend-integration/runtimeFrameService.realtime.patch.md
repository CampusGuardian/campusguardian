# Required additive realtime patch for `src/services/runtimeFrameService.ts`

The supplied backend currently persists authenticated runtime frames but does not publish `telemetry.updated` from the runtime ingestion path. The web client listens for that event and otherwise falls back to 20-second REST refreshes.

Apply this minimal patch to the existing backend; do not replace the service:

1. Add this import with the other imports:

```ts
import { publishRealtimeEvent } from "../realtime/events";
```

2. Immediately after the successful `Device.updateOne(...)` compare-and-set block (after the `if (!updated.modifiedCount) { ... return ... }` rejection block, and before the final accepted return), add:

```ts
  if (parsed.packetType === "telemetry") {
    publishRealtimeEvent(
      "telemetry.updated",
      {
        deviceId: parsed.deviceId,
        masterId: topic.masterId,
        packetType: parsed.packetType,
        sequence: parsed.sequence,
        values: parsed.values,
        serverReceivedAt: receivedAt.toISOString(),
      },
      {
        locationId: device.locationId ?? null,
        deviceId: parsed.deviceId,
      },
    );
  }
```

This emits only the already-authenticated telemetry summary to the scoped location/device Socket.IO rooms. It does not change HMAC verification, replay protection, persistence, credential policy, MQTT routing, or firmware contracts.
