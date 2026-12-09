import { SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";

const modules = [
  ["Campus overview", "Campus-wide status will appear when the backend dashboard API is connected."],
  ["Rooms & environment", "Room telemetry is unavailable until configured nodes report valid readings."],
  ["Water systems", "Water monitoring will appear when a WATER-profile node is commissioned."],
  ["Alerts & maintenance", "Backend-confirmed alerts and work orders will appear here."],
  ["Device commissioning", "BLE discovery and commissioning are planned for the next implementation phase."],
];

export default function HomeScreen() {
  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.eyebrow}>CAMPUS GUARDIAN</Text>
        <Text style={styles.title}>Infrastructure,{"\n"}under control.</Text>
        <Text style={styles.subtitle}>
          Sense · Understand · Predict · Act
        </Text>

        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>Foundation build</Text>
          <Text style={styles.noticeBody}>
            This is the application shell. No live campus metrics are shown until they are supplied by the backend.
          </Text>
        </View>

        {modules.map(([title, description]) => (
          <View key={title} style={styles.card}>
            <Text style={styles.cardTitle}>{title}</Text>
            <Text style={styles.cardBody}>{description}</Text>
          </View>
        ))}
        <Text style={styles.footer}>MOBILE · FOUNDATION MILESTONE</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#0B1220" },
  container: { padding: 24, gap: 14 },
  eyebrow: { color: "#69D5C5", fontSize: 11, fontWeight: "800", letterSpacing: 2 },
  title: { color: "#F4F7FB", fontSize: 34, lineHeight: 40, fontWeight: "800", marginTop: 8 },
  subtitle: { color: "#9AA9BD", fontSize: 14, marginBottom: 10 },
  notice: { backgroundColor: "#14263A", borderColor: "#28536A", borderWidth: 1, borderRadius: 16, padding: 16 },
  noticeTitle: { color: "#8CE3D4", fontWeight: "700", fontSize: 14, marginBottom: 6 },
  noticeBody: { color: "#C4D0DE", fontSize: 13, lineHeight: 19 },
  card: { backgroundColor: "#121D2D", borderColor: "#26364B", borderWidth: 1, borderRadius: 16, padding: 16, gap: 6 },
  cardTitle: { color: "#F4F7FB", fontSize: 16, fontWeight: "700" },
  cardBody: { color: "#9AA9BD", fontSize: 13, lineHeight: 19 },
  footer: { color: "#64748B", fontSize: 10, fontWeight: "700", letterSpacing: 1.5, marginTop: 8, textAlign: "center" }
});
