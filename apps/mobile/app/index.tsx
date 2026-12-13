
import { router } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import * as SecureStore from "expo-secure-store";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  BleManager,
  Device as BlePeripheral,
  State as BleState
} from "react-native-ble-plx";

const BLE_SERVICE = "7b6d0001-8a2f-4c91-a6d3-5e4f2a1b0001";
const BLE_ID = "7b6d0002-8a2f-4c91-a6d3-5e4f2a1b0001";
const BLE_STATE = "7b6d0003-8a2f-4c91-a6d3-5e4f2a1b0001";
const BLE_PROVISION = "7b6d0004-8a2f-4c91-a6d3-5e4f2a1b0001";

// Provisioning bundles exceed a safe single BLE GATT write on many Android phones.
// Send ordered, acknowledged fragments; the Master reassembles before decoding.
async function writeProvisioningBundleInChunks(device: BlePeripheral, bundle: unknown) {
  const encoded = btoa(JSON.stringify(bundle));
  const chunkSize = 160;
  const count = Math.ceil(encoded.length / chunkSize);
  if (count < 1 || count > 32) throw new Error("Provisioning bundle exceeds BLE transfer limit");
  for (let index = 0; index < count; index++) {
    const fragment = encoded.slice(index * chunkSize, (index + 1) * chunkSize);
    const frame = `CGP1|${index}|${count}|${fragment}`;
    await device.writeCharacteristicWithResponseForService(BLE_SERVICE, BLE_PROVISION, btoa(frame));
  }
}

const bleManager = new BleManager();

const API_BASE = (
  process.env.EXPO_PUBLIC_API_URL || "http://192.168.137.1:4000"
).replace(/\/$/, "");

const API = `${API_BASE}/api/v1`;
const ACCESS_KEY = "cg_access_token";
const REFRESH_KEY = "cg_refresh_token";

type User = {
  id?: string;
  _id?: string;
  email: string;
  displayName?: string;
  role: string;
  scope?: { global?: boolean; siteIds?: string[]; buildingIds?: string[]; floorIds?: string[]; locationIds?: string[] };
};

type Device = {
  deviceId: string;
  deviceRole?: string;
  nodeType?: string;
  hardwareFamily?: string;
  commissioningState?: string;
  status?: string;
  masterId?: string | null;
  locationId?: string | null;
  lastSeen?: string;
  siteId?: string;
  buildingId?: string;
  floorId?: string;
  displayName?: string;
  firmwareVersion?: string | null;
  protocolVersion?: string | null;
  sensors?: any[];
  capabilities?: any[];
};

type TelemetrySnapshot = {
  latestTelemetry?: {
    channel1?: number | null;
    channel2?: number | null;
    channel3?: number | null;
    values?: number[];
    readings?: Record<string, unknown>;
    packetType?: string;
    sequence?: number;
    bootCounter?: number;
    receivedAt?: string;
    serverReceivedAt?: string;
  } | null;
  status?: string;
  lastSeen?: string;
  latestRuntimeFrame?: { packetType?: string; sequence?: number; receivedAt?: string };
};

type Incident = {
  incidentId: string; title: string; description?: string; category?: string;
  severity?: string; status?: string; locationId?: string; deviceId?: string;
  source?: string; reporterUserId?: string;
  createdAt?: string; isSimulated?: boolean; timeline?: any[]; evidence?: any[];
  resolutionSummary?: string | null;
};

type NotificationItem = {
  _id: string;
  type: string;
  title: string;
  body: string;
  resourceType: "INCIDENT" | "WORK_ORDER";
  resourceId: string;
  locationId: string;
  readAt?: string | null;
  createdAt?: string;
};

type MaintenanceTicket = {
  ticketId: string; title: string; description?: string; priority?: string;
  status?: string; locationId?: string; dueAt?: string; createdAt?: string;
  incidentId?: string; assignedTo?: string | null; workEntries?: any[]; transitions?: any[];
  resolutionSummary?: string | null;
};

type Location = {
  locationId: string;
  name: string;
  type: string;
  parentLocationId?: string | null;
  siteId?: string;
};

async function request(
  path: string,
  token: string,
  init: RequestInit = {}
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-client-type": "mobile",
    "Cache-Control": "no-store, no-cache, max-age=0",
    "Pragma": "no-cache",
    ...((init.headers || {}) as Record<string, string>)
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const method = (init.method || "GET").toUpperCase();
  const separator = path.includes("?") ? "&" : "?";
  const url = `${API}${path}${method === "GET" ? `${separator}_fresh=${Date.now()}` : ""}`;
  let r = await fetch(url, { ...init, cache: method === "GET" ? "no-store" : init.cache, headers });
  if (r.status === 304) {
    const retryHeaders = { ...headers };
    Object.keys(retryHeaders).forEach(key => {
      if (["if-none-match", "if-modified-since"].includes(key.toLowerCase())) delete retryHeaders[key];
    });
    r = await fetch(`${url}${url.includes("?") ? "&" : "?"}_retry=${Date.now()}`, {
      ...init, cache: "no-store", headers: retryHeaders
    });
  }
  const body = await r.json().catch(() => ({}));

  if (!r.ok) {
    throw new Error(
      body?.error?.message ||
      body?.message ||
      `Request failed (${r.status})`
    );
  }

  return body;
}

