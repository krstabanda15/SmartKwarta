import { Session } from "@supabase/supabase-js";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StatusBar } from "expo-status-bar";
import { ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  Animated
} from "react-native";
import { isSupabaseConfigured, supabase } from "./src/supabase";
import { getDeviceUserId, loadWeeklyBudget, saveWeeklyBudget } from "./src/storage";
import { BudgetItem, ItemKind, WeeklyBudget } from "./src/types";

type Tab = "home" | "add" | "bills" | "insights" | "settings";
type AuthMode = "login" | "register";
type DeletedItem = { kind: ItemKind; item: BudgetItem };
type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

const money = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  maximumFractionDigits: 0
});

const billCategories = ["Rent", "Electric", "Water", "Internet", "Loan", "Other"];
const expenseCategories = ["Food", "Fare", "Groceries", "Health", "School", "Other"];
const incomeCategories = ["Salary", "Allowance", "Side job", "Gift", "Other"];
const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const tabs: { key: Tab; label: string }[] = [
  { key: "home", label: "Home" },
  { key: "add", label: "Add" },
  { key: "bills", label: "Bills" },
  { key: "insights", label: "Insights" },
  { key: "settings", label: "Settings" }
];
const tabIcons: Record<Tab, IconName> = {
  home: "view-dashboard-outline",
  add: "plus-circle-outline",
  bills: "script-text-outline",
  insights: "chart-line",
  settings: "cog-outline"
};

function startOfWeek(date = new Date()) {
  const copy = new Date(date);
  const day = copy.getDay();
  const diff = copy.getDate() - day + (day === 0 ? -6 : 1);
  copy.setDate(diff);
  copy.setHours(0, 0, 0, 0);
  return copy.toISOString().slice(0, 10);
}

function addWeeks(weekStart: string, amount: number) {
  const next = new Date(`${weekStart}T00:00:00`);
  next.setDate(next.getDate() + amount * 7);
  return startOfWeek(next);
}

function formatWeekRange(weekStart: string) {
  const start = new Date(`${weekStart}T00:00:00`);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const sameMonth = start.getMonth() === end.getMonth();
  const startLabel = start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const endLabel = end.toLocaleDateString("en-US", sameMonth ? { day: "numeric" } : { month: "short", day: "numeric" });
  return `${startLabel} - ${endLabel}`;
}

