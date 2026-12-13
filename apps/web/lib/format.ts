import type { Location } from "./types";
export const fmt = (v?: string | Date | null) => v ? new Date(v).toLocaleString() : "—";
export const age = (v?: string | null) => { if (!v) return "Never seen"; const seconds = Math.max(0, Math.floor((Date.now()-new Date(v).getTime())/1000)); return seconds < 60 ? `${seconds}s ago` : seconds < 3600 ? `${Math.floor(seconds/60)}m ago` : `${Math.floor(seconds/3600)}h ago`; };
export const locName = (id: string | null | undefined, locations: Location[]) => locations.find(x=>x.locationId===id)?.name || id || "Unassigned";