const Btn = ({
  label,
  onPress,
  disabled = false,
  secondary = false
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) => (
  <Pressable
    disabled={disabled}
    onPress={onPress}
    style={[
      s.btn,
      secondary && s.btnSecondary,
      disabled && { opacity: 0.45 }
    ]}
  >
    <Text
      style={[
        s.btnText,
        secondary && { color: "#D2DCE8" }
      ]}
    >
      {label}
    </Text>
  </Pressable>
);

export default function HomeScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [user, setUser] = useState<User | null>(null);

  const [devices, setDevices] = useState<Device[]>([]);
  const devicesRef = useRef<Device[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [telemetryByDevice, setTelemetryByDevice] = useState<Record<string, TelemetrySnapshot>>({});
  const [historyByDevice, setHistoryByDevice] = useState<Record<string, any[]>>({});
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [notificationError, setNotificationError] = useState("");
  const [tickets, setTickets] = useState<MaintenanceTicket[]>([]);
  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(null);
  const [incidentReason, setIncidentReason] = useState("");
  const [selectedTicket, setSelectedTicket] = useState<MaintenanceTicket | null>(null);
  const [ticketNote, setTicketNote] = useState("");
  const [ticketReason, setTicketReason] = useState("");
  const [purgeConfirmId, setPurgeConfirmId] = useState("");
  const [purgeReason, setPurgeReason] = useState("Remove test node so this physical device can be registered again.");
  const [deviceAudit, setDeviceAudit] = useState<any[]>([]);
  const [spacesFilter, setSpacesFilter] = useState<"ALL" | "ROOM" | "UTILITY_AREA">("ALL");
  const [monitorDeviceId, setMonitorDeviceId] = useState("");
  const [opsUpdatedAt, setOpsUpdatedAt] = useState("");
  const [reportTitle, setReportTitle] = useState("");
  const [reportDescription, setReportDescription] = useState("");
  const [reportCategory, setReportCategory] = useState<"WATER" | "ENVIRONMENT" | "DEVICE" | "ELECTRICAL" | "GENERAL">("GENERAL");
  const [reportSeverity, setReportSeverity] = useState<"CRITICAL" | "HIGH" | "WARNING" | "INFO">("WARNING");
  const [reportLocationId, setReportLocationId] = useState("");

  const [selected, setSelected] = useState<Device | null>(null);
  const [claimSecret, setClaimSecret] = useState("");
  const [manualDeviceId, setManualDeviceId] = useState("");
  const [masterId, setMasterId] = useState("CG-MASTER-00001");
  const [masterCommissioning, setMasterCommissioning] = useState(false);
  const [nodeProfile, setNodeProfile] = useState<"ROOM" | "WATER">("ROOM");
  const [selectedLocationId, setSelectedLocationId] = useState("");

  const [siteId, setSiteId] = useState("EXPO_SITE");
  const [siteName, setSiteName] = useState("Expo Site");

  const [buildingId, setBuildingId] = useState("BLOCK_A");
  const [buildingName, setBuildingName] = useState("Block A");

  const [floorId, setFloorId] = useState("FLOOR_1");
  const [floorName, setFloorName] = useState("Floor 1");

  const [roomId, setRoomId] = useState("ROOM_101");
  const [roomName, setRoomName] = useState("Room 101");

  const [customLocationId, setCustomLocationId] = useState(
    "MASTER_RACK_UTILITY"
  );
  const [customLocationName, setCustomLocationName] = useState(
    "Master Controller Area"
  );

  const [customLocationType, setCustomLocationType] = useState<
    "UTILITY_AREA" | "ROOM"
  >("UTILITY_AREA");

  const [customParentId, setCustomParentId] = useState("FLOOR_1");

  const [sessionId, setSessionId] = useState("");
  const [sessionStatus, setSessionStatus] = useState<any>(null);

  const [bleScanning, setBleScanning] = useState(false);
  const [bleDevice, setBleDevice] = useState<BlePeripheral | null>(null);
  const [bleIdentity, setBleIdentity] = useState("");
  const [bleState, setBleState] = useState("Not connected");

  const [tab, setTab] = useState<
    "overview" | "spaces" | "monitor" | "alerts" | "notifications" | "report" | "myReports" | "maintenance" | "devices" | "locations" | "enroll" | "ble" | "profile"
  >("overview");

  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadOperational = useCallback(async (t: string, knownDevices?: Device[]) => {
    const currentDevices = knownDevices || devicesRef.current;
    const activeDevices = currentDevices.filter(d => d.commissioningState === "ACTIVE");
    const [incidentResult, ticketResult, notificationResult, telemetryResults] = await Promise.all([
      request("/incidents?limit=100", t).catch(() => ({ data: [] })),
      request("/maintenance/tickets?limit=100", t).catch(() => ({ data: [] })),
      request("/notifications?limit=50", t).catch((error) => ({
        data: [], unreadCount: null,
        error: error instanceof Error ? error.message : "Notification service unavailable"
      })),
      Promise.all(activeDevices.map(async d => {
        const [latest, history] = await Promise.all([
          request(`/devices/${encodeURIComponent(d.deviceId)}/telemetry/latest`, t).catch(() => null),
          request(`/devices/${encodeURIComponent(d.deviceId)}/telemetry?limit=20`, t).catch(() => null)
        ]);
        return { deviceId: d.deviceId, latest: latest?.data || null, history: Array.isArray(history?.data) ? history.data : null };
      }))
    ]);
    setIncidents(Array.isArray(incidentResult?.data) ? incidentResult.data : []);
    setTickets(Array.isArray(ticketResult?.data) ? ticketResult.data : []);
    if (!notificationResult?.error) {
      setNotifications(Array.isArray(notificationResult?.data) ? notificationResult.data : []);
      setUnreadNotificationCount(Number.isFinite(notificationResult?.unreadCount) ? notificationResult.unreadCount : 0);
      setNotificationError("");
    } else {
      setNotificationError(notificationResult.error);
    }
    const freshTelemetry = Object.fromEntries(telemetryResults.filter(x => x.latest).map(x => [x.deviceId, x.latest]));
    const freshHistory = Object.fromEntries(telemetryResults.filter(x => x.history !== null).map(x => [x.deviceId, x.history]));
    setTelemetryByDevice(previous => ({ ...previous, ...freshTelemetry }));
    setHistoryByDevice(previous => ({ ...previous, ...freshHistory }));
    setMonitorDeviceId(current => current || activeDevices[0]?.deviceId || "");
    setOpsUpdatedAt(new Date().toISOString());
  }, []);

  const load = useCallback(async (t: string) => {
    // Use the authenticated, scope-filtered read APIs for every role. Global
    // admins still receive the full registry; other roles only receive their scope.
    const [d, l] = await Promise.all([
      request("/devices", t),
      request("/devices/locations", t)
    ]);
    const nextDevices = Array.isArray(d?.data) ? d.data : [];
    devicesRef.current = nextDevices;
    setDevices(nextDevices);
    setLocations(Array.isArray(l?.data) ? l.data : []);
    await loadOperational(t, nextDevices);
  }, [loadOperational]);

  const restore = useCallback(async () => {
    const t = await SecureStore.getItemAsync(ACCESS_KEY);

    if (!t) return;

    try {
      const me = await request("/auth/me", t);
      setToken(t);
      setUser(me.data);
      await load(t);
    } catch {
      await SecureStore.deleteItemAsync(ACCESS_KEY);
      await SecureStore.deleteItemAsync(REFRESH_KEY);
    }
  }, [load]);

  useEffect(() => {
    restore();

    return () => {
      bleManager.stopDeviceScan();
      bleManager.destroy();
    };
  }, [restore]);

  useEffect(() => {
    if (!token) return;
    const timer = setInterval(() => {
      void loadOperational(token);
    }, 15000);
    return () => clearInterval(timer);
  }, [token, loadOperational]);

  const login = async () => {
    setBusy(true);
    setError("");

    try {
      const r = await request("/auth/login", "", {
        method: "POST",
        body: JSON.stringify({
          email: email.trim(),
          password
        })
      });

      const t = r?.data?.accessToken;

      if (!t || !r?.data?.user) {
        throw new Error("Login response missing session");
      }

      await SecureStore.setItemAsync(ACCESS_KEY, t);

      if (r.data.refreshToken) {
        await SecureStore.setItemAsync(
          REFRESH_KEY,
          r.data.refreshToken
        );
      }

      setToken(t);
      setUser(r.data.user);
      setPassword("");

      await load(t);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Login failed");
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    if (!token) return;

    setRefreshing(true);
    setError("");

    try {
      await load(token);
      setMessage("Campus data refreshed");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Refresh failed");
    } finally {
      setRefreshing(false);
    }
  };

  const logout = async () => {
    try {
      await request("/auth/logout", token, { method: "POST" });
    } catch {}

    await SecureStore.deleteItemAsync(ACCESS_KEY);
    await SecureStore.deleteItemAsync(REFRESH_KEY);

    setToken("");
    setUser(null);
    setDevices([]);
    devicesRef.current = [];
    setLocations([]);
    setNotifications([]);
    setUnreadNotificationCount(0);
    setNotificationError("");
    setIncidents([]);
    setTickets([]);
  };

  const createLocations = async () => {
    setBusy(true);
    setError("");
    setMessage("");

    try {
      const exists = new Set(locations.map(x => x.locationId));

      const chain = [
        {
          locationId: siteId.trim(),
          name: siteName.trim(),
          type: "SITE"
        },
        {
          locationId: buildingId.trim(),
          name: buildingName.trim(),
          type: "BUILDING",
          parentLocationId: siteId.trim()
        },
        {
          locationId: floorId.trim(),
          name: floorName.trim(),
          type: "FLOOR",
          parentLocationId: buildingId.trim()
        },
        {
          locationId: roomId.trim(),
          name: roomName.trim(),
          type: "ROOM",
          parentLocationId: floorId.trim()
        }
      ];

      for (const item of chain) {
        if (!exists.has(item.locationId)) {
          await request("/registry/locations", token, {
            method: "POST",
            body: JSON.stringify(item)
          });
        }
      }

      await load(token);

      setMessage(
        "Location hierarchy saved. Existing IDs were left unchanged."
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not create locations"
      );
    } finally {
      setBusy(false);
    }
  };

  const createCustomLocation = async () => {
    setBusy(true);
    setError("");
    setMessage("");

    try {
      const id = customLocationId.trim();

      if (locations.some(x => x.locationId === id)) {
        throw new Error(
          "That location ID already exists. Choose a new ID; existing records are not overwritten."
        );
      }

      await request("/registry/locations", token, {
        method: "POST",
        body: JSON.stringify({
          locationId: id,
          name: customLocationName.trim(),
          type: customLocationType,
          parentLocationId: customParentId.trim() || null
        })
      });

      await load(token);

      setMessage(`${customLocationType} location created successfully.`);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not create location"
      );
    } finally {
      setBusy(false);
    }
  };

  const scanMaster = async () => {
    setError("");
    setMessage("");
    setBleIdentity("");
    setBleState("Checking Bluetooth...");

    try {
      const state = await bleManager.state();

      if (state !== BleState.PoweredOn) {
        throw new Error("Turn on Bluetooth on the Android phone.");
      }

      if (
        Platform.OS === "android" &&
        Number(Platform.Version) >= 31
      ) {
        const { PermissionsAndroid } = require("react-native");

        const p = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT
        ]);

        if (
          Object.values(p).some(
            (v: any) => v !== PermissionsAndroid.RESULTS.GRANTED
          )
        ) {
          throw new Error(
            "Bluetooth scan/connect permissions are required."
          );
        }
      } else if (Platform.OS === "android") {
        const { PermissionsAndroid } = require("react-native");

        const p = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
        );

        if (p !== PermissionsAndroid.RESULTS.GRANTED) {
          throw new Error(
            "Location permission is required for BLE scanning on this Android version."
          );
        }
      }

      setBleScanning(true);
      setBleState("Scanning for CG-MASTER-00001...");

      bleManager.stopDeviceScan();

      let candidateHandled = false;

      const timer = setTimeout(() => {
        bleManager.stopDeviceScan();
        setBleScanning(false);
        setBleState(
          "Scan finished. No device advertising the Campus Guardian commissioning service was found."
        );
      }, 12000);

      // Discover by service UUID.
      // Do not require a local name: Android may return null
      // when the name is carried in the scan response.
      bleManager.startDeviceScan(
        [BLE_SERVICE],
        { allowDuplicates: false },
        (err, device) => {
          if (err) {
            clearTimeout(timer);
            bleManager.stopDeviceScan();
            setBleScanning(false);
            setBleState(`BLE scan error: ${err.message}`);
            return;
          }

          if (!device || candidateHandled) return;

          candidateHandled = true;
          clearTimeout(timer);

          bleManager.stopDeviceScan();
          setBleScanning(false);
          setBleDevice(device);

          const label =
            device.name ||
            device.localName ||
            "unnamed BLE device";

          setBleState(
            `Commissioning service found (${label}). Connecting and verifying identity...`
          );

          void (async () => {
            let connected: BlePeripheral | undefined;

            try {
              connected = await device.connect({ timeout: 10000 });

              await connected.discoverAllServicesAndCharacteristics();

              const idChar =
                await connected.readCharacteristicForService(
                  BLE_SERVICE,
                  BLE_ID
                );

              const stateChar =
                await connected.readCharacteristicForService(
                  BLE_SERVICE,
                  BLE_STATE
                );

              const id = idChar.value ? atob(idChar.value) : "";
              const st = stateChar.value ? atob(stateChar.value) : "";

              if (id !== "CG-MASTER-00001") {
                throw new Error(
                  `Wrong BLE device identity: expected CG-MASTER-00001, received ${id || "empty identity"}.`
                );
              }

              setBleIdentity(id);
              connected.onDisconnected(() => {
                setBleDevice(null);
                setBleIdentity("");
                setBleState("Master BLE disconnected. Reconnect before enrollment or approval.");
              });
              setBleState(`Connected - ${st}`);

              setMessage("BLE identity verified. The Master is ready for app-led commissioning.");
            } catch (e) {
              if (connected) {
                try {
                  await bleManager.cancelDeviceConnection(connected.id);
                } catch {}
              }

              setBleDevice(null);
              setBleIdentity("");

              setBleState(
                e instanceof Error
                  ? e.message
                  : "BLE connection or identity verification failed"
              );
            }
          })();
        }
      );
    } catch (e) {
      setBleScanning(false);
      setBleState(e instanceof Error ? e.message : "BLE scan failed");
    }
  };

  const commissionMaster = async () => {
    if (!token || !bleDevice || bleIdentity !== "CG-MASTER-00001") return;
    setMasterCommissioning(true); setError(""); setMessage("");
    try {
      const provision = await request("/admin/masters/provision-existing", token, {
        method: "POST", body: JSON.stringify({
          deviceId: "CG-MASTER-00001", siteId: "EXPO_SITE", buildingId: "BLOCK_A",
          floorId: "FLOOR_1", locationId: "MASTER_RACK_UTILITY"
        })
      });
      if (provision?.data?.alreadyActive) {
        setMessage("Master is already ACTIVE in the backend."); await load(token); return;
      }
      const bundle = provision?.data?.provisioningBundle;
      if (!bundle?.deviceKey) throw new Error("Backend did not return a one-time Master provisioning bundle");
      if (provision?.data?.commissioningState === "UNCLAIMED") {
        await request("/registry/devices/CG-MASTER-00001/configure", token, {
          method: "POST", body: JSON.stringify({ locationId: "MASTER_RACK_UTILITY" })
        });
      }
      const connected = await bleDevice.isConnected() ? bleDevice : await bleDevice.connect({ timeout: 10000 });
      await connected.discoverAllServicesAndCharacteristics();
      await connected.writeCharacteristicWithResponseForService(
        BLE_SERVICE, BLE_PROVISION, btoa(JSON.stringify(bundle))
      );
      const stateChar = await connected.readCharacteristicForService(BLE_SERVICE, BLE_STATE);
      const stateText = stateChar.value ? atob(stateChar.value) : "";
      if (!stateText.startsWith("MASTER_KEY_INSTALLED;KEY_VERSION=1"))
        throw new Error(`Master did not confirm credential storage: ${stateText || "empty state"}`);
      await request("/registry/devices/CG-MASTER-00001/activate", token, {
        method: "POST", body: JSON.stringify({})
      });
      setBleState(stateText);
      setMessage("Master credential installed over BLE and Master activated in the backend. Prototype demo mode: BLE transfer is not yet protected by LE Secure Connections/device-possession proof.");
      await load(token);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Master commissioning failed");
      // A failed BLE transfer leaves the credential PENDING and device CONFIGURING/UNCLAIMED.
      // Never activate the backend record unless the BLE write was acknowledged.
    } finally { setMasterCommissioning(false); }
  };

  const disconnectMaster = async () => {
    if (bleDevice) {
      try {
        await bleManager.cancelDeviceConnection(bleDevice.id);
      } catch {}
    }

    setBleDevice(null);
    setBleIdentity("");
    setBleState("Disconnected");
  };

  const isMasterBleReady = async () => {
    if (!bleDevice || bleIdentity !== "CG-MASTER-00001") return false;
    try { return await bleDevice.isConnected(); } catch { return false; }
  };

  const startEnrollment = async () => {
    const targetDeviceId = selected?.deviceId || manualDeviceId.trim();
    if (!targetDeviceId) {
      setError("Select a registered node or enter its firmware device ID.");
      return;
    }
    if (!(await isMasterBleReady())) {
      setError("Connect to and verify CG-MASTER-00001 over BLE before starting enrollment.");
      setTab("ble");
      return;
    }
    if (!selectedLocationId) {
      setError("Choose an installation location before starting enrollment.");
      return;
    }

    setBusy(true);
    setError("");
    setMessage("");
    setSessionStatus(null);

    try {
      let oneTimeClaim = claimSecret.trim();
      if (!oneTimeClaim) {
        const claim = await request(`/admin/devices/${targetDeviceId}/reissue-claim`, token, {
          method: "POST",
          body: JSON.stringify({})
        });
        oneTimeClaim = claim?.data?.claimSecret || "";
      }

      if (!oneTimeClaim) throw new Error("No one-time claim is available for this node.");
      const r = await request("/enrollment/sessions", token, {
        method: "POST",
        body: JSON.stringify({
          deviceId: targetDeviceId,
          claimSecret: oneTimeClaim,
          masterId: masterId.trim() || "CG-MASTER-00001"
        })
      });

      const data = r.data || {};
      setSessionId(data.sessionId || "");
      setSessionStatus(data);
      setClaimSecret("");
      setManualDeviceId(targetDeviceId);

      setMessage(
        data.dispatchStatus === "PUBLISHED"
          ? "Enrollment challenge published to the Master. Wait for proof verification, then approve the selected profile and location."
          : "Enrollment session created, but challenge was not published. Retry dispatch when the Master is available."
      );
      await load(token);
      const refreshedRegistry = await request("/registry/devices", token);
      const restoredDevice = (Array.isArray(refreshedRegistry?.data) ? refreshedRegistry.data : [])
        .find((item: Device) => item.deviceId === targetDeviceId);
      if (restoredDevice) {
        setSelected(restoredDevice);
        setNodeProfile(restoredDevice.nodeType === "WATER" ? "WATER" : "ROOM");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start enrollment");
    } finally {
      setBusy(false);
    }
  };

  const recoverMissingKeyAndEnroll = async () => {
    const targetDeviceId = selected?.deviceId || manualDeviceId.trim();
    if (!targetDeviceId) {
      setError("Enter the node device ID first.");
      return;
    }
    if (!selectedLocationId) {
      setError("Choose the installation location first.");
      return;
    }
    if (!(await isMasterBleReady()) || !bleDevice) {
      setError("Connect to CG-MASTER-00001 over BLE first.");
      setTab("ble");
      return;
    }

    setBusy(true);
    setError("");
    setMessage("Issuing a replacement device key...");
    try {
      const hardwareFamily = selected?.hardwareFamily || "ESP32";
      if (!["ESP8266", "ESP32", "ESP32_C3"].includes(hardwareFamily)) {
        throw new Error(`Unsupported sensing-node hardware family: ${hardwareFamily}`);
      }
      const hardwareModel = hardwareFamily === "ESP32_C3"
        ? "ESP32-C3 SuperMini"
        : hardwareFamily === "ESP8266"
          ? "NodeMCU-ESP8266"
          : "ESP32-DevKit-V1";

      const issued = await request(`/admin/devices/${targetDeviceId}/recover-missing-key`, token, {
        method: "POST",
        body: JSON.stringify({
          hardwareFamily,
          hardwareModel,
          nodeType: nodeProfile,
          locationId: selectedLocationId,
          masterId: masterId.trim() || "CG-MASTER-00001"
        })
      });
      const data = issued?.data;
      if (!data?.provisioningBundle?.deviceKey || !data?.claimSecret || !data?.keyVersion) {
        throw new Error("Backend did not return the one-time recovery bundle.");
      }

      const connected = await bleDevice.isConnected()
        ? bleDevice
        : await bleDevice.connect({ timeout: 10000 });
      await connected.discoverAllServicesAndCharacteristics();
      setMessage("Sending replacement key through the Master to the node...");
      await writeProvisioningBundleInChunks(connected, data.provisioningBundle);

      let acknowledged = false;
      let lastState = "";
      for (let attempt = 0; attempt < 25; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        const state = await connected.readCharacteristicForService(BLE_SERVICE, BLE_STATE);
        lastState = state.value ? atob(state.value) : "";
        setBleState(lastState || "Waiting for node EEPROM acknowledgement...");
        if (lastState.startsWith(`NODE_KEY_INSTALLED;${targetDeviceId};KEY_VERSION=${data.keyVersion}`)) {
          acknowledged = true;
          break;
        }
        if (lastState.startsWith("ERROR;")) {
          throw new Error(`Master provisioning failed: ${lastState}`);
        }
      }
      if (!acknowledged) {
        throw new Error(`Node did not confirm EEPROM storage. Last Master status: ${lastState || "no status"}. Backend credential remains PENDING.`);
      }

      await request(`/admin/devices/${targetDeviceId}/recover-missing-key/confirm`, token, {
        method: "POST",
        body: JSON.stringify({ keyVersion: data.keyVersion })
      });

      const enrolled = await request("/enrollment/sessions", token, {
        method: "POST",
        body: JSON.stringify({
          deviceId: targetDeviceId,
          claimSecret: data.claimSecret,
          masterId: masterId.trim() || "CG-MASTER-00001"
        })
      });
      setSessionId(enrolled?.data?.sessionId || "");
      setSessionStatus(enrolled?.data || null);
      setClaimSecret("");
      setManualDeviceId(targetDeviceId);
      await load(token);
      const refreshed = await request("/registry/devices", token);
      const restoredDevice = (Array.isArray(refreshed?.data) ? refreshed.data : [])
        .find((item: Device) => item.deviceId === targetDeviceId);
      if (restoredDevice) setSelected(restoredDevice);
      setMessage(`New key stored and acknowledged (version ${data.keyVersion}). Credential activated; enrollment challenge ${enrolled?.data?.dispatchStatus || "created"}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Device key recovery failed");
    } finally {
      setBusy(false);
    }
  };

  const retireSelectedDevice = async () => {
    if (!selected) {
      setError("Select a device before retiring it.");
      return;
    }
    if (selected.commissioningState === "RETIRED") {
      setError("This device is already retired.");
      return;
    }
    Alert.alert(
      "Retire device?",
      "This disables normal runtime acceptance but preserves the permanent device identity, credential audit trail and telemetry history. It does not physically erase the key.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Retire device",
          style: "destructive",
          onPress: async () => {
            setBusy(true); setError(""); setMessage("");
            try {
              await request(`/registry/devices/${selected.deviceId}/retire`, token, {
                method: "POST",
                body: JSON.stringify({ reason: "Administrator retired device through Campus Guardian mobile app" })
              });
              await load(token);
              setMessage(`Device ${selected.deviceId} retired. Its history and identity were preserved.`);
              const refreshed = await request("/registry/devices", token);
              const item = (refreshed?.data || []).find((d: Device) => d.deviceId === selected.deviceId);
              if (item) setSelected(item);
            } catch (e) {
              setError(e instanceof Error ? e.message : "Could not retire device");
            } finally { setBusy(false); }
          }
        }
      ]
    );
  };

  const resetNodeEnrollment = async () => {
    const targetDeviceId = selected?.deviceId || manualDeviceId.trim();
    if (!targetDeviceId) {
      setError("Select a node or enter its device ID first.");
      return;
    }
    Alert.alert(
      "Reset node enrollment?",
      "This clears the node's backend assignment and enrollment sessions, but preserves its existing encrypted device key. The physical node key will not be changed.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset enrollment",
          style: "destructive",
          onPress: async () => {
            setBusy(true);
            setError("");
            setMessage("");
            try {
              await request(`/admin/devices/${targetDeviceId}/reset-enrollment`, token, {
                method: "POST",
                body: JSON.stringify({ reason: "Administrator requested node re-enrollment while preserving the existing device credential" })
              });
              setClaimSecret("");
              setSessionId("");
              setSessionStatus(null);
              await load(token);
              const refreshed = await request("/registry/devices", token);
              const item = (Array.isArray(refreshed?.data) ? refreshed.data : [])
                .find((x: Device) => x.deviceId === targetDeviceId);
              if (item) setSelected(item);
              setManualDeviceId(targetDeviceId);
              setMessage("Enrollment reset. Existing device key was preserved. Start enrollment to issue a fresh one-time claim.");
            } catch (e) {
              setError(e instanceof Error ? e.message : "Could not reset node enrollment");
            } finally {
              setBusy(false);
            }
          }
        }
      ]
    );
  };

  const checkEnrollment = async () => {
    if (!sessionId) return;

    setBusy(true);
    setError("");

    try {
      const r = await request(`/enrollment/sessions/${sessionId}`, token);

      setSessionStatus(r.data);
      setMessage("Enrollment status refreshed");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Status check failed"
      );
    } finally {
      setBusy(false);
    }
  };

  const approveAndActivateNode = async () => {
    if (!selected) return;
    if (!(await isMasterBleReady())) {
      setError("Master BLE connection was lost. Reconnect before approving this node.");
      setTab("ble");
      return;
    }
    if (!selectedLocationId) { setError("Choose a location before approving the node."); return; }
    const chosenLocation = locations.find(x => x.locationId === selectedLocationId);
    if (!chosenLocation) { setError("Selected location is no longer available. Refresh the registry."); return; }
    if (nodeProfile === "ROOM" && chosenLocation.type !== "ROOM") { setError("ROOM profile requires a ROOM location."); return; }
    if (nodeProfile === "WATER" && chosenLocation.type !== "UTILITY_AREA") { setError("WATER profile requires a UTILITY_AREA location."); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      const current = sessionStatus?.status;
      if (current !== "PENDING_APPROVAL")
        throw new Error("Node must first complete HMAC enrollment and reach PENDING_APPROVAL");
      await request(`/registry/devices/${selected.deviceId}/approve`, token, {
        method: "POST", body: JSON.stringify({ locationId: selectedLocationId, masterId: "CG-MASTER-00001", nodeType: nodeProfile })
      });
      setMessage(`Node approved and assigned as ${nodeProfile} at ${chosenLocation.name}. Firmware configuration and acknowledgement are still required before activation.`);
      await load(token);
      const latest = await request(`/enrollment/sessions/${sessionId}`, token);
      setSessionStatus(latest.data);
    } catch (e) { setError(e instanceof Error ? e.message : "Node approval failed"); }
    finally { setBusy(false); }
  };

  const retryDispatch = async () => {
    if (!sessionId) return;

    setBusy(true);
    setError("");

    try {
      const r = await request(
        `/enrollment/sessions/${sessionId}/dispatch`,
        token,
        {
          method: "POST",
          body: JSON.stringify({})
        }
      );

      setSessionStatus(r.data);
      setMessage(
        "Challenge dispatch request accepted; check enrollment status for device proof."
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Dispatch retry failed"
      );
    } finally {
      setBusy(false);
    }
  };

  const openIncident = async (incident: Incident) => {
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await request(`/incidents/${encodeURIComponent(incident.incidentId)}`, token);
      setSelectedIncident(result.data || incident);
      setIncidentReason("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load incident details"); }
    finally { setBusy(false); }
  };

  const runIncidentAction = async (action: "acknowledge" | "start" | "resolve" | "verify" | "close" | "reopen", passed?: boolean) => {
    if (!selectedIncident) return;
    if (["resolve", "close", "reopen"].includes(action) && incidentReason.trim().length < 3) {
      setError("Enter a reason of at least 3 characters before this action.");
      return;
    }
    setBusy(true); setError(""); setMessage("");
    try {
      const body: any = {};
      if (incidentReason.trim()) body.reason = incidentReason.trim();
      if (action === "verify") body.passed = passed;
      const result = await request(`/incidents/${encodeURIComponent(selectedIncident.incidentId)}/${action}`, token, {
        method: "POST", body: JSON.stringify(body)
      });
      setSelectedIncident(result.data || selectedIncident);
      setIncidentReason("");
      await loadOperational(token);
      setMessage(`Incident ${action} action completed.`);
    } catch (e) { setError(e instanceof Error ? e.message : `Could not ${action} incident`); }
    finally { setBusy(false); }
  };

  const openTicket = async (ticket: MaintenanceTicket) => {
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await request(`/maintenance/tickets/${encodeURIComponent(ticket.ticketId)}`, token);
      setSelectedTicket(result.data || ticket);
      setTicketNote("");
      setTicketReason("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load work order details");
    } finally { setBusy(false); }
  };

  const addTicketNote = async () => {
    if (!selectedTicket || ticketNote.trim().length < 2) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await request(`/maintenance/tickets/${encodeURIComponent(selectedTicket.ticketId)}/entries`, token, {
        method: "POST",
        body: JSON.stringify({ text: ticketNote.trim(), kind: "WORK" })
      });
      setSelectedTicket(result.data || selectedTicket);
      setTicketNote("");
      await loadOperational(token);
      setMessage("Work update added to the ticket timeline.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not add work update"); }
    finally { setBusy(false); }
  };

  const runTicketAction = async (action: "start" | "block" | "resolve" | "verify" | "close" | "reopen", passed?: boolean) => {
    if (!selectedTicket) return;
    if (["block", "resolve", "reopen"].includes(action) && ticketReason.trim().length < 3) {
      setError("Enter a reason of at least 3 characters before this action.");
      return;
    }
    setBusy(true); setError(""); setMessage("");
    try {
      const body: any = {};
      if (ticketReason.trim()) body.reason = ticketReason.trim();
      if (action === "verify") body.passed = passed;
      const result = await request(`/maintenance/tickets/${encodeURIComponent(selectedTicket.ticketId)}/${action}`, token, {
        method: "POST", body: JSON.stringify(body)
      });
      setSelectedTicket(result.data || selectedTicket);
      setTicketReason("");
      await loadOperational(token);
      setMessage(`Work order ${action} action completed.`);
    } catch (e) { setError(e instanceof Error ? e.message : `Could not ${action} work order`); }
    finally { setBusy(false); }
  };

  const purgeSelectedDevice = async () => {
    if (!selected) return;
    if (purgeConfirmId.trim() !== selected.deviceId) {
      setError("Type the exact device ID to confirm permanent deletion.");
      return;
    }
    if (purgeReason.trim().length < 8) {
      setError("Enter a deletion reason of at least 8 characters.");
      return;
    }
    Alert.alert(
      "Permanently delete node?",
      `This removes the device registry record and its device-linked credentials, enrollment records, telemetry, incidents and maintenance data. This cannot be undone. It does NOT erase the physical board's EEPROM. Continue with ${selected.deviceId}?`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Permanently delete", style: "destructive", onPress: async () => {
          setBusy(true); setError(""); setMessage("");
          try {
            const result = await request(`/registry/devices/${encodeURIComponent(selected.deviceId)}/purge`, token, {
              method: "POST",
              body: JSON.stringify({ confirmDeviceId: purgeConfirmId.trim(), reason: purgeReason.trim() })
            });
            setSelected(null); setPurgeConfirmId(""); setDeviceAudit([]);
            await load(token);
            setMessage(`Node permanently deleted. Database records removed: ${JSON.stringify(result?.data?.deleted || {})}. Hardware EEPROM was not erased.`);
          } catch (e) { setError(e instanceof Error ? e.message : "Permanent deletion failed"); }
          finally { setBusy(false); }
        }}
      ]
    );
  };

  const openDeviceAudit = async (device: Device) => {
    setSelected(device); setPurgeConfirmId(""); setDeviceAudit([]);
    setBusy(true); setError("");
    try {
      const result = await request(`/registry/devices/${encodeURIComponent(device.deviceId)}/audit`, token);
      setDeviceAudit(Array.isArray(result?.data) ? result.data : []);
    } catch (e) {
      // Audit is global-admin only; the device detail itself remains available.
      setError(e instanceof Error ? e.message : "Device audit is unavailable for this role");
    } finally { setBusy(false); }
  };

  const acknowledgeIncident = async (incidentId: string) => {
    setBusy(true); setError(""); setMessage("");
    try {
      await request(`/incidents/${encodeURIComponent(incidentId)}/acknowledge`, token, {
        method: "POST", body: JSON.stringify({})
      });
      await loadOperational(token);
      setMessage(`Incident ${incidentId} acknowledged.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not acknowledge incident");
    } finally { setBusy(false); }
  };

  const markNotificationRead = async (item: NotificationItem) => {
    if (item.readAt) return;
    try {
      const result = await request(`/notifications/${encodeURIComponent(item._id)}/read`, token, {
        method: "POST", body: JSON.stringify({})
      });
      const readAt = result?.data?.readAt || new Date().toISOString();
      setNotifications(previous => previous.map(n => n._id === item._id ? { ...n, readAt } : n));
      setUnreadNotificationCount(previous => Math.max(0, previous - 1));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not mark notification as read");
      throw e;
    }
  };

  const markAllNotificationsRead = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      await request("/notifications/read-all", token, { method: "POST", body: JSON.stringify({}) });
      const now = new Date().toISOString();
      setNotifications(previous => previous.map(n => ({ ...n, readAt: n.readAt || now })));
      setUnreadNotificationCount(0);
      setMessage("All notifications marked as read.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not mark notifications as read");
    } finally { setBusy(false); }
  };

  const openNotification = async (item: NotificationItem) => {
    try {
      await markNotificationRead(item);
    } catch { return; }
    if (item.resourceType === "INCIDENT") {
      setTab("alerts");
      const incident = incidents.find(x => x.incidentId === item.resourceId);
      if (incident) await openIncident(incident);
      else setError("The linked incident is not available in your current account scope.");
      return;
    }
    setTab("maintenance");
    const ticket = tickets.find(x => x.ticketId === item.resourceId);
    if (ticket) await openTicket(ticket);
    else setError("The linked work order is not available in your current account scope.");
  };

  const submitReport = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const location = locations.find(x => x.locationId === reportLocationId);
      if (!location) throw new Error("Select a valid location before submitting the report.");
      const resolvedSiteId = location.siteId || siteId;
      await request("/reports", token, {
        method: "POST",
        body: JSON.stringify({
          title: reportTitle.trim(), description: reportDescription.trim(),
          category: reportCategory, severity: reportSeverity,
          locationId: location.locationId, siteId: resolvedSiteId,
          isSimulated: false
        })
      });
      setReportTitle(""); setReportDescription("");
      await loadOperational(token);
      setMessage("Report submitted. It is recorded as a user report; sensor verification is not implied.");
      setTab("myReports");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit report");
    } finally { setBusy(false); }
  };

  const counts = useMemo(
    () => ({
      total: devices.length,
      active: devices.filter(
        x => x.commissioningState === "ACTIVE"
      ).length,
      pending: devices.filter(x =>
        [
          "UNCLAIMED",
          "PENDING_APPROVAL",
          "CONFIGURING"
        ].includes(x.commissioningState || "")
      ).length
    }),
    [devices]
  );

  const operationalCounts = useMemo(() => ({
    online: devices.filter(d => d.status === "ONLINE").length,
    stale: devices.filter(d => d.status === "STALE").length,
    offline: devices.filter(d => d.status === "OFFLINE").length,
    unknown: devices.filter(d => !["ONLINE", "STALE", "OFFLINE"].includes(d.status || "")).length,
    critical: incidents.filter(i => i.severity === "CRITICAL" && !["RESOLVED", "CLOSED"].includes(i.status || "")).length,
    openIncidents: incidents.filter(i => !["RESOLVED", "CLOSED"].includes(i.status || "")).length,
    openTickets: tickets.filter(t => !["RESOLVED", "CLOSED"].includes(t.status || "")).length
  }), [devices, incidents, tickets]);

  const selectedMonitorDevice = devices.find(d => d.deviceId === monitorDeviceId) || null;
  const selectedMonitor = monitorDeviceId ? telemetryByDevice[monitorDeviceId] : null;
  const selectedHistory = monitorDeviceId ? historyByDevice[monitorDeviceId] || [] : [];
  const myReports = useMemo(() => {
    const currentUserId = String(user?.id || (user as any)?._id || "");
    return incidents.filter(item =>
      item.source === "MANUAL_REPORT" &&
      String(item.reporterUserId || "") === currentUserId
    );
  }, [incidents, user]);

  const locationName = (id?: string | null) => {
    if (!id) return "Unassigned";
    return locations.find(l => l.locationId === id)?.name || id;
  };

  const displayValue = (value: unknown) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return "No valid reading";
    return value.toFixed(2);
  };

  // Sensor values are read only from the backend's named `readings` contract.
  // Do not infer physical units from raw channel numbers.
  const sensorReadings = (deviceId: string): Record<string, unknown> => {
    const snapshot = telemetryByDevice[deviceId] as any;
    const latest = snapshot?.latestTelemetry || snapshot;
    return latest?.readings && typeof latest.readings === "object" ? latest.readings : {};
  };
  const sensorNumber = (deviceId: string, key: string, suffix: string) => {
    const value = sensorReadings(deviceId)[key];
    return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(1)}${suffix}` : "—";
  };
  const sensorState = (deviceId: string, key: string) => {
    const value = sensorReadings(deviceId)[key];
    if (typeof value === "boolean") return value ? "ACTIVE" : "CLEAR";
    if (typeof value === "string" && value.trim()) return value.replaceAll("_", " ");
    return "UNKNOWN";
  };
  const activeRoomNodes = devices.filter(d => d.deviceRole === "SENSING_NODE" && d.nodeType === "ROOM" && d.commissioningState === "ACTIVE");
  const activeWaterNodes = devices.filter(d => d.deviceRole === "SENSING_NODE" && d.nodeType === "WATER" && d.commissioningState === "ACTIVE");
  const activeGasIncidents = incidents.filter(i => !["RESOLVED", "CLOSED"].includes(i.status || "") && /gas|smoke|mq-?2|air.?quality/i.test(`${i.category || ""} ${i.title || ""} ${i.description || ""}`));

  const displayTime = (value?: string) => {
    if (!value) return "No timestamp available";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Invalid timestamp" : date.toLocaleString();
  };

  const openMonitor = (device: Device) => {
    setMonitorDeviceId(device.deviceId);
    setSelected(device);
    setTab("monitor");
  };

  if (!user) {
    return (
      <SafeAreaView style={s.safe}>
        <KeyboardAvoidingView
          style={s.center}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Text style={s.title}>Campus Guardian</Text>
          <Text style={s.muted}>Secure sign in · role-based access</Text>

          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="Email"
            placeholderTextColor="#718096"
            autoCapitalize="none"
            keyboardType="email-address"
            style={s.input}
          />

          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Password"
            placeholderTextColor="#718096"
            secureTextEntry
            style={s.input}
          />

          {error ? <Text style={s.error}>{error}</Text> : null}

          <Btn
            label={busy ? "Signing in..." : "Sign in"}
            onPress={login}
            disabled={busy || !email.trim() || !password}
          />
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.safe}>
      <View style={s.header}>
        <View>
          <Text style={s.title}>Campus Guardian</Text>
          <Text style={s.muted}>
            Welcome, {user.displayName || user.email}
          </Text>
        </View>

        <Pressable onPress={logout}>
          <Text style={s.link}>Sign out</Text>
        </Pressable>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
        {([
          ["overview", "Overview"], ["spaces", "Rooms"], ["monitor", "Monitor"], ["alerts", "Alerts"],
          ["notifications", `Notifications${unreadNotificationCount > 0 ? ` (${unreadNotificationCount})` : ""}`],
          ["report", "Report issue"], ["myReports", "My reports"], ["maintenance", "Maintenance"], ["devices", "Devices"],
          ["locations", "Locations"], ["enroll", "Enroll"], ["ble", "Master BLE"], ["profile", "Profile"], ["washingDemo", "Washing Machine"]
        ] as const).filter(([x]) => {
          const globalAdmin = user.role === "ADMIN" && user.scope?.global === true;
          if (["devices", "locations", "enroll", "ble"].includes(x)) return globalAdmin;
          if (x === "spaces") return true;
          if (x === "maintenance") return ["MAINTENANCE_WORKER", "MANAGER", "ADMIN", "RESIDENT"].includes(user.role);
          return true;
        }).map(([x, label]) => (
          <Pressable key={x} onPress={() => x === "washingDemo" ? router.push("/washing-machine") : setTab(x)} style={[s.tab, tab === x && s.tabOn]}>
            <Text style={[s.tabText, tab === x && s.tabTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor="#65D6AD"
          />
        }
      >
        {error ? <Text style={s.error}>{error}</Text> : null}
        {message ? <Text style={s.success}>{message}</Text> : null}

        {tab === "overview" ? (
          <>
            <View style={s.heroCard}>
              <Text style={s.eyebrow}>CAMPUS OPERATIONS</Text>
              <Text style={s.heroTitle}>What needs attention?</Text>
              <Text style={s.muted}>A live operational summary based on backend device state, incidents and work orders.</Text>
              <Text style={s.small}>Last refreshed: {displayTime(opsUpdatedAt)}</Text>
            </View>
            <View style={s.stats}>
              <View style={s.stat}><Text style={s.statNum}>{counts.total}</Text><Text style={s.muted}>DEVICES</Text></View>
              <View style={s.stat}><Text style={s.statNum}>{operationalCounts.online}</Text><Text style={s.muted}>ONLINE</Text></View>
              <View style={s.stat}><Text style={s.statNum}>{counts.pending}</Text><Text style={s.muted}>PENDING</Text></View>
            </View>
            <View style={s.stats}>
              <View style={s.stat}><Text style={s.statNum}>{operationalCounts.critical}</Text><Text style={s.muted}>CRITICAL</Text></View>
              <View style={s.stat}><Text style={s.statNum}>{operationalCounts.openIncidents}</Text><Text style={s.muted}>OPEN ISSUES</Text></View>
              <View style={s.stat}><Text style={s.statNum}>{operationalCounts.openTickets}</Text><Text style={s.muted}>WORK ORDERS</Text></View>
            </View>

            <Text style={s.heading}>Live sensor overview</Text>
            <Text style={s.small}>Named readings from active nodes only. Missing values remain unavailable.</Text>
            <View style={s.card}>
              <View style={s.row}><Text style={s.cardTitle}>Room environment</Text><Text style={s.eyebrow}>DHT · BACKEND READINGS</Text></View>
              {activeRoomNodes.length === 0 ? <Text style={s.empty}>No active ROOM sensing nodes are registered.</Text> : activeRoomNodes.map(d => (
                <View key={d.deviceId} style={s.sensorNode}>
                  <View style={s.row}><Text style={s.cardTitle}>{locationName(d.locationId)}</Text><Text style={s.statusPill}>{d.status || "UNKNOWN"}</Text></View>
                  <Text style={s.small}>{d.deviceId} · Updated {displayTime(telemetryByDevice[d.deviceId]?.latestTelemetry?.receivedAt || d.lastSeen)}</Text>
                  <View style={s.sensorMetricRow}>
                    <View style={s.sensorMetric}><Text style={s.sensorMetricLabel}>TEMPERATURE</Text><Text style={s.sensorMetricValue}>{sensorNumber(d.deviceId, "temperatureC", " °C")}</Text></View>
                    <View style={s.sensorMetric}><Text style={s.sensorMetricLabel}>HUMIDITY</Text><Text style={s.sensorMetricValue}>{sensorNumber(d.deviceId, "humidityPct", " %")}</Text></View>
                  </View>
                </View>
              ))}
            </View>
            <View style={s.card}>
              <View style={s.row}><Text style={s.cardTitle}>Water system</Text><Text style={s.eyebrow}>FLOW · TANK · LEAK</Text></View>
              {activeWaterNodes.length === 0 ? <Text style={s.empty}>No active WATER sensing nodes are registered.</Text> : activeWaterNodes.map(d => (
                <View key={d.deviceId} style={s.sensorNode}>
                  <View style={s.row}><Text style={s.cardTitle}>{locationName(d.locationId)}</Text><Text style={s.statusPill}>{d.status || "UNKNOWN"}</Text></View>
                  <Text style={s.small}>{d.deviceId} · Updated {displayTime(telemetryByDevice[d.deviceId]?.latestTelemetry?.receivedAt || d.lastSeen)}</Text>
                  <View style={s.sensorMetricRow}>
                    <View style={s.sensorMetric}><Text style={s.sensorMetricLabel}>FLOW RATE</Text><Text style={s.sensorMetricValue}>{sensorNumber(d.deviceId, "flowRateLMin", " L/min")}</Text></View>
                    <View style={s.sensorMetric}><Text style={s.sensorMetricLabel}>TOTAL VOLUME</Text><Text style={s.sensorMetricValue}>{sensorNumber(d.deviceId, "totalVolumeL", " L")}</Text></View>
                  </View>
                  <View style={s.row}><Text style={s.small}>Tank float</Text><Text style={s.pill}>{sensorState(d.deviceId, "tankFloatState")}</Text></View>
                  <View style={s.row}><Text style={s.small}>Moisture / rain</Text><Text style={s.pill}>{sensorState(d.deviceId, "rainDetected")}</Text></View>
                </View>
              ))}
              <Text style={s.small}>Float switch is a single-point state, not a tank percentage. Moisture input is shown as a state, not a calibrated moisture value.</Text>
            </View>
            <View style={[s.card, activeGasIncidents.length > 0 && s.alertCard]}>
              <View style={s.row}><Text style={s.cardTitle}>Gas / smoke warnings</Text><Text style={activeGasIncidents.length > 0 ? s.dangerText : s.warningText}>{activeGasIncidents.length > 0 ? "ACTIVE CASE" : "STATUS UNKNOWN"}</Text></View>
              <Text style={s.sensorGasCount}>{activeGasIncidents.length > 0 ? `${activeGasIncidents.length} active gas/smoke incident(s)` : "No active gas/smoke incident returned"}</Text>
              {activeGasIncidents.slice(0, 3).map(i => <View key={i.incidentId} style={s.historyRow}><View style={{flex:1}}><Text style={s.cardTitle}>{i.title}</Text><Text style={s.small}>{locationName(i.locationId)} · {i.severity || "UNSPECIFIED"} · {i.status || "UNKNOWN"}</Text></View></View>)}
              <Text style={s.small}>MQ-2 calibration is not present in the current telemetry contract. This screen does not convert raw ADC values into ppm, AQI, or warning thresholds. No active incident is not proof of safe air.</Text>
            </View>

            <Text style={s.heading}>Connectivity health</Text>
            <View style={s.card}>
              <View style={s.row}><Text style={s.cardTitle}>Online</Text><Text style={s.goodText}>{operationalCounts.online}</Text></View>
              <View style={s.row}><Text style={s.cardTitle}>Stale</Text><Text style={s.warningText}>{operationalCounts.stale}</Text></View>
              <View style={s.row}><Text style={s.cardTitle}>Offline</Text><Text style={s.dangerText}>{operationalCounts.offline}</Text></View>
              <View style={s.row}><Text style={s.cardTitle}>Unknown / other</Text><Text style={s.pill}>{operationalCounts.unknown}</Text></View>
              <Text style={s.small}>Connectivity labels come from backend device status. Unknown is not treated as healthy.</Text>
            </View>
            <View style={s.row}><Text style={s.heading}>Recent incidents</Text><Pressable onPress={() => setTab("alerts")}><Text style={s.link}>View all</Text></Pressable></View>
            {incidents.filter(i => !["RESOLVED", "CLOSED"].includes(i.status || "")).slice(0, 4).map(i => (
              <View key={i.incidentId} style={s.card}>
                <View style={s.row}><Text style={s.cardTitle}>{i.title}</Text><Text style={i.severity === "CRITICAL" ? s.dangerText : s.warningText}>{i.severity || "UNSPECIFIED"}</Text></View>
                <Text style={s.small}>{i.locationId || "Location unknown"} · {i.status || "Status unknown"}</Text>
                <Text style={s.small}>{displayTime(i.createdAt)}{i.isSimulated ? " · SIMULATED" : ""}</Text>
              </View>
            ))}
            {incidents.length === 0 ? <Text style={s.empty}>No incident records returned. This does not prove all sensors are normal.</Text> : null}
            <Text style={s.heading}>Latest device activity</Text>
            {devices.filter(d => d.commissioningState === "ACTIVE").slice(0, 5).map(d => {
              const snap = telemetryByDevice[d.deviceId]?.latestTelemetry;
              return <Pressable key={d.deviceId} style={s.card} onPress={() => openMonitor(d)}>
                <View style={s.row}><Text style={s.cardTitle}>{d.deviceId}</Text><Text style={s.pill}>{d.status || "UNKNOWN"}</Text></View>
                <Text style={s.small}>{locationName(d.locationId)} · {d.nodeType || "Profile unknown"}</Text>
                <Text style={s.small}>{snap ? `Latest frame #${snap.sequence ?? "?"} · ${displayTime(snap.receivedAt || snap.serverReceivedAt)}` : "No latest telemetry available"}</Text>
                <Text style={s.link}>Open monitoring →</Text>
              </Pressable>;
            })}
          </>
        ) : null}

        {tab === "spaces" ? (
          <>
            <Text style={s.heading}>Rooms & infrastructure</Text>
            <Text style={s.muted}>Locations and device health visible within your assigned access scope.</Text>
            <View style={s.row}>
              {(["ALL", "ROOM", "UTILITY_AREA"] as const).map(kind => (
                <Btn key={kind} label={kind === "ALL" ? "All" : kind === "ROOM" ? "Rooms" : "Water areas"} secondary={spacesFilter !== kind} onPress={() => setSpacesFilter(kind)} />
              ))}
            </View>
            {locations.filter(x => spacesFilter === "ALL" || x.type === spacesFilter).map(location => {
              const scopedDevices = devices.filter(d => d.locationId === location.locationId);
              const openIssues = incidents.filter(i => i.locationId === location.locationId && !["RESOLVED", "CLOSED"].includes(i.status || ""));
              return (
                <View key={location.locationId} style={s.card}>
                  <View style={s.row}><Text style={s.cardTitle}>{location.name}</Text><Text style={s.pill}>{location.type}</Text></View>
                  <Text style={s.small}>{location.locationId} · {location.parentLocationId || "Top level"}</Text>
                  <View style={s.stats}>
                    <View style={s.stat}><Text style={s.statNum}>{scopedDevices.length}</Text><Text style={s.muted}>DEVICES</Text></View>
                    <View style={s.stat}><Text style={s.statNum}>{scopedDevices.filter(d => d.status === "ONLINE").length}</Text><Text style={s.muted}>ONLINE</Text></View>
                    <View style={s.stat}><Text style={s.statNum}>{openIssues.length}</Text><Text style={s.muted}>OPEN ISSUES</Text></View>
                  </View>
                  {scopedDevices.map(d => <Pressable key={d.deviceId} onPress={() => openMonitor(d)} style={s.historyRow}>
                    <Text style={s.cardTitle}>{d.deviceId}</Text><Text style={s.small}>{d.status || "UNKNOWN"} · {d.nodeType || "—"}</Text>
                  </Pressable>)}
                </View>
              );
            })}
            {locations.length === 0 ? <Text style={s.empty}>No locations are available in your assigned scope.</Text> : null}
          </>
        ) : null}

        {tab === "monitor" ? (
          <>
            <Text style={s.heading}>Live monitoring</Text>
            <Text style={s.muted}>Select an active device. Readings refresh automatically every 15 seconds while this session is open.</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.deviceChips}>
              {devices.filter(d => d.commissioningState === "ACTIVE").map(d => (
                <Pressable key={d.deviceId} onPress={() => setMonitorDeviceId(d.deviceId)} style={[s.chip, monitorDeviceId === d.deviceId && s.chipOn]}>
                  <Text style={s.chipText}>{d.deviceId}</Text>
                </Pressable>
              ))}
            </ScrollView>
            {!devices.some(d => d.commissioningState === "ACTIVE") ? <Text style={s.empty}>No active devices are registered.</Text> : null}
            {selectedMonitorDevice ? <>
              <View style={s.card}>
                <View style={s.row}><Text style={s.cardTitle}>{selectedMonitorDevice.deviceId}</Text><Text style={s.pill}>{selectedMonitor?.status || selectedMonitorDevice.status || "UNKNOWN"}</Text></View>
                <Text style={s.small}>{selectedMonitorDevice.hardwareFamily || "Hardware unknown"} · {selectedMonitorDevice.nodeType || "Profile unknown"}</Text>
                <Text style={s.small}>Location: {locationName(selectedMonitorDevice.locationId)}</Text>
                <Text style={s.small}>Last device seen: {displayTime(selectedMonitor?.lastSeen || selectedMonitorDevice.lastSeen)}</Text>
                <Text style={s.small}>Packet: {selectedMonitor?.latestTelemetry?.packetType || "No telemetry"} · Sequence: {selectedMonitor?.latestTelemetry?.sequence ?? "—"}</Text>
              </View>
              <View style={s.stats}>
                {[0,1,2].map(index => {
                  const latest = selectedMonitor?.latestTelemetry;
                  const value = latest?.values?.[index] ?? (index === 0 ? latest?.channel1 : index === 1 ? latest?.channel2 : latest?.channel3);
                  return <View key={index} style={s.channelCard}><Text style={s.channelLabel}>CHANNEL {index + 1}</Text><Text style={s.channelValue}>{displayValue(value)}</Text><Text style={s.small}>Raw value · unit not mapped</Text></View>;
                })}
              </View>
              <Text style={s.heading}>Recent telemetry</Text>
              {selectedHistory.slice(0, 20).map((frame, index) => <View key={String(frame._id || `${frame.sequence}-${index}`)} style={s.historyRow}>
                <View style={{ flex: 1 }}><Text style={s.cardTitle}>Sequence {frame.sequence ?? "—"}</Text><Text style={s.small}>{displayTime(frame.serverReceivedAt)}</Text></View>
                <Text style={s.small}>{[0,1,2].map(i => displayValue(frame.values?.[i] ?? frame.readings?.[`channel${i+1}`])).join("  /  ")}</Text>
              </View>)}
              {selectedHistory.length === 0 ? <Text style={s.empty}>No telemetry history returned for this device.</Text> : null}
            </> : <Text style={s.empty}>Choose an active device above to inspect its readings.</Text>}
          </>
        ) : null}

        {tab === "alerts" ? (
          <>
            <Text style={s.heading}>Alerts and incidents</Text>
            <Text style={s.muted}>Actionable incidents from the backend. Raw sensor changes are not automatically presented as alerts.</Text>
            {incidents.map(i => <View key={i.incidentId} style={s.card}>
              <View style={s.row}><Text style={s.cardTitle}>{i.title}</Text><Text style={i.severity === "CRITICAL" ? s.dangerText : i.severity === "HIGH" || i.severity === "WARNING" ? s.warningText : s.pill}>{i.severity || "UNSPECIFIED"}</Text></View>
              <Text style={s.small}>{i.incidentId} · {i.category || "GENERAL"}</Text>
              <Text style={s.muted}>{i.description || "No description supplied."}</Text>
              <Text style={s.small}>Location: {locationName(i.locationId)} · Device: {i.deviceId || "Not linked"}</Text>
              <Text style={s.small}>State: {i.status || "UNKNOWN"} · {displayTime(i.createdAt)}</Text>
              {i.isSimulated ? <Text style={s.warningText}>SIMULATED / DEMO INCIDENT</Text> : null}
              {i.status === "OPEN" && ["MAINTENANCE_WORKER", "MANAGER", "ADMIN"].includes(user.role) ? <Btn label={busy ? "Working..." : "Acknowledge incident"} onPress={() => acknowledgeIncident(i.incidentId)} disabled={busy} secondary /> : null}
              <Btn label="View incident details" onPress={() => openIncident(i)} secondary />
            </View>)}
            {selectedIncident ? (
              <View style={s.card}>
                <View style={s.row}><Text style={s.heading}>Incident details</Text><Pressable onPress={() => setSelectedIncident(null)}><Text style={s.link}>Close</Text></Pressable></View>
                <Text style={s.cardTitle}>{selectedIncident.title}</Text>
                <Text style={s.small}>{selectedIncident.incidentId} · {selectedIncident.status || "UNKNOWN"} · {selectedIncident.severity || "UNSPECIFIED"}</Text>
                <Text style={s.muted}>{selectedIncident.description || "No description supplied."}</Text>
                <Text style={s.small}>Location: {locationName(selectedIncident.locationId)} · Device: {selectedIncident.deviceId || "Not linked"}</Text>
                {selectedIncident.isSimulated ? <Text style={s.warningText}>SIMULATED / DEMO INCIDENT</Text> : null}
                <Text style={s.heading}>Action reason</Text>
                <TextInput style={s.input} value={incidentReason} onChangeText={setIncidentReason} placeholder="Required for resolve / reopen" placeholderTextColor="#718096" />
                {selectedIncident.status === "OPEN" && ["MAINTENANCE_WORKER", "MANAGER", "ADMIN"].includes(user.role) ? <Btn label="Acknowledge" onPress={() => runIncidentAction("acknowledge")} disabled={busy} secondary /> : null}
                {["ACKNOWLEDGED", "ASSIGNED", "REOPENED"].includes(selectedIncident.status || "") && ["MAINTENANCE_WORKER", "MANAGER", "ADMIN"].includes(user.role) ? <Btn label="Start investigation" onPress={() => runIncidentAction("start")} disabled={busy} /> : null}
                {["IN_PROGRESS", "ASSIGNED", "ACKNOWLEDGED"].includes(selectedIncident.status || "") && ["MAINTENANCE_WORKER", "MANAGER", "ADMIN"].includes(user.role) ? <Btn label="Resolve incident" onPress={() => runIncidentAction("resolve")} disabled={busy || incidentReason.trim().length < 3} /> : null}
                {["MANAGER", "ADMIN"].includes(user.role) && selectedIncident.status === "RESOLVED" ? <View style={s.row}><Btn label="Verify passed" onPress={() => runIncidentAction("verify", true)} disabled={busy} /><Btn label="Verify failed" onPress={() => runIncidentAction("verify", false)} disabled={busy} secondary /></View> : null}
                {["MANAGER", "ADMIN"].includes(user.role) && selectedIncident.status === "RESOLVED" ? <Btn label="Close incident" onPress={() => runIncidentAction("close")} disabled={busy} secondary /> : null}
                {["MANAGER", "ADMIN"].includes(user.role) && ["CLOSED", "RESOLVED"].includes(selectedIncident.status || "") ? <Btn label="Reopen incident" onPress={() => runIncidentAction("reopen")} disabled={busy || incidentReason.trim().length < 3} secondary /> : null}
                <Text style={s.heading}>Incident timeline</Text>
                {(selectedIncident.timeline || []).slice().reverse().map((event, index) => <View key={`incident-${index}`} style={s.historyRow}><Text style={s.cardTitle}>{event.action} · {event.fromState || "—"} → {event.toState || "—"}</Text><Text style={s.small}>{displayTime(event.occurredAt)}{event.reason ? ` · ${event.reason}` : ""}</Text></View>)}
              </View>
            ) : null}
            {incidents.length === 0 ? <Text style={s.empty}>No incident records are currently available.</Text> : null}
          </>
        ) : null}

        {tab === "notifications" ? (
          <>
            <View style={s.row}>
              <Text style={s.heading}>Notifications</Text>
              <Text style={s.pill}>{unreadNotificationCount} unread</Text>
            </View>
            <Text style={s.muted}>Personal notifications issued by the Campus Guardian backend. The inbox refreshes with the operational data poll; push delivery is not enabled by this API.</Text>
            {notificationError ? <Text style={s.warningText}>Notifications could not be refreshed: {notificationError}</Text> : null}
            {unreadNotificationCount > 0 ? <Btn label={busy ? "Updating..." : "Mark all as read"} onPress={markAllNotificationsRead} disabled={busy} secondary /> : null}
            {notifications.map(item => (
              <Pressable key={item._id} onPress={() => openNotification(item)} style={[s.card, !item.readAt && s.selected]}>
                <View style={s.row}>
                  <Text style={s.cardTitle}>{item.title}</Text>
                  <Text style={!item.readAt ? s.warningText : s.pill}>{item.readAt ? "READ" : "UNREAD"}</Text>
                </View>
                <Text style={s.muted}>{item.body}</Text>
                <Text style={s.small}>{item.type.replace(/_/g, " ")} · {item.resourceType.replace(/_/g, " ")} · {displayTime(item.createdAt)}</Text>
                <Text style={s.small}>Location: {locationName(item.locationId)} · Reference: {item.resourceId}</Text>
                <Text style={s.link}>Open linked record →</Text>
              </Pressable>
            ))}
            {notifications.length === 0 && !notificationError ? <Text style={s.empty}>No notifications have been issued for this account yet.</Text> : null}
          </>
        ) : null}

        {tab === "myReports" ? (
          <>
            <View style={s.row}>
              <Text style={s.heading}>My reports</Text>
              <Btn label="Report an issue" onPress={() => setTab("report")} secondary />
            </View>
            <Text style={s.muted}>Reports submitted by your account. A report is a user observation, not proof that a sensor independently confirmed the issue.</Text>
            {myReports.map(item => (
              <Pressable key={item.incidentId} onPress={() => { setTab("alerts"); void openIncident(item); }} style={s.card}>
                <View style={s.row}>
                  <Text style={s.cardTitle}>{item.title}</Text>
                  <Text style={item.severity === "CRITICAL" ? s.dangerText : item.severity === "HIGH" || item.severity === "WARNING" ? s.warningText : s.pill}>{item.severity || "UNSPECIFIED"}</Text>
                </View>
                <Text style={s.small}>{item.incidentId} · {item.category || "GENERAL"} · {item.status || "UNKNOWN"}</Text>
                <Text style={s.muted}>{item.description || "No description supplied."}</Text>
                <Text style={s.small}>Location: {locationName(item.locationId)} · Submitted: {displayTime(item.createdAt)}</Text>
                <Text style={s.link}>View report status and timeline →</Text>
              </Pressable>
            ))}
            {myReports.length === 0 ? <Text style={s.empty}>You have not submitted any reports, or no personal reports are available in the current API response.</Text> : null}
          </>
        ) : null}

        {tab === "report" ? (
          <>
            <Text style={s.heading}>Report a problem</Text>
            <Text style={s.muted}>Submit a staff/resident observation. This creates a user-reported incident; it does not claim that a sensor confirmed the issue.</Text>
            <View style={s.card}>
              <Text style={s.cardTitle}>Problem title</Text>
              <TextInput style={s.input} value={reportTitle} onChangeText={setReportTitle} placeholder="e.g. Water leaking near tank" placeholderTextColor="#718096" />
              <Text style={s.cardTitle}>Description</Text>
              <TextInput style={[s.input, { minHeight: 100, textAlignVertical: "top" }]} multiline value={reportDescription} onChangeText={setReportDescription} placeholder="Describe what you observed..." placeholderTextColor="#718096" />
              <Text style={s.cardTitle}>Category</Text>
              <View style={s.row}>{(["WATER", "ENVIRONMENT", "DEVICE", "ELECTRICAL", "GENERAL"] as const).map(x => <Btn key={x} label={x} onPress={() => setReportCategory(x)} secondary={reportCategory !== x} />)}</View>
              <Text style={s.cardTitle}>Severity</Text>
              <View style={s.row}>{(["CRITICAL", "HIGH", "WARNING", "INFO"] as const).map(x => <Btn key={x} label={x} onPress={() => setReportSeverity(x)} secondary={reportSeverity !== x} />)}</View>
              <Text style={s.cardTitle}>Location</Text>
              {locations.map(location => <Pressable key={location.locationId} onPress={() => setReportLocationId(location.locationId)} style={[s.locationOption, reportLocationId === location.locationId && s.selected]}><Text style={s.cardTitle}>{location.name}</Text><Text style={s.small}>{location.locationId} · {location.type}</Text></Pressable>)}
              <Btn label={busy ? "Submitting..." : "Submit report"} onPress={submitReport} disabled={busy || reportTitle.trim().length < 4 || reportDescription.trim().length < 8 || !reportLocationId} />
            </View>
          </>
        ) : null}

        {tab === "maintenance" ? (
          <>
            <Text style={s.heading}>Maintenance work orders</Text>
            <Text style={s.muted}>Track work order state and due dates. Actions are only shown when supported by the backend and the signed-in role.</Text>
            {tickets.map(t => <Pressable key={t.ticketId} onPress={() => openTicket(t)} style={[s.card, selectedTicket?.ticketId === t.ticketId && s.selected]}>
              <View style={s.row}><Text style={s.cardTitle}>{t.title}</Text><Text style={t.priority === "CRITICAL" || t.priority === "HIGH" ? s.warningText : s.pill}>{t.priority || "NORMAL"}</Text></View>
              <Text style={s.small}>{t.ticketId} · {t.status || "UNKNOWN"}</Text>
              <Text style={s.muted}>{t.description || "No description supplied."}</Text>
              <Text style={s.small}>Location: {locationName(t.locationId)}</Text>
              <Text style={s.small}>Due: {displayTime(t.dueAt)} · Created: {displayTime(t.createdAt)}</Text>
              <Text style={s.link}>Open work order details →</Text>
            </Pressable>)}
            {selectedTicket ? (
              <View style={s.card}>
                <View style={s.row}><Text style={s.heading}>Work order details</Text><Pressable onPress={() => setSelectedTicket(null)}><Text style={s.link}>Close</Text></Pressable></View>
                <Text style={s.cardTitle}>{selectedTicket.title}</Text>
                <Text style={s.small}>{selectedTicket.ticketId} · {selectedTicket.status || "UNKNOWN"} · {selectedTicket.priority || "NORMAL"}</Text>
                <Text style={s.muted}>{selectedTicket.description || "No description supplied."}</Text>
                <Text style={s.small}>Incident: {selectedTicket.incidentId || "Not linked"} · Assigned user: {selectedTicket.assignedTo || "Unassigned"}</Text>
                <Text style={s.heading}>Work update</Text>
                <TextInput style={[s.input, { minHeight: 76, textAlignVertical: "top" }]} multiline value={ticketNote} onChangeText={setTicketNote} placeholder="Record work performed, observations or blockers..." placeholderTextColor="#718096" />
                <Btn label={busy ? "Saving..." : "Add work update"} onPress={addTicketNote} disabled={busy || ticketNote.trim().length < 2} />
                <Text style={s.heading}>Action reason</Text>
                <TextInput style={s.input} value={ticketReason} onChangeText={setTicketReason} placeholder="Required for block / resolve / reopen" placeholderTextColor="#718096" />
                <View style={s.row}>
                  {["OPEN", "ASSIGNED", "REOPENED"].includes(selectedTicket.status || "") ? <Btn label="Start work" onPress={() => runTicketAction("start")} disabled={busy} /> : null}
                  {["ASSIGNED", "IN_PROGRESS"].includes(selectedTicket.status || "") ? <Btn label="Block" onPress={() => runTicketAction("block")} disabled={busy || ticketReason.trim().length < 3} secondary /> : null}
                  {["IN_PROGRESS", "BLOCKED", "REOPENED"].includes(selectedTicket.status || "") ? <Btn label="Resolve" onPress={() => runTicketAction("resolve")} disabled={busy || ticketReason.trim().length < 3} /> : null}
                </View>
                {["MANAGER", "ADMIN"].includes(user.role) && ["RESOLVED", "VERIFICATION_FAILED"].includes(selectedTicket.status || "") ? (
                  <View style={s.row}>
                    <Btn label="Verify passed" onPress={() => runTicketAction("verify", true)} disabled={busy} />
                    <Btn label="Verify failed" onPress={() => runTicketAction("verify", false)} disabled={busy} secondary />
                  </View>
                ) : null}
                {["MANAGER", "ADMIN"].includes(user.role) && selectedTicket.status === "RESOLVED" ? <Btn label="Close ticket" onPress={() => runTicketAction("close")} disabled={busy} secondary /> : null}
                {["MANAGER", "ADMIN"].includes(user.role) && ["CLOSED", "RESOLVED"].includes(selectedTicket.status || "") ? <Btn label="Reopen ticket" onPress={() => runTicketAction("reopen")} disabled={busy || ticketReason.trim().length < 3} secondary /> : null}
                <Text style={s.heading}>Work history</Text>
                {(selectedTicket.workEntries || []).slice().reverse().map((entry, index) => <View key={`work-${index}`} style={s.historyRow}><Text style={s.small}>{entry.kind || "NOTE"} · {displayTime(entry.occurredAt)}</Text><Text style={s.cardTitle}>{entry.text}</Text></View>)}
                {(selectedTicket.transitions || []).slice().reverse().map((entry, index) => <View key={`transition-${index}`} style={s.historyRow}><Text style={s.small}>{entry.action} · {entry.fromState || "—"} → {entry.toState || "—"}</Text><Text style={s.small}>{displayTime(entry.occurredAt)}{entry.reason ? ` · ${entry.reason}` : ""}</Text></View>)}
              </View>
            ) : null}
            {tickets.length === 0 ? <Text style={s.empty}>No maintenance work orders returned for your account.</Text> : null}
          </>
        ) : null}

        {tab === "devices" ? (
          <>
            <View style={s.stats}>
              <View style={s.stat}>
                <Text style={s.statNum}>{counts.total}</Text>
                <Text style={s.muted}>REGISTERED</Text>
              </View>

              <View style={s.stat}>
                <Text style={s.statNum}>{counts.active}</Text>
                <Text style={s.muted}>ACTIVE</Text>
              </View>

              <View style={s.stat}>
                <Text style={s.statNum}>{counts.pending}</Text>
                <Text style={s.muted}>IN FLOW</Text>
              </View>
            </View>

            <View style={s.row}>
              <Text style={s.heading}>Device registry</Text>
              <Pressable onPress={refresh}>
                <Text style={s.link}>Refresh</Text>
              </Pressable>
            </View>

            {devices.length === 0 ? (
              <Text style={s.empty}>
                No registry devices returned for this admin account.
              </Text>
            ) : (
              devices.map(d => (
                <Pressable
                  key={d.deviceId}
                  onPress={() => {
                    if (d.commissioningState === "ACTIVE") openMonitor(d);
                    else {
                      setSelected(d);
                      setNodeProfile(d.nodeType === "WATER" ? "WATER" : "ROOM");
                      setSelectedLocationId(d.locationId || "");
                      setTab("enroll");
                      setError("");
                      setMessage("");
                    }
                  }}
                  style={[
                    s.card,
                    selected?.deviceId === d.deviceId && s.selected
                  ]}
                >
                  <View style={s.row}>
                    <Text style={s.cardTitle}>{d.deviceId}</Text>
                    <Text style={s.pill}>
                      {d.commissioningState || "UNKNOWN"}
                    </Text>
                  </View>

                  <Text style={s.muted}>
                    {d.hardwareFamily || "Hardware unknown"} -{" "}
                    {d.deviceRole || "Role unknown"} -{" "}
                    {d.nodeType || "Type unknown"}
                  </Text>

                  <Text style={s.small}>
                    Health: {d.status || "UNKNOWN"} - Location:{" "}
                    {d.locationId || "Unassigned"}
                  </Text>

                  <Text style={s.link}>
                    {d.commissioningState === "ACTIVE" ? "Open live monitoring →" : "Select for commissioning →"}
                  </Text>
                </Pressable>
              ))
            )}
            {selected ? (
              <View style={s.card}>
                <Text style={s.heading}>Selected node management</Text>
                <Text style={s.cardTitle}>{selected.deviceId}</Text>
                <Text style={s.small}>{selected.hardwareFamily || "Unknown hardware"} · {selected.commissioningState || "UNKNOWN"} · Master: {selected.masterId || "Unassigned"}</Text>
                <Text style={s.small}>Location: {locationName(selected.locationId)} · Last seen: {displayTime(selected.lastSeen)}</Text>
                <Btn label="Open enrollment / recovery tools" onPress={() => { setManualDeviceId(selected.deviceId); setNodeProfile(selected.nodeType === "WATER" ? "WATER" : "ROOM"); setSelectedLocationId(selected.locationId || ""); setTab("enroll"); }} secondary />
                <Btn label="View device audit" onPress={() => openDeviceAudit(selected)} secondary disabled={busy} />
                {deviceAudit.map((event, index) => <View key={`${event._id || index}`} style={s.historyRow}><Text style={s.cardTitle}>{event.action}</Text><Text style={s.small}>{displayTime(event.occurredAt)} · {event.reason || "No reason"}</Text></View>)}
                {selected.deviceRole === "SENSING_NODE" && !selected.masterId && ["UNCLAIMED", "RETIRED"].includes(selected.commissioningState || "") ? (
                  <>
                    <Text style={s.warningText}>Permanent deletion — irreversible</Text>
                    <Text style={s.small}>This removes all device-linked database records. It does not erase the physical node EEPROM.</Text>
                    <TextInput style={s.input} value={purgeConfirmId} onChangeText={setPurgeConfirmId} placeholder={`Type ${selected.deviceId}`} placeholderTextColor="#718096" autoCapitalize="characters" />
                    <TextInput style={s.input} value={purgeReason} onChangeText={setPurgeReason} placeholder="Deletion reason" placeholderTextColor="#718096" />
                    <Btn label={busy ? "Deleting..." : "Permanently delete node"} onPress={purgeSelectedDevice} disabled={busy || purgeConfirmId.trim() !== selected.deviceId || purgeReason.trim().length < 8} secondary />
                  </>
                ) : <Text style={s.small}>Permanent deletion is available only for unassigned UNCLAIMED or RETIRED sensing nodes.</Text>}
              </View>
            ) : null}
          </>
        ) : null}

        {tab === "profile" ? (
          <>
            <Text style={s.heading}>My account</Text>
            <View style={s.card}>
              <Text style={s.cardTitle}>{user.displayName || user.email}</Text>
              <Text style={s.small}>{user.email}</Text>
              <Text style={s.pill}>{user.role}</Text>
              <Text style={s.heading}>Access and security</Text>
              <Text style={s.small}>Your access is enforced by backend role and resource scope. Hiding a screen does not grant or revoke permissions.</Text>
              <Text style={s.small}>API endpoint: {API_BASE}</Text>
              <Text style={s.small}>Session: authenticated</Text>
              <Text style={s.small}>Global administration: {user.scope?.global ? "Enabled" : "Not granted"}</Text>
              <Text style={s.small}>Assigned sites: {user.scope?.siteIds?.join(", ") || "None listed"}</Text>
              <Btn label="Refresh account and campus data" onPress={refresh} secondary />
              <Btn label="Sign out" onPress={logout} />
            </View>
            <Text style={s.heading}>Application information</Text>
            <View style={s.card}>
              <Text style={s.small}>Campus Guardian mobile client</Text>
              <Text style={s.small}>BLE commissioning, runtime monitoring and maintenance operations.</Text>
              <Text style={s.small}>Sensor values are shown as raw channels unless the device contract defines units.</Text>
            </View>
          </>
        ) : null}

        {tab === "ble" ? (
          <>
            <Text style={s.heading}>
              Master BLE Commissioning
            </Text>

            <Text style={s.muted}>
              Discover the physical ESP32 Master, register its permanent ID, and transfer its backend-issued credential over the nearby BLE connection.
            </Text>

            <View style={s.card}>
              <Text style={s.cardTitle}>ESP32 Master</Text>

              <Text style={s.small}>
                Expected identity: CG-MASTER-00001
              </Text>

              <Text style={s.small}>
                BLE status: {bleState}
              </Text>

              {bleIdentity ? (
                <Text style={s.success}>
                  Verified identity: {bleIdentity}
                </Text>
              ) : null}

              {bleScanning ? (
                <ActivityIndicator color="#65D6AD" />
              ) : null}

              {!bleIdentity ? (
                <Btn
                  label={
                    bleScanning
                      ? "Scanning..."
                      : "Scan and connect to Master"
                  }
                  onPress={scanMaster}
                  disabled={bleScanning}
                />
              ) : (
                <>
                  <Btn label={masterCommissioning ? "Commissioning Master..." : "Register and commission Master"}
                    onPress={commissionMaster} disabled={masterCommissioning || busy} />
                  <Btn label="Disconnect Master" onPress={disconnectMaster} secondary />
                </>
              )}
            </View>
          </>
        ) : null}

        {tab === "locations" ? (
          <>
            <Text style={s.heading}>Location hierarchy</Text>
            <Text style={s.muted}>
              Configure the site, building, floor and room hierarchy.
            </Text>

            <View style={s.card}>
              <Text style={s.cardTitle}>Site</Text>
              <TextInput
                style={s.input}
                value={siteId}
                onChangeText={setSiteId}
                placeholder="Site ID"
              />
              <TextInput
                style={s.input}
                value={siteName}
                onChangeText={setSiteName}
                placeholder="Site name"
              />

              <Text style={s.cardTitle}>Building</Text>
              <TextInput
                style={s.input}
                value={buildingId}
                onChangeText={setBuildingId}
                placeholder="Building ID"
              />
              <TextInput
                style={s.input}
                value={buildingName}
                onChangeText={setBuildingName}
                placeholder="Building name"
              />

              <Text style={s.cardTitle}>Floor</Text>
              <TextInput
                style={s.input}
                value={floorId}
                onChangeText={setFloorId}
                placeholder="Floor ID"
              />
              <TextInput
                style={s.input}
                value={floorName}
                onChangeText={setFloorName}
                placeholder="Floor name"
              />

              <Text style={s.cardTitle}>Room</Text>
              <TextInput
                style={s.input}
                value={roomId}
                onChangeText={setRoomId}
                placeholder="Room ID"
              />
              <TextInput
                style={s.input}
                value={roomName}
                onChangeText={setRoomName}
                placeholder="Room name"
              />

              <Btn
                label="Create location hierarchy"
                onPress={createLocations}
                disabled={busy}
              />
            </View>

            <Text style={s.heading}>Custom location</Text>

            <View style={s.card}>
              <TextInput
                style={s.input}
                value={customLocationId}
                onChangeText={setCustomLocationId}
                placeholder="Location ID"
              />

              <TextInput
                style={s.input}
                value={customLocationName}
                onChangeText={setCustomLocationName}
                placeholder="Location name"
              />

              <TextInput
                style={s.input}
                value={customParentId}
                onChangeText={setCustomParentId}
                placeholder="Parent location ID"
              />

              <View style={s.row}>
                <Btn
                  label="Utility area"
                  onPress={() => setCustomLocationType("UTILITY_AREA")}
                  secondary={customLocationType !== "UTILITY_AREA"}
                />
                <Btn
                  label="Room"
                  onPress={() => setCustomLocationType("ROOM")}
                  secondary={customLocationType !== "ROOM"}
                />
              </View>

              <Btn
                label="Create custom location"
                onPress={createCustomLocation}
                disabled={busy}
              />
            </View>

            <Text style={s.heading}>Existing locations</Text>

            {locations.map(location => (
              <View key={location.locationId} style={s.card}>
                <Text style={s.cardTitle}>{location.name}</Text>
                <Text style={s.small}>
                  {location.locationId} - {location.type}
                </Text>
                <Text style={s.small}>
                  Parent: {location.parentLocationId || "None"}
                </Text>
              </View>
            ))}
          </>
        ) : null}

        {tab === "enroll" ? (
          <>
            <Text style={s.heading}>Node enrollment</Text>

            <TextInput
              style={s.input}
              value={manualDeviceId}
              onChangeText={setManualDeviceId}
              placeholder="Node device ID (e.g. CG-PEND-...)"
              autoCapitalize="characters"
            />
            {selected ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>
                  {selected.deviceId}
                </Text>
                <Text style={s.small}>
                  {selected.hardwareFamily || "Hardware unknown"}
                </Text>
              </View>
            ) : (
              <Text style={s.empty}>
                Select a device from the Devices tab first.
              </Text>
            )}

            <Text style={s.heading}>Operating profile</Text>
            <View style={s.row}>
              <Btn label="ROOM" onPress={() => setNodeProfile("ROOM")} secondary={nodeProfile !== "ROOM"} />
              <Btn label="WATER" onPress={() => setNodeProfile("WATER")} secondary={nodeProfile !== "WATER"} />
            </View>
            <Text style={s.muted}>{nodeProfile === "ROOM" ? "Room monitoring profile. Choose a room below." : "Water monitoring profile. Choose a water tank or utility area below."}</Text>
            <Text style={s.heading}>Installation location</Text>
            {locations.filter(x => nodeProfile === "ROOM" ? x.type === "ROOM" : x.type === "UTILITY_AREA").map(location => (
              <Pressable key={location.locationId} onPress={() => setSelectedLocationId(location.locationId)} style={[s.card, selectedLocationId === location.locationId && s.selected]}>
                <Text style={s.cardTitle}>{location.name}</Text>
                <Text style={s.small}>{location.locationId}</Text>
                <Text style={s.pill}>{selectedLocationId === location.locationId ? "SELECTED" : location.type}</Text>
              </Pressable>
            ))}
            {!locations.some(x => nodeProfile === "ROOM" ? x.type === "ROOM" : x.type === "UTILITY_AREA") ? <Text style={s.empty}>No compatible locations exist. Create one in Locations first.</Text> : null}

            <TextInput
              style={s.input}
              value={claimSecret}
              onChangeText={setClaimSecret}
              placeholder="Claim secret (leave blank for automatic issue)"
              secureTextEntry
            />

            <TextInput
              style={s.input}
              value={masterId}
              onChangeText={setMasterId}
              placeholder="Master ID"
            />

            {selected && selected.commissioningState !== "RETIRED" ? (
              <Btn label="Retire device (preserve history)" onPress={retireSelectedDevice} disabled={busy} secondary />
            ) : null}

            <Btn
              label="Reset enrollment (preserve device key)"
              onPress={resetNodeEnrollment}
              disabled={busy || (!selected && !manualDeviceId.trim())}
              secondary
            />

            <Btn
              label="Start enrollment"
              onPress={startEnrollment}
              disabled={busy || (!selected && !manualDeviceId.trim()) || (selected?.commissioningState === "ACTIVE") || !masterId.trim() || !bleIdentity || !bleDevice || !selectedLocationId}
            />

            <Btn
              label="Recover missing device key"
              onPress={recoverMissingKeyAndEnroll}
              disabled={busy || !manualDeviceId.trim() && !selected || !masterId.trim() || !bleIdentity || !bleDevice || !selectedLocationId}
              secondary
            />

            {sessionId ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>Enrollment session</Text>
                <Text style={s.small}>{sessionId}</Text>
                <Text style={s.small}>
                  Status: {sessionStatus?.status || "Unknown"}
                </Text>
                <Text style={s.small}>
                  Dispatch: {sessionStatus?.dispatchStatus || "Unknown"}
                </Text>

                <Btn
                  label="Check enrollment status"
                  onPress={checkEnrollment}
                  disabled={busy}
                  secondary
                />
                {sessionStatus?.status === "PENDING_APPROVAL" ? (
                  <Btn label={`Approve ${nodeProfile} profile and location`} onPress={approveAndActivateNode} disabled={busy || !bleIdentity || !selectedLocationId || selected?.commissioningState === "ACTIVE"} />
                ) : null}

                <Btn
                  label="Retry challenge dispatch"
                  onPress={retryDispatch}
                  disabled={busy}
                  secondary
                />
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: "#08111F"
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignSelf: "center",
    width: "100%",
    maxWidth: 520,
    paddingHorizontal: 22,
    paddingVertical: 28,
    gap: 14
  },
  header: {
    width: "100%",
    maxWidth: 820,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 12,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12
  },
  title: {
    fontSize: 25,
    fontWeight: "800",
    color: "#FFFFFF"
  },
  muted: {
    color: "#9BAABD",
    marginTop: 5
  },
  tabs: {
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 12,
    gap: 8,
    alignItems: "center"
  },
  heroCard: { backgroundColor: "#12352F", borderColor: "#24584D", borderWidth: 1, borderRadius: 20, padding: 20, gap: 10 },
  eyebrow: { color: "#65D6AD", fontSize: 10, fontWeight: "800", letterSpacing: 1.4 },
  heroTitle: { color: "#FFFFFF", fontSize: 24, fontWeight: "800" },
  goodText: { color: "#65D6AD", fontWeight: "800" },
  warningText: { color: "#F6C76B", fontWeight: "800" },
  dangerText: { color: "#FF8585", fontWeight: "800" },
  channelCard: { flex: 1, minWidth: 120, backgroundColor: "#142338", borderColor: "#263B54", borderWidth: 1, padding: 14, borderRadius: 15, gap: 7 },
  channelLabel: { color: "#9BAABD", fontSize: 10, fontWeight: "800" },
  channelValue: { color: "#FFFFFF", fontSize: 19, fontWeight: "800" },
  deviceChips: { gap: 8, paddingVertical: 6 },
  chip: { backgroundColor: "#172338", paddingHorizontal: 12, paddingVertical: 10, borderRadius: 20 },
  chipOn: { backgroundColor: "#1E493F", borderWidth: 1, borderColor: "#65D6AD" },
  chipText: { color: "#D2DCE8", fontSize: 11, fontWeight: "700" },
  historyRow: { backgroundColor: "#172338", padding: 12, borderRadius: 10, flexDirection: "row", alignItems: "center", gap: 10 },
  locationOption: { backgroundColor: "#101B2B", padding: 12, borderRadius: 9, gap: 4 },
  tab: {
    flex: 0,
    minWidth: 88,
    paddingHorizontal: 15,
    paddingVertical: 11,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#142238",
    borderWidth: 1,
    borderColor: "#22364F"
  },
  tabOn: {
    backgroundColor: "#17483D",
    borderColor: "#3D9A7D"
  },
  tabText: {
    color: "#9BAABD",
    fontSize: 12,
    fontWeight: "600"
  },
  tabTextOn: {
    color: "#65D6AD"
  },
  content: {
    width: "100%",
    maxWidth: 820,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 48,
    gap: 16
  },
  stats: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    width: "100%"
  },
  stat: {
    flexGrow: 1,
    flexBasis: 88,
    minWidth: 88,
    backgroundColor: "#142338",
    borderColor: "#263B54",
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 15,
    borderRadius: 16,
    gap: 5
  },
  statNum: {
    color: "#FFFFFF",
    fontSize: 25,
    fontWeight: "800"
  },
  heading: {
    color: "#F4F8FC",
    fontSize: 19,
    fontWeight: "800",
    marginTop: 8,
    letterSpacing: -0.25
  },
  card: {
    width: "100%",
    backgroundColor: "#111F32",
    borderColor: "#263B54",
    borderWidth: 1,
    borderRadius: 18,
    padding: 15,
    gap: 12
  },
  selected: {
    borderWidth: 1,
    borderColor: "#65D6AD"
  },
  cardTitle: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "700"
  },
  small: {
    color: "#9BAABD",
    fontSize: 12
  },
  pill: {
    color: "#65D6AD",
    fontSize: 11,
    fontWeight: "700"
  },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8
  },
  input: {
    width: "100%",
    backgroundColor: "#111F32",
    borderWidth: 1,
    borderColor: "#30445E",
    borderRadius: 13,
    paddingHorizontal: 15,
    paddingVertical: 14,
    color: "#FFFFFF",
    fontSize: 15
  },
  btn: {
    backgroundColor: "#218568",
    borderRadius: 13,
    paddingHorizontal: 18,
    paddingVertical: 15,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 50
  },
  btnSecondary: {
    backgroundColor: "#25364E"
  },
  btnText: {
    color: "#FFFFFF",
    fontWeight: "700"
  },
  link: {
    color: "#65D6AD",
    fontWeight: "700"
  },
  error: {
    color: "#FF8585",
    backgroundColor: "#3A202A",
    padding: 12,
    borderRadius: 8
  },
  success: {
    color: "#65D6AD",
    padding: 8
  },
  empty: {
    color: "#9BAABD",
    padding: 15
  },
  sensorNode: { width: "100%", backgroundColor: "#0D1A2B", borderColor: "#2B405A", borderWidth: 1, borderRadius: 15, padding: 13, gap: 10, marginTop: 10 },
  statusPill: { color: "#8CE1B5", backgroundColor: "#102D28", overflow: "hidden", borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5, fontSize: 9, fontWeight: "800" },
  sensorMetricRow: { flexDirection: "row", flexWrap: "wrap", gap: 9, width: "100%" },
  sensorMetric: { flexGrow: 1, flexBasis: 112, minWidth: 0, backgroundColor: "#172A40", borderColor: "#2A405A", borderWidth: 1, borderRadius: 12, padding: 12, gap: 6 },
  sensorMetricLabel: { color: "#91A7BC", fontSize: 9, fontWeight: "800", letterSpacing: 0.8 },
  sensorMetricValue: { color: "#F1F6FB", fontSize: 19, fontWeight: "800", flexShrink: 1 },
  sensorGasCount: { color: "#EEF4FB", fontSize: 17, fontWeight: "800" },
  alertCard: { borderColor: "#8D424A", backgroundColor: "#281D29" }
});