function toAmount(value: string) {
  const parsed = Number(value.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function blankBudget(deviceUserId: string, weekStart: string, userId?: string | null): WeeklyBudget {
  return {
    user_id: userId ?? null,
    device_user_id: deviceUserId,
    week_start: weekStart,
    income: 0,
    income_entries: [],
    savings_goal: 0,
    category_limits: {},
    bills: [],
    expenses: [],
    notes: "",
    onboarded: false
  };
}

function categoryOptions(kind: ItemKind) {
  if (kind === "bill") {
    return billCategories;
  }
  if (kind === "income") {
    return incomeCategories;
  }
  return expenseCategories;
}

export default function App() {
  const [budget, setBudget] = useState<WeeklyBudget | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [weekStart, setWeekStart] = useState(startOfWeek());
  const [activeTab, setActiveTab] = useState<Tab>("home");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncMessage, setSyncMessage] = useState(isSupabaseConfigured ? "Sign in to sync" : "Local mode");
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [modalKind, setModalKind] = useState<ItemKind>("expense");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BudgetItem | null>(null);
  const [entryTitle, setEntryTitle] = useState("");
  const [entryAmount, setEntryAmount] = useState("");
  const [entryCategory, setEntryCategory] = useState(expenseCategories[0]);
  const [entryDay, setEntryDay] = useState(days[Math.max(0, new Date().getDay() - 1)]);
  const [entryRecurring, setEntryRecurring] = useState(false);
  const [deleted, setDeleted] = useState<DeletedItem | null>(null);
  const [search, setSearch] = useState("");
  const [filterCategory, setFilterCategory] = useState("All");

  const userId = session?.user.id ?? null;
  const deviceUserIdRef = useRef("");
  const userIdRef = useRef<string | null>(null);
  const weekStartRef = useRef(weekStart);
  const screenAnim = useRef(new Animated.Value(1)).current;

  const openWeek = useCallback(async (targetWeek: string, ownerDeviceId = deviceUserIdRef.current, ownerUserId = userIdRef.current) => {
    if (!ownerDeviceId) {
      return;
    }

    setLoading(true);
    setWeekStart(targetWeek);
    weekStartRef.current = targetWeek;

    const loaded = await loadWeeklyBudget(targetWeek, ownerDeviceId, ownerUserId);
    if (loaded) {
      setBudget({
        ...loaded,
        income_entries: loaded.income_entries ?? [],
        category_limits: loaded.category_limits ?? {},
        onboarded: loaded.onboarded ?? false
      });
      setSyncMessage(ownerUserId ? "Synced account budget" : "Saved on this phone");
      setLoading(false);
      return;
    }

    const previous = await loadWeeklyBudget(addWeeks(targetWeek, -1), ownerDeviceId, ownerUserId);
    const recurringBills =
      previous?.bills
        .filter((item) => item.recurring)
        .map((item) => ({
          ...item,
          id: `${Date.now()}-${item.id}`,
          paid: false
        })) ?? [];

    setBudget({
      ...blankBudget(ownerDeviceId, targetWeek, ownerUserId),
      category_limits: previous?.category_limits ?? {},
      savings_goal: previous?.savings_goal ?? 0,
      onboarded: previous?.onboarded ?? false,
      bills: recurringBills
    });
    setLoading(false);
  }, []);

  useEffect(() => {
    let mounted = true;

    async function bootstrap() {
      const id = await getDeviceUserId();
      const currentSession = supabase ? (await supabase.auth.getSession()).data.session : null;

      if (!mounted) {
        return;
      }

      deviceUserIdRef.current = id;
      userIdRef.current = currentSession?.user.id ?? null;
      setSession(currentSession);
      await openWeek(startOfWeek(), id, currentSession?.user.id ?? null);
    }

    bootstrap().catch(() => {
      Alert.alert("Startup issue", "The app could not load your weekly budget.");
      setLoading(false);
    });

    const authListener = supabase?.auth.onAuthStateChange((_event, nextSession) => {
      userIdRef.current = nextSession?.user.id ?? null;
      setSession(nextSession);
      if (nextSession) {
        setActiveTab("home");
        setDrawerOpen(false);
      }
      if (deviceUserIdRef.current) {
        openWeek(weekStartRef.current, deviceUserIdRef.current, nextSession?.user.id ?? null).catch(() =>
          setSyncMessage("Could not refresh account")
        );
      }
    });

    return () => {
      mounted = false;
      authListener?.data.subscription.unsubscribe();
    };
  }, [openWeek]);

  useEffect(() => {
    screenAnim.setValue(0);
    Animated.timing(screenAnim, {
      toValue: 1,
      duration: 220,
      useNativeDriver: true
    }).start();
  }, [activeTab, screenAnim]);

  const totals = useMemo(() => {
    const entryIncome = budget?.income_entries.reduce((sum, item) => sum + item.amount, 0) ?? 0;
    const legacyIncome = budget?.income ?? 0;
    const income = entryIncome || legacyIncome;
    const bills = budget?.bills.reduce((sum, item) => sum + item.amount, 0) ?? 0;
    const expenses = budget?.expenses.reduce((sum, item) => sum + item.amount, 0) ?? 0;
    const savings = budget?.savings_goal ?? 0;
    const remaining = income - bills - expenses - savings;
    const todayIndex = Math.max(0, new Date().getDay() - 1);
    const daysLeft = weekStart === startOfWeek() ? Math.max(1, 7 - todayIndex) : 7;

    return {
      income,
      bills,
      expenses,
      savings,
      remaining,
      dailyAllowance: remaining > 0 ? remaining / daysLeft : 0,
      usedPercent: income > 0 ? Math.min(100, ((bills + expenses + savings) / income) * 100) : 0
    };
  }, [budget, weekStart]);

  const categoryUsage = useMemo(
    () =>
      expenseCategories.map((name) => {
        const spent = budget?.expenses.filter((item) => item.category === name).reduce((sum, item) => sum + item.amount, 0) ?? 0;
        const limit = budget?.category_limits[name] ?? 0;
        const percent = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0;
        return { name, spent, limit, percent, over: limit > 0 && spent > limit };
      }),
    [budget]
  );

  const dailyTotals = useMemo(
    () =>
      days.map((day) => ({
        day,
        total: budget?.expenses.filter((item) => item.spentDay === day).reduce((sum, item) => sum + item.amount, 0) ?? 0
      })),
    [budget]
  );

  const insights = useMemo(() => {
    if (!budget) {
      return [];
    }

    const messages: string[] = [];
    const unpaidBills = budget.bills.filter((item) => !item.paid).length;
    const overLimit = categoryUsage.find((item) => item.over);
    const topCategory = [...categoryUsage].sort((a, b) => b.spent - a.spent)[0];

    if (totals.income <= 0) {
      messages.push("Add income first so the app can calculate what is safe to spend.");
    } else if (totals.remaining < 0) {
      messages.push(`You are over budget by ${money.format(Math.abs(totals.remaining))}. Reduce expenses or adjust savings.`);
    } else if (totals.dailyAllowance < 150) {
      messages.push(`Your daily limit is low: ${money.format(totals.dailyAllowance)} for each remaining day.`);
    } else {
      messages.push(`You are on track. Try to stay near ${money.format(totals.dailyAllowance)} per day.`);
    }

    if (unpaidBills > 0) {
      messages.push(`${unpaidBills} bill${unpaidBills === 1 ? " is" : "s are"} still marked due.`);
    }
    if (overLimit) {
      messages.push(`${overLimit.name} is over its limit by ${money.format(overLimit.spent - overLimit.limit)}.`);
    }
    if (topCategory?.spent > 0) {
      messages.push(`Your top spending category is ${topCategory.name} at ${money.format(topCategory.spent)}.`);
    }

    return messages;
  }, [budget, categoryUsage, totals]);

  const sortedBills = useMemo(() => {
    const dayOrder = new Map(days.map((day, index) => [day, index]));
    return [...(budget?.bills ?? [])].sort((a, b) => (dayOrder.get(a.dueDay ?? "") ?? 9) - (dayOrder.get(b.dueDay ?? "") ?? 9));
  }, [budget]);

  const filteredExpenses = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (budget?.expenses ?? []).filter((item) => {
      const matchesSearch = !query || item.title.toLowerCase().includes(query) || item.category.toLowerCase().includes(query);
      const matchesCategory = filterCategory === "All" || item.category === filterCategory;
      return matchesSearch && matchesCategory;
    });
  }, [budget, filterCategory, search]);

  async function persist(nextBudget: WeeklyBudget) {
    setBudget(nextBudget);
    setSaving(true);
    try {
      const result = await saveWeeklyBudget(nextBudget);
      setSyncMessage(result.message);
    } catch (err) {
      console.error("Persist failed", err);
      setSyncMessage("Save failed");
      Alert.alert("Save failed", "Could not save budget. Changes will remain local.");
    } finally {
      setSaving(false);
    }
  }

  function updateBudget(values: Partial<WeeklyBudget>) {
    if (!budget) {
      return;
    }
    persist({ ...budget, ...values, user_id: userId }).catch(() => setSyncMessage("Saved locally. Sync failed."));
  }

  function openEntryModal(kind: ItemKind, item?: BudgetItem) {
    setModalKind(kind);
    setEditing(item ?? null);
    setEntryTitle(item?.title ?? "");
    setEntryAmount(item ? String(item.amount) : "");
    setEntryCategory(item?.category ?? categoryOptions(kind)[0]);
    setEntryDay(item?.dueDay ?? item?.spentDay ?? days[Math.max(0, new Date().getDay() - 1)]);
    setEntryRecurring(Boolean(item?.recurring));
    setModalOpen(true);
  }

  function saveEntry() {
    if (!budget) {
      return;
    }

    const cleanTitle = entryTitle.trim();
    const cleanAmount = toAmount(entryAmount);

    if (!cleanTitle || cleanAmount <= 0) {
      Alert.alert("Missing details", "Add a name and amount first.");
      return;
    }

    const item: BudgetItem = {
      id: editing?.id ?? `${Date.now()}`,
      title: cleanTitle,
      amount: cleanAmount,
      category: entryCategory,
      dueDay: modalKind === "bill" ? entryDay : undefined,
      spentDay: modalKind === "expense" ? entryDay : undefined,
      paid: modalKind === "bill" ? editing?.paid ?? false : undefined,
      recurring: modalKind === "bill" ? entryRecurring : undefined
    };

    const key = modalKind === "bill" ? "bills" : modalKind === "income" ? "income_entries" : "expenses";
    const list = budget[key];
    const nextList = editing ? list.map((entry) => (entry.id === editing.id ? item : entry)) : [item, ...list];
    const nextBudget = {
      ...budget,
      user_id: userId,
      [key]: nextList,
      income: modalKind === "income" ? nextList.reduce((sum, entry) => sum + entry.amount, 0) : budget.income
    };

    setModalOpen(false);
    setEditing(null);
    persist(nextBudget).catch(() => setSyncMessage("Saved locally. Sync failed."));
  }

  function removeItem(kind: ItemKind, id: string) {
    if (!budget) {
      return;
    }

    const key = kind === "bill" ? "bills" : kind === "income" ? "income_entries" : "expenses";
    const item = budget[key].find((entry) => entry.id === id);
    if (!item) {
      return;
    }

    const nextList = budget[key].filter((entry) => entry.id !== id);
    setDeleted({ kind, item });
    persist({
      ...budget,
      user_id: userId,
      [key]: nextList,
      income: kind === "income" ? nextList.reduce((sum, entry) => sum + entry.amount, 0) : budget.income
    }).catch(() => setSyncMessage("Saved locally. Sync failed."));
  }

  function undoDelete() {
    if (!budget || !deleted) {
      return;
    }
    const key = deleted.kind === "bill" ? "bills" : deleted.kind === "income" ? "income_entries" : "expenses";
    const nextList = [deleted.item, ...budget[key]];
    setDeleted(null);
    persist({
      ...budget,
      user_id: userId,
      [key]: nextList,
      income: deleted.kind === "income" ? nextList.reduce((sum, entry) => sum + entry.amount, 0) : budget.income
    }).catch(() => setSyncMessage("Saved locally. Sync failed."));
  }

  function togglePaid(id: string) {
    if (!budget) {
      return;
    }
    persist({
      ...budget,
      user_id: userId,
      bills: budget.bills.map((item) => (item.id === id ? { ...item, paid: !item.paid } : item))
    }).catch(() => setSyncMessage("Saved locally. Sync failed."));
  }

  function updateCategoryLimit(name: string, value: string) {
    if (!budget) {
      return;
    }
    updateBudget({
      category_limits: {
        ...budget.category_limits,
        [name]: toAmount(value)
      }
    });
  }

  async function authenticateWithEmail() {
    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();

    setAuthError("");

    if (!supabase) {
      setAuthError("Supabase is not configured for this build.");
      return;
    }
    if (!cleanEmail) {
      setAuthError("Email address is required.");
      return;
    }
    if (!isValidEmail(cleanEmail)) {
      setAuthError("Enter a valid email address.");
      return;
    }
    if (!cleanPassword) {
      setAuthError("Password is required.");
      return;
    }
    if (cleanPassword.length < 6) {
      setAuthError("Password must be at least 6 characters.");
      return;
    }
    if (authMode === "register" && !confirmPassword.trim()) {
      setAuthError("Confirm password is required.");
      return;
    }
    if (authMode === "register" && cleanPassword !== confirmPassword.trim()) {
      setAuthError("Passwords do not match.");
      return;
    }

    setAuthBusy(true);
    try {
      const { data, error } =
        authMode === "register"
          ? await supabase.auth.signUp({ email: cleanEmail, password: cleanPassword })
          : await supabase.auth.signInWithPassword({ email: cleanEmail, password: cleanPassword });

      if (error) {
        setAuthError(error.message);
        return;
      }

      setPassword("");
      setConfirmPassword("");

      if (authMode === "register" && !data.session) {
        Alert.alert("Check your email", "Confirm your email address, then log in to sync SmartKwarta.");
        setAuthMode("login");
        return;
      }

      setActiveTab("home");
      setSyncMessage("Synced account budget");
    } catch (err) {
      console.error("Authentication failed", err);
      setAuthError("Could not reach Supabase. Check your connection and try again.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    try {
      const { error } = (await supabase?.auth.signOut()) ?? { error: null };
      if (error) {
        Alert.alert("Sign out failed", error.message);
        return;
      }
      setSession(null);
      setActiveTab("home");
      setAuthMode("login");
      setAuthError("");
      setSyncMessage("Signed out. Saved on this phone.");
    } catch (err) {
      console.error("Sign out failed", err);
      Alert.alert("Sign out failed", "Could not sign out. Try again.");
    }
  }

  if (loading || !budget) {
    return (
      <SafeAreaView style={styles.loading}>
        <ActivityIndicator size="large" color="#0F766E" />
        <Text style={styles.loadingText}>Preparing SmartKwarta</Text>
      </SafeAreaView>
    );
  }

  if (isSupabaseConfigured && !session) {
    return (
      <AuthScreen
        authMode={authMode}
        email={email}
        password={password}
        confirmPassword={confirmPassword}
        authError={authError}
        authBusy={authBusy}
        onAuthMode={setAuthMode}
        onEmail={(value) => {
          setAuthError("");
          setEmail(value);
        }}
        onPassword={(value) => {
          setAuthError("");
          setPassword(value);
        }}
        onConfirmPassword={(value) => {
          setAuthError("");
          setConfirmPassword(value);
        }}
        onAuthenticate={authenticateWithEmail}
      />
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.keyboard}>
        <View style={styles.appShell}>
          <DrawerNav open={drawerOpen} setOpen={setDrawerOpen} activeTab={activeTab} setActiveTab={setActiveTab} tabs={tabs} />
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Header
              weekStart={budget.week_start}
              saving={saving}
              syncMessage={syncMessage}
              onPrevious={() => openWeek(addWeeks(weekStart, -1))}
              onThisWeek={() => openWeek(startOfWeek())}
              onNext={() => openWeek(addWeeks(weekStart, 1))}
              onOpenDrawer={() => setDrawerOpen(true)}
            />

            {!budget.onboarded ? (
              <Onboarding
                onAddIncome={() => openEntryModal("income")}
                onAddBill={() => openEntryModal("bill")}
                onFinish={() => updateBudget({ onboarded: true })}
              />
            ) : null}

            <Animated.View
              style={[
                styles.screenMotion,
                {
                  opacity: screenAnim,
                  transform: [
                    {
                      translateY: screenAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [12, 0]
                      })
                    }
                  ]
                }
              ]}
            >
              {activeTab === "home" ? (
                <HomeScreen
                  totals={totals}
                  insights={insights}
                  bills={sortedBills}
                  topCategory={[...categoryUsage].sort((a, b) => b.spent - a.spent)[0]}
                  categoryUsage={categoryUsage}
                  onQuickAdd={openEntryModal}
                  onTogglePaid={togglePaid}
                />
              ) : null}

              {activeTab === "add" ? (
                <AddScreen
                  incomeEntries={budget.income_entries}
                  expenses={filteredExpenses}
                  search={search}
                  filterCategory={filterCategory}
                  onSearch={setSearch}
                  onFilter={setFilterCategory}
                  onAdd={openEntryModal}
                  onEdit={openEntryModal}
                  onRemove={removeItem}
                />
              ) : null}

              {activeTab === "bills" ? (
                <BillsScreen bills={sortedBills} onAdd={() => openEntryModal("bill")} onEdit={openEntryModal} onRemove={removeItem} onTogglePaid={togglePaid} />
              ) : null}

              {activeTab === "insights" ? (
                <InsightsScreen
                  categoryUsage={categoryUsage}
                  dailyTotals={dailyTotals}
                  totals={totals}
                  onLimitChange={updateCategoryLimit}
                />
              ) : null}

              {activeTab === "settings" ? (
                <SettingsScreen
                  budget={budget}
                  session={session}
                  onSignOut={signOut}
                  onUpdate={updateBudget}
                />
              ) : null}
            </Animated.View>
          </ScrollView>

          <BottomTabs activeTab={activeTab} setActiveTab={setActiveTab} tabs={tabs} />

          {deleted ? (
            <View style={styles.undoBar}>
              <Text style={styles.undoText}>Removed {deleted.item.title}</Text>
              <Pressable onPress={undoDelete}>
                <Text style={styles.undoAction}>Undo</Text>
              </Pressable>
            </View>
          ) : null}

          <Pressable style={styles.fab} onPress={() => openEntryModal("expense")} accessibilityRole="button" accessibilityLabel="Add expense">
            <MaterialCommunityIcons name="plus" size={30} color="#FFFFFF" />
          </Pressable>
        </View>
      </KeyboardAvoidingView>

      <EntryModal
        visible={modalOpen}
        kind={modalKind}
        editing={editing}
        title={entryTitle}
        amount={entryAmount}
        category={entryCategory}
        day={entryDay}
        recurring={entryRecurring}
        onTitle={setEntryTitle}
        onAmount={setEntryAmount}
        onCategory={setEntryCategory}
        onDay={setEntryDay}
        onRecurring={setEntryRecurring}
        onKind={(kind) => {
          setModalKind(kind);
          setEntryCategory(categoryOptions(kind)[0]);
        }}
        onClose={() => setModalOpen(false)}
        onSave={saveEntry}
      />
    </SafeAreaView>
  );
