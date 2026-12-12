
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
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
  const [claimSecret, setClaimSecret] = useState("");
  const [masterId, setMasterId] = useState("CG-MASTER-00001");
  const [masterCommissioning, setMasterCommissioning] = useState(false);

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
    "devices" | "locations" | "enroll" | "ble"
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

  const startEnrollment = async () => {
    if (!selected) return;

    setBusy(true);
    setError("");
    setMessage("");
    setSessionStatus(null);

    try {
      let oneTimeClaim = claimSecret.trim();
      if (!oneTimeClaim) {
        const claim = await request(`/admin/devices/${selected.deviceId}/reissue-claim`, token, {
          method: "POST", body: JSON.stringify({})
        });
        oneTimeClaim = claim?.data?.claimSecret || "";
      }
      if (!oneTimeClaim) throw new Error("Backend did not issue a one-time node claim");
      const r = await request("/enrollment/sessions", token, {
        method: "POST", body: JSON.stringify({
          deviceId: selected.deviceId, claimSecret: oneTimeClaim, masterId: masterId.trim() || "CG-MASTER-00001"
        })
      });

      const data = r.data || {};

      setSessionId(data.sessionId || "");
      setSessionStatus(data);

      setMessage(
        data.dispatchStatus === "PUBLISHED"
          ? "Enrollment challenge published to the Master. Approval is not yet complete."
          : "Enrollment session created, but challenge was not published. Retry dispatch when the Master is available."
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not start enrollment"
      );
    } finally {
      setBusy(false);
    }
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
    setBusy(true); setError(""); setMessage("");
    try {
      const current = sessionStatus?.status;
      if (current !== "PENDING_APPROVAL")
        throw new Error("Node must first complete HMAC enrollment and reach PENDING_APPROVAL");
      await request(`/registry/devices/${selected.deviceId}/approve`, token, {
        method: "POST", body: JSON.stringify({ locationId: "ROOM_101", masterId: "CG-MASTER-00001" })
      });
      await request(`/registry/devices/${selected.deviceId}/activate`, token, {
        method: "POST", body: JSON.stringify({})
      });
      setMessage("Node approved, assigned to Room 101, and activated.");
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
          ["devices", "locations", "enroll", "ble"] as const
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
                <Pressable
                  key={d.deviceId}
                  onPress={() => {
                    setSelected(d);
                    setTab("enroll");
                    setError("");
                    setMessage("");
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
                    Select for enrollment -&gt;
                  </Text>
                </Pressable>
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
              label="Start enrollment"
              onPress={startEnrollment}
              disabled={busy || !selected || !masterId.trim()}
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
                  <Btn label="Approve and activate in Room 101" onPress={approveAndActivateNode} disabled={busy} />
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
