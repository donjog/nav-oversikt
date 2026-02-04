import AsyncStorage from "@react-native-async-storage/async-storage";
import DateTimePicker from "@react-native-community/datetimepicker";
import { LinearGradient } from "expo-linear-gradient";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

type Goal = "jobb" | "omskolering" | "helse" | "usikker";
type ItemType = "frist" | "oppfolging" | "notat";

type FollowParty = "NAV" | "Tiltaksarrangør" | "Arbeidsgiver" | "Annet";

type Item = {
  id: string;
  type: ItemType;
  title: string;
  createdAt: number;

  dueAtISO?: string;
  noteBody?: string;
  party?: FollowParty;

  // 🔔 lokal påminnelse-id (fra expo-notifications)
  notifId?: string;
};

const GOAL_KEY = "navOversikt.goal.v1";
const ITEMS_KEY = "navOversikt.items.clean.v8"; // bumpet versjon pga nytt felt

const TYPE_META: Record<ItemType, { label: string; icon: string }> = {
  frist: { label: "Frist", icon: "⏰" },
  oppfolging: { label: "Oppfølging", icon: "📅" },
  notat: { label: "Notat", icon: "📝" },
};

// ✅ Standard: vis varsel når det trigges
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

function goalLabel(g: Goal) {
  return g === "jobb"
    ? "Tilbake i jobb"
    : g === "omskolering"
    ? "Omskolering"
    : g === "helse"
    ? "Avklare helse"
    : "Usikker";
}

function nbDate(d: Date) {
  return d.toLocaleDateString("nb-NO", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function nbTime(d: Date) {
  return d.toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });
}

function formatDue(iso?: string) {
  if (!iso) return null;
  const d = new Date(iso);
  return `${nbDate(d)} • ${nbTime(d)}`;
}

function newDefaultDue() {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d;
}

function prettyCreated(ts: number) {
  return new Date(ts).toLocaleString("nb-NO", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function ensureNotificationsReady() {
  // Web støtter ikke lokale varsler på samme måte
  if (Platform.OS === "web") return false;

  // Android: kanal (gir mer stabile varsler)
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "Standard",
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }

  const perm = await Notifications.getPermissionsAsync();
  if (perm.status !== "granted") {
    const req = await Notifications.requestPermissionsAsync();
    if (req.status !== "granted") return false;
  }
  return true;
}

async function cancelNotif(notifId?: string) {
  if (!notifId) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(notifId);
  } catch {
    // ignorer hvis den ikke finnes lenger
  }
}

// ✅ Viktig: riktig trigger-format (må ha "type")
async function scheduleDueNotif(type: ItemType, title: string, dueISO?: string, party?: FollowParty) {
  if (!dueISO) return undefined;

  const due = new Date(dueISO);
  const now = new Date();

  // Hvis dato er i fortiden: ikke planlegg
  if (due.getTime() <= now.getTime()) return undefined;

  const ok = await ensureNotificationsReady();
  if (!ok) return undefined;

  const body =
    type === "frist"
      ? "Fristen er nå."
      : type === "oppfolging"
      ? `Tid for oppfølging${party ? ` (${party})` : ""}.`
      : "Påminnelse.";

  const notifId = await Notifications.scheduleNotificationAsync({
    content: {
      title: type === "frist" ? `⏰ Frist: ${title}` : `📅 Oppfølging: ${title}`,
      body,
      // Android trenger channelId i content
      ...(Platform.OS === "android" ? { channelId: "default" } : {}),
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: due,
    },
  });

  return notifId;
}