// DrawerNav component for drawer navigation
function DrawerNav({
  open,
  setOpen,
  activeTab,
  setActiveTab,
  tabs
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  activeTab: Tab;
  setActiveTab: (tab: Tab) => void;
  tabs: { key: Tab; label: string }[];
}) {
  const slideAnim = useRef(new Animated.Value(open ? 0 : -260)).current;

  useEffect(() => {
    Animated.timing(slideAnim, {
      toValue: open ? 0 : -260,
      duration: 220,
      useNativeDriver: false,
    }).start();
  }, [open, slideAnim]);

  return (
    <>
      <Animated.View style={[styles.drawer, { left: slideAnim }]}> 
        <View style={styles.drawerHeader}>
          <View>
            <Text style={styles.drawerEyebrow}>Created by KRST</Text>
            <Text style={styles.drawerTitle}>SmartKwarta</Text>
          </View>
          <Pressable style={styles.iconButtonGhost} onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close menu">
            <MaterialCommunityIcons name="close" size={22} color="#0F172A" />
          </Pressable>
        </View>
        {tabs.map((tab) => (
            <Pressable
              key={tab.key}
              style={[styles.drawerTab, activeTab === tab.key && styles.drawerTabActive]}
              onPress={() => {
                setActiveTab(tab.key);
                setOpen(false);
              }}
              android_ripple={{ color: '#E6FFFA' }}
              accessibilityLabel={`Open ${tab.label}`}
            >
              <MaterialCommunityIcons name={tabIcons[tab.key]} size={21} color={activeTab === tab.key ? "#0F766E" : "#64748B"} />
              <Text style={[styles.drawerTabText, activeTab === tab.key && styles.drawerTabTextActive]}>{tab.label}</Text>
            </Pressable>
        ))}
      </Animated.View>
      {open ? <Pressable style={styles.drawerOverlay} onPress={() => setOpen(false)} /> : null}
    </>
  );
}
}

