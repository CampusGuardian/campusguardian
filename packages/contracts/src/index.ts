/**
 * Shared frontend-facing contract primitives.
 * Keep these aligned with the backend and Frozen System Contract.
 * Do not treat MQTT topics as frontend integration points.
 */

export const API_PREFIX = "/api/v1" as const;

export type DeviceHardware = "ESP8266" | "ESP32" | "ESP32_C3";
export type NodeProfile = "ROOM" | "WATER";
export type NodeType = "ROOM" | "WATER" | "LAUNDRY";
export type CommissioningState =
  | "UNCLAIMED"
  | "PENDING_APPROVAL"
  | "CONFIGURING"
  | "ACTIVE"
  | "QUARANTINED"
  | "RETIRED";
export type DeviceStatus =
  | "ONLINE"
  | "STALE"
  | "OFFLINE"
  | "UNHEALTHY"
  | "DISABLED"
  | "UNKNOWN";

export interface ExpoNodeDiscoveredEvent {
  type: "node.discovered";
  schemaVersion: 1;
  masterId: string;
  deviceId: string;
  macAddress?: string;
  hardware: DeviceHardware;
  firmwareVersion?: string;
}

export interface ExpoMasterStatusEvent {
  type: "master.status";
  schemaVersion: 1;
  masterId: string;
  status?: string;
}

/** API health endpoint implemented by the current backend. */
export interface ApiHealthResponse {
  status: "ok";
}