export default function Home() {
  const router = useRouter();

  const [goal, setGoal] = useState<Goal | null>(null);
  const [items, setItems] = useState<Item[]>([]);

  const [quickTitle, setQuickTitle] = useState("");

  const [sheet, setSheet] = useState<null | "frist" | "notat" | "opp">(null);

  // Detail modal
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedItem = useMemo(
    () => (selectedId ? items.find((x) => x.id === selectedId) ?? null : null),
    [selectedId, items]
  );

  // Edit mode inside detail
  const [editMode, setEditMode] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [editParty, setEditParty] = useState<FollowParty>("NAV");
  const [editDue, setEditDue] = useState<Date>(newDefaultDue());

  // Frist
  const [fristTitle, setFristTitle] = useState("");
  const [fristDue, setFristDue] = useState<Date>(newDefaultDue());

  // Notat
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");

  // Oppfølging
  const [oppTitle, setOppTitle] = useState("");
  const [oppParty, setOppParty] = useState<FollowParty>("NAV");
  const [oppDue, setOppDue] = useState<Date>(newDefaultDue());

  // Hindrer at vi skriver til storage før vi har lastet
  const loadedRef = useRef(false);

  useEffect(() => {
    (async () => {
      const g = await AsyncStorage.getItem(GOAL_KEY);
      if (!g) {
        router.replace("/onboarding");
        return;
      }
      setGoal(g as Goal);

      const raw = await AsyncStorage.getItem(ITEMS_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setItems(parsed);
        } catch {
          await AsyncStorage.removeItem(ITEMS_KEY);
          setItems([]);
        }
      }

      loadedRef.current = true;

      // Spør om varsel-tillatelse tidlig (men appen funker også uten)
      await ensureNotificationsReady();
    })();
  }, []);

  useEffect(() => {
    if (!loadedRef.current) return;
    AsyncStorage.setItem(ITEMS_KEY, JSON.stringify(items));
  }, [items]);

  const stats = useMemo(() => {
    return {
      total: items.length,
      frister: items.filter((x) => x.type === "frist").length,
      oppf: items.filter((x) => x.type === "oppfolging").length,
    };
  }, [items]);

  const addItem = (item: Item) => setItems((prev) => [item, ...prev]);

  const removeItem = async (id: string) => {
    const current = items.find((x) => x.id === id);
    if (current?.notifId) await cancelNotif(current.notifId);
    setItems((prev) => prev.filter((x) => x.id !== id));
  };

  const updateItem = async (next: Item) => {
    setItems((prev) => prev.map((x) => (x.id === next.id ? next : x)));
  };

  const closeSheet = () => {
    Keyboard.dismiss();
    setSheet(null);
  };

  const openFrist = () => {
    Keyboard.dismiss();
    setFristTitle("");
    setFristDue(newDefaultDue());
    setSheet("frist");
  };

  const openNotat = () => {
    Keyboard.dismiss();
    setNoteTitle("");
    setNoteBody("");
    setSheet("notat");
  };

  const openOpp = () => {
    Keyboard.dismiss();
    setOppTitle("");
    setOppParty("NAV");
    setOppDue(newDefaultDue());
    setSheet("opp");
  };

  const saveFrist = async () => {
    const t = fristTitle.trim();
    if (!t) return;

    const dueISO = fristDue.toISOString();
    const notifId = await scheduleDueNotif("frist", t, dueISO);

    addItem({
      id: Date.now().toString(),
      type: "frist",
      title: t,
      dueAtISO: dueISO,
      createdAt: Date.now(),
      notifId,
    });

    closeSheet();
  };

  const saveNotat = () => {
    const t = noteTitle.trim();
    const b = noteBody.trim();
    if (!t && !b) return;

    addItem({
      id: Date.now().toString(),
      type: "notat",
      title: t || "Notat",
      noteBody: b || undefined,
      createdAt: Date.now(),
    });

    closeSheet();
  };

  const saveOpp = async () => {
    const t = oppTitle.trim();
    if (!t) return;

    const dueISO = oppDue.toISOString();
    const notifId = await scheduleDueNotif("oppfolging", t, dueISO, oppParty);

    addItem({
      id: Date.now().toString(),
      type: "oppfolging",
      title: t,
      party: oppParty,
      dueAtISO: dueISO,
      createdAt: Date.now(),
      notifId,
    });

    closeSheet();
  };

  const addQuick = () => {
    const t = quickTitle.trim();
    if (!t) return;

    addItem({
      id: Date.now().toString(),
      type: "notat",
      title: t,
      createdAt: Date.now(),
    });

    setQuickTitle("");
  };

  const closeDetail = () => {
    setEditMode(false);
    setSelectedId(null);
  };

  const enterEditMode = () => {
    if (!selectedItem) return;

    setEditMode(true);
    setEditTitle(selectedItem.title || "");
    setEditBody(selectedItem.noteBody || "");
    setEditParty(selectedItem.party || "NAV");
    setEditDue(selectedItem.dueAtISO ? new Date(selectedItem.dueAtISO) : newDefaultDue());
  };

  const saveEdit = async () => {
    if (!selectedItem) return;

    const t = editTitle.trim();
    const b = editBody.trim();

    if (selectedItem.type === "notat") {
      if (!t && !b) return;

      await updateItem({
        ...selectedItem,
        title: t || "Notat",
        noteBody: b || undefined,
      });
    }

    if (selectedItem.type === "frist") {
      if (!t) return;

      const newDueISO = editDue.toISOString();
      await cancelNotif(selectedItem.notifId);
      const notifId = await scheduleDueNotif("frist", t, newDueISO);

      await updateItem({
        ...selectedItem,
        title: t,
        dueAtISO: newDueISO,
        notifId,
      });
    }

    if (selectedItem.type === "oppfolging") {
      if (!t) return;

      const newDueISO = editDue.toISOString();
      await cancelNotif(selectedItem.notifId);
      const notifId = await scheduleDueNotif("oppfolging", t, newDueISO, editParty);

      await updateItem({
        ...selectedItem,
        title: t,
        party: editParty,
        dueAtISO: newDueISO,
        notifId,
      });
    }

    setEditMode(false);
  };

  const deleteFromDetail = (id: string) => {
    Alert.alert("Fjerne?", "Vil du fjerne dette fra lista?", [
      { text: "Avbryt", style: "cancel" },
      {
        text: "Fjern",
        style: "destructive",
        onPress: () => {
          removeItem(id);
          closeDetail();
        },
      },
    ]);
  };

  const detailPrimaryLabel = useMemo(() => {
    if (!selectedItem) return "OK";
    if (editMode) return "Lagre endringer";
    return "Fjern";
  }, [selectedItem, editMode]);

  const detailPrimaryDisabled = useMemo(() => {
    if (!selectedItem) return true;
    if (!editMode) return false;

    if (selectedItem.type === "notat") return !editTitle.trim() && !editBody.trim();
    return !editTitle.trim();
  }, [selectedItem, editMode, editTitle, editBody]);

  const onDetailPrimary = () => {
    if (!selectedItem) return;
    if (editMode) saveEdit();
    else deleteFromDetail(selectedItem.id);
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
      <LinearGradient colors={["#F8FAFC", "#EEF2F7"]} style={{ flex: 1 }}>
        <View style={{ flex: 1, paddingTop: 58, paddingHorizontal: 18 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 34, fontWeight: "900", color: "#0F172A" }}>Oversikt</Text>
              <Text style={{ marginTop: 6, color: "#64748B", fontWeight: "700" }}>
                Ro, kontroll og færre overraskelser.
              </Text>
            </View>

            <View
              style={{
                width: 42,
                height: 42,
                borderRadius: 14,
                backgroundColor: "rgba(255,255,255,0.9)",
                borderWidth: 1,
                borderColor: "rgba(15,23,42,0.08)",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 18 }}>✨</Text>
            </View>
          </View>

          {goal && (
            <Pressable
              onPress={async () => {
                await AsyncStorage.removeItem(GOAL_KEY);
                router.replace("/onboarding");
              }}
              style={{
                alignSelf: "flex-start",
                marginTop: 14,
                paddingVertical: 8,
                paddingHorizontal: 12,
                borderRadius: 999,
                backgroundColor: "rgba(255,255,255,0.92)",
                borderWidth: 1,
                borderColor: "rgba(15,23,42,0.08)",
              }}
            >
              <Text style={{ fontWeight: "900", color: "#0F172A", fontSize: 12 }}>
                Mål: {goalLabel(goal)} ✏️
              </Text>
            </Pressable>
          )}

          <View style={{ flexDirection: "row", gap: 12, marginTop: 14 }}>
            <StatCard title="Totalt" value={stats.total} />
            <StatCard title="Frister" value={stats.frister} />
            <StatCard title="Oppfølging" value={stats.oppf} />
          </View>

          <Text style={{ marginTop: 18, marginBottom: 10, color: "#334155", fontWeight: "900", fontSize: 14 }}>
            Snarveier
          </Text>

          <View style={{ flexDirection: "row", gap: 10 }}>
            <QuickAction title="Ny frist" subtitle="Dato + tid" emoji="📌" onPress={openFrist} />
            <QuickAction title="Notat" subtitle="Raskt inn" emoji="📝" onPress={openNotat} />
            <QuickAction title="Oppfølging" subtitle="Dato + tid" emoji="📅" onPress={openOpp} />
          </View>

          <Text style={{ marginTop: 18, marginBottom: 10, color: "#334155", fontWeight: "900", fontSize: 14 }}>
            Denne lista
          </Text>

          <FlatList
            data={items}
            keyExtractor={(x) => x.id}
            contentContainerStyle={{ paddingBottom: 190 }}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <View
                style={{
                  backgroundColor: "rgba(255,255,255,0.92)",
                  borderRadius: 20,
                  padding: 16,
                  borderWidth: 1,
                  borderColor: "rgba(15,23,42,0.06)",
                }}
              >
                <Text style={{ color: "#0F172A", fontWeight: "900", fontSize: 16 }}>Tomt enn så lenge</Text>
                <Text style={{ color: "#64748B", marginTop: 6 }}>
                  Trykk “Ny frist”, “Notat” eller “Oppfølging”.
                </Text>
              </View>
            }
            renderItem={({ item }) => {
              const meta = TYPE_META[item.type];
              const dueText = formatDue(item.dueAtISO);

              return (
                <Pressable
                  onPress={() => {
                    setEditMode(false);
                    setSelectedId(item.id);
                  }}
                  style={{
                    backgroundColor: "rgba(255,255,255,0.96)",
                    borderRadius: 20,
                    padding: 16,
                    marginBottom: 12,
                    borderWidth: 1,
                    borderColor: "rgba(15,23,42,0.06)",
                  }}
                >
                  <Text style={{ color: "#94A3B8", fontWeight: "900", fontSize: 12 }}>
                    {meta.icon} {meta.label}
                    {item.type === "oppfolging" && item.party ? ` • ${item.party}` : ""}
                    {item.type !== "notat" ? (item.notifId ? " • 🔔" : " • 🔕") : ""}
                  </Text>

                  <Text style={{ color: "#0F172A", fontWeight: "900", fontSize: 16, marginTop: 6 }}>
                    {item.title}
                  </Text>

                  {item.type === "notat" && item.noteBody ? (
                    <Text style={{ color: "#64748B", marginTop: 6, fontWeight: "700" }} numberOfLines={2}>
                      {item.noteBody}
                    </Text>
                  ) : null}

                  {dueText && <Text style={{ color: "#64748B", marginTop: 6, fontWeight: "700" }}>{dueText}</Text>}

                  <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 12 }}>
                    <Text style={{ color: "#94A3B8", fontWeight: "700", fontSize: 12 }}>
                      {new Date(item.createdAt).toLocaleDateString("nb-NO")}
                    </Text>

                    <Text style={{ color: "#0F172A", fontWeight: "900" }}>Åpne</Text>
                  </View>
                </Pressable>
              );
            }}
          />

          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              padding: 14,
              backgroundColor: "rgba(255,255,255,0.96)",
              borderTopWidth: 1,
              borderColor: "rgba(15,23,42,0.08)",
            }}
          >
            <Text style={{ color: "#0F172A", fontWeight: "900", marginBottom: 10 }}>Rask notat</Text>

            <TextInput
              placeholder="Skriv en kort huskelapp…"
              placeholderTextColor="#94A3B8"
              value={quickTitle}
              onChangeText={setQuickTitle}
              style={styles.quickInput}
              onSubmitEditing={addQuick}
              returnKeyType="done"
            />

            <Pressable onPress={addQuick} disabled={!quickTitle.trim()} style={styles.quickButton(!!quickTitle.trim())}>
              <Text style={{ color: "white", fontWeight: "900" }}>Legg til</Text>
            </Pressable>
          </View>
        </View>

        {/* Sheets: ny frist / notat / oppfølging */}
        <Sheet
          visible={sheet === "frist"}
          title="Ny frist"
          onClose={closeSheet}
          onSave={saveFrist}
          saveDisabled={!fristTitle.trim()}
          saveLabel="Lagre frist"
        >
          <FieldCard label="Hva er fristen?">
            <TextInput
              placeholder="f.eks. Send legeerklæring"
              placeholderTextColor="#94A3B8"
              value={fristTitle}
              onChangeText={setFristTitle}
              style={styles.input}
              returnKeyType="done"
              onSubmitEditing={() => Keyboard.dismiss()}
            />
          </FieldCard>

          <DateTimeCard due={fristDue} setDue={setFristDue} />
        </Sheet>

        <Sheet
          visible={sheet === "notat"}
          title="Nytt notat"
          onClose={closeSheet}
          onSave={saveNotat}
          saveDisabled={!noteTitle.trim() && !noteBody.trim()}
          saveLabel="Lagre notat"
        >
          <FieldCard label="Tittel (valgfritt)">
            <TextInput
              placeholder="f.eks. Viktig å huske…"
              placeholderTextColor="#94A3B8"
              value={noteTitle}
              onChangeText={setNoteTitle}
              style={styles.input}
              returnKeyType="next"
            />
          </FieldCard>

          <FieldCard label="Notat">
            <TextInput
              placeholder="Skriv notatet her…"
              placeholderTextColor="#94A3B8"
              value={noteBody}
              onChangeText={setNoteBody}
              style={[styles.input, { height: 120, textAlignVertical: "top" as const }]}
              multiline
            />
          </FieldCard>
        </Sheet>

        <Sheet
          visible={sheet === "opp"}
          title="Ny oppfølging"
          onClose={closeSheet}
          onSave={saveOpp}
          saveDisabled={!oppTitle.trim()}
          saveLabel="Lagre oppfølging"
        >
          <FieldCard label="Hva skal følges opp?">
            <TextInput
              placeholder="f.eks. Ring veileder / Send dokumentasjon"
              placeholderTextColor="#94A3B8"
              value={oppTitle}
              onChangeText={setOppTitle}
              style={styles.input}
              returnKeyType="done"
              onSubmitEditing={() => Keyboard.dismiss()}
            />
          </FieldCard>

          <FieldCard label="Hvem gjelder det?">
            <Segment
              options={["NAV", "Tiltaksarrangør", "Arbeidsgiver", "Annet"]}
              value={oppParty}
              onChange={(v) => setOppParty(v as FollowParty)}
            />
          </FieldCard>

          <DateTimeCard due={oppDue} setDue={setOppDue} />
        </Sheet>

        {/* Detail modal (view + edit) */}
        <Sheet
          visible={!!selectedItem}
          title={editMode ? "Rediger" : "Detaljer"}
          onClose={closeDetail}
          onSave={onDetailPrimary}
          saveDisabled={detailPrimaryDisabled}
          saveLabel={detailPrimaryLabel}
        >
          {selectedItem ? (
            <>
              {!editMode ? (
                <>
                  <DetailCard item={selectedItem} />

                  <Pressable
                    onPress={enterEditMode}
                    style={{
                      marginTop: 2,
                      backgroundColor: "white",
                      padding: 14,
                      borderRadius: 16,
                      borderWidth: 1,
                      borderColor: "rgba(15,23,42,0.10)",
                      alignItems: "center",
                    }}
                  >
                    <Text style={{ color: "#0F172A", fontWeight: "900" }}>Rediger</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <FieldCard label="Tittel">
                    <TextInput
                      placeholder="Skriv tittel…"
                      placeholderTextColor="#94A3B8"
                      value={editTitle}
                      onChangeText={setEditTitle}
                      style={styles.input}
                      returnKeyType="done"
                    />
                  </FieldCard>

                  {selectedItem.type === "notat" ? (
                    <FieldCard label="Notat">
                      <TextInput
                        placeholder="Skriv notat…"
                        placeholderTextColor="#94A3B8"
                        value={editBody}
                        onChangeText={setEditBody}
                        style={[styles.input, { height: 140, textAlignVertical: "top" as const }]}
                        multiline
                      />
                    </FieldCard>
                  ) : null}

                  {selectedItem.type === "oppfolging" ? (
                    <FieldCard label="Hvem gjelder det?">
                      <Segment
                        options={["NAV", "Tiltaksarrangør", "Arbeidsgiver", "Annet"]}
                        value={editParty}
                        onChange={(v) => setEditParty(v as FollowParty)}
                      />
                    </FieldCard>
                  ) : null}

                  {selectedItem.type !== "notat" ? <DateTimeCard due={editDue} setDue={setEditDue} /> : null}

                  <View style={{ marginTop: 2 }}>
                    <Text style={{ color: "#94A3B8", fontWeight: "800", fontSize: 12 }}>
                      Lagt til: {prettyCreated(selectedItem.createdAt)}
                    </Text>
                  </View>

                  <Pressable
                    onPress={() => setEditMode(false)}
                    style={{
                      marginTop: 12,
                      backgroundColor: "white",
                      padding: 14,
                      borderRadius: 16,
                      borderWidth: 1,
                      borderColor: "rgba(15,23,42,0.10)",
                      alignItems: "center",
                    }}
                  >
                    <Text style={{ color: "#64748B", fontWeight: "900" }}>Avbryt redigering</Text>
                  </Pressable>
                </>
              )}
            </>
          ) : (
            <View style={styles.field}>
              <Text style={{ fontWeight: "900", color: "#0F172A" }}>Fant ikke elementet</Text>
            </View>
          )}
        </Sheet>
      </LinearGradient>
    </KeyboardAvoidingView>
  );
}