function BottomTabs({
  activeTab,
  setActiveTab,
  tabs
}: {
  activeTab: Tab;
  setActiveTab: (tab: Tab) => void;
  tabs: { key: Tab; label: string }[];
}) {
  return (
    <View style={styles.bottomTabs}>
      {tabs.map((tab) => {
        const active = activeTab === tab.key;
        return (
          <Pressable
            key={tab.key}
            style={[styles.tabButton, active && styles.tabButtonActive]}
            onPress={() => setActiveTab(tab.key)}
            accessibilityRole="button"
            accessibilityLabel={`Open ${tab.label}`}
          >
            <MaterialCommunityIcons name={tabIcons[tab.key]} size={22} color={active ? "#FFFFFF" : "#64748B"} />
            <Text style={[styles.tabText, active && styles.tabTextActive]}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function AuthScreen({
  authMode,
  email,
  password,
  confirmPassword,
  authError,
  authBusy,
  onAuthMode,
  onEmail,
  onPassword,
  onConfirmPassword,
  onAuthenticate
}: {
  authMode: AuthMode;
  email: string;
  password: string;
  confirmPassword: string;
  authError: string;
  authBusy: boolean;
  onAuthMode: (mode: AuthMode) => void;
  onEmail: (value: string) => void;
  onPassword: (value: string) => void;
  onConfirmPassword: (value: string) => void;
  onAuthenticate: () => void;
}) {
  const isRegister = authMode === "register";
  const showEmailError = Boolean(authError) && (!email.trim() || !isValidEmail(email));
  const showPasswordError = Boolean(authError) && !password.trim();
  const showConfirmError = Boolean(authError) && isRegister && (!confirmPassword.trim() || password.trim() !== confirmPassword.trim());
  const authAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    authAnim.setValue(0);
    Animated.timing(authAnim, {
      toValue: 1,
      duration: 260,
      useNativeDriver: true
    }).start();
  }, [authAnim, authMode]);

  return (
    <SafeAreaView style={styles.authSafeArea}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.keyboard}>
        <ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled">
          <View style={styles.authBrandBlock}>
            <View style={styles.authBrandMark}>
              <Text style={styles.authBrandMarkText}>SK</Text>
            </View>
            <Text style={styles.authBrandTitle}>SmartKwarta</Text>
            <Text style={styles.authBrandSubtitle}>Created by KRST</Text>
          </View>

          <Animated.View
            style={[
              styles.authCard,
              {
                opacity: authAnim,
                transform: [
                  {
                    translateY: authAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [14, 0]
                    })
                  }
                ]
              }
            ]}
          >
            <View style={styles.authCardHeader}>
              <View style={styles.authHeroIcon}>
                <MaterialCommunityIcons name={isRegister ? "account-plus-outline" : "login-variant"} size={24} color="#0F766E" />
              </View>
              <View style={styles.authHeroCopy}>
                <Text style={styles.authScreenTitle}>{isRegister ? "Register" : "Log in"}</Text>
                <Text style={styles.authHeroText}>
                  {isRegister ? "Create an email account to sync your weekly budget." : "Use your email account to open your dashboard."}
                </Text>
              </View>
            </View>

            <TextInput value={email} onChangeText={onEmail} placeholder="Email address *" placeholderTextColor="#94A3B8" keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" style={[styles.input, showEmailError && styles.inputError]} />
            <TextInput value={password} onChangeText={onPassword} placeholder="Password *" placeholderTextColor="#94A3B8" secureTextEntry autoCapitalize="none" autoComplete={isRegister ? "new-password" : "password"} textContentType={isRegister ? "newPassword" : "password"} style={[styles.input, showPasswordError && styles.inputError]} />
            {isRegister ? (
              <TextInput value={confirmPassword} onChangeText={onConfirmPassword} placeholder="Confirm password *" placeholderTextColor="#94A3B8" secureTextEntry autoCapitalize="none" autoComplete="new-password" textContentType="newPassword" style={[styles.input, showConfirmError && styles.inputError]} />
            ) : null}
            {authError ? (
              <View style={styles.formErrorBox}>
                <MaterialCommunityIcons name="alert-circle-outline" size={18} color="#BE123C" />
                <Text style={styles.formErrorText}>{authError}</Text>
              </View>
            ) : null}

            <ButtonText label={authBusy ? "Please wait..." : isRegister ? "Create account" : "Log in"} onPress={onAuthenticate} />
          </Animated.View>

          <View style={styles.authSwitchCard}>
            <Text style={styles.authSwitchText}>{isRegister ? "Already have an account?" : "New to SmartKwarta?"}</Text>
            <ButtonText
              label={isRegister ? "Go to login" : "Create account"}
              onPress={() => onAuthMode(isRegister ? "login" : "register")}
              secondary
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Header({
  weekStart,
  saving,
  syncMessage,
  onPrevious,
  onThisWeek,
  onNext,
  onOpenDrawer
}: {
  weekStart: string;
  saving: boolean;
  syncMessage: string;
  onPrevious: () => void;
  onThisWeek: () => void;
  onNext: () => void;
  onOpenDrawer: () => void;
}) {
  return (
    <>
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <Pressable style={styles.headerMenuButton} onPress={onOpenDrawer} android_ripple={{ color: '#E6FFFA' }} accessibilityLabel="Open menu">
            <MaterialCommunityIcons name="menu" size={22} color="#FFFFFF" />
          </Pressable>
          <View style={styles.syncPill}>
            <MaterialCommunityIcons name={saving ? "cloud-sync-outline" : "cloud-check-outline"} size={15} color="#075985" />
            <Text style={styles.syncText}>{saving ? "Saving..." : syncMessage}</Text>
          </View>
        </View>
        <View style={styles.brandHero}>
          <View style={styles.brandHeroTop}>
            <View style={styles.brandMark}>
              <Text style={styles.brandMarkText}>SK</Text>
            </View>
            <View style={styles.brandCopy}>
              <Text style={styles.title}>SmartKwarta</Text>
              <Text style={styles.creatorText}>Created by KRST</Text>
            </View>
          </View>
          <View style={styles.weekBadge}>
            <MaterialCommunityIcons name="calendar-month-outline" size={15} color="#475569" />
            <Text style={styles.kicker}>Week of {formatWeekRange(weekStart)}</Text>
          </View>
        </View>
      </View>
      <View style={styles.weekNav}>
        <ButtonText label="Prev" onPress={onPrevious} secondary />
        <ButtonText label="This week" onPress={onThisWeek} secondary />
        <ButtonText label="Next" onPress={onNext} secondary />
      </View>
    </>
  );
}

function Onboarding({ onAddIncome, onAddBill, onFinish }: { onAddIncome: () => void; onAddBill: () => void; onFinish: () => void }) {
  const [expanded, setExpanded] = useState(true);
  return (
    <View style={[styles.sectionAccent, styles.onboardCard]} accessible accessibilityLabel="Onboarding setup">
      <View style={styles.onboardHeader}>
        <Text style={styles.sectionTitle}>Quick setup</Text>
        <Pressable android_ripple={{ color: '#D1FAE5' }} onPress={() => setExpanded(!expanded)} accessibilityLabel={expanded ? 'Collapse onboarding' : 'Expand onboarding'}>
          <Text style={styles.linkText}>{expanded ? 'Hide' : 'Show'}</Text>
        </Pressable>
      </View>
      {expanded ? (
        <>
          <Text style={styles.emptyText}>Start with income, add your fixed bills, then set category limits when ready.</Text>
          <View style={styles.onboardSteps}>
            <SetupStep index="1" text="Add income so SmartKwarta can calculate allowances." />
            <SetupStep index="2" text="Add fixed bills and mark recurring items." />
            <SetupStep index="3" text="Set category limits to track overspending." />
          </View>
          <View style={styles.actionRow}>
            <ButtonText label="Add income" onPress={onAddIncome} accessibilityLabel="Add income button" />
            <ButtonText label="Add bill" onPress={onAddBill} secondary accessibilityLabel="Add bill button" />
            <ButtonText label="Done" onPress={onFinish} secondary accessibilityLabel="Finish onboarding" />
          </View>
        </>
      ) : null}
    </View>
  );
}

function SetupStep({ index, text }: { index: string; text: string }) {
  return (
    <View style={styles.setupStep}>
      <View style={styles.setupStepIndex}>
        <Text style={styles.setupStepIndexText}>{index}</Text>
      </View>
      <Text style={styles.setupStepText}>{text}</Text>
    </View>
  );
}

function HomeScreen({
  totals,
  insights,
  bills,
  topCategory,
  categoryUsage,
  onQuickAdd,
  onTogglePaid
}: {
  totals: { income: number; bills: number; expenses: number; savings: number; remaining: number; dailyAllowance: number; usedPercent: number };
  insights: string[];
  bills: BudgetItem[];
  topCategory?: { name: string; spent: number };
  categoryUsage: { name: string; spent: number; limit: number; percent: number; over: boolean }[];
  onQuickAdd: (kind: ItemKind) => void;
  onTogglePaid: (id: string) => void;
}) {
  const dueBills = bills.filter((bill) => !bill.paid).slice(0, 3);
  const status =
    totals.income <= 0
      ? { label: "Setup needed", tone: "neutral", detail: "Add income to unlock weekly guidance." }
      : totals.remaining < 0
        ? { label: "Over budget", tone: "danger", detail: "Pause flexible spending until this is back above zero." }
        : totals.dailyAllowance < 150
          ? { label: "Tight week", tone: "warning", detail: "Keep purchases intentional and protect bill money." }
          : { label: "On track", tone: "good", detail: "You have breathing room for planned spending." };
  return (
    <>
      <View style={styles.balancePanel}>
        <View style={styles.panelTopRow}>
          <Text style={styles.panelLabel}>Money remaining</Text>
          <View style={[styles.statusChip, status.tone === "danger" && styles.statusChipDanger, status.tone === "warning" && styles.statusChipWarning]}>
            <Text style={[styles.statusChipText, status.tone === "danger" && styles.statusChipTextDanger, status.tone === "warning" && styles.statusChipTextWarning]}>{status.label}</Text>
          </View>
        </View>
        <Text style={[styles.remaining, totals.remaining < 0 && styles.dangerText]}>{money.format(totals.remaining)}</Text>
        <Text style={styles.panelSubtext}>{status.detail}</Text>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${totals.usedPercent}%` }]} />
        </View>
        <View style={styles.budgetPulse}>
          <View style={styles.pulseIcon}>
            <MaterialCommunityIcons name="calendar-today" size={20} color="#0F766E" />
          </View>
          <View style={styles.pulseTextBlock}>
            <Text style={styles.pulseLabel}>Today's spending lane</Text>
            <Text style={styles.pulseValue}>{money.format(totals.dailyAllowance)} available per day</Text>
          </View>
        </View>
        <View style={styles.metricsRow}>
          <Metric label="Income" value={money.format(totals.income)} />
          <Metric label="Daily limit" value={money.format(totals.dailyAllowance)} />
          <Metric label="Top spend" value={topCategory?.spent ? topCategory.name : "None"} />
        </View>
      </View>

      <BudgetMap totals={totals} categoryUsage={categoryUsage} />

      {/* Recommendations Card */}
      <View style={styles.recommendCard}>
        <View style={styles.recommendHeader}>
          <View style={styles.recommendIconBadge}>
            <MaterialCommunityIcons name="lightbulb-on-outline" size={19} color="#B45309" />
          </View>
          <Text style={styles.recommendTitle}>Recommendations</Text>
        </View>
        {insights.length === 0 ? (
          <Text style={styles.emptyText}>No recommendations right now.</Text>
        ) : (
          insights.slice(0, 3).map((message) => (
            <Text key={message} style={styles.recommendText}>{message}</Text>
          ))
        )}
      </View>

      <View style={styles.quickGrid}>
        <ButtonText label="Expense" onPress={() => onQuickAdd("expense")} />
        <ButtonText label="Bill" onPress={() => onQuickAdd("bill")} secondary />
        <ButtonText label="Income" onPress={() => onQuickAdd("income")} secondary />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Bills due</Text>
        {dueBills.length === 0 ? <Text style={styles.emptyText}>No unpaid bills for this week.</Text> : null}
        {dueBills.map((bill) => (
          <ItemRow key={bill.id} item={bill} kind="bill" onTogglePaid={onTogglePaid} />
        ))}
      </View>
    </>
  );
}

function BudgetMap({
  totals,
  categoryUsage
}: {
  totals: { income: number; bills: number; expenses: number; savings: number; remaining: number };
  categoryUsage: { name: string; spent: number; limit: number; percent: number; over: boolean }[];
}) {
  const allocationBase = Math.max(1, totals.income, totals.bills + totals.expenses + totals.savings + Math.max(0, totals.remaining));
  const segments = [
    { key: "bills", label: "Bills", value: totals.bills, color: "#38BDF8" },
    { key: "expenses", label: "Expenses", value: totals.expenses, color: "#FB7185" },
    { key: "savings", label: "Savings", value: totals.savings, color: "#A78BFA" },
    { key: "remaining", label: "Free", value: Math.max(0, totals.remaining), color: "#34D399" }
  ].filter((segment) => segment.value > 0);
  const topCategories = [...categoryUsage].filter((item) => item.spent > 0).sort((a, b) => b.spent - a.spent).slice(0, 3);

  return (
    <View style={styles.visualCard}>
      <View style={styles.visualHeader}>
        <View>
          <Text style={styles.sectionTitle}>Kwarta Map</Text>
          <Text style={styles.visualSubtitle}>Where this week's money is going</Text>
        </View>
        <View style={styles.visualBadge}>
          <MaterialCommunityIcons name="chart-donut" size={18} color="#0F766E" />
          <Text style={styles.visualBadgeText}>{Math.round(totals.income > 0 ? (Math.max(0, totals.remaining) / totals.income) * 100 : 0)}% free</Text>
        </View>
      </View>

      <View style={styles.allocationTrack}>
        {segments.length === 0 ? (
          <View style={styles.allocationEmpty} />
        ) : (
          segments.map((segment) => (
            <View
              key={segment.key}
              style={[
                styles.allocationSegment,
                {
                  backgroundColor: segment.color,
                  flex: Math.max(0.08, segment.value / allocationBase)
                }
              ]}
            />
          ))
        )}
      </View>

      <View style={styles.allocationLegend}>
        {segments.map((segment) => (
          <View key={segment.key} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: segment.color }]} />
            <Text style={styles.legendText}>{segment.label}</Text>
            <Text style={styles.legendAmount}>{money.format(segment.value)}</Text>
          </View>
        ))}
      </View>

      <View style={styles.categoryStrip}>
        {topCategories.length === 0 ? (
          <Text style={styles.emptyText}>Add expenses to reveal your top spending lanes.</Text>
        ) : (
          topCategories.map((item, index) => (
            <View key={item.name} style={styles.categoryPill}>
              <Text style={styles.categoryRank}>0{index + 1}</Text>
              <View style={styles.categoryCopy}>
                <Text style={styles.categoryName}>{item.name}</Text>
                <Text style={[styles.categoryMeta, item.over && styles.limitOver]}>{money.format(item.spent)} spent</Text>
              </View>
            </View>
          ))
        )}
      </View>
    </View>
  );
}

function AddScreen({
  incomeEntries,
  expenses,
  search,
  filterCategory,
  onSearch,
  onFilter,
  onAdd,
  onEdit,
  onRemove
}: {
  incomeEntries: BudgetItem[];
  expenses: BudgetItem[];
  search: string;
  filterCategory: string;
  onSearch: (value: string) => void;
  onFilter: (value: string) => void;
  onAdd: (kind: ItemKind, item?: BudgetItem) => void;
  onEdit: (kind: ItemKind, item: BudgetItem) => void;
  onRemove: (kind: ItemKind, id: string) => void;
}) {
  return (
    <>
      <View style={styles.quickGrid}>
        <ButtonText label="Add expense" onPress={() => onAdd("expense")} />
        <ButtonText label="Add income" onPress={() => onAdd("income")} secondary />
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Income</Text>
        {incomeEntries.length === 0 ? <Text style={styles.emptyText}>Add salary, allowance, or side income.</Text> : null}
        {incomeEntries.map((item) => (
          <ItemRow key={item.id} item={item} kind="income" onEdit={() => onEdit("income", item)} onRemove={() => onRemove("income", item.id)} />
        ))}
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Expenses</Text>
        <TextInput value={search} onChangeText={onSearch} placeholder="Search expenses" placeholderTextColor="#94A3B8" style={styles.input} />
        <OptionRow values={["All", ...expenseCategories]} selected={filterCategory} onSelect={onFilter} compact />
        {expenses.length === 0 ? <Text style={styles.emptyText}>No matching expenses yet.</Text> : null}
        {expenses.map((item) => (
          <ItemRow key={item.id} item={item} kind="expense" onEdit={() => onEdit("expense", item)} onRemove={() => onRemove("expense", item.id)} />
        ))}
      </View>
    </>
  );
}

function BillsScreen({
  bills,
  onAdd,
  onEdit,
  onRemove,
  onTogglePaid
}: {
  bills: BudgetItem[];
  onAdd: () => void;
  onEdit: (kind: ItemKind, item: BudgetItem) => void;
  onRemove: (kind: ItemKind, id: string) => void;
  onTogglePaid: (id: string) => void;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Bills</Text>
        <Pressable onPress={onAdd}>
          <Text style={styles.linkText}>Add bill</Text>
        </Pressable>
      </View>
      {bills.length === 0 ? <Text style={styles.emptyText}>Add rent, utilities, loans, or subscriptions.</Text> : null}
      {bills.map((item) => (
        <ItemRow key={item.id} item={item} kind="bill" onEdit={() => onEdit("bill", item)} onRemove={() => onRemove("bill", item.id)} onTogglePaid={onTogglePaid} />
      ))}
    </View>
  );
}

function InsightsScreen({
  categoryUsage,
  dailyTotals,
  totals,
  onLimitChange
}: {
  categoryUsage: { name: string; spent: number; limit: number; percent: number; over: boolean }[];
  dailyTotals: { day: string; total: number }[];
  totals: { income: number; bills: number; expenses: number; savings: number; remaining: number };
  onLimitChange: (name: string, value: string) => void;
}) {
  const maxDay = Math.max(1, ...dailyTotals.map((item) => item.total));
  return (
    <>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>This week</Text>
        <View style={styles.metricsRowLight}>
          <StatBox label="Income" value={money.format(totals.income)} />
          <StatBox label="Bills" value={money.format(totals.bills)} />
          <StatBox label="Expenses" value={money.format(totals.expenses)} />
        </View>
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Daily spending</Text>
        <View style={styles.dailyChart}>
          {dailyTotals.map((item) => (
            <View key={item.day} style={styles.dailyBarColumn}>
              <View style={styles.dailyBarTrack}>
                <View style={[styles.dailyBarFill, { height: `${Math.max(6, Math.min(100, (item.total / maxDay) * 100))}%` }]} />
              </View>
              <Text style={styles.dailyBarLabel}>{item.day}</Text>
            </View>
          ))}
        </View>
        {dailyTotals.map((item) => (
          <View key={item.day} style={styles.limitRow}>
            <View style={styles.limitHeader}>
              <Text style={styles.itemTitle}>{item.day}</Text>
              <Text style={styles.itemAmount}>{money.format(item.total)}</Text>
            </View>
            <View style={styles.lightTrack}>
              <View style={[styles.lightFill, { width: `${Math.min(100, (item.total / maxDay) * 100)}%` }]} />
            </View>
          </View>
        ))}
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Category limits</Text>
        {categoryUsage.map((item) => (
          <CategoryLimitRow key={item.name} item={item} onChangeText={(value) => onLimitChange(item.name, value)} />
        ))}
      </View>
    </>
  );
}

function SettingsScreen({
  budget,
  session,
  onSignOut,
  onUpdate
}: {
  budget: WeeklyBudget;
  session: Session | null;
  onSignOut: () => void;
  onUpdate: (values: Partial<WeeklyBudget>) => void;
}) {
  return (
    <>
      {isSupabaseConfigured ? (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Account sync</Text>
          </View>
          {session ? (
            <View style={styles.accountCard}>
              <View style={styles.accountIcon}>
                <MaterialCommunityIcons name="cloud-check-outline" size={23} color="#0F766E" />
              </View>
              <View style={styles.accountCopy}>
                <Text style={styles.accountTitle}>SmartKwarta sync is active</Text>
                <Text style={styles.emptyText}>{session.user.email}</Text>
              </View>
              <Pressable style={styles.removeButton} onPress={onSignOut} accessibilityRole="button" accessibilityLabel="Sign out">
                <Text style={styles.removeButtonText}>Sign out</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Savings and notes</Text>
        <MoneyField label="Save first" value={String(budget.savings_goal || "")} onChangeText={(value) => onUpdate({ savings_goal: toAmount(value) })} />
        <TextInput
          value={budget.notes}
          onChangeText={(notes) => onUpdate({ notes })}
          placeholder="Reminder, payday note, or reason you overspent"
          placeholderTextColor="#94A3B8"
          multiline
          style={[styles.input, styles.notes]}
        />
      </View>
    </>
  );
}

function EntryModal({
  visible,
  kind,
  editing,
  title,
  amount,
  category,
  day,
  recurring,
  onTitle,
  onAmount,
  onCategory,
  onDay,
  onRecurring,
  onKind,
  onClose,
  onSave
}: {
  visible: boolean;
  kind: ItemKind;
  editing: BudgetItem | null;
  title: string;
  amount: string;
  category: string;
  day: string;
  recurring: boolean;
  onTitle: (value: string) => void;
  onAmount: (value: string) => void;
  onCategory: (value: string) => void;
  onDay: (value: string) => void;
  onRecurring: (value: boolean) => void;
  onKind: (kind: ItemKind) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  // Error state for required fields
  const [error, setError] = useState("");

  function handleSave() {
    if (!title.trim()) {
      setError("Name is required.");
      return;
    }
    if (!amount.trim() || isNaN(Number(amount.replace(/,/g, ""))) || Number(amount.replace(/,/g, "")) <= 0) {
      setError("Amount must be a positive number.");
      return;
    }
    setError("");
    onSave();
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>{editing ? "Edit" : "Add"} {kind}</Text>
            <Pressable onPress={onClose}>
              <Text style={styles.linkText}>Close</Text>
            </Pressable>
          </View>
          {!editing ? (
            <View style={styles.segment}>
              <SegmentButton active={kind === "expense"} label="Expense" onPress={() => onKind("expense")} />
              <SegmentButton active={kind === "bill"} label="Bill" onPress={() => onKind("bill")} />
              <SegmentButton active={kind === "income"} label="Income" onPress={() => onKind("income")} />
            </View>
          ) : null}
          <TextInput
            value={title}
            onChangeText={(v) => { setError(""); onTitle(v); }}
            placeholder="Name"
            placeholderTextColor="#94A3B8"
            style={[styles.input, Boolean(error) && !title.trim() && styles.inputError]}
            autoFocus
          />
          <TextInput
            value={amount}
            onChangeText={(v) => { setError(""); onAmount(v); }}
            placeholder="Amount"
            placeholderTextColor="#94A3B8"
            keyboardType="numeric"
            style={[styles.input, Boolean(error) && (!amount.trim() || isNaN(Number(amount.replace(/,/g, ""))) || Number(amount.replace(/,/g, "")) <= 0) && styles.inputError]}
          />
          <OptionRow values={categoryOptions(kind)} selected={category} onSelect={onCategory} />
          {kind !== "income" ? <OptionRow values={days} selected={day} onSelect={onDay} compact /> : null}
          {kind === "bill" ? (
            <Pressable style={styles.toggleRow} onPress={() => onRecurring(!recurring)}>
              <View style={[styles.checkbox, recurring && styles.checkboxActive]} />
              <Text style={styles.toggleText}>Repeat this bill in new weeks</Text>
            </Pressable>
          ) : null}
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <ButtonText label={editing ? "Save changes" : `Add ${kind}`} onPress={handleSave} />
          <Text style={styles.helperText}>All fields are required. Double-check before saving.</Text>
        </View>
      </View>
    </Modal>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

function StatBox({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statBox}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

function MoneyField({ label, value, onChangeText }: { label: string; value: string; onChangeText: (value: string) => void }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput value={value} onChangeText={onChangeText} keyboardType="numeric" style={styles.input} />
    </View>
  );
}

function CategoryLimitRow({
  item,
  onChangeText
}: {
  item: { name: string; spent: number; limit: number; percent: number; over: boolean };
  onChangeText: (value: string) => void;
}) {
  return (
    <View style={styles.limitRow}>
      <View style={styles.limitHeader}>
        <View>
          <Text style={styles.itemTitle}>{item.name}</Text>
          <Text style={[styles.itemMeta, item.over && styles.limitOver]}>
            {money.format(item.spent)} spent{item.limit > 0 ? ` of ${money.format(item.limit)}` : ""}
          </Text>
        </View>
        <TextInput defaultValue={item.limit ? String(item.limit) : ""} onEndEditing={(event) => onChangeText(event.nativeEvent.text)} placeholder="Limit" placeholderTextColor="#94A3B8" keyboardType="numeric" style={styles.limitInput} />
      </View>
      <View style={styles.lightTrack}>
        <View style={[styles.lightFill, item.over && styles.limitFillOver, { width: `${item.percent}%` }]} />
      </View>
    </View>
  );
}

function ItemRow({
  item,
  kind,
  onEdit,
  onRemove,
  onTogglePaid
}: {
  item: BudgetItem;
  kind: ItemKind;
  onEdit?: () => void;
  onRemove?: () => void;
  onTogglePaid?: (id: string) => void;
}) {
  return (
    <View style={styles.itemRow}>
      <Pressable style={styles.itemMain} onPress={onEdit} accessibilityRole="button" accessibilityLabel={`Edit ${item.title}`} android_ripple={{ color: '#EEF2FF' }}>
        <Text style={[styles.itemTitle, item.paid && styles.paidText]}>{item.title}</Text>
        <Text style={styles.itemMeta}>
          {item.category}
          {item.dueDay ? ` - due ${item.dueDay}` : ""}
          {item.spentDay ? ` - ${item.spentDay}` : ""}
          {item.recurring ? " - repeats" : ""}
        </Text>
      </Pressable>
      <Text style={styles.itemAmount}>{money.format(item.amount)}</Text>
      {kind === "bill" && onTogglePaid ? (
        <Pressable style={[styles.smallButton, item.paid && styles.smallButtonDone]} onPress={() => onTogglePaid(item.id)} android_ripple={{ color: '#FEF3C7' }} accessibilityLabel={item.paid ? 'Mark unpaid' : 'Mark paid'}>
          <Text style={[styles.smallButtonText, item.paid && styles.smallButtonDoneText]}>{item.paid ? "Paid" : "Due"}</Text>
        </Pressable>
      ) : null}
      {onRemove ? (
        <Pressable style={styles.removeButton} onPress={onRemove} android_ripple={{ color: '#FEE2E2' }} accessibilityLabel={`Remove ${item.title}`}>
          <Text style={styles.removeButtonText}>Remove</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function SegmentButton({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable style={[styles.segmentButton, active && styles.segmentButtonActive]} onPress={onPress}>
      <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{label}</Text>
    </Pressable>
  );
}

function OptionRow({ values, selected, onSelect, compact }: { values: string[]; selected: string; onSelect: (value: string) => void; compact?: boolean }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.optionRow}>
      {values.map((value) => (
        <Pressable key={value} onPress={() => onSelect(value)} style={[styles.option, compact && styles.optionCompact, selected === value && styles.optionActive]}>
          <Text style={[styles.optionText, selected === value && styles.optionTextActive]}>{value}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function ButtonText({ label, onPress, secondary, accessibilityLabel }: { label: string; onPress: () => void; secondary?: boolean; accessibilityLabel?: string }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.primaryButton, secondary && styles.secondaryButton, pressed && styles.buttonPressed]}
      onPress={onPress}
      android_ripple={{ color: secondary ? '#EEF2FF' : '#075985' }}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
    >
      <Text style={[styles.primaryButtonText, secondary && styles.secondaryButtonText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  drawerMenuButton: {
    position: 'absolute',
    top: 18,
    left: 18,
    zIndex: 20,
    backgroundColor: '#0F766E',
    borderRadius: 8,
    padding: 10,
    elevation: 3,
  },
  drawerMenuIcon: {
    color: '#fff',
    fontSize: 22,
    fontWeight: '900',
  },
  drawer: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 260,
    height: '100%',
    backgroundColor: '#FFFFFF',
    borderRightColor: '#E2E8F0',
    borderRightWidth: 1,
    zIndex: 30,
    paddingTop: 0,
    paddingHorizontal: 0,
    shadowColor: '#000',
    shadowOffset: { width: 2, height: 0 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 8,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 20,
    borderBottomColor: '#E2E8F0',
    borderBottomWidth: 1,
  },
  drawerEyebrow: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0,
    textTransform: 'uppercase',
  },
  drawerTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
  },
  iconButtonGhost: {
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  drawerClose: {
    fontSize: 0,
    color: '#0F172A',
    fontWeight: '900',
    marginLeft: 8,
  },
  drawerTab: {
    alignItems: 'center',
    borderRadius: 8,
    flexDirection: 'row',
    gap: 12,
    marginHorizontal: 12,
    marginTop: 8,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  drawerTabActive: {
    backgroundColor: '#ECFDF5',
  },
  drawerTabText: {
    fontSize: 16,
    color: '#0F172A',
    fontWeight: '800',
  },
  drawerTabTextActive: {
    color: '#0F766E',
  },
  drawerOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
    backgroundColor: 'rgba(15,23,42,0.18)',
    zIndex: 25,
  },
  headerMenuButton: { marginRight: 10, minHeight: 44, width: 44, borderRadius: 8, backgroundColor: '#0F172A', alignItems: 'center', justifyContent: 'center' },
  headerMenuIcon: { color: '#fff', fontSize: 0, fontWeight: '900' },
  inputError: {
    borderColor: '#E11D48',
    backgroundColor: '#FEF2F2',
  },
  errorText: {
    color: '#E11D48',
    fontSize: 13,
    fontWeight: '800',
    marginTop: 2,
    marginBottom: 2,
  },
  helperText: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 6,
    textAlign: 'center',
  },
  formErrorBox: { alignItems: "center", backgroundColor: "#FFF1F2", borderColor: "#FECDD3", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 8, padding: 10 },
  formErrorText: { color: "#BE123C", flex: 1, fontSize: 13, fontWeight: "800", lineHeight: 18 },
  // Recommendations Card styles
  recommendCard: {
    backgroundColor: "#FFF7ED",
    borderColor: "#FED7AA",
    borderWidth: 1,
    borderRadius: 8,
    padding: 16,
    marginBottom: 8,
    marginTop: 8,
    gap: 8,
    shadowColor: Platform.OS === "android" ? "#000" : undefined,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  recommendHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 2,
    gap: 8,
  },
  recommendIcon: { fontSize: 0, marginRight: 0 },
  recommendIconBadge: { alignItems: "center", backgroundColor: "#FEF3C7", borderRadius: 8, height: 34, justifyContent: "center", width: 34 },
  recommendTitle: {
    color: "#0F172A",
    fontSize: 17,
    fontWeight: "900",
    letterSpacing: 0.1,
  },
  recommendText: {
    color: "#7C2D12",
    fontSize: 15,
    fontWeight: "700",
    backgroundColor: "#FFFBEB",
    borderRadius: 8,
    padding: 8,
    marginTop: 2,
  },
  safeArea: { flex: 1, backgroundColor: "#EAF0F7" },
  authSafeArea: { flex: 1, backgroundColor: "#EAF0F7" },
  keyboard: { flex: 1 },
  appShell: { flex: 1 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#EAF0F7" },
  loadingText: { marginTop: 12, color: "#334155", fontSize: 16, fontWeight: "700" },
  authContent: { flexGrow: 1, justifyContent: "center", gap: 16, padding: 18, width: "100%", maxWidth: 520, alignSelf: "center" },
  authBrandBlock: { alignItems: "center", gap: 6, marginBottom: 4 },
  authBrandMark: { alignItems: "center", backgroundColor: "#0F172A", borderColor: "#14B8A6", borderRadius: 8, borderWidth: 2, height: 64, justifyContent: "center", width: 64 },
  authBrandMarkText: { color: "#FFFFFF", fontSize: 21, fontWeight: "900" },
  authBrandTitle: { color: "#0F172A", fontSize: 34, fontWeight: "900", letterSpacing: 0 },
  authBrandSubtitle: { color: "#0F766E", fontSize: 13, fontWeight: "900" },
  authCard: { backgroundColor: "#FFFFFF", borderColor: "#D8E2EE", borderRadius: 8, borderWidth: 1, gap: 12, padding: 16, shadowColor: "#0F172A", shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.1, shadowRadius: 20, elevation: 5 },
  authCardHeader: { alignItems: "center", flexDirection: "row", gap: 12, marginBottom: 2 },
  authScreenTitle: { color: "#0F172A", fontSize: 22, fontWeight: "900" },
  authSwitchCard: { alignItems: "center", backgroundColor: "#FFFFFF", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 10, padding: 12 },
  authSwitchText: { color: "#475569", flex: 1, fontSize: 14, fontWeight: "800" },
  content: { padding: 16, paddingBottom: 136, gap: 16, width: "100%", maxWidth: 760, alignSelf: "center" },
  screenMotion: { gap: 16 },
  header: { gap: 12 },
  headerTopRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 12 },
  headerText: { flex: 1 },
  brandHero: { backgroundColor: "#FFFFFF", borderColor: "#D8E2EE", borderRadius: 8, borderWidth: 1, gap: 10, padding: 14, shadowColor: "#0F172A", shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.08, shadowRadius: 14, elevation: 3 },
  brandHeroTop: { alignItems: "center", flexDirection: "row", gap: 12 },
  brandRow: { alignItems: "center", flexDirection: "row", gap: 10 },
  brandMark: { alignItems: "center", backgroundColor: "#0B1220", borderColor: "#14B8A6", borderRadius: 8, borderWidth: 2, height: 48, justifyContent: "center", width: 48 },
  brandMarkText: { color: "#FFFFFF", fontSize: 15, fontWeight: "900" },
  brandCopy: { flex: 1, minWidth: 0 },
  creatorText: { color: "#0F766E", fontSize: 12, fontWeight: "900", marginTop: 1 },
  kicker: { color: "#64748B", fontSize: 13, fontWeight: "700" },
  title: { color: "#0F172A", fontSize: 27, fontWeight: "900", letterSpacing: 0 },
  weekBadge: { alignItems: "center", alignSelf: "flex-start", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 6, paddingHorizontal: 9, paddingVertical: 7 },
  syncPill: { alignItems: "center", backgroundColor: "#E0F2FE", borderColor: "#BAE6FD", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 5, maxWidth: 210, paddingHorizontal: 10, paddingVertical: 7 },
  syncText: { color: "#075985", fontSize: 12, fontWeight: "800" },
  weekNav: { flexDirection: "row", gap: 8 },
  balancePanel: { backgroundColor: "#0B1220", borderRadius: 8, padding: 18, shadowColor: "#0F172A", shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.18, shadowRadius: 20, elevation: 6 },
  panelTopRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 10 },
  panelLabel: { color: "#CBD5E1", fontSize: 13, fontWeight: "800" },
  remaining: { color: "#FFFFFF", fontSize: 42, fontWeight: "900", letterSpacing: 0, marginTop: 6 },
  panelSubtext: { color: "#CBD5E1", fontSize: 13, fontWeight: "700", lineHeight: 18, marginTop: 4 },
  dangerText: { color: "#FCA5A5" },
  progressTrack: { backgroundColor: "#334155", borderRadius: 999, height: 10, marginTop: 14, overflow: "hidden" },
  progressFill: { backgroundColor: "#14B8A6", height: "100%" },
  statusChip: { backgroundColor: "#D1FAE5", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  statusChipDanger: { backgroundColor: "#FFE4E6" },
  statusChipWarning: { backgroundColor: "#FEF3C7" },
  statusChipText: { color: "#047857", fontSize: 12, fontWeight: "900" },
  statusChipTextDanger: { color: "#BE123C" },
  statusChipTextWarning: { color: "#92400E" },
  budgetPulse: { alignItems: "center", backgroundColor: "#F8FAFC", borderRadius: 8, flexDirection: "row", gap: 12, marginTop: 14, padding: 12 },
  pulseIcon: { alignItems: "center", backgroundColor: "#CCFBF1", borderRadius: 8, height: 38, justifyContent: "center", width: 38 },
  pulseTextBlock: { flex: 1, minWidth: 0 },
  pulseLabel: { color: "#475569", fontSize: 12, fontWeight: "800" },
  pulseValue: { color: "#0F172A", fontSize: 15, fontWeight: "900", marginTop: 2 },
  visualCard: { backgroundColor: "#FFFFFF", borderColor: "#D8E2EE", borderRadius: 8, borderWidth: 1, gap: 12, padding: 14, shadowColor: "#0F172A", shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.07, shadowRadius: 14, elevation: 2 },
  visualHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 12 },
  visualSubtitle: { color: "#64748B", fontSize: 13, fontWeight: "700", marginTop: 2 },
  visualBadge: { alignItems: "center", backgroundColor: "#ECFDF5", borderColor: "#99F6E4", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 6, paddingHorizontal: 10, paddingVertical: 7 },
  visualBadgeText: { color: "#0F766E", fontSize: 12, fontWeight: "900" },
  allocationTrack: { backgroundColor: "#E2E8F0", borderRadius: 8, flexDirection: "row", gap: 3, height: 28, overflow: "hidden", padding: 3 },
  allocationSegment: { borderRadius: 6, minWidth: 8 },
  allocationEmpty: { backgroundColor: "#CBD5E1", borderRadius: 6, flex: 1 },
  allocationLegend: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  legendItem: { alignItems: "center", backgroundColor: "#F8FAFC", borderRadius: 8, flexDirection: "row", gap: 6, paddingHorizontal: 9, paddingVertical: 7 },
  legendDot: { borderRadius: 999, height: 8, width: 8 },
  legendText: { color: "#475569", fontSize: 12, fontWeight: "800" },
  legendAmount: { color: "#0F172A", fontSize: 12, fontWeight: "900" },
  categoryStrip: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  categoryPill: { alignItems: "center", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 9, padding: 9 },
  categoryRank: { color: "#0F766E", fontSize: 12, fontWeight: "900" },
  categoryCopy: { minWidth: 82 },
  categoryName: { color: "#0F172A", fontSize: 13, fontWeight: "900" },
  categoryMeta: { color: "#64748B", fontSize: 11, fontWeight: "800", marginTop: 1 },
  lightTrack: { backgroundColor: "#E2E8F0", borderRadius: 999, height: 8, overflow: "hidden" },
  lightFill: { backgroundColor: "#0F766E", height: "100%" },
  limitFillOver: { backgroundColor: "#E11D48" },
  metricsRow: { flexDirection: "row", gap: 10, marginTop: 16 },
  metricsRowLight: { flexDirection: "row", gap: 10 },
  metric: { flex: 1 },
  metricLabel: { color: "#94A3B8", fontSize: 12, fontWeight: "800" },
  metricValue: { color: "#F8FAFC", fontSize: 14, fontWeight: "900", marginTop: 2 },
  statBox: { flex: 1, backgroundColor: "#F8FAFC", borderRadius: 8, padding: 10 },
  statValue: { color: "#0F172A", fontSize: 15, fontWeight: "900", marginTop: 4 },
  section: { backgroundColor: "#FFFFFF", borderColor: "#D8E2EE", borderRadius: 8, borderWidth: 1, padding: 14, gap: 10, shadowColor: "#0F172A", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 12, elevation: 2 },
  sectionAccent: { backgroundColor: "#E7FFF8", borderColor: "#9AF1DF", borderRadius: 8, borderWidth: 1, padding: 14, gap: 10 },
  onboardCard: { paddingVertical: 12 },
  onboardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  onboardSteps: { gap: 8, marginTop: 6 },
  onboardStep: { color: '#0F172A', fontSize: 13, marginTop: 4, fontWeight: '700' },
  setupStep: { alignItems: "center", backgroundColor: "#FFFFFF", borderColor: "#CCFBF1", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 10, padding: 10 },
  setupStepIndex: { alignItems: "center", backgroundColor: "#0F766E", borderRadius: 999, height: 26, justifyContent: "center", width: 26 },
  setupStepIndexText: { color: "#FFFFFF", fontSize: 12, fontWeight: "900" },
  setupStepText: { color: "#0F172A", flex: 1, fontSize: 13, fontWeight: "800", lineHeight: 18 },
  sectionHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 12 },
  sectionTitle: { color: "#0F172A", fontSize: 18, fontWeight: "900" },
  authModePill: { backgroundColor: "#E2E8F0", borderRadius: 8, flexDirection: "row", minWidth: 176, padding: 3 },
  authHero: { alignItems: "center", backgroundColor: "#ECFDF5", borderColor: "#99F6E4", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 12, padding: 12 },
  authHeroIcon: { alignItems: "center", backgroundColor: "#FFFFFF", borderRadius: 8, height: 42, justifyContent: "center", width: 42 },
  authHeroCopy: { flex: 1, minWidth: 0 },
  authHeroTitle: { color: "#0F172A", fontSize: 15, fontWeight: "900" },
  authHeroText: { color: "#475569", fontSize: 13, fontWeight: "700", lineHeight: 18, marginTop: 2 },
  accountCard: { alignItems: "center", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 10, padding: 12 },
  accountIcon: { alignItems: "center", backgroundColor: "#CCFBF1", borderRadius: 8, height: 42, justifyContent: "center", width: 42 },
  accountCopy: { flex: 1, minWidth: 0 },
  accountTitle: { color: "#0F172A", fontSize: 14, fontWeight: "900", marginBottom: 2 },
  dailyChart: { alignItems: "flex-end", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 8, height: 138, justifyContent: "space-between", paddingHorizontal: 10, paddingTop: 12, paddingBottom: 8 },
  dailyBarColumn: { alignItems: "center", flex: 1, gap: 7, height: "100%", justifyContent: "flex-end" },
  dailyBarTrack: { alignItems: "stretch", backgroundColor: "#E2E8F0", borderRadius: 999, flex: 1, justifyContent: "flex-end", overflow: "hidden", width: "100%" },
  dailyBarFill: { backgroundColor: "#0F766E", borderRadius: 999, minHeight: 6 },
  dailyBarLabel: { color: "#64748B", fontSize: 11, fontWeight: "900" },
  input: { backgroundColor: "#F8FAFC", borderColor: "#CBD5E1", borderRadius: 8, borderWidth: 1, color: "#0F172A", fontSize: 16, fontWeight: "700", minHeight: 50, paddingHorizontal: 12, paddingVertical: 10 },
  notes: { minHeight: 92, textAlignVertical: "top" },
  field: { gap: 6 },
  fieldLabel: { color: "#475569", fontSize: 13, fontWeight: "800" },
  segment: { backgroundColor: "#E2E8F0", borderRadius: 8, flexDirection: "row", padding: 4 },
  segmentButton: { alignItems: "center", borderRadius: 6, flex: 1, paddingVertical: 10 },
  segmentButtonActive: { backgroundColor: "#FFFFFF" },
  segmentText: { color: "#475569", fontSize: 13, fontWeight: "900" },
  segmentTextActive: { color: "#0F766E" },
  optionRow: { gap: 8, paddingVertical: 2 },
  option: { borderColor: "#CBD5E1", borderRadius: 8, borderWidth: 1, minWidth: 82, paddingHorizontal: 12, paddingVertical: 10 },
  optionCompact: { minWidth: 56 },
  optionActive: { backgroundColor: "#CCFBF1", borderColor: "#0F766E" },
  optionText: { color: "#475569", fontSize: 14, fontWeight: "800", textAlign: "center" },
  optionTextActive: { color: "#115E59" },
  primaryButton: { alignItems: "center", backgroundColor: "#0F766E", borderRadius: 8, flex: 1, minHeight: 50, justifyContent: "center", paddingHorizontal: 12, shadowColor: "#0F766E", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.18, shadowRadius: 8, elevation: 2 },
  primaryButtonText: { color: "#FFFFFF", fontSize: 15, fontWeight: "900" },
  secondaryButton: { backgroundColor: "#FFFFFF", borderColor: "#CBD5E1", borderWidth: 1, shadowOpacity: 0.04 },
  secondaryButtonText: { color: "#0F172A" },
  buttonPressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
  quickGrid: { flexDirection: "row", gap: 8 },
  actionRow: { flexDirection: "row", gap: 8 },
  insightText: { backgroundColor: "#F8FAFC", borderRadius: 8, color: "#334155", fontSize: 14, fontWeight: "700", lineHeight: 20, padding: 10 },
  emptyText: { color: "#64748B", fontSize: 14, fontWeight: "700", lineHeight: 20 },
  accountRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 10 },
  linkText: { color: "#0F766E", fontSize: 14, fontWeight: "900" },
  limitRow: { gap: 8 },
  limitHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 10 },
  limitInput: { backgroundColor: "#F8FAFC", borderColor: "#CBD5E1", borderRadius: 8, borderWidth: 1, color: "#0F172A", fontSize: 14, fontWeight: "800", minHeight: 42, paddingHorizontal: 10, width: 96 },
  limitOver: { color: "#BE123C" },
  toggleRow: { alignItems: "center", flexDirection: "row", gap: 10, minHeight: 44 },
  checkbox: { borderColor: "#94A3B8", borderRadius: 6, borderWidth: 2, height: 22, width: 22 },
  checkboxActive: { backgroundColor: "#0F766E", borderColor: "#0F766E" },
  toggleText: { color: "#334155", flex: 1, fontSize: 14, fontWeight: "800" },
  itemRow: { alignItems: "center", backgroundColor: "#FFFFFF", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 8, padding: 10 },
  itemMain: { flex: 1, minWidth: 0 },
  itemTitle: { color: "#0F172A", fontSize: 15, fontWeight: "900" },
  paidText: { color: "#64748B", textDecorationLine: "line-through" },
  itemMeta: { color: "#64748B", fontSize: 12, fontWeight: "700", marginTop: 2 },
  itemAmount: { color: "#0F172A", fontSize: 14, fontWeight: "900" },
  smallButton: { backgroundColor: "#FEF3C7", borderRadius: 6, paddingHorizontal: 8, paddingVertical: 7 },
  smallButtonDone: { backgroundColor: "#DCFCE7" },
  smallButtonText: { color: "#92400E", fontSize: 12, fontWeight: "900" },
  smallButtonDoneText: { color: "#166534" },
  removeButton: { paddingHorizontal: 4, paddingVertical: 8 },
  removeButtonText: { color: "#BE123C", fontSize: 12, fontWeight: "900" },
  bottomTabs: { alignItems: "center", backgroundColor: "#FFFFFF", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, bottom: 14, flexDirection: "row", gap: 4, left: 14, paddingHorizontal: 8, paddingVertical: 8, position: "absolute", right: 14, shadowColor: "#0F172A", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.12, shadowRadius: 18, elevation: 8 },
  tabButton: { alignItems: "center", borderRadius: 8, flex: 1, gap: 2, minHeight: 52, justifyContent: "center" },
  tabButtonActive: { backgroundColor: "#0F766E" },
  tabText: { color: "#64748B", fontSize: 12, fontWeight: "900" },
  tabTextActive: { color: "#FFFFFF" },
  fab: { alignItems: "center", backgroundColor: "#0F172A", borderRadius: 999, bottom: 92, height: 56, justifyContent: "center", position: "absolute", right: 18, width: 56, shadowColor: "#0F172A", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.24, shadowRadius: 16, elevation: 8 },
  fabText: { color: "#FFFFFF", fontSize: 32, fontWeight: "700", lineHeight: 34 },
  undoBar: { alignItems: "center", backgroundColor: "#0F172A", borderRadius: 8, bottom: 92, flexDirection: "row", justifyContent: "space-between", left: 18, paddingHorizontal: 14, paddingVertical: 12, position: "absolute", right: 86 },
  undoText: { color: "#FFFFFF", flex: 1, fontSize: 13, fontWeight: "800" },
  undoAction: { color: "#5EEAD4", fontSize: 14, fontWeight: "900" },
  modalBackdrop: { backgroundColor: "rgba(15, 23, 42, 0.5)", flex: 1, justifyContent: "flex-end" },
  modalCard: { backgroundColor: "#FFFFFF", borderTopLeftRadius: 12, borderTopRightRadius: 12, gap: 10, maxHeight: "92%", padding: 16 },
});
