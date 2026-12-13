import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { BleManager, Device, State as BleState, Subscription } from "react-native-ble-plx";
import * as Notifications from "expo-notifications";
import { SafeAreaView } from "react-native-safe-area-context";

const SERVICE = "cafe0001-7a3b-4c2d-9e1f-1234567890ab";
const STATUS_CHAR = "cafe0002-7a3b-4c2d-9e1f-1234567890ab";
const DEVICE_NAME = "CG-WASH-01";
const manager = new BleManager();

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function decodeBase64(value: string): string {
  return globalThis.atob(value);
}

export default function WashingMachineDemo() {
  const [bleState, setBleState] = useState<BleState>(BleState.Unknown);
  const [device, setDevice] = useState<Device | null>(null);
  const [status, setStatus] = useState<"UNKNOWN" | "RUNNING" | "AVAILABLE">("UNKNOWN");
  const [remind, setRemind] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [lastUpdate, setLastUpdate] = useState<string>("Not received");
  const monitorRef = useRef<Subscription | null>(null);
  const previousStatus = useRef<string>("UNKNOWN");
  const remindRef = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    const sub = manager.onStateChange(setBleState, true);
    return () => {
      alive.current = false;
      sub.remove();
      monitorRef.current?.remove();
      manager.destroy();
    };
  }, []);

  async function enableReminder(value: boolean) {
    if (value) {
      const permission = await Notifications.requestPermissionsAsync();
      if (!permission.granted) {
        Alert.alert("Notification permission needed", "Allow notifications to receive the machine-stopped reminder.");
        return;
      }
    }
    remindRef.current = value;
    setRemind(value);
  }

  async function connect() {
    if (bleState !== BleState.PoweredOn) {
      Alert.alert("Bluetooth unavailable", "Turn on Bluetooth and try again.");
      return;
    }
    setConnecting(true);
    try {
      let found: Device | null = null;
      await manager.startDeviceScan([SERVICE], { allowDuplicates: false }, (error, scanned) => {
        if (error) return;
        if (scanned && (scanned.name === DEVICE_NAME || scanned.localName === DEVICE_NAME)) {
          found = scanned;
          manager.stopDeviceScan();
        }
      });
      const started = Date.now();
      while (!found && Date.now() - started < 12000) {
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      await manager.stopDeviceScan();
      if (!found) throw new Error(`Couldn't find ${DEVICE_NAME}. Check ESP32 power and firmware.`);
      const connected = await (found as Device).connect();
      await connected.discoverAllServicesAndCharacteristics();
      setDevice(connected);
      const initial = await connected.readCharacteristicForService(SERVICE, STATUS_CHAR);
      if (initial.value) applyStatus(decodeBase64(initial.value).trim());
      monitorRef.current?.remove();
      monitorRef.current = connected.monitorCharacteristicForService(SERVICE, STATUS_CHAR, (error, characteristic) => {
        if (error || !characteristic?.value) return;
        applyStatus(decodeBase64(characteristic.value).trim());
      });
      connected.onDisconnected(() => {
        if (!alive.current) return;
        monitorRef.current?.remove();
        monitorRef.current = null;
        setDevice(null);
        setStatus("UNKNOWN");
        previousStatus.current = "UNKNOWN";
        setLastUpdate("Connection lost");
        // Disconnection is NOT interpreted as machine stopped.
      });
    } catch (error: any) {
      Alert.alert("Connection failed", error?.message || "Unable to connect to ESP32.");
    } finally {
      setConnecting(false);
    }
  }

  function applyStatus(raw: string) {
    const normalized = raw.toUpperCase();
    if (normalized !== "RUNNING" && normalized !== "STOPPED" && normalized !== "AVAILABLE") return;
    const next = normalized === "RUNNING" ? "RUNNING" : "AVAILABLE";
    const previous = previousStatus.current;
    previousStatus.current = next;
    setStatus(next);
    setLastUpdate(new Date().toLocaleTimeString());
    if (previous === "RUNNING" && next === "AVAILABLE" && remindRef.current) {
      Notifications.scheduleNotificationAsync({
        content: {
          title: "Washing machine has stopped",
          body: "Washing Machine 01 is now available.",
          sound: true,
        },
        trigger: null,
      }).catch(() => {});
    }
  }

  async function disconnect() {
    monitorRef.current?.remove();
    monitorRef.current = null;
    if (device) await manager.cancelDeviceConnection(device.id).catch(() => {});
    setDevice(null);
    setStatus("UNKNOWN");
    previousStatus.current = "UNKNOWN";
    setLastUpdate("Disconnected");
  }

  const running = status === "RUNNING";
  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.header}>
          <Text style={styles.eyebrow}>CAMPUS GUARDIAN · LOCAL PROOF</Text>
          <Text style={styles.title}>Washing machine</Text>
          <Text style={styles.sub}>Standalone BLE demonstration. No backend or Master node.</Text>
        </View>
        <View style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.cardLabel}>WASHING MACHINE 01</Text>
            <View style={[styles.pill, status === "UNKNOWN" ? styles.unknown : running ? styles.running : styles.available]}>
              <Text style={styles.pillText}>{status === "UNKNOWN" ? "NOT CONNECTED" : status}</Text>
            </View>
          </View>
          <View style={styles.statusArea}>
            <Text style={styles.machineIcon}>▤</Text>
            <Text style={[styles.statusText, running ? styles.green : status === "AVAILABLE" ? styles.blue : styles.muted]}>
              {status === "UNKNOWN" ? "Waiting for ESP32" : running ? "Machine running" : "Machine stopped"}
            </Text>
            <Text style={styles.sub}>{device ? "Bluetooth connected · Live sensor status" : "Connect to the ESP32 to receive real vibration status"}</Text>
          </View>
          <View style={styles.divider}/>
          <View style={styles.row}>
            <Text style={styles.label}>Bluetooth</Text>
            <Text style={styles.value}>{device ? DEVICE_NAME : bleState === BleState.PoweredOn ? "Ready" : String(bleState)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Last update</Text>
            <Text style={styles.value}>{lastUpdate}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Stopped reminder</Text>
            <Switch value={remind} onValueChange={enableReminder} trackColor={{ false: "#334155", true: "#0D9488" }} />
          </View>
          <Text style={styles.hint}>Reminder is generated locally on this phone when a RUNNING → AVAILABLE transition is received.</Text>
          <Pressable style={[styles.button, connecting && styles.disabled]} onPress={device ? disconnect : connect} disabled={connecting}>
            {connecting ? <ActivityIndicator color="#06131D"/> : <Text style={styles.buttonText}>{device ? "Disconnect ESP32" : "Connect to ESP32"}</Text>}
          </Pressable>
        </View>
        <View style={styles.note}>
          <Text style={styles.noteTitle}>Demo limitations</Text>
          <Text style={styles.noteText}>The app must remain connected to receive BLE updates. If Bluetooth disconnects, the status becomes unknown; it will never falsely mark the machine available. Notification delivery after app termination is not guaranteed in this local BLE-only demo.</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:"#08111F"},page:{padding:20,gap:18},
  header:{paddingTop:10,gap:7},eyebrow:{color:"#5EEAD4",fontSize:10,fontWeight:"800",letterSpacing:2},
  title:{color:"#F8FAFC",fontSize:28,fontWeight:"800"},sub:{color:"#94A3B8",fontSize:12,lineHeight:18},
  card:{backgroundColor:"#111E2E",borderColor:"#26384B",borderWidth:1,borderRadius:18,padding:18,gap:16},
  row:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:10},
  cardLabel:{color:"#94A3B8",fontSize:10,fontWeight:"800",letterSpacing:1.4},
  pill:{paddingHorizontal:10,paddingVertical:6,borderRadius:20},unknown:{backgroundColor:"#334155"},running:{backgroundColor:"#14532D"},available:{backgroundColor:"#164E63"},
  pillText:{color:"#E2E8F0",fontSize:9,fontWeight:"800"},statusArea:{alignItems:"center",paddingVertical:22,gap:9},
  machineIcon:{fontSize:52,color:"#5EEAD4"},statusText:{fontSize:23,fontWeight:"800"},green:{color:"#4ADE80"},blue:{color:"#67E8F9"},muted:{color:"#CBD5E1"},
  divider:{height:1,backgroundColor:"#26384B"},label:{color:"#94A3B8",fontSize:13},value:{color:"#E2E8F0",fontSize:13,fontWeight:"700"},
  hint:{color:"#94A3B8",fontSize:11,lineHeight:17},button:{backgroundColor:"#5EEAD4",borderRadius:12,padding:15,alignItems:"center",marginTop:3},
  disabled:{opacity:.6},buttonText:{color:"#06202A",fontWeight:"900"},note:{borderRadius:14,borderWidth:1,borderColor:"#334155",padding:15,gap:7},
  noteTitle:{color:"#F8FAFC",fontWeight:"800"},noteText:{color:"#94A3B8",fontSize:12,lineHeight:18}
});