function DetailCard({ item }: { item: Item }) {
  const meta = TYPE_META[item.type];
  const dueText = formatDue(item.dueAtISO);

  return (
    <View style={styles.field}>
      <Text style={{ color: "#94A3B8", fontWeight: "900", fontSize: 12 }}>
        {meta.icon} {meta.label}
        {item.type === "oppfolging" && item.party ? ` • ${item.party}` : ""}
        {item.type !== "notat" ? (item.notifId ? " • 🔔 Påminnelse på" : " • 🔕 Ingen påminnelse") : ""}
      </Text>

      <Text style={{ color: "#0F172A", fontWeight: "900", fontSize: 18, marginTop: 8 }}>{item.title}</Text>

      {item.type === "notat" && item.noteBody ? (
        <Text style={{ color: "#334155", marginTop: 10, fontWeight: "700", lineHeight: 20 }}>{item.noteBody}</Text>
      ) : null}

      {dueText ? (
        <View style={{ marginTop: 10 }}>
          <Text style={{ color: "#64748B", fontWeight: "900", fontSize: 12 }}>Dato og tid</Text>
          <Text style={{ color: "#0F172A", fontWeight: "900", marginTop: 4 }}>{dueText}</Text>
        </View>
      ) : null}

      <View style={{ marginTop: 12 }}>
        <Text style={{ color: "#64748B", fontWeight: "900", fontSize: 12 }}>Lagt til</Text>
        <Text style={{ color: "#0F172A", fontWeight: "900", marginTop: 4 }}>{prettyCreated(item.createdAt)}</Text>
      </View>
    </View>
  );
}

