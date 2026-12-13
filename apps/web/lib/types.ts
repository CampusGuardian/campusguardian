export type User = { id: string; email: string; displayName?: string; role: string; scope?: { global?: boolean; siteIds?: string[]; buildingIds?: string[]; floorIds?: string[]; locationIds?: string[] } };
export type Device = { deviceId: string; hardwareFamily?: string; hardwareModel?: string; deviceRole?: string; nodeType?: string; masterId?: string | null; siteId?: string | null; buildingId?: string | null; floorId?: string | null; locationId?: string | null; firmwareVersion?: string | null; commissioningState?: string; status?: string; lastSeen?: string | null; latestTelemetry?: any; latestHealth?: any; lastHealthReason?: string; sensors?: any[]; capabilities?: any[] };
export type Location = { locationId: string; name: string; type: string; parentLocationId?: string | null; siteId?: string | null; buildingId?: string | null; floorId?: string | null; path?: string[] };
export type Incident = { incidentId: string; title: string; description: string; category: string; severity: string; status: string; locationId: string; deviceId?: string | null; createdAt: string; updatedAt?: string; source?: string; evidence?: any[]; timeline?: any[]; assignedTo?: string | null; workOrderIds?: string[]; isSimulated?: boolean; resolutionSummary?: string | null };
export type Ticket = { ticketId: string; incidentId: string; title: string; description: string; priority: string; status: string; locationId: string; deviceId?: string | null; assignedTo?: string | null; dueAt?: string | null; createdAt: string; updatedAt?: string; workEntries?: any[]; transitions?: any[] };
export type Frame = { deviceId: string; sequence: number; values?: number[]; serverReceivedAt?: string; packetType?: string };
export type Page = "Dashboard"|"Campus"|"Rooms"|"Water"|"Devices"|"Incidents"|"Maintenance"|"Analytics"|"History"|"Reports"|"Settings"|"Accounts";
export const NAV: { group: string; items: Page[] }[] = [
  { group: "MONITOR", items: ["Dashboard","Campus","Rooms","Water"] },
  { group: "OPERATIONS", items: ["Devices","Incidents","Maintenance"] },
  { group: "INSIGHTS", items: ["Analytics","History","Reports"] },
  { group: "ADMIN", items: ["Accounts","Settings"] },
];
export const statuses = ["OPEN","ACKNOWLEDGED","ASSIGNED","IN_PROGRESS","RESOLVED","CLOSED","REOPENED"];
export const ticketStatuses = ["OPEN","ASSIGNED","IN_PROGRESS","BLOCKED","RESOLVED","VERIFICATION_FAILED","CLOSED","REOPENED"];
