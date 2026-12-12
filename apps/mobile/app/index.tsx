
import React, { useCallback, useEffect, useMemo, useState } from "react";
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

// Send a provisioning bundle as ordered BLE writes. 160 Base64 characters plus
// the small frame header fits comfortably inside the negotiated MTU 247.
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
  id: string;
  email: string;
  displayName?: string;
  role: string;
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
};

function hardwareLabel(value?: string | null): string {
  const normalized = String(value || "").trim().toUpperCase().replace(/[\\s-]+/g, "_");
  if (["ESP32_C3", "ESP32C3", "C3", "ESP32_C3_SUPERMINI", "ESP32C3SUPERMINI"].includes(normalized)) return "ESP32-C3 SuperMini";
  if (["ESP32", "ESP32_DEVKIT_V1", "ESP32DEVKITV1"].includes(normalized)) return "ESP32 DevKit V1";
  if (["ESP8266", "ESP8266_NODEMCU", "NODEMCU", "ESP8266EX"].includes(normalized)) return "ESP8266 NodeMCU";
  if (!normalized || normalized === "UNKNOWN") return "Hardware unknown";
  return String(value);
}

type Location = {
  locationId: string;
  name: string;
  type: string;
  parentLocationId?: string | null;
};

async function request(
  path: string,
  token: string,
  init: RequestInit = {}
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-client-type": "mobile",
    ...((init.headers || {}) as Record<string, string>)
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const r = await fetch(`${API}${path}`, { ...init, headers });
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
  const [locations, setLocations] = useState<Location[]>([]);

  const [selected, setSelected] = useState<Device | null>(null);
  const [latestDeviceTelemetry, setLatestDeviceTelemetry] = useState<any>(null);
  const [deviceTelemetryHistory, setDeviceTelemetryHistory] = useState<any[]>([]);
  const [claimSecret, setClaimSecret] = useState("");
  const [manualDeviceId, setManualDeviceId] = useState("");
  const [originalDeviceKey, setOriginalDeviceKey] = useState("");
  const [masterId, setMasterId] = useState("CG-MASTER-00001");
  const [masterCommissioning, setMasterCommissioning] = useState(false);
  const [nodeProfile, setNodeProfile] = useState<"ROOM" | "WATER">("ROOM");
  const [selectedLocationId, setSelectedLocationId] = useState("");
  const [locationNameDrafts, setLocationNameDrafts] = useState<Record<string, string>>({});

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
    "devices" | "locations" | "enroll" | "edit" | "ble"
  >("devices");

  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async (t: string) => {
    const [d, l] = await Promise.all([
      request("/registry/devices", t),
      request("/registry/locations", t)
    ]);

    setDevices(Array.isArray(d?.data) ? d.data : []);
    setLocations(Array.isArray(l?.data) ? l.data : []);
  }, []);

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
      setMessage("Registry refreshed");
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
    setLocations([]);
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
      try { await connected.requestMTU(247); } catch (e) { throw new Error("BLE MTU negotiation failed; cannot safely transfer provisioning bundle"); }
      await writeProvisioningBundleInChunks(connected, bundle);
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
      let provisioningBundle: any = null;
      const pendingBundleStoreKey = `cg_pending_provision_${targetDeviceId}`;
      const pendingClaimStoreKey = `cg_pending_claim_${targetDeviceId}`;
      if (!oneTimeClaim && !originalDeviceKey.trim()) {
        const savedClaim = await SecureStore.getItemAsync(pendingClaimStoreKey);
        if (savedClaim) oneTimeClaim = savedClaim;
        const savedBundle = await SecureStore.getItemAsync(pendingBundleStoreKey);
        if (savedBundle) {
          try {
            const parsed = JSON.parse(savedBundle);
            if (parsed?.deviceId === targetDeviceId && parsed?.deviceKey && parsed?.keyVersion)
              provisioningBundle = parsed;
          } catch {}
        }
      }
      if (originalDeviceKey.trim()) {
        const recovered = await request(
          `/admin/devices/${targetDeviceId}/restore-original-key`,
          token,
          {
            method: "POST",
            body: JSON.stringify({
              deviceKey: originalDeviceKey.trim(),
              keyVersion: 1,
              nodeType: nodeProfile
            })
          }
        );
        oneTimeClaim = recovered?.data?.claimSecret || "";
        setOriginalDeviceKey("");
        if (!oneTimeClaim) throw new Error("Backend did not return a one-time claim after restoring the original key.");
        setMessage("Original device key verified and restored. Starting enrollment...");
      } else if (!oneTimeClaim) {
        if (!selected || selected.deviceId !== targetDeviceId)
          throw new Error("Select the exact discovered node. Manual device IDs cannot be automatically adopted.");
        if (selected.deviceRole !== "SENSING_NODE" || selected.commissioningState !== "UNCLAIMED")
          throw new Error("Automatic enrollment requires an UNCLAIMED discovered sensing node.");
        if (!selected.masterId || selected.masterId !== (masterId.trim() || "CG-MASTER-00001"))
          throw new Error("The selected node is not associated with the selected Master. Refresh discovery and try again.");
        const hardware = String(selected.hardwareFamily || "").toUpperCase();
        if (!["ESP8266", "ESP32", "ESP32_C3"].includes(hardware))
          throw new Error("Unknown or unsupported node hardware family. Refusing to guess the board type.");

        // Reuse the exact existing PENDING credential if adoption already
        // happened in an earlier attempt. The backend will refuse to issue a
        // claim unless that same device ID has a matching pending credential.
        let issued: any = null;
        try {
          issued = await request(`/admin/devices/${targetDeviceId}/reissue-claim`, token, {
            method: "POST", body: JSON.stringify({})
          });
        } catch (claimError) {
          const message = claimError instanceof Error ? claimError.message : String(claimError);
          if (!message.toLowerCase().includes("no pending credential")) throw claimError;
          issued = await request(`/admin/devices/${targetDeviceId}/adopt-discovered`, token, {
            method: "POST",
            body: JSON.stringify({ reason: `Admin-approved first credential adoption for ${hardware} sensing node` })
          });
        }
        const issuedData = issued?.data || {};
        provisioningBundle = issuedData.provisioningBundle || null;
        oneTimeClaim = issuedData.claimSecret || issuedData.claimPayload?.claimSecret || "";
        if (issuedData.deviceId !== targetDeviceId ||
            provisioningBundle?.deviceId !== targetDeviceId ||
            (issuedData.claimPayload && issuedData.claimPayload.deviceId !== targetDeviceId))
          throw new Error("Backend credential/claim identity mismatch. Enrollment stopped.");
        if (!provisioningBundle?.deviceKey || !provisioningBundle?.keyVersion || !oneTimeClaim)
          throw new Error("Backend did not return the matching pending device key and claim. Enrollment stopped.");
        await SecureStore.setItemAsync(pendingBundleStoreKey, JSON.stringify(provisioningBundle));
        await SecureStore.setItemAsync(pendingClaimStoreKey, oneTimeClaim);
      }

      if (!oneTimeClaim) throw new Error("No one-time claim is available for this node.");

      // Transfer the newly-created credential to the exact discovered node
      // through the verified nearby Master BLE connection. Wait for the
      // Master to report the node's EEPROM acknowledgement before creating
      // the HMAC challenge session.
      if (provisioningBundle) {
        if (!selected || selected.deviceId !== targetDeviceId ||
            selected.deviceRole !== "SENSING_NODE" ||
            selected.masterId !== (masterId.trim() || "CG-MASTER-00001"))
          throw new Error("Provisioning is restricted to the exact selected sensing node and its recorded Master association.");
        const connected = bleDevice && (await bleDevice.isConnected())
          ? bleDevice
          : await bleDevice!.connect({ timeout: 10000 });
        await connected.discoverAllServicesAndCharacteristics();
        try { await connected.requestMTU(247); } catch (e) { throw new Error("BLE MTU negotiation failed; cannot safely transfer provisioning bundle"); }
        await writeProvisioningBundleInChunks(connected, provisioningBundle);
        let installed = false;
        let lastState = "";
        for (let attempt = 0; attempt < 40; attempt++) {
          const stateChar = await connected.readCharacteristicForService(BLE_SERVICE, BLE_STATE);
          lastState = stateChar.value ? atob(stateChar.value) : "";
          if (lastState.startsWith(`NODE_KEY_INSTALLED;${targetDeviceId};KEY_VERSION=${provisioningBundle.keyVersion}`)) {
            installed = true;
            break;
          }
          if (lastState.startsWith("ERROR;")) throw new Error(`Master rejected node provisioning: ${lastState}`);
          await new Promise(resolve => setTimeout(resolve, 500));
        }
        if (!installed)
          throw new Error(`Node has not acknowledged EEPROM credential storage. Last Master state: ${lastState || "no status"}. Enrollment session was not created.`);
        await SecureStore.deleteItemAsync(pendingBundleStoreKey);
        setMessage("Node credential stored and acknowledged. Starting HMAC challenge...");
      }
      const r = await request("/enrollment/sessions", token, {
        method: "POST",
        body: JSON.stringify({
          deviceId: targetDeviceId,
          claimSecret: oneTimeClaim,
          masterId: masterId.trim() || "CG-MASTER-00001"
        })
      });

      const data = r.data || {};
      await SecureStore.deleteItemAsync(pendingClaimStoreKey);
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

  const loadDeviceTelemetry = async (deviceId: string) => {
    try {
      const [latest, history] = await Promise.all([
        request(`/devices/${encodeURIComponent(deviceId)}/telemetry/latest`, token),
        request(`/devices/${encodeURIComponent(deviceId)}/telemetry?limit=20`, token)
      ]);
      setLatestDeviceTelemetry(latest?.data?.latestTelemetry || null);
      setDeviceTelemetryHistory(Array.isArray(history?.data) ? history.data : []);
    } catch (e) {
      setLatestDeviceTelemetry(null);
      setDeviceTelemetryHistory([]);
      setError(e instanceof Error ? e.message : "Could not load device telemetry");
    }
  };

  const saveDeviceEdits = async () => {
    if (!selected) return;
    const chosenLocation = locations.find(x => x.locationId === selectedLocationId);
    if (!chosenLocation) { setError("Choose a valid installation location."); return; }
    if (nodeProfile === "ROOM" && chosenLocation.type !== "ROOM") { setError("ROOM nodes must be assigned to a ROOM location."); return; }
    if (nodeProfile === "WATER" && chosenLocation.type !== "UTILITY_AREA") { setError("WATER nodes must be assigned to a UTILITY_AREA location."); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await request(`/registry/devices/${selected.deviceId}`, token, {
        method: "PATCH",
        body: JSON.stringify({ nodeType: nodeProfile, locationId: selectedLocationId })
      });
      setMessage(result?.requiresReconfiguration
        ? "Device details saved. Profile changed; device is CONFIGURING and must receive the matching hardware configuration before telemetry is accepted."
        : "Device assignment saved.");
      await load(token);
      const fresh = await request(`/registry/devices`, token);
      const updated = (fresh?.data || []).find((d: Device) => d.deviceId === selected.deviceId);
      if (updated) setSelected(updated);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update device"); }
    finally { setBusy(false); }
  };

  const renameLocation = async (location: Location) => {
    const name = (locationNameDrafts[location.locationId] ?? location.name).trim();
    if (name.length < 2) { setError("Location name must contain at least 2 characters."); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      await request(`/registry/locations/${location.locationId}`, token, {
        method: "PATCH", body: JSON.stringify({ name })
      });
      setMessage(`Renamed ${location.locationId}. Device assignments were preserved.`);
      await load(token);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not rename location"); }
    finally { setBusy(false); }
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

  if (!user) {
    return (
      <SafeAreaView style={s.safe}>
        <KeyboardAvoidingView
          style={s.center}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Text style={s.title}>Campus Guardian</Text>
          <Text style={s.muted}>Admin sign in</Text>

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
          <Text style={s.title}>Device Manager</Text>
          <Text style={s.muted}>
            Welcome, {user.displayName || user.email}
          </Text>
        </View>

        <Pressable onPress={logout}>
          <Text style={s.link}>Sign out</Text>
        </Pressable>
      </View>

      <View style={s.tabs}>
        {(
          ["devices", "locations", "enroll", "edit", "ble"] as const
        ).map(x => (
          <Pressable
            key={x}
            onPress={() => setTab(x)}
            style={[s.tab, tab === x && s.tabOn]}
          >
            <Text
              style={[
                s.tabText,
                tab === x && s.tabTextOn
              ]}
            >
              {x === "devices"
                ? "Devices"
                : x === "locations"
                  ? "Locations"
                  : x === "enroll"
                    ? "Enroll node"
                    : x === "edit"
                      ? "Edit device"
                      : "Master BLE"}
            </Text>
          </Pressable>
        ))}
      </View>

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
                <View
                  key={d.deviceId}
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
                    {hardwareLabel(d.hardwareFamily)} -{" "}
                    {d.deviceRole || "Role unknown"} -{" "}
                    {d.nodeType || "Type unknown"}
                  </Text>

                  <Text style={s.small}>
                    Health: {d.status || "UNKNOWN"} - Location:{" "}
                    {d.locationId || "Unassigned"}
                  </Text>

                  <View style={s.row}>
                    <Pressable onPress={() => {
                      setSelected(d);
                      setNodeProfile(d.nodeType === "WATER" ? "WATER" : "ROOM");
                      setSelectedLocationId(d.locationId || "");
                      setLatestDeviceTelemetry(null);
                      setDeviceTelemetryHistory([]);
                      loadDeviceTelemetry(d.deviceId);
                      setTab("edit");
                      setError("");
                      setMessage("");
                    }}>
                      <Text style={s.link}>Edit device</Text>
                    </Pressable>
                    <Pressable onPress={() => { setSelected(d); setNodeProfile(d.nodeType === "WATER" ? "WATER" : "ROOM"); setSelectedLocationId(d.locationId || ""); setTab("enroll"); setError(""); setMessage(""); }}>
                      <Text style={s.link}>Open commissioning -&gt;</Text>
                    </Pressable>
                  </View>
                </View>
              ))
            )}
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
                <Text style={s.small}>{location.locationId} - {location.type}</Text>
                <TextInput
                  style={s.input}
                  value={locationNameDrafts[location.locationId] ?? location.name}
                  onChangeText={value => setLocationNameDrafts(prev => ({ ...prev, [location.locationId]: value }))}
                  placeholder="Location display name"
                />
                <Text style={s.small}>Parent: {location.parentLocationId || "None"}</Text>
                <Btn label="Save location name" onPress={() => renameLocation(location)} disabled={busy} secondary />
              </View>
            ))}
          </>
        ) : null}

        {tab === "edit" ? (
          <>
            <Text style={s.heading}>Edit registered node</Text>
            {selected ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>{selected.deviceId}</Text>
                <Text style={s.small}>Hardware: {hardwareLabel(selected.hardwareFamily)} · State: {selected.commissioningState || "Unknown"}</Text>
                <Text style={s.heading}>Latest authenticated readings</Text>
                <Btn label="Refresh readings" onPress={() => loadDeviceTelemetry(selected.deviceId)} disabled={busy} secondary />
                {latestDeviceTelemetry ? (
                  <View style={s.card}>
                    {Object.entries(latestDeviceTelemetry).filter(([key]) => !["sequence", "bootId", "bootCounter", "serverReceivedAt", "receivedAt"].includes(key)).map(([key, value]) => (
                      <Text key={key} style={s.small}>{key}: {String(value ?? "N/A")}</Text>
                    ))}
                    <Text style={s.small}>Sequence: {latestDeviceTelemetry.sequence ?? "-"}</Text>
                    <Text style={s.small}>Received: {latestDeviceTelemetry.serverReceivedAt || "-"}</Text>
                  </View>
                ) : <Text style={s.empty}>No authenticated telemetry stored yet. Heartbeats update online status but do not create sensor readings.</Text>}
                <Text style={s.heading}>Recent telemetry history</Text>
                {deviceTelemetryHistory.slice(0, 5).map((record: any) => (
                  <View key={record._id || `${record.bootId}-${record.sequence}`} style={s.card}>
                    <Text style={s.small}>Sequence {record.sequence} · {record.serverReceivedAt ? new Date(record.serverReceivedAt).toLocaleString() : "time unavailable"}</Text>
                    <Text style={s.small}>{JSON.stringify(record.readings || {})}</Text>
                  </View>
                ))}
                {deviceTelemetryHistory.length === 0 ? <Text style={s.empty}>No telemetry history has been stored.</Text> : null}
                <Text style={s.heading}>Node profile</Text>
                <View style={s.row}>
                  <Btn label="ROOM" onPress={() => setNodeProfile("ROOM")} secondary={nodeProfile !== "ROOM"} />
                  <Btn label="WATER" onPress={() => setNodeProfile("WATER")} secondary={nodeProfile !== "WATER"} />
                </View>
                <Text style={s.heading}>Assigned location</Text>
                {locations.filter(x => nodeProfile === "ROOM" ? x.type === "ROOM" : x.type === "UTILITY_AREA").map(location => (
                  <Pressable key={location.locationId} onPress={() => setSelectedLocationId(location.locationId)} style={[s.card, selectedLocationId === location.locationId && s.selected]}>
                    <Text style={s.cardTitle}>{location.name}</Text>
                    <Text style={s.small}>{location.locationId}</Text>
                  </Pressable>
                ))}
                <Text style={s.muted}>Changing ROOM/WATER profile puts the device into CONFIGURING. The physical firmware must be configured and verified before it can become ACTIVE again.</Text>
                <Btn label={busy ? "Saving..." : "Save device changes"} onPress={saveDeviceEdits} disabled={busy || !selectedLocationId} />
                <Btn label="Open commissioning workflow" onPress={() => setTab("enroll")} secondary />
              </View>
            ) : <Text style={s.empty}>Select a device from the Devices tab first.</Text>}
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
            <TextInput
              style={s.input}
              value={originalDeviceKey}
              onChangeText={setOriginalDeviceKey}
              placeholder="Original device key (only for deleted-record recovery)"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Text style={s.muted}>Enter the original 32-byte device key only if this node's backend credential was deleted. It is sent to the backend for encrypted storage and is never displayed back.</Text>

            {selected ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>
                  {selected.deviceId}
                </Text>
                <Text style={s.small}>
                  {hardwareLabel(selected.hardwareFamily)}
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
    backgroundColor: "#0B1220"
  },
  center: {
    flex: 1,
    justifyContent: "center",
    padding: 24
  },
  header: {
    padding: 20,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center"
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
    paddingHorizontal: 10,
    gap: 5
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 9,
    alignItems: "center",
    backgroundColor: "#172338"
  },
  tabOn: {
    backgroundColor: "#1E493F"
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
    padding: 18,
    paddingBottom: 40,
    gap: 14
  },
  stats: {
    flexDirection: "row",
    gap: 10
  },
  stat: {
    flex: 1,
    backgroundColor: "#172338",
    padding: 16,
    borderRadius: 12
  },
  statNum: {
    color: "#FFFFFF",
    fontSize: 25,
    fontWeight: "800"
  },
  heading: {
    color: "#FFFFFF",
    fontSize: 19,
    fontWeight: "700",
    marginTop: 8
  },
  card: {
    backgroundColor: "#172338",
    borderRadius: 12,
    padding: 16,
    gap: 10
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
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8
  },
  input: {
    backgroundColor: "#172338",
    borderWidth: 1,
    borderColor: "#2A3B54",
    borderRadius: 9,
    padding: 13,
    color: "#FFFFFF"
  },
  btn: {
    backgroundColor: "#247A61",
    borderRadius: 9,
    padding: 14,
    alignItems: "center",
    justifyContent: "center"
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
  }
});