function StatCard({ title, value }: { title: string; value: number }) {
  return (
    <View style={styles.card}>
      <Text style={{ fontSize: 18, fontWeight: "900", color: "#0F172A" }}>{value}</Text>
      <Text style={{ marginTop: 4, color: "#64748B", fontWeight: "800", fontSize: 12 }}>{title}</Text>
    </View>
  );
}

function QuickAction({
  title,
  subtitle,
  emoji,
  onPress,
}: {
  title: string;
  subtitle: string;
  emoji: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.action}>
      <Text style={{ fontSize: 18 }}>{emoji}</Text>
      <Text style={{ marginTop: 6, fontWeight: "900", color: "#0F172A", fontSize: 13 }}>{title}</Text>
      <Text style={{ marginTop: 2, color: "#64748B", fontWeight: "700", fontSize: 11 }}>{subtitle}</Text>
    </Pressable>
  );
}

function Sheet({
  visible,
  title,
  onClose,
  onSave,
  saveDisabled,
  saveLabel,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  onSave: () => void;
  saveDisabled: boolean;
  saveLabel: string;
  children: React.ReactNode;
}) {
  const isIOS = Platform.OS === "ios";
  const keyboardOffset = isIOS ? 64 : 0;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={!isIOS}
      presentationStyle={isIOS ? "pageSheet" : "overFullScreen"}
      onRequestClose={onClose}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: !isIOS ? "rgba(2,6,23,0.35)" : "transparent",
          justifyContent: "flex-end",
        }}
      >
        <KeyboardAvoidingView
          behavior={isIOS ? "padding" : undefined}
          keyboardVerticalOffset={keyboardOffset}
          style={{ flex: 1, justifyContent: "flex-end" }}
        >
          {!isIOS ? <Pressable style={{ flex: 1 }} onPress={Keyboard.dismiss} /> : <View style={{ flex: 1 }} />}

          <View
            style={{
              backgroundColor: "#F9FAFB",
              borderTopLeftRadius: isIOS ? 0 : 26,
              borderTopRightRadius: isIOS ? 0 : 26,
              borderTopWidth: isIOS ? 0 : 1,
              borderColor: "rgba(15,23,42,0.08)",
              maxHeight: "90%",
            }}
          >
            <ScrollView
              contentContainerStyle={{ padding: 16, paddingBottom: 18 }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={isIOS ? "interactive" : "on-drag"}
              automaticallyAdjustKeyboardInsets={isIOS}
            >
              {!isIOS && (
                <View
                  style={{
                    alignSelf: "center",
                    width: 44,
                    height: 5,
                    borderRadius: 999,
                    backgroundColor: "#E2E8F0",
                    marginBottom: 10,
                  }}
                />
              )}

              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ fontSize: 18, fontWeight: "900", color: "#0F172A" }}>{title}</Text>
                <Pressable onPress={onClose}>
                  <Text style={{ fontWeight: "900", color: "#64748B" }}>Lukk</Text>
                </Pressable>
              </View>

              <View style={{ marginTop: 12 }}>{children}</View>

              <Pressable
                onPress={onSave}
                disabled={saveDisabled}
                style={{
                  marginTop: 14,
                  backgroundColor: "#0F172A",
                  padding: 14,
                  borderRadius: 16,
                  alignItems: "center",
                  opacity: saveDisabled ? 0.5 : 1,
                }}
              >
                <Text style={{ color: "white", fontWeight: "900" }}>{saveLabel}</Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

function FieldCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={{ fontWeight: "900", color: "#334155", fontSize: 12 }}>{label}</Text>
      <View style={{ marginTop: 8 }}>{children}</View>
    </View>
  );
}

function Segment({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        backgroundColor: "white",
        borderRadius: 14,
        borderWidth: 1,
        borderColor: "rgba(15,23,42,0.10)",
        overflow: "hidden",
      }}
    >
      {options.map((opt) => {
        const active = opt === value;
        return (
          <Pressable
            key={opt}
            onPress={() => onChange(opt)}
            style={{
              flex: 1,
              paddingVertical: 10,
              alignItems: "center",
              backgroundColor: active ? "#0F172A" : "transparent",
            }}
          >
            <Text style={{ fontWeight: "900", color: active ? "white" : "#0F172A", fontSize: 12 }}>{opt}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function DateTimeCard({ due, setDue }: { due: Date; setDue: (d: Date) => void }) {
  const [pickerMode, setPickerMode] = useState<"date" | "time" | null>(null);

  const pickerDisplay =
    Platform.OS === "ios"
      ? pickerMode === "date"
        ? "inline"
        : "spinner"
      : "default";

  const openPicker = (mode: "date" | "time") => {
    Keyboard.dismiss();
    setTimeout(() => {
      setPickerMode((prev) => (prev === mode ? null : mode));
    }, Platform.OS === "ios" ? 200 : 0);
  };

  return (
    <View style={styles.field}>
      <Text style={{ fontWeight: "900", color: "#334155", fontSize: 12 }}>Dato og tid</Text>

      <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
        <TouchableOpacity onPress={() => openPicker("date")} style={styles.pickerTile}>
          <Text style={{ fontWeight: "900", color: "#0F172A" }}>📅 Dato</Text>
          <Text style={{ marginTop: 4, color: "#64748B", fontWeight: "700" }}>{nbDate(due)}</Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => openPicker("time")} style={styles.pickerTile}>
          <Text style={{ fontWeight: "900", color: "#0F172A" }}>🕒 Tid</Text>
          <Text style={{ marginTop: 4, color: "#64748B", fontWeight: "700" }}>{nbTime(due)}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.summaryPill}>
        <Text style={{ color: "#0F172A", fontWeight: "900" }}>
          {nbDate(due)} • {nbTime(due)}
        </Text>
      </View>

      {pickerMode && (
        <View style={{ marginTop: 10, backgroundColor: "white", borderRadius: 14, padding: 10 }}>
          <Text style={{ fontWeight: "900", color: "#0F172A", marginBottom: 8 }}>
            {pickerMode === "date" ? "Velg dato" : "Velg tid"}
          </Text>

          <DateTimePicker
            value={due}
            mode={pickerMode}
            display={pickerDisplay as any}
            themeVariant="light"
            onChange={(e, selected) => {
              if (!selected) return;

              const next = new Date(due);
              if (pickerMode === "date") {
                next.setFullYear(selected.getFullYear(), selected.getMonth(), selected.getDate());
              } else {
                next.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
              }
              setDue(next);

              if (Platform.OS !== "ios") setPickerMode(null);
            }}
          />

          <Pressable
            onPress={() => setPickerMode(null)}
            style={{
              marginTop: 10,
              paddingVertical: 12,
              borderRadius: 14,
              backgroundColor: "#0F172A",
              alignItems: "center",
            }}
          >
            <Text style={{ color: "white", fontWeight: "900" }}>Ferdig</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = {
  card: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.92)",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: "rgba(15,23,42,0.06)",
  },
  action: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.92)",
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(15,23,42,0.06)",
  },
  field: {
    backgroundColor: "#F8FAFC",
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(15,23,42,0.06)",
    marginBottom: 12,
  },
  input: {
    backgroundColor: "white",
    padding: 12,
    borderRadius: 14,
    color: "#0F172A",
    borderWidth: 1,
    borderColor: "rgba(15,23,42,0.10)",
    fontWeight: "700" as const,
  },
  pickerTile: {
    flex: 1,
    backgroundColor: "white",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(15,23,42,0.10)",
  },
  summaryPill: {
    marginTop: 10,
    backgroundColor: "rgba(15,23,42,0.04)",
    borderRadius: 14,
    padding: 10,
  },
  quickInput: {
    backgroundColor: "#F1F5F9",
    padding: 12,
    borderRadius: 14,
    color: "#0F172A",
    borderWidth: 1,
    borderColor: "rgba(15,23,42,0.08)",
  },
  quickButton: (enabled: boolean) => ({
    marginTop: 10,
    backgroundColor: "#0F172A",
    padding: 14,
    borderRadius: 14,
    alignItems: "center" as const,
    opacity: enabled ? 1 : 0.5,
  }),
};
