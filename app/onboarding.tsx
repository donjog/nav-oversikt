import AsyncStorage from "@react-native-async-storage/async-storage";
import { LinearGradient } from "expo-linear-gradient";
import { Stack, useRouter } from "expo-router";
import React, { useMemo, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";

type Goal = "jobb" | "omskolering" | "helse" | "usikker";
const GOAL_KEY = "navOversikt.goal.v1";

const OPTIONS: Array<{
  key: Goal;
  title: string;
  subtitle: string;
  icon: string;
  accent: string;
}> = [
  {
    key: "jobb",
    title: "Tilbake i jobb",
    subtitle: "Oppfølging, arbeidsutprøving og frister.",
    icon: "💼",
    accent: "#60A5FA",
  },
  {
    key: "omskolering",
    title: "Omskolering",
    subtitle: "Kurs, planer og tidsfrister.",
    icon: "🎓",
    accent: "#34D399",
  },
  {
    key: "helse",
    title: "Avklare helse",
    subtitle: "Dokumentasjon, avtaler og rolig oversikt.",
    icon: "🫶",
    accent: "#FCA5A5",
  },
  {
    key: "usikker",
    title: "Usikker",
    subtitle: "Jeg vil bare få kontroll og oversikt først.",
    icon: "🧭",
    accent: "#FBBF24",
  },
];

export default function Onboarding() {
  const router = useRouter();
  const [selected, setSelected] = useState<Goal | null>(null);

  const selectedMeta = useMemo(
    () => OPTIONS.find((o) => o.key === selected),
    [selected]
  );

  const save = async () => {
    if (!selected) return;
    await AsyncStorage.setItem(GOAL_KEY, selected);
    router.replace("/(tabs)");
  };

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />

      <LinearGradient
        colors={["#0B1220", "#0F172A", "#0B1220"]}
        style={{ flex: 1, paddingTop: 64, paddingHorizontal: 18 }}
      >
        {/* Top: logo + tittel */}
        <View style={{ alignItems: "center" }}>
          <View
            style={{
              width: 92,
              height: 92,
              borderRadius: 24,
              overflow: "hidden",
              backgroundColor: "rgba(255,255,255,0.06)",
              borderWidth: 1,
              borderColor: "rgba(255,255,255,0.10)",
            }}
          >
            <Image
              source={require("../assets/images/logo.png")}
              style={{ width: 92, height: 92 }}
              resizeMode="cover"
            />
          </View>

          <Text
            style={{
              marginTop: 16,
              color: "white",
              fontSize: 28,
              fontWeight: "900",
              textAlign: "center",
            }}
          >
            Hva passer best akkurat nå?
          </Text>

          <Text
            style={{
              marginTop: 8,
              color: "rgba(255,255,255,0.70)",
              fontSize: 14,
              textAlign: "center",
              lineHeight: 20,
              paddingHorizontal: 10,
            }}
          >
            Velg det som beskriver situasjonen din best. Du kan endre dette senere.
          </Text>
        </View>

        {/* Valgkort */}
        <View style={{ marginTop: 18, gap: 12 }}>
          {OPTIONS.map((o) => {
            const isOn = selected === o.key;

            return (
              <Pressable
                key={o.key}
                onPress={() => setSelected(o.key)}
                style={{
                  backgroundColor: isOn
                    ? "rgba(255,255,255,0.14)"
                    : "rgba(255,255,255,0.08)",
                  borderRadius: 20,
                  padding: 16,
                  borderWidth: 1,
                  borderColor: isOn
                    ? "rgba(255,255,255,0.28)"
                    : "rgba(255,255,255,0.10)",
                }}
              >
                <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
                  {/* icon bubble */}
                  <View
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: 14,
                      backgroundColor: "rgba(255,255,255,0.10)",
                      alignItems: "center",
                      justifyContent: "center",
                      borderWidth: 1,
                      borderColor: "rgba(255,255,255,0.10)",
                    }}
                  >
                    <Text style={{ fontSize: 18 }}>{o.icon}</Text>
                  </View>

                  {/* text */}
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: "white", fontWeight: "900", fontSize: 16 }}>
                      {o.title}
                    </Text>
                    <Text style={{ color: "rgba(255,255,255,0.70)", marginTop: 3 }}>
                      {o.subtitle}
                    </Text>
                  </View>

                  {/* selection indicator */}
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 999,
                      borderWidth: 2,
                      borderColor: isOn ? "white" : "rgba(255,255,255,0.30)",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {isOn ? (
                      <View
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 999,
                          backgroundColor: "white",
                        }}
                      />
                    ) : null}
                  </View>
                </View>

                {/* accent line (subtil) */}
                <View
                  style={{
                    marginTop: 12,
                    height: 2,
                    borderRadius: 999,
                    backgroundColor: isOn ? o.accent : "rgba(255,255,255,0.08)",
                  }}
                />
              </Pressable>
            );
          })}
        </View>

        <View style={{ flex: 1 }} />

        {/* Footer */}
        <View style={{ paddingBottom: 22 }}>
          {selectedMeta ? (
            <Text
              style={{
                textAlign: "center",
                color: "rgba(255,255,255,0.70)",
                fontWeight: "800",
                marginBottom: 10,
              }}
            >
              Valgt: <Text style={{ color: "white" }}>{selectedMeta.title}</Text>
            </Text>
          ) : (
            <Text
              style={{
                textAlign: "center",
                color: "rgba(255,255,255,0.55)",
                fontWeight: "700",
                marginBottom: 10,
              }}
            >
              Velg ett alternativ for å fortsette
            </Text>
          )}

          <Pressable
            onPress={save}
            disabled={!selected}
            style={{
              backgroundColor: "white",
              borderRadius: 16,
              paddingVertical: 14,
              alignItems: "center",
              opacity: selected ? 1 : 0.45,
            }}
          >
            <Text style={{ color: "#0F172A", fontWeight: "900", fontSize: 16 }}>
              Fortsett
            </Text>
          </Pressable>

          <Text
            style={{
              textAlign: "center",
              color: "rgba(255,255,255,0.55)",
              marginTop: 10,
              fontSize: 12,
              lineHeight: 16,
            }}
          >
            Du kan endre dette senere fra forsiden.
          </Text>
        </View>
      </LinearGradient>
    </>
  );
}
