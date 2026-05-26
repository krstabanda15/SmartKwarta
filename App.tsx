import { Session } from "@supabase/supabase-js";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as FileSystem from "expo-file-system";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import * as Sharing from "expo-sharing";
import { StatusBar } from "expo-status-bar";
import { ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  ImageBackground,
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
import { AnimatedProgressBar } from "./src/components/AnimatedProgressBar";
import { hapticLight, hapticSuccess, hapticWarning } from "./src/haptics";
import { disableBalanceGlance, enableBalanceGlance } from "./src/quickGlance";
import {
  authenticateBiometric,
  canUseBiometric,
  hasPin,
  isBiometricEnabled,
  removePin,
  savePin,
  setBiometricEnabled,
  verifyPin
} from "./src/security";
import { loadSavingsStreak, SavingsStreak, updateSavingsStreak } from "./src/streak";
import { isSupabaseConfigured, supabase } from "./src/supabase";
import {
  billDueStatus,
  billScheduleLabel,
  billTemplateKey,
  billFrequency,
  collectMonthBills,
  days,
  dedupeBills,
  defaultBillFrequency,
  defaultDueDayOfMonth,
  formatMonthLabel,
  isBillDueInWeek,
  monthDays,
  monthKeyFromDate,
  monthlyReserveAmount,
  notificationDatesForBill,
  rollForwardBills,
  rollForwardIncome,
  shiftMonth,
  buildWeekCalendar,
  upcomingBillsWithinDays,
  formatUpcomingDue
} from "./src/billSchedule";
import { applyBudgetTemplate, budgetTemplateList, BudgetTemplateId } from "./src/billTemplates";
import { billAmountPaid, billAmountRemaining, billPaymentLabel, isBillFullyPaid, sumBillObligations } from "./src/billPayments";
import { compareWeeks, weekSnapshot } from "./src/weekCompare";
import { getDeviceUserId, getPendingSyncCount, loadMonthlyBudgets, loadWeeklyBudget, retryPendingSync, saveWeeklyBudget } from "./src/storage";
import { BillFrequency, BudgetItem, ItemKind, WeeklyBudget } from "./src/types";

type Tab = "home" | "add" | "bills" | "month" | "insights" | "settings";
type AuthMode = "login" | "register";
type DeletedItem = { kind: ItemKind; item: BudgetItem };
type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];
type UserProfile = { first_name: string | null; last_name: string | null };
type ConfirmDelete = { kind: ItemKind; item: BudgetItem } | null;

const money = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  maximumFractionDigits: 0
});

const billCategories = ["Rent", "Electric", "Water", "Internet", "Load", "Loan", "Other"];
const expenseCategories = ["Food", "Fare", "Groceries", "Health", "School", "Load", "Other"];
const incomeCategories = ["Salary", "Allowance", "Side job", "Gift", "Other"];
const tabs: { key: Tab; label: string }[] = [
  { key: "home", label: "Home" },
  { key: "add", label: "Add" },
  { key: "bills", label: "Bills" },
  { key: "month", label: "Month" },
  { key: "insights", label: "Insights" },
  { key: "settings", label: "Settings" }
];
const tabIcons: Record<Tab, IconName> = {
  home: "view-dashboard-outline",
  add: "plus-circle-outline",
  bills: "script-text-outline",
  month: "calendar-month-outline",
  insights: "chart-line",
  settings: "cog-outline"
};
const logoImage = require("./assets/images/smartkwartalogo.png");
const coverImage = require("./assets/images/smartkwartacoverphoto.png");
const quickAmounts = [50, 100, 500, 1000];
const resetPasswordPath = "reset-password";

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

function makeExportText(budget: WeeklyBudget) {
  const income = budget.income_entries.reduce((sum, item) => sum + item.amount, 0) || budget.income;
  const bills = sumBillObligations(budget.bills);
  const expenses = budget.expenses.reduce((sum, item) => sum + item.amount, 0);
  const remaining = income - bills - expenses - budget.savings_goal;
  return [
    `SmartKwarta Weekly Summary (${formatWeekRange(budget.week_start)})`,
    `Income: ${money.format(income)}`,
    `Bills: ${money.format(bills)}`,
    `Expenses: ${money.format(expenses)}`,
    `Savings goal: ${money.format(budget.savings_goal)}`,
    `Remaining: ${money.format(remaining)}`,
    "",
    "CSV",
    "type,title,category,frequency,day,amount,status,recurring",
    ...budget.income_entries.map((item) => `income,${item.title},${item.category},,,${item.amount},,${item.recurring ? "yes" : "no"}`),
    ...budget.bills.map((item) => `bill,${item.title},${item.category},${billFrequency(item)},${item.dueDay ?? item.dueDayOfMonth ?? ""},${item.amount},${isBillFullyPaid(item) ? "paid" : billAmountPaid(item) > 0 ? "partial" : "due"},${item.recurring ? "yes" : "no"}`),
    ...budget.expenses.map((item) => `expense,${item.title},${item.category},${item.spentDay ?? ""},${item.amount},,${item.recurring ? "yes" : "no"}`)
  ].join("\n");
}

function csvCell(value: string | number | boolean | null | undefined) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function makeExportCsv(budget: WeeklyBudget) {
  const rows = [
    ["type", "title", "category", "frequency", "day", "amount", "status", "recurring"],
    ...budget.income_entries.map((item) => ["income", item.title, item.category, "", "", item.amount, "", item.recurring ? "yes" : "no"]),
    ...budget.bills.map((item) => ["bill", item.title, item.category, billFrequency(item), item.dueDay ?? item.dueDayOfMonth ?? "", item.amount, item.paid ? "paid" : "due", item.recurring ? "yes" : "no"]),
    ...budget.expenses.map((item) => ["expense", item.title, item.category, item.spentDay ?? "", item.amount, "", item.recurring ? "yes" : "no"])
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

function budgetTotals(source: WeeklyBudget[]) {
  return source.reduce(
    (acc, item) => {
      const income = item.income_entries.reduce((sum, entry) => sum + entry.amount, 0) || item.income;
      acc.income += income;
      acc.bills += sumBillObligations(item.bills);
      acc.expenses += item.expenses.reduce((sum, entry) => sum + entry.amount, 0);
      acc.savings += item.savings_goal;
      return acc;
    },
    { income: 0, bills: 0, expenses: 0, savings: 0, remaining: 0 }
  );
}

function toAmount(value: string) {
  const parsed = Number(value.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function cleanName(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function profileDisplayName(profile?: UserProfile | null, email?: string | null) {
  const fullName = [profile?.first_name, profile?.last_name].map((part) => cleanName(part ?? "")).filter(Boolean).join(" ");
  if (fullName) {
    return fullName;
  }
  return email?.split("@")[0] ?? "there";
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
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [greeting, setGreeting] = useState("");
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
  const [entryBillFrequency, setEntryBillFrequency] = useState<BillFrequency>("weekly");
  const [entryDueDayOfMonth, setEntryDueDayOfMonth] = useState("5");
  const [entryRecurring, setEntryRecurring] = useState(false);
  const [viewMonth, setViewMonth] = useState(monthKeyFromDate(startOfWeek()));
  const [deleted, setDeleted] = useState<DeletedItem | null>(null);
  const [search, setSearch] = useState("");
  const [filterCategory, setFilterCategory] = useState("All");
  const [profileSaving, setProfileSaving] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [resetPasswordOpen, setResetPasswordOpen] = useState(false);
  const [resetPasswordValue, setResetPasswordValue] = useState("");
  const [monthlyBudgets, setMonthlyBudgets] = useState<WeeklyBudget[]>([]);
  const [weekMonthBudgets, setWeekMonthBudgets] = useState<WeeklyBudget[]>([]);
  const [monthlyLoading, setMonthlyLoading] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState<ConfirmDelete>(null);
  const [remindersBusy, setRemindersBusy] = useState(false);
  const [lastWeekBudget, setLastWeekBudget] = useState<WeeklyBudget | null>(null);
  const [partialPayBill, setPartialPayBill] = useState<BudgetItem | null>(null);
  const [partialPayAmount, setPartialPayAmount] = useState("");
  const [pinEnabled, setPinEnabled] = useState(false);
  const [locked, setLocked] = useState(false);
  const [savingsStreak, setSavingsStreak] = useState<SavingsStreak>({ count: 0, lastWeek: "" });
  const [celebration, setCelebration] = useState<{ title: string; subtitle: string } | null>(null);
  const [glanceEnabled, setGlanceEnabled] = useState(false);
  const [glanceBusy, setGlanceBusy] = useState(false);
  const celebrationAnim = useRef(new Animated.Value(0)).current;

  const userId = session?.user.id ?? null;
  const deviceUserIdRef = useRef("");
  const userIdRef = useRef<string | null>(null);
  const weekStartRef = useRef(weekStart);
  const viewMonthRef = useRef(viewMonth);
  const lastAuthActionRef = useRef<AuthMode | null>(null);
  const screenAnim = useRef(new Animated.Value(1)).current;

  const refreshPendingSync = useCallback(async () => {
    setPendingSyncCount(await getPendingSyncCount());
  }, []);

  const showCelebration = useCallback(
    (title: string, subtitle: string) => {
      setCelebration({ title, subtitle });
      celebrationAnim.setValue(0);
      Animated.spring(celebrationAnim, {
        toValue: 1,
        friction: 6,
        useNativeDriver: true
      }).start();
      void hapticSuccess();
      setTimeout(() => {
        Animated.timing(celebrationAnim, {
          toValue: 0,
          duration: 220,
          useNativeDriver: true
        }).start(() => setCelebration(null));
      }, 2400);
    },
    [celebrationAnim]
  );

  const snapshotRemaining = useCallback((source: WeeklyBudget) => {
    const income = source.income_entries.reduce((sum, item) => sum + item.amount, 0) || source.income;
    const bills = sumBillObligations(source.bills);
    const expenses = source.expenses.reduce((sum, item) => sum + item.amount, 0);
    return income - bills - expenses - source.savings_goal;
  }, []);

  const evaluateMilestones = useCallback(
    async (source: WeeklyBudget) => {
      const remaining = snapshotRemaining(source);
      const streakResult = await updateSavingsStreak(source.week_start, source, remaining);
      setSavingsStreak(streakResult.streak);
      if (streakResult.increased && streakResult.streak.count >= 2) {
        showCelebration("Savings streak", `${streakResult.streak.count} weeks on track. Keep it up.`);
      }
      if (glanceEnabled && source.week_start === startOfWeek()) {
        await enableBalanceGlance(remaining, formatWeekRange(source.week_start)).catch(() => null);
      }
    },
    [glanceEnabled, showCelebration, snapshotRemaining]
  );

  useEffect(() => {
    hasPin()
      .then((enabled) => {
        setPinEnabled(enabled);
        setLocked(enabled);
      })
      .catch(() => null);
    loadSavingsStreak()
      .then(setSavingsStreak)
      .catch(() => null);
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background" && pinEnabled) {
        setLocked(true);
      }
    });
    return () => subscription.remove();
  }, [pinEnabled]);

  const refreshMonthlyBudgets = useCallback(async (monthKey = viewMonthRef.current, ownerDeviceId = deviceUserIdRef.current, ownerUserId = userIdRef.current) => {
    if (!ownerDeviceId) {
      return;
    }
    setMonthlyLoading(true);
    try {
      const budgets = await loadMonthlyBudgets(`${monthKey}-01`, ownerDeviceId, ownerUserId);
      setMonthlyBudgets(budgets);
    } catch (err) {
      console.error("Monthly budgets failed", err);
      setMonthlyBudgets([]);
    } finally {
      setMonthlyLoading(false);
    }
  }, []);

  useEffect(() => {
    viewMonthRef.current = viewMonth;
    if (deviceUserIdRef.current) {
      refreshMonthlyBudgets(viewMonth).catch(() => null);
    }
  }, [viewMonth, refreshMonthlyBudgets]);

  const loadProfile = useCallback(async (nextSession: Session | null, mode: "hi" | "welcome" = "welcome") => {
    if (!nextSession) {
      setProfile(null);
      setGreeting("");
      return null;
    }

    const metadata = nextSession.user.user_metadata ?? {};
    let nextProfile: UserProfile = {
      first_name: typeof metadata.first_name === "string" ? metadata.first_name : null,
      last_name: typeof metadata.last_name === "string" ? metadata.last_name : null
    };

    if (supabase) {
      const { data, error } = await supabase
        .from("profiles")
        .select("first_name,last_name")
        .eq("id", nextSession.user.id)
        .maybeSingle();

      if (!error && data) {
        nextProfile = data;
      }
    }

    setProfile(nextProfile);
    const displayName = profileDisplayName(nextProfile, nextSession.user.email);
    setGreeting(mode === "hi" ? `Hi ${displayName}` : `Welcome back, ${displayName}`);
    return nextProfile;
  }, []);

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
      const monthBudgets = await loadMonthlyBudgets(monthKeyFromDate(targetWeek), ownerDeviceId, ownerUserId);
      setWeekMonthBudgets(monthBudgets);
      refreshMonthlyBudgets(monthKeyFromDate(targetWeek), ownerDeviceId, ownerUserId).catch(() => null);
      return;
    }

    const previous = await loadWeeklyBudget(addWeeks(targetWeek, -1), ownerDeviceId, ownerUserId);
    const recurringBills = previous ? rollForwardBills(previous.bills, targetWeek) : [];
    const recurringIncome = previous ? rollForwardIncome(previous.income_entries) : [];
    const recurringExpenses =
      previous?.expenses
        .filter((item) => item.recurring)
        .map((item) => ({
          ...item,
          id: `${Date.now()}-${item.id}`
        })) ?? [];

    setBudget({
      ...blankBudget(ownerDeviceId, targetWeek, ownerUserId),
      category_limits: previous?.category_limits ?? {},
      savings_goal: previous?.savings_goal ?? 0,
      onboarded: previous?.onboarded ?? false,
      income_entries: recurringIncome,
      income: recurringIncome.reduce((sum, item) => sum + item.amount, 0),
      bills: recurringBills,
      expenses: recurringExpenses
    });
    const monthBudgets = await loadMonthlyBudgets(monthKeyFromDate(targetWeek), ownerDeviceId, ownerUserId);
    setWeekMonthBudgets(monthBudgets);
    setLoading(false);
    refreshMonthlyBudgets(monthKeyFromDate(targetWeek), ownerDeviceId, ownerUserId).catch(() => null);
  }, [refreshMonthlyBudgets]);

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
      await loadProfile(currentSession, "welcome");
      await openWeek(startOfWeek(), id, currentSession?.user.id ?? null);
      const initialMonth = monthKeyFromDate(startOfWeek());
      const initialMonthBudgets = await loadMonthlyBudgets(`${initialMonth}-01`, id, currentSession?.user.id ?? null);
      setWeekMonthBudgets(initialMonthBudgets);
      await refreshMonthlyBudgets(initialMonth, id, currentSession?.user.id ?? null);
      await refreshPendingSync();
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
        const greetingMode = lastAuthActionRef.current === "register" ? "hi" : "welcome";
        loadProfile(nextSession, greetingMode)
          .catch(() => setGreeting(greetingMode === "hi" ? "Hi there" : "Welcome back"))
          .finally(() => {
            lastAuthActionRef.current = null;
          });
      } else {
        setProfile(null);
        setGreeting("");
      }
      if (deviceUserIdRef.current) {
        openWeek(weekStartRef.current, deviceUserIdRef.current, nextSession?.user.id ?? null).catch(() =>
          setSyncMessage("Could not refresh account")
        );
        refreshMonthlyBudgets(viewMonthRef.current, deviceUserIdRef.current, nextSession?.user.id ?? null).catch(() => null);
        refreshPendingSync().catch(() => null);
      }
    });

    return () => {
      mounted = false;
      authListener?.data.subscription.unsubscribe();
    };
  }, [loadProfile, openWeek, refreshMonthlyBudgets, refreshPendingSync]);

  useEffect(() => {
    function handleRecoveryUrl(url: string | null) {
      if (!url || !url.includes(resetPasswordPath)) {
        return;
      }
      const [, hash = ""] = url.split("#");
      const [, query = ""] = url.split("?");
      const params = new URLSearchParams(hash || query);
      const accessToken = params.get("access_token");
      const refreshToken = params.get("refresh_token");
      if (accessToken && refreshToken && supabase) {
        supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken }).catch((err) => {
          console.error("Recovery session failed", err);
          Alert.alert("Reset link issue", "Open the latest reset email and try again.");
        });
      }
      setResetPasswordOpen(true);
    }

    Linking.getInitialURL().then(handleRecoveryUrl).catch(() => null);
    const subscription = Linking.addEventListener("url", (event) => handleRecoveryUrl(event.url));
    return () => subscription.remove();
  }, []);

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
    const bills = budget ? sumBillObligations(budget.bills) : 0;
    const expenses = budget?.expenses.reduce((sum, item) => sum + item.amount, 0) ?? 0;
    const savings = budget?.savings_goal ?? 0;
    const monthBills = collectMonthBills(weekMonthBudgets, monthKeyFromDate(weekStart));
    const reserveSource = dedupeBills([...monthBills, ...(budget?.bills ?? [])]);
    const monthlyReserve = monthlyReserveAmount(reserveSource, weekStart);
    const remaining = income - bills - expenses - savings - monthlyReserve;
    const todayIndex = Math.max(0, new Date().getDay() - 1);
    const daysLeft = weekStart === startOfWeek() ? Math.max(1, 7 - todayIndex) : 7;

    return {
      income,
      bills,
      expenses,
      savings,
      monthlyReserve,
      remaining,
      dailyAllowance: remaining > 0 ? remaining / daysLeft : 0,
      usedPercent: income > 0 ? Math.min(100, ((bills + expenses + savings + monthlyReserve) / income) * 100) : 0
    };
  }, [budget, weekStart, weekMonthBudgets]);

  useEffect(() => {
    if (!deviceUserIdRef.current || !weekStart) {
      return;
    }
    loadWeeklyBudget(addWeeks(weekStart, -1), deviceUserIdRef.current, userIdRef.current)
      .then(setLastWeekBudget)
      .catch(() => setLastWeekBudget(null));
  }, [weekStart, userId]);

  const weekComparison = useMemo(() => {
    if (!budget || !lastWeekBudget) {
      return null;
    }
    return compareWeeks(weekSnapshot(budget), weekSnapshot(lastWeekBudget));
  }, [budget, lastWeekBudget]);

  const showWeeklyReview = useMemo(() => {
    if (weekStart !== startOfWeek()) {
      return false;
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const weekEnd = new Date(`${weekStart}T00:00:00`);
    weekEnd.setDate(weekEnd.getDate() + 6);
    return Math.round((weekEnd.getTime() - today.getTime()) / 86400000) <= 1;
  }, [weekStart]);

  const monthlyTotals = useMemo(() => {
    const base = budgetTotals(monthlyBudgets.length > 0 ? monthlyBudgets : budget ? [budget] : []);
    return { ...base, remaining: base.income - base.bills - base.expenses - base.savings };
  }, [budget, monthlyBudgets]);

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

  const monthlyCategoryUsage = useMemo(
    () =>
      expenseCategories.map((name) => {
        const spent = monthlyBudgets.reduce(
          (sum, item) => sum + item.expenses.filter((expense) => expense.category === name).reduce((expenseSum, expense) => expenseSum + expense.amount, 0),
          0
        );
        const fallbackSpent = budget?.expenses.filter((item) => item.category === name).reduce((sum, item) => sum + item.amount, 0) ?? 0;
        return { name, spent: monthlyBudgets.length > 0 ? spent : fallbackSpent, limit: 0, percent: 0, over: false };
      }),
    [budget, monthlyBudgets]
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
    const unpaidBills = budget.bills.filter((item) => !isBillFullyPaid(item)).length;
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
    if (totals.monthlyReserve > 0) {
      messages.push(`${money.format(totals.monthlyReserve)} is reserved this week for monthly bills due later.`);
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

  const monthBillsForView = useMemo(() => {
    const fromWeeks = collectMonthBills(monthlyBudgets, viewMonth);
    if (fromWeeks.length > 0) {
      return fromWeeks;
    }
    if (monthKeyFromDate(weekStart) === viewMonth) {
      return dedupeBills(sortedBills);
    }
    return [];
  }, [monthlyBudgets, sortedBills, viewMonth, weekStart]);

  const monthBillsForWeek = useMemo(() => {
    const weekMonth = monthKeyFromDate(weekStart);
    const fromWeeks = collectMonthBills(weekMonthBudgets, weekMonth);
    if (fromWeeks.length > 0) {
      return fromWeeks;
    }
    return dedupeBills(sortedBills);
  }, [weekMonthBudgets, sortedBills, weekStart]);

  const billsDueThisWeek = useMemo(
    () =>
      sortedBills.filter((item) => {
        if (billFrequency(item) === "weekly") {
          return true;
        }
        return isBillDueInWeek(weekStart, item);
      }),
    [sortedBills, weekStart]
  );

  const planningBills = useMemo(() => dedupeBills([...sortedBills, ...monthBillsForWeek]), [sortedBills, monthBillsForWeek]);

  const weekCalendar = useMemo(() => buildWeekCalendar(weekStart, planningBills), [planningBills, weekStart]);

  const upcomingBills = useMemo(() => {
    const dueThisWeekKeys = new Set(billsDueThisWeek.filter((item) => !isBillFullyPaid(item)).map((item) => billTemplateKey(item)));
    return upcomingBillsWithinDays(planningBills, 7).filter((entry) => !dueThisWeekKeys.has(billTemplateKey(entry.bill)));
  }, [planningBills, billsDueThisWeek]);

  const billsDueThisMonth = useMemo(
    () =>
      monthBillsForWeek
        .filter((item) => billFrequency(item) === "monthly")
        .sort((a, b) => (a.dueDayOfMonth ?? 0) - (b.dueDayOfMonth ?? 0)),
    [monthBillsForWeek]
  );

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
      await refreshPendingSync();
      const monthKey = monthKeyFromDate(nextBudget.week_start);
      const monthBudgets = await loadMonthlyBudgets(`${monthKey}-01`, nextBudget.device_user_id, nextBudget.user_id);
      setWeekMonthBudgets(monthBudgets);
      await refreshMonthlyBudgets(monthKey);
      await evaluateMilestones(nextBudget);
    } catch (err) {
      console.error("Persist failed", err);
      setSyncMessage("Save failed");
      Alert.alert("Save failed", "Could not save budget. Changes will remain local.");
      await refreshPendingSync();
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
    const category = item?.category ?? categoryOptions(kind)[0];
    setEntryTitle(item?.title ?? "");
    setEntryAmount(item ? String(item.amount) : "");
    setEntryCategory(category);
    setEntryDay(item?.dueDay ?? item?.spentDay ?? days[Math.max(0, new Date().getDay() - 1)]);
    const frequency = kind === "bill" ? (item ? billFrequency(item) : defaultBillFrequency(category)) : "weekly";
    setEntryBillFrequency(frequency);
    setEntryDueDayOfMonth(String(item?.dueDayOfMonth ?? defaultDueDayOfMonth(category)));
    setEntryRecurring(item?.recurring ?? (kind === "bill" ? true : kind === "income"));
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

    const isWeeklyBill = modalKind === "bill" && entryBillFrequency === "weekly";
    const isMonthlyBill = modalKind === "bill" && entryBillFrequency === "monthly";
    const item: BudgetItem = {
      id: editing?.id ?? `${Date.now()}`,
      title: cleanTitle,
      amount: cleanAmount,
      category: entryCategory,
      billFrequency: modalKind === "bill" ? entryBillFrequency : undefined,
      dueDay: isWeeklyBill ? entryDay : undefined,
      dueDayOfMonth: isMonthlyBill ? Math.min(31, Math.max(1, Number(entryDueDayOfMonth) || 1)) : undefined,
      spentDay: modalKind === "expense" ? entryDay : undefined,
      paid: modalKind === "bill" ? editing?.paid ?? false : undefined,
      paidAmount: modalKind === "bill" ? editing?.paidAmount : undefined,
      recurring: entryRecurring
    };

    const key = modalKind === "bill" ? "bills" : modalKind === "income" ? "income_entries" : "expenses";
    const list = budget[key];
    const nextList = editing
      ? list.some((entry) => entry.id === editing.id)
        ? list.map((entry) => (entry.id === editing.id ? item : entry))
        : [item, ...list]
      : [item, ...list];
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

    if (item.amount >= 1000) {
      setConfirmDelete({ kind, item });
      return;
    }

    performRemove(kind, item);
  }

  function performRemove(kind: ItemKind, item: BudgetItem) {
    if (!budget) {
      return;
    }
    const key = kind === "bill" ? "bills" : kind === "income" ? "income_entries" : "expenses";

    const nextList = budget[key].filter((entry) => entry.id !== item.id);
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

  function patchBill(id: string, patch: (item: BudgetItem) => BudgetItem) {
    if (!budget) {
      return;
    }
    void hapticLight();
    const existing = budget.bills.find((item) => item.id === id);
    if (existing) {
      const nextBills = budget.bills.map((item) => (item.id === id ? patch(item) : item));
      persist({
        ...budget,
        user_id: userId,
        bills: nextBills
      })
        .then(() => {
          if (nextBills.length > 0 && nextBills.every((item) => isBillFullyPaid(item))) {
            showCelebration("All bills covered", "Every bill this week is paid or cleared.");
          }
        })
        .catch(() => setSyncMessage("Saved locally. Sync failed."));
      return;
    }
    const template = monthBillsForWeek.find((item) => item.id === id);
    if (!template) {
      return;
    }
    const nextBills = [patch(template), ...budget.bills];
    persist({
      ...budget,
      user_id: userId,
      bills: nextBills
    })
      .then(() => {
        if (nextBills.every((item) => isBillFullyPaid(item))) {
          showCelebration("All bills covered", "Every bill this week is paid or cleared.");
        }
      })
      .catch(() => setSyncMessage("Saved locally. Sync failed."));
  }

  function togglePaid(id: string) {
    patchBill(id, (item) => {
      if (isBillFullyPaid(item)) {
        void hapticWarning();
        return { ...item, paid: false, paidAmount: 0 };
      }
      void hapticSuccess();
      return { ...item, paid: true, paidAmount: item.amount };
    });
  }

  function openPartialPay(item: BudgetItem) {
    setPartialPayBill(item);
    setPartialPayAmount(String(billAmountRemaining(item)));
  }

  function savePartialPayment() {
    if (!partialPayBill) {
      return;
    }
    const payment = toAmount(partialPayAmount);
    if (payment <= 0) {
      Alert.alert("Invalid amount", "Enter how much you paid toward this bill.");
      return;
    }
    const id = partialPayBill.id;
    patchBill(id, (item) => {
      const nextPaid = Math.min(item.amount, billAmountPaid(item) + payment);
      return { ...item, paidAmount: nextPaid, paid: nextPaid >= item.amount };
    });
    void hapticSuccess();
    setPartialPayBill(null);
    setPartialPayAmount("");
  }

  async function toggleBalanceGlance() {
    if (!budget) {
      return;
    }
    setGlanceBusy(true);
    try {
      if (glanceEnabled) {
        await disableBalanceGlance();
        setGlanceEnabled(false);
        Alert.alert("Balance glance off", "The persistent balance notification was removed.");
        return;
      }
      const remaining = snapshotRemaining(budget);
      const result = await enableBalanceGlance(remaining, formatWeekRange(budget.week_start));
      if (result.enabled) {
        setGlanceEnabled(true);
      }
      Alert.alert(result.enabled ? "Balance glance on" : "Could not enable", result.message);
    } catch (err) {
      console.error("Balance glance failed", err);
      Alert.alert("Balance glance failed", "Could not update the notification.");
    } finally {
      setGlanceBusy(false);
    }
  }

  function applyTemplate(templateId: BudgetTemplateId) {
    if (!budget) {
      return;
    }
    const spec = budgetTemplateList.find((item) => item.id === templateId);
    const next = applyBudgetTemplate(budget, templateId);
    persist(next)
      .then(() => {
        Alert.alert("Starter added", `${spec?.label ?? "Template"} bills and limits were added to this week. Adjust amounts to match your real life.`);
      })
      .catch(() => setSyncMessage("Saved locally. Sync failed."));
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
    const cleanFirstName = cleanName(firstName);
    const cleanLastName = cleanName(lastName);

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
    if (authMode === "register" && !cleanFirstName) {
      setAuthError("First name is required.");
      return;
    }
    if (authMode === "register" && !cleanLastName) {
      setAuthError("Last name is required.");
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
      lastAuthActionRef.current = authMode;
      const { data, error } =
        authMode === "register"
          ? await supabase.auth.signUp({
              email: cleanEmail,
              password: cleanPassword,
              options: {
                data: {
                  first_name: cleanFirstName,
                  last_name: cleanLastName
                }
              }
            })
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

      if (data.session) {
        if (authMode === "register") {
          const nextProfile = { first_name: cleanFirstName, last_name: cleanLastName };
          await supabase.from("profiles").upsert({
            id: data.session.user.id,
            email: cleanEmail,
            first_name: cleanFirstName,
            last_name: cleanLastName
          });
          setFirstName("");
          setLastName("");
          setProfile(nextProfile);
          setGreeting(`Hi ${profileDisplayName(nextProfile, cleanEmail)}`);
        } else {
          await loadProfile(data.session, "welcome");
        }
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
      setProfile(null);
      setGreeting("");
      setActiveTab("home");
      setAuthMode("login");
      setAuthError("");
      setSyncMessage("Signed out. Saved on this phone.");
    } catch (err) {
      console.error("Sign out failed", err);
      Alert.alert("Sign out failed", "Could not sign out. Try again.");
    }
  }

  async function sendPasswordReset() {
    const cleanEmail = email.trim().toLowerCase();
    setAuthError("");
    if (!supabase) {
      setAuthError("Supabase is not configured for this build.");
      return;
    }
    if (!isValidEmail(cleanEmail)) {
      setAuthError("Enter your account email first.");
      return;
    }
    setAuthBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: Linking.createURL(resetPasswordPath)
      });
      if (error) {
        setAuthError(error.message);
        return;
      }
      Alert.alert("Reset email sent", "Open the email link to return to SmartKwarta and set a new password.");
    } catch (err) {
      console.error("Password reset failed", err);
      setAuthError("Could not send reset email. Check your connection and try again.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function updateProfileDetails(nextFirstName: string, nextLastName: string, nextEmail: string) {
    if (!session || !supabase) {
      return;
    }
    const cleanFirst = cleanName(nextFirstName);
    const cleanLast = cleanName(nextLastName);
    const cleanEmail = nextEmail.trim().toLowerCase();
    if (!cleanFirst || !cleanLast || !isValidEmail(cleanEmail)) {
      Alert.alert("Check profile", "First name, last name, and a valid email are required.");
      return;
    }
    setProfileSaving(true);
    try {
      const { error: authErrorResult } = await supabase.auth.updateUser({
        email: cleanEmail,
        data: { first_name: cleanFirst, last_name: cleanLast }
      });
      if (authErrorResult) {
        Alert.alert("Profile update failed", authErrorResult.message);
        return;
      }
      const { error: profileError } = await supabase.from("profiles").upsert({
        id: session.user.id,
        email: cleanEmail,
        first_name: cleanFirst,
        last_name: cleanLast
      });
      if (profileError) {
        Alert.alert("Profile update failed", profileError.message);
        return;
      }
      const nextProfile = { first_name: cleanFirst, last_name: cleanLast };
      setProfile(nextProfile);
      setGreeting(`Welcome back, ${profileDisplayName(nextProfile, cleanEmail)}`);
      Alert.alert("Profile saved", cleanEmail !== session.user.email ? "Check your email to confirm the new address." : "Your profile details were updated.");
    } catch (err) {
      console.error("Profile update failed", err);
      Alert.alert("Profile update failed", "Could not update your profile. Try again.");
    } finally {
      setProfileSaving(false);
    }
  }

  async function changePassword(nextPassword: string) {
    if (!supabase) {
      return;
    }
    if (nextPassword.trim().length < 6) {
      Alert.alert("Password too short", "Use at least 6 characters.");
      return;
    }
    setPasswordSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: nextPassword.trim() });
      if (error) {
        Alert.alert("Password update failed", error.message);
        return;
      }
      Alert.alert("Password changed", "Use your new password the next time you log in.");
    } catch (err) {
      console.error("Password update failed", err);
      Alert.alert("Password update failed", "Could not change your password. Try again.");
    } finally {
      setPasswordSaving(false);
    }
  }

  async function saveResetPassword() {
    await changePassword(resetPasswordValue);
    setResetPasswordValue("");
    setResetPasswordOpen(false);
  }

  async function exportBudget() {
    if (!budget) {
      return;
    }
    const filename = `smartkwarta-${budget.week_start}.csv`;
    const csv = makeExportCsv(budget);
    try {
      if (Platform.OS === "web" || !FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync())) {
        Alert.alert("Weekly budget export", makeExportText(budget));
        return;
      }
      const uri = `${FileSystem.cacheDirectory}${filename}`;
      await FileSystem.writeAsStringAsync(uri, csv, { encoding: FileSystem.EncodingType.UTF8 });
      await Sharing.shareAsync(uri, {
        mimeType: "text/csv",
        dialogTitle: "Export SmartKwarta CSV",
        UTI: "public.comma-separated-values-text"
      });
    } catch (err) {
      console.error("Export failed", err);
      Alert.alert("Export failed", "Could not create the CSV file. Showing the text summary instead.", [
        { text: "OK", onPress: () => Alert.alert("Weekly budget export", makeExportText(budget)) }
      ]);
    }
  }

  async function syncPendingChanges() {
    const result = await retryPendingSync();
    setPendingSyncCount(result.remaining);
    setSyncMessage(result.remaining > 0 ? `${result.remaining} change${result.remaining === 1 ? "" : "s"} pending sync` : "Synced to Supabase");
    Alert.alert("Sync status", result.remaining > 0 ? `${result.synced} synced. ${result.remaining} still pending.` : "All pending changes are synced.");
  }

  async function enableBillReminders() {
    if (!budget) {
      return;
    }
    setRemindersBusy(true);
    try {
      const permission = await Notifications.requestPermissionsAsync();
      if (!permission.granted) {
        Alert.alert("Reminders disabled", "Allow notifications in Android settings to receive bill reminders.");
        return;
      }
      await Notifications.cancelAllScheduledNotificationsAsync();
      let scheduled = 0;
      for (const bill of budget.bills.filter((item) => !isBillFullyPaid(item))) {
        const { tomorrow, due } = notificationDatesForBill(budget.week_start, bill);
        if (tomorrow) {
          await Notifications.scheduleNotificationAsync({
            content: { title: "Bill due tomorrow", body: `${bill.title} (${billScheduleLabel(bill)}). Amount: ${money.format(bill.amount)}.` },
            trigger: tomorrow
          });
          scheduled += 1;
        }
        if (due) {
          await Notifications.scheduleNotificationAsync({
            content: { title: "Bill due today", body: `${bill.title} is due today. Amount: ${money.format(bill.amount)}.` },
            trigger: due
          });
          scheduled += 1;
        }
      }
      Alert.alert("Bill reminders ready", scheduled > 0 ? `${scheduled} reminders scheduled for this week.` : "No upcoming unpaid bills need reminders this week.");
    } catch (err) {
      console.error("Reminder setup failed", err);
      Alert.alert("Reminder setup failed", "Could not schedule bill reminders on this device.");
    } finally {
      setRemindersBusy(false);
    }
  }

  if (loading || !budget) {
    return (
      <ImageBackground source={coverImage} resizeMode="cover" style={styles.loadingBackground} imageStyle={styles.backgroundImage}>
        <View style={styles.backgroundWash} />
        <SafeAreaView style={styles.loading}>
          <Image source={logoImage} style={styles.loadingLogo} resizeMode="contain" />
          <ActivityIndicator size="large" color="#0EA5E9" />
          <Text style={styles.loadingText}>Preparing SmartKwarta</Text>
        </SafeAreaView>
      </ImageBackground>
    );
  }

  if (pinEnabled && locked) {
    return <LockScreen onUnlock={() => setLocked(false)} />;
  }

  if (isSupabaseConfigured && !session) {
    return (
      <>
        <AuthScreen
          authMode={authMode}
          firstName={firstName}
          lastName={lastName}
          email={email}
          password={password}
          confirmPassword={confirmPassword}
          authError={authError}
          authBusy={authBusy}
          onAuthMode={setAuthMode}
          onFirstName={(value) => {
            setAuthError("");
            setFirstName(value);
          }}
          onLastName={(value) => {
            setAuthError("");
            setLastName(value);
          }}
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
          onForgotPassword={sendPasswordReset}
        />
        <ResetPasswordModal visible={resetPasswordOpen} value={resetPasswordValue} busy={passwordSaving} onValue={setResetPasswordValue} onClose={() => setResetPasswordOpen(false)} onSave={saveResetPassword} />
      </>
    );
  }

  return (
    <ImageBackground source={coverImage} resizeMode="cover" style={styles.background} imageStyle={styles.backgroundImage}>
      <View style={styles.backgroundWash} />
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="dark" />
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={Platform.OS === "android" ? 24 : 0} style={styles.keyboard}>
          <View style={styles.appShell}>
          <DrawerNav open={drawerOpen} setOpen={setDrawerOpen} activeTab={activeTab} setActiveTab={setActiveTab} tabs={tabs} />
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Header
              weekStart={budget.week_start}
              greeting={greeting}
              saving={saving}
              syncMessage={syncMessage}
              remaining={totals.remaining}
              onPrevious={() => openWeek(addWeeks(weekStart, -1))}
              onThisWeek={() => openWeek(startOfWeek())}
              onNext={() => openWeek(addWeeks(weekStart, 1))}
              onOpenDrawer={() => setDrawerOpen(true)}
            />

            {weekStart !== startOfWeek() ? (
              <View style={styles.weekBanner}>
                <Text style={styles.weekBannerText}>Viewing {formatWeekRange(weekStart)}. Expenses and bills save to this week.</Text>
                <Pressable onPress={() => openWeek(startOfWeek())} accessibilityRole="button" accessibilityLabel="Go to current week">
                  <Text style={styles.linkText}>Go to this week</Text>
                </Pressable>
              </View>
            ) : null}

            {!budget.onboarded ? (
              <Onboarding
                onAddIncome={() => openEntryModal("income")}
                onAddBill={() => openEntryModal("bill")}
                onApplyTemplate={applyTemplate}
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
                  bills={billsDueThisWeek}
                  upcomingBills={upcomingBills}
                  weekCalendar={weekCalendar}
                  weekComparison={weekComparison}
                  showWeeklyReview={showWeeklyReview}
                  paidBillCount={budget.bills.filter((item) => isBillFullyPaid(item)).length}
                  billCount={budget.bills.length}
                  savingsStreak={savingsStreak.count}
                  topCategory={[...categoryUsage].sort((a, b) => b.spent - a.spent)[0]}
                  categoryUsage={categoryUsage}
                  onQuickAdd={openEntryModal}
                  onTogglePaid={togglePaid}
                  onPartialPay={openPartialPay}
                  weekStart={budget.week_start}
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
                <BillsScreen
                  weekBills={billsDueThisWeek}
                  monthBills={billsDueThisMonth}
                  weekCalendar={weekCalendar}
                  weekStart={budget.week_start}
                  onAdd={() => openEntryModal("bill")}
                  onEdit={openEntryModal}
                  onRemove={removeItem}
                  onTogglePaid={togglePaid}
                  onPartialPay={openPartialPay}
                  onApplyTemplate={applyTemplate}
                />
              ) : null}

              {activeTab === "month" ? (
                <MonthScreen
                  viewMonth={viewMonth}
                  weeklyTotals={totals}
                  monthlyTotals={monthlyTotals}
                  bills={monthBillsForView}
                  categoryUsage={monthlyCategoryUsage}
                  weeksCount={monthlyBudgets.length}
                  loading={monthlyLoading}
                  onQuickAdd={openEntryModal}
                  onPrevMonth={() => setViewMonth((current) => shiftMonth(current, -1))}
                  onNextMonth={() => setViewMonth((current) => shiftMonth(current, 1))}
                />
              ) : null}

              {activeTab === "insights" ? (
                <InsightsScreen
                  categoryUsage={categoryUsage}
                  dailyTotals={dailyTotals}
                  totals={totals}
                  weekComparison={weekComparison}
                  savingsStreak={savingsStreak.count}
                  onLimitChange={updateCategoryLimit}
                />
              ) : null}

              {activeTab === "settings" ? (
                <SettingsScreen
                  budget={budget}
                  session={session}
                  profile={profile}
                  onSignOut={signOut}
                  onUpdate={updateBudget}
                  onProfileSave={updateProfileDetails}
                  onChangePassword={changePassword}
                  onExport={exportBudget}
                  onSyncPending={syncPendingChanges}
                  onEnableReminders={enableBillReminders}
                  onApplyTemplate={applyTemplate}
                  onPinEnabledChange={setPinEnabled}
                  onToggleBalanceGlance={toggleBalanceGlance}
                  glanceEnabled={glanceEnabled}
                  glanceBusy={glanceBusy}
                  profileSaving={profileSaving}
                  passwordSaving={passwordSaving}
                  pendingSyncCount={pendingSyncCount}
                  remindersBusy={remindersBusy}
                />
              ) : null}
            </Animated.View>
          </ScrollView>

          <BottomTabs activeTab={activeTab} setActiveTab={setActiveTab} tabs={tabs} />

          {deleted ? (
            <View style={styles.undoBar}>
              <Text style={styles.undoText}>Removed {deleted.item.title}</Text>
              <Pressable onPress={undoDelete} accessibilityRole="button" accessibilityLabel="Undo remove" hitSlop={8}>
                <Text style={styles.undoAction}>Undo</Text>
              </Pressable>
            </View>
          ) : null}

          <Pressable style={styles.fab} onPress={() => openEntryModal("expense")} accessibilityRole="button" accessibilityLabel="Add expense" android_ripple={{ color: "#FED7AA", borderless: false }}>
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
          billFrequency={entryBillFrequency}
          dueDayOfMonth={entryDueDayOfMonth}
          recurring={entryRecurring}
          onTitle={setEntryTitle}
          onAmount={setEntryAmount}
          onCategory={(value) => {
            setEntryCategory(value);
            if (modalKind === "bill") {
              setEntryBillFrequency(defaultBillFrequency(value));
              setEntryDueDayOfMonth(String(defaultDueDayOfMonth(value)));
            }
          }}
          onDay={setEntryDay}
          onBillFrequency={setEntryBillFrequency}
          onDueDayOfMonth={setEntryDueDayOfMonth}
          onRecurring={setEntryRecurring}
          onKind={(kind) => {
            setModalKind(kind);
            const nextCategory = categoryOptions(kind)[0];
            setEntryCategory(nextCategory);
            if (kind === "bill") {
              setEntryBillFrequency(defaultBillFrequency(nextCategory));
              setEntryDueDayOfMonth(String(defaultDueDayOfMonth(nextCategory)));
            }
          }}
          onClose={() => setModalOpen(false)}
          onSave={saveEntry}
        />
        <ResetPasswordModal visible={resetPasswordOpen} value={resetPasswordValue} busy={passwordSaving} onValue={setResetPasswordValue} onClose={() => setResetPasswordOpen(false)} onSave={saveResetPassword} />
        <ConfirmDeleteModal
          target={confirmDelete}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={(target) => {
            setConfirmDelete(null);
            performRemove(target.kind, target.item);
          }}
        />
        <PartialPayModal
          bill={partialPayBill}
          amount={partialPayAmount}
          onAmount={setPartialPayAmount}
          onClose={() => {
            setPartialPayBill(null);
            setPartialPayAmount("");
          }}
          onSave={savePartialPayment}
        />
        <CelebrationOverlay celebration={celebration} anim={celebrationAnim} />
      </SafeAreaView>
    </ImageBackground>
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
          <View style={styles.drawerBrand}>
            <Image source={logoImage} style={styles.drawerLogo} resizeMode="contain" />
            <Text style={styles.drawerEyebrow}>Created by KRST</Text>
            <Text style={styles.drawerTitle}>SmartKwarta</Text>
          </View>
          <Pressable style={styles.iconButtonGhost} onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close menu" android_ripple={{ color: "#E0F2FE", borderless: false }} hitSlop={4}>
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
              android_ripple={{ color: '#BAE6FD', borderless: false }}
              accessibilityRole="button"
              accessibilityLabel={`Open ${tab.label}`}
              accessibilityState={{ selected: activeTab === tab.key }}
            >
              <MaterialCommunityIcons name={tabIcons[tab.key]} size={21} color={activeTab === tab.key ? "#0F766E" : "#64748B"} />
              <Text style={[styles.drawerTabText, activeTab === tab.key && styles.drawerTabTextActive]}>{tab.label}</Text>
            </Pressable>
        ))}
      </Animated.View>
      {open ? <Pressable style={styles.drawerOverlay} onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close menu overlay" /> : null}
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
            android_ripple={{ color: active ? "#7DD3FC" : "#E0F2FE", borderless: false }}
            accessibilityRole="button"
            accessibilityLabel={`Open ${tab.label}`}
            accessibilityState={{ selected: active }}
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
  firstName,
  lastName,
  email,
  password,
  confirmPassword,
  authError,
  authBusy,
  onAuthMode,
  onFirstName,
  onLastName,
  onEmail,
  onPassword,
  onConfirmPassword,
  onAuthenticate,
  onForgotPassword
}: {
  authMode: AuthMode;
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  confirmPassword: string;
  authError: string;
  authBusy: boolean;
  onAuthMode: (mode: AuthMode) => void;
  onFirstName: (value: string) => void;
  onLastName: (value: string) => void;
  onEmail: (value: string) => void;
  onPassword: (value: string) => void;
  onConfirmPassword: (value: string) => void;
  onAuthenticate: () => void;
  onForgotPassword: () => void;
}) {
  const isRegister = authMode === "register";
  const showFirstNameError = Boolean(authError) && isRegister && !cleanName(firstName);
  const showLastNameError = Boolean(authError) && isRegister && !cleanName(lastName);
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
    <ImageBackground source={coverImage} resizeMode="cover" style={styles.authBackground} imageStyle={styles.backgroundImage}>
      <View style={styles.authBackgroundWash} />
      <SafeAreaView style={styles.authSafeArea}>
        <StatusBar style="dark" />
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={Platform.OS === "android" ? 24 : 0} style={styles.keyboard}>
          <ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled">
            <View style={styles.authBrandBlock}>
              <View style={styles.authLogoShell}>
                <Image source={logoImage} style={styles.authLogo} resizeMode="contain" />
              </View>
              <Text style={styles.authBrandSubtitle}>Your personal budget companion</Text>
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
                  <MaterialCommunityIcons name={isRegister ? "account-plus-outline" : "login-variant"} size={24} color="#0EA5E9" />
                </View>
                <View style={styles.authHeroCopy}>
                  <Text style={styles.authScreenTitle}>{isRegister ? "Register" : "Log in"}</Text>
                  <Text style={styles.authHeroText}>
                    {isRegister ? "Create an email account to sync your weekly budget." : "Use your email account to open your dashboard."}
                  </Text>
                </View>
              </View>

              {isRegister ? (
                <>
                  <TextInput value={firstName} onChangeText={onFirstName} placeholder="First name *" placeholderTextColor="#94A3B8" autoCapitalize="words" autoComplete="given-name" textContentType="givenName" returnKeyType="next" underlineColorAndroid="transparent" style={[styles.input, showFirstNameError && styles.inputError]} />
                  <TextInput value={lastName} onChangeText={onLastName} placeholder="Last name *" placeholderTextColor="#94A3B8" autoCapitalize="words" autoComplete="family-name" textContentType="familyName" returnKeyType="next" underlineColorAndroid="transparent" style={[styles.input, showLastNameError && styles.inputError]} />
                </>
              ) : null}
              <TextInput value={email} onChangeText={onEmail} placeholder="Email address *" placeholderTextColor="#94A3B8" keyboardType="email-address" inputMode="email" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" returnKeyType="next" underlineColorAndroid="transparent" style={[styles.input, showEmailError && styles.inputError]} />
              <TextInput value={password} onChangeText={onPassword} placeholder="Password *" placeholderTextColor="#94A3B8" secureTextEntry autoCapitalize="none" autoComplete={isRegister ? "new-password" : "password"} textContentType={isRegister ? "newPassword" : "password"} returnKeyType={isRegister ? "next" : "done"} underlineColorAndroid="transparent" style={[styles.input, showPasswordError && styles.inputError]} />
              {isRegister ? (
                <TextInput value={confirmPassword} onChangeText={onConfirmPassword} placeholder="Confirm password *" placeholderTextColor="#94A3B8" secureTextEntry autoCapitalize="none" autoComplete="new-password" textContentType="newPassword" returnKeyType="done" underlineColorAndroid="transparent" style={[styles.input, showConfirmError && styles.inputError]} />
              ) : null}
              {authError ? (
                <View style={styles.formErrorBox}>
                  <MaterialCommunityIcons name="alert-circle-outline" size={18} color="#BE123C" />
                  <Text style={styles.formErrorText}>{authError}</Text>
                </View>
              ) : null}

            <ButtonText label={authBusy ? "Please wait..." : isRegister ? "Create account" : "Log in"} onPress={onAuthenticate} disabled={authBusy} />
            {!isRegister ? (
              <Pressable onPress={onForgotPassword} accessibilityRole="button" accessibilityLabel="Send password reset email" hitSlop={8}>
                <Text style={styles.linkTextCenter}>Forgot password?</Text>
              </Pressable>
            ) : null}
            </Animated.View>

            <View style={styles.authSwitchCard}>
              <Text style={styles.authSwitchText}>{isRegister ? "Already have an account?" : "New to SmartKwarta?"}</Text>
              <ButtonText
                label={isRegister ? "Go to login" : "Create account"}
                onPress={() => {
                  onAuthMode(isRegister ? "login" : "register");
                  if (isRegister) {
                    onFirstName("");
                    onLastName("");
                  }
                }}
                secondary
              />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </ImageBackground>
  );
}

function Header({
  weekStart,
  greeting,
  saving,
  syncMessage,
  remaining,
  onPrevious,
  onThisWeek,
  onNext,
  onOpenDrawer
}: {
  weekStart: string;
  greeting: string;
  saving: boolean;
  syncMessage: string;
  remaining: number;
  onPrevious: () => void;
  onThisWeek: () => void;
  onNext: () => void;
  onOpenDrawer: () => void;
}) {
  return (
    <>
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <Pressable style={styles.headerMenuButton} onPress={onOpenDrawer} android_ripple={{ color: '#BAE6FD', borderless: false }} accessibilityRole="button" accessibilityLabel="Open menu">
            <MaterialCommunityIcons name="menu" size={22} color="#FFFFFF" />
          </Pressable>
          <View style={styles.syncPill}>
            <MaterialCommunityIcons name={saving ? "cloud-sync-outline" : "cloud-check-outline"} size={15} color="#075985" />
            <Text style={styles.syncText}>{saving ? "Saving..." : syncMessage}</Text>
          </View>
        </View>
        <View style={styles.brandHero}>
          <Image source={coverImage} style={styles.brandHeroImage} resizeMode="cover" />
          <View style={styles.brandHeroTint} />
          <View style={styles.brandHeroTop}>
            <View style={styles.brandLogoShell}>
              <Image source={logoImage} style={styles.brandLogo} resizeMode="contain" />
            </View>
            <View style={styles.brandCopy}>
              <Text style={styles.title}>SmartKwarta</Text>
              <Text style={styles.creatorText}>{greeting || "Weekly money planner"}</Text>
              {greeting ? <Text style={styles.greetingBalance}>You have {money.format(remaining)} left this week.</Text> : null}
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

function Onboarding({
  onAddIncome,
  onAddBill,
  onApplyTemplate,
  onFinish
}: {
  onAddIncome: () => void;
  onAddBill: () => void;
  onApplyTemplate: (templateId: BudgetTemplateId) => void;
  onFinish: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  return (
    <View style={[styles.sectionAccent, styles.onboardCard]} accessible accessibilityLabel="Onboarding setup">
      <View style={styles.onboardHeader}>
        <Text style={styles.sectionTitle}>Quick setup</Text>
        <Pressable android_ripple={{ color: '#BAE6FD', borderless: false }} onPress={() => setExpanded(!expanded)} accessibilityRole="button" accessibilityLabel={expanded ? 'Collapse onboarding' : 'Expand onboarding'} hitSlop={8}>
          <Text style={styles.linkText}>{expanded ? 'Hide' : 'Show'}</Text>
        </Pressable>
      </View>
      {expanded ? (
        <>
          <Text style={styles.emptyText}>Follow the setup path once, or start from a template for your situation.</Text>
          <TemplatePicker onApply={onApplyTemplate} />
          <View style={styles.onboardSteps}>
            <SetupStep index="1" text="Income" detail="Add salary, allowance, or any money coming in." />
            <SetupStep index="2" text="Bills" detail="Add fixed bills and mark items that repeat." />
            <SetupStep index="3" text="Savings goal" detail="Set save-first money in Settings." />
            <SetupStep index="4" text="Weekly budget ready" detail="Use the daily lane and month tab to stay on track." />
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

function TemplatePicker({ onApply, compact }: { onApply: (templateId: BudgetTemplateId) => void; compact?: boolean }) {
  return (
    <View style={[styles.templateCard, compact && styles.templateCardCompact]}>
      <Text style={styles.sectionTitle}>{compact ? "Starter templates" : "Pick a starter"}</Text>
      {!compact ? <Text style={styles.emptyText}>Adds sample income, bills, and limits. You can edit amounts after.</Text> : null}
      <View style={styles.templateGrid}>
        {budgetTemplateList.map((template) => (
          <Pressable
            key={template.id}
            style={styles.templateButton}
            onPress={() => onApply(template.id)}
            accessibilityRole="button"
            accessibilityLabel={`Apply ${template.label} template`}
            android_ripple={{ color: "#DBEAFE", borderless: false }}
          >
            <Text style={styles.templateButtonTitle}>{template.label}</Text>
            <Text style={styles.templateButtonDetail}>{template.detail}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function BillWeekCalendar({ cells }: { cells: ReturnType<typeof buildWeekCalendar> }) {
  return (
    <View style={styles.calendarCard}>
      <Text style={styles.sectionTitle}>Bill calendar</Text>
      <Text style={styles.emptyText}>Dots show unpaid bills on each day this week.</Text>
      <View style={styles.calendarRow}>
        {cells.map((cell) => (
          <View key={cell.shortDay} style={[styles.calendarCell, cell.isToday && styles.calendarCellToday]}>
            <Text style={[styles.calendarDay, cell.isToday && styles.calendarDayToday]}>{cell.shortDay}</Text>
            <Text style={[styles.calendarDate, cell.isToday && styles.calendarDayToday]}>{cell.dateLabel}</Text>
            <View style={styles.calendarDots}>
              {cell.bills.length === 0 ? <View style={styles.calendarDotEmpty} /> : null}
              {cell.bills.slice(0, 3).map((bill) => (
                <View key={bill.id} style={[styles.calendarDot, bill.paid && styles.calendarDotPaid]} />
              ))}
            </View>
            {cell.bills.length > 0 ? <Text style={styles.calendarBillCount}>{cell.bills.length}</Text> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

function SetupStep({ index, text, detail }: { index: string; text: string; detail: string }) {
  return (
    <View style={styles.setupStep}>
      <View style={styles.setupStepIndex}>
        <Text style={styles.setupStepIndexText}>{index}</Text>
      </View>
      <View style={styles.setupStepCopy}>
        <Text style={styles.setupStepText}>{text}</Text>
        <Text style={styles.setupStepDetail}>{detail}</Text>
      </View>
    </View>
  );
}

function HomeScreen({
  totals,
  insights,
  bills,
  upcomingBills,
  weekCalendar,
  topCategory,
  categoryUsage,
  onQuickAdd,
  onTogglePaid,
  onPartialPay,
  weekComparison,
  showWeeklyReview,
  paidBillCount,
  billCount,
  savingsStreak,
  weekStart
}: {
  totals: { income: number; bills: number; expenses: number; savings: number; monthlyReserve: number; remaining: number; dailyAllowance: number; usedPercent: number };
  insights: string[];
  bills: BudgetItem[];
  upcomingBills: { bill: BudgetItem; due: Date }[];
  weekCalendar: ReturnType<typeof buildWeekCalendar>;
  weekComparison: ReturnType<typeof compareWeeks> | null;
  showWeeklyReview: boolean;
  paidBillCount: number;
  billCount: number;
  savingsStreak: number;
  topCategory?: { name: string; spent: number };
  categoryUsage: { name: string; spent: number; limit: number; percent: number; over: boolean }[];
  onQuickAdd: (kind: ItemKind) => void;
  onTogglePaid: (id: string) => void;
  onPartialPay: (item: BudgetItem) => void;
  weekStart: string;
}) {
  const dueBills = bills.filter((bill) => !isBillFullyPaid(bill)).slice(0, 3);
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
      {showWeeklyReview ? (
        <WeeklyReviewCard totals={totals} weekComparison={weekComparison} paidBillCount={paidBillCount} billCount={billCount} />
      ) : null}
      <View style={styles.balancePanel}>
        <View style={styles.panelTopRow}>
          <Text style={styles.panelLabel}>Money remaining</Text>
          <View style={[styles.statusChip, status.tone === "danger" && styles.statusChipDanger, status.tone === "warning" && styles.statusChipWarning]}>
            <Text style={[styles.statusChipText, status.tone === "danger" && styles.statusChipTextDanger, status.tone === "warning" && styles.statusChipTextWarning]}>{status.label}</Text>
          </View>
        </View>
        <Text style={[styles.remaining, totals.remaining < 0 && styles.dangerText]}>{money.format(totals.remaining)}</Text>
        <Text style={styles.panelSubtext}>{status.detail}</Text>
        {savingsStreak >= 2 ? (
          <View style={styles.streakBadge}>
            <MaterialCommunityIcons name="fire" size={16} color="#EA580C" />
            <Text style={styles.streakBadgeText}>{savingsStreak} week streak on track</Text>
          </View>
        ) : null}
        <AnimatedProgressBar percent={totals.usedPercent} danger={totals.remaining < 0} />
        {totals.monthlyReserve > 0 ? (
          <View style={styles.reserveCard}>
            <MaterialCommunityIcons name="shield-check-outline" size={18} color="#0369A1" />
            <View style={styles.pulseTextBlock}>
              <Text style={styles.reserveLabel}>Reserved for monthly bills</Text>
              <Text style={styles.reserveValue}>{money.format(totals.monthlyReserve)} set aside this week</Text>
            </View>
          </View>
        ) : null}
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

      <BillWeekCalendar cells={weekCalendar} />

      <View style={styles.quickGrid}>
        <ButtonText label="Expense" onPress={() => onQuickAdd("expense")} />
        <ButtonText label="Bill" onPress={() => onQuickAdd("bill")} secondary />
        <ButtonText label="Income" onPress={() => onQuickAdd("income")} secondary />
      </View>

      {upcomingBills.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Coming in 7 days</Text>
          <Text style={styles.emptyText}>Bills due soon that are not on this week's due list yet.</Text>
          {upcomingBills.slice(0, 4).map(({ bill, due }) => (
            <View key={`${billTemplateKey(bill)}-${due.toISOString()}`} style={styles.upcomingRow}>
              <View style={styles.upcomingCopy}>
                <Text style={styles.itemTitle}>{bill.title}</Text>
                <Text style={styles.itemMeta}>{billScheduleLabel(bill)} - {formatUpcomingDue(due)}</Text>
              </View>
              <Text style={styles.itemAmount}>{money.format(bill.amount)}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Due this week</Text>
        {dueBills.length === 0 ? (
          <EmptyAction text="No weekly or monthly bills due this week." action="Add bill" onPress={() => onQuickAdd("bill")} />
        ) : null}
        {dueBills.map((bill) => (
          <ItemRow key={bill.id} item={bill} kind="bill" weekStart={weekStart} onTogglePaid={onTogglePaid} onPartialPay={onPartialPay} />
        ))}
      </View>
    </>
  );
}

function WeekCompareCard({ rows }: { rows: ReturnType<typeof compareWeeks> }) {
  return (
    <View style={styles.visualCard}>
      <Text style={styles.sectionTitle}>Vs last week</Text>
      <Text style={styles.emptyText}>Positive remaining delta means you finished with more than last week.</Text>
      {rows.map((row) => (
        <View key={row.label} style={styles.compareRow}>
          <View style={styles.upcomingCopy}>
            <Text style={styles.itemTitle}>{row.label}</Text>
            <Text style={styles.itemMeta}>Now {money.format(row.current)} · was {money.format(row.previous)}</Text>
          </View>
          <Text style={[styles.compareDelta, row.delta > 0 && styles.compareDeltaUp, row.delta < 0 && styles.compareDeltaDown]}>
            {row.delta >= 0 ? "+" : ""}
            {money.format(row.delta)}
          </Text>
        </View>
      ))}
    </View>
  );
}

function PartialPayModal({
  bill,
  amount,
  onAmount,
  onClose,
  onSave
}: {
  bill: BudgetItem | null;
  amount: string;
  onAmount: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!bill) {
    return null;
  }
  const remaining = billAmountRemaining(bill);
  return (
    <Modal visible={Boolean(bill)} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.sectionTitle}>Partial payment</Text>
          <Text style={styles.emptyText}>
            {bill.title} · {money.format(remaining)} still due of {money.format(bill.amount)}
          </Text>
          <TextInput
            value={amount}
            onChangeText={onAmount}
            placeholder="Amount paid now"
            placeholderTextColor="#94A3B8"
            keyboardType="numeric"
            inputMode="decimal"
            underlineColorAndroid="transparent"
            style={styles.input}
          />
          <QuickAmountChips onSelect={(value) => onAmount(String(Math.min(remaining, value)))} />
          <ButtonText label="Record payment" onPress={onSave} />
          <ButtonText label="Cancel" onPress={onClose} secondary />
        </View>
      </View>
    </Modal>
  );
}

function WeeklyReviewCard({
  totals,
  weekComparison,
  paidBillCount,
  billCount
}: {
  totals: { income: number; expenses: number; remaining: number; savings: number };
  weekComparison: ReturnType<typeof compareWeeks> | null;
  paidBillCount: number;
  billCount: number;
}) {
  const remainingDelta = weekComparison?.find((row) => row.label === "Remaining")?.delta;
  return (
    <View style={styles.reviewCard}>
      <View style={styles.recommendHeader}>
        <MaterialCommunityIcons name="clipboard-check-outline" size={20} color="#0F766E" />
        <Text style={styles.recommendTitle}>Weekly review</Text>
      </View>
      <Text style={styles.emptyText}>Week is ending. Here is your snapshot before the next week starts.</Text>
      <View style={styles.metricsRowLight}>
        <StatBox label="Income" value={money.format(totals.income)} />
        <StatBox label="Spent" value={money.format(totals.expenses)} />
        <StatBox label="Left" value={money.format(totals.remaining)} />
      </View>
      <Text style={styles.recommendText}>
        Bills covered: {paidBillCount}/{billCount || 0}. Savings goal: {money.format(totals.savings)}.
        {remainingDelta !== undefined ? ` Remaining vs last week: ${remainingDelta >= 0 ? "+" : ""}${money.format(remainingDelta)}.` : ""}
      </Text>
    </View>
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
        {incomeEntries.length === 0 ? <EmptyAction text="Add salary, allowance, or side income." action="Add income" onPress={() => onAdd("income")} /> : null}
        {incomeEntries.map((item) => (
          <ItemRow key={item.id} item={item} kind="income" onEdit={() => onEdit("income", item)} onRemove={() => onRemove("income", item.id)} />
        ))}
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Expenses</Text>
        <TextInput value={search} onChangeText={onSearch} placeholder="Search expenses" placeholderTextColor="#94A3B8" returnKeyType="search" underlineColorAndroid="transparent" style={styles.input} />
        <OptionRow values={["All", ...expenseCategories]} selected={filterCategory} onSelect={onFilter} compact />
        {expenses.length === 0 ? <EmptyAction text="No matching expenses yet." action="Add expense" onPress={() => onAdd("expense")} /> : null}
        {expenses.map((item) => (
          <ItemRow key={item.id} item={item} kind="expense" onEdit={() => onEdit("expense", item)} onRemove={() => onRemove("expense", item.id)} />
        ))}
      </View>
    </>
  );
}

function BillsScreen({
  weekBills,
  monthBills,
  weekCalendar,
  weekStart,
  onAdd,
  onEdit,
  onRemove,
  onTogglePaid,
  onPartialPay,
  onApplyTemplate
}: {
  weekBills: BudgetItem[];
  monthBills: BudgetItem[];
  weekCalendar: ReturnType<typeof buildWeekCalendar>;
  weekStart: string;
  onAdd: () => void;
  onEdit: (kind: ItemKind, item: BudgetItem) => void;
  onRemove: (kind: ItemKind, id: string) => void;
  onTogglePaid: (id: string) => void;
  onPartialPay: (item: BudgetItem) => void;
  onApplyTemplate: (templateId: BudgetTemplateId) => void;
}) {
  return (
    <>
      <BillWeekCalendar cells={weekCalendar} />
      <TemplatePicker onApply={onApplyTemplate} compact />
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>This week</Text>
          <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="Add bill" hitSlop={8}>
            <Text style={styles.linkText}>Add bill</Text>
          </Pressable>
        </View>
        <Text style={styles.emptyText}>Weekly load and any monthly bill due in this week.</Text>
        {weekBills.length === 0 ? <EmptyAction text="No bills due this week yet." action="Add bill" onPress={onAdd} /> : null}
        {weekBills.map((item) => (
          <ItemRow key={item.id} item={item} kind="bill" weekStart={weekStart} onEdit={() => onEdit("bill", item)} onRemove={() => onRemove("bill", item.id)} onTogglePaid={onTogglePaid} onPartialPay={onPartialPay} />
        ))}
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>This month</Text>
        <Text style={styles.emptyText}>Rent, utilities, internet, and other monthly bills.</Text>
        {monthBills.length === 0 ? <EmptyAction text="Add monthly bills like rent or Meralco." action="Add bill" onPress={onAdd} /> : null}
        {monthBills.map((item) => (
          <ItemRow key={`month-${item.id}`} item={item} kind="bill" weekStart={weekStart} onEdit={() => onEdit("bill", item)} onRemove={() => onRemove("bill", item.id)} onTogglePaid={onTogglePaid} onPartialPay={onPartialPay} />
        ))}
      </View>
    </>
  );
}

function MonthScreen({
  viewMonth,
  weeklyTotals,
  monthlyTotals,
  bills,
  categoryUsage,
  weeksCount,
  loading,
  onQuickAdd,
  onPrevMonth,
  onNextMonth
}: {
  viewMonth: string;
  weeklyTotals: { income: number; bills: number; expenses: number; savings: number; monthlyReserve: number; remaining: number; dailyAllowance: number };
  monthlyTotals: { income: number; bills: number; expenses: number; savings: number; remaining: number };
  bills: BudgetItem[];
  categoryUsage: { name: string; spent: number; limit: number; percent: number; over: boolean }[];
  weeksCount: number;
  loading: boolean;
  onQuickAdd: (kind: ItemKind) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
}) {
  const unpaidBills = bills.filter((item) => !isBillFullyPaid(item));
  const forecast = monthlyTotals.remaining > 0 ? monthlyTotals.remaining : weeklyTotals.dailyAllowance * 7;
  return (
    <>
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{formatMonthLabel(viewMonth)}</Text>
          <Text style={styles.badgeText}>{loading ? "Loading" : `${Math.max(1, weeksCount)} week${weeksCount === 1 ? "" : "s"}`}</Text>
        </View>
        <View style={styles.weekNav}>
          <ButtonText label="Prev month" onPress={onPrevMonth} secondary />
          <ButtonText label="Next month" onPress={onNextMonth} secondary />
        </View>
        <Text style={styles.emptyText}>{weeksCount > 1 ? "Real totals from saved weeks in this month." : "Current week shown until more saved weeks exist this month."}</Text>
        <View style={styles.metricsRowLight}>
          <StatBox label="Income" value={money.format(monthlyTotals.income)} />
          <StatBox label="Bills" value={money.format(monthlyTotals.bills)} />
        </View>
        <View style={styles.metricsRowLight}>
          <StatBox label="Spending" value={money.format(monthlyTotals.expenses)} />
          <StatBox label="Savings" value={money.format(monthlyTotals.savings)} />
        </View>
        <View style={[styles.monthForecast, monthlyTotals.remaining < 0 && styles.monthForecastDanger]}>
          <Text style={styles.monthForecastLabel}>Projected money left</Text>
          <Text style={[styles.monthForecastValue, monthlyTotals.remaining < 0 && styles.dangerText]}>{money.format(monthlyTotals.remaining)}</Text>
        </View>
      </View>
      <View style={styles.visualCard}>
        <Text style={styles.sectionTitle}>Forecast</Text>
        <Text style={styles.emptyText}>Current month buffer is about {money.format(forecast)} after bills, spending, and savings.</Text>
        <View style={styles.quickGrid}>
          <ButtonText label="Add bill" onPress={() => onQuickAdd("bill")} secondary />
          <ButtonText label="Add income" onPress={() => onQuickAdd("income")} secondary />
        </View>
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Monthly bills</Text>
        {unpaidBills.length === 0 ? <EmptyAction text="No unpaid bills are waiting." action="Add bill" onPress={() => onQuickAdd("bill")} /> : null}
        {unpaidBills.slice(0, 5).map((item) => (
          <ItemRow key={item.id} item={item} kind="bill" />
        ))}
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Spending by category</Text>
        {categoryUsage.filter((item) => item.spent > 0).length === 0 ? <EmptyAction text="Add expenses to see monthly category pressure." action="Add expense" onPress={() => onQuickAdd("expense")} /> : null}
        {categoryUsage.filter((item) => item.spent > 0).map((item) => (
          <View key={item.name} style={styles.limitRow}>
            <View style={styles.limitHeader}>
              <Text style={styles.itemTitle}>{item.name}</Text>
              <Text style={styles.itemAmount}>{money.format(item.spent)}</Text>
            </View>
            <View style={styles.lightTrack}>
              <View style={[styles.lightFill, { width: `${Math.min(100, (item.spent / Math.max(1, weeklyTotals.expenses)) * 100)}%` }]} />
            </View>
          </View>
        ))}
      </View>
    </>
  );
}

function InsightsScreen({
  categoryUsage,
  dailyTotals,
  totals,
  weekComparison,
  savingsStreak,
  onLimitChange
}: {
  categoryUsage: { name: string; spent: number; limit: number; percent: number; over: boolean }[];
  dailyTotals: { day: string; total: number }[];
  totals: { income: number; bills: number; expenses: number; savings: number; remaining: number };
  weekComparison: ReturnType<typeof compareWeeks> | null;
  savingsStreak: number;
  onLimitChange: (name: string, value: string) => void;
}) {
  const maxDay = Math.max(1, ...dailyTotals.map((item) => item.total));
  return (
    <>
      {savingsStreak >= 1 ? (
        <View style={styles.streakCard}>
          <MaterialCommunityIcons name="trophy-outline" size={20} color="#B45309" />
          <Text style={styles.streakCardText}>
            {savingsStreak >= 2 ? `${savingsStreak} weeks on track` : "First strong week logged. Keep going."}
          </Text>
        </View>
      ) : null}
      {weekComparison ? <WeekCompareCard rows={weekComparison} /> : (
        <View style={styles.section}>
          <Text style={styles.emptyText}>Save last week's budget to compare income, spending, and remaining.</Text>
        </View>
      )}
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
  profile,
  onSignOut,
  onUpdate,
  onProfileSave,
  onChangePassword,
  onExport,
  onSyncPending,
  onEnableReminders,
  onApplyTemplate,
  onPinEnabledChange,
  onToggleBalanceGlance,
  glanceEnabled,
  glanceBusy,
  profileSaving,
  passwordSaving,
  pendingSyncCount,
  remindersBusy
}: {
  budget: WeeklyBudget;
  session: Session | null;
  profile: UserProfile | null;
  onSignOut: () => void;
  onUpdate: (values: Partial<WeeklyBudget>) => void;
  onProfileSave: (firstName: string, lastName: string, email: string) => void;
  onChangePassword: (password: string) => void;
  onExport: () => void;
  onSyncPending: () => void;
  onEnableReminders: () => void;
  onApplyTemplate: (templateId: BudgetTemplateId) => void;
  onPinEnabledChange: (enabled: boolean) => void;
  onToggleBalanceGlance: () => void;
  glanceEnabled: boolean;
  glanceBusy: boolean;
  profileSaving: boolean;
  passwordSaving: boolean;
  pendingSyncCount: number;
  remindersBusy: boolean;
}) {
  const [profileFirst, setProfileFirst] = useState(profile?.first_name ?? "");
  const [profileLast, setProfileLast] = useState(profile?.last_name ?? "");
  const [profileEmail, setProfileEmail] = useState(session?.user.email ?? "");
  const [newPassword, setNewPassword] = useState("");

  useEffect(() => {
    setProfileFirst(profile?.first_name ?? "");
    setProfileLast(profile?.last_name ?? "");
    setProfileEmail(session?.user.email ?? "");
  }, [profile, session]);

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
                <Text style={styles.emptyText}>{profileDisplayName(profile, session.user.email)} - {session.user.email}</Text>
              </View>
              <Pressable style={styles.removeButton} onPress={onSignOut} accessibilityRole="button" accessibilityLabel="Sign out" android_ripple={{ color: "#FEE2E2", borderless: false }}>
                <Text style={styles.removeButtonText}>Sign out</Text>
              </Pressable>
            </View>
          ) : null}
          {session ? (
            <View style={styles.profileForm}>
              <Text style={styles.fieldLabel}>Edit profile</Text>
              <TextInput value={profileFirst} onChangeText={setProfileFirst} placeholder="First name" placeholderTextColor="#94A3B8" autoCapitalize="words" underlineColorAndroid="transparent" style={styles.input} />
              <TextInput value={profileLast} onChangeText={setProfileLast} placeholder="Last name" placeholderTextColor="#94A3B8" autoCapitalize="words" underlineColorAndroid="transparent" style={styles.input} />
              <TextInput value={profileEmail} onChangeText={setProfileEmail} placeholder="Email" placeholderTextColor="#94A3B8" keyboardType="email-address" inputMode="email" autoCapitalize="none" underlineColorAndroid="transparent" style={styles.input} />
              <ButtonText label={profileSaving ? "Saving..." : "Save profile"} onPress={() => onProfileSave(profileFirst, profileLast, profileEmail)} disabled={profileSaving} />
            </View>
          ) : null}
          {session ? (
            <View style={styles.profileForm}>
              <Text style={styles.fieldLabel}>Security</Text>
              <TextInput value={newPassword} onChangeText={setNewPassword} placeholder="New password" placeholderTextColor="#94A3B8" secureTextEntry autoCapitalize="none" underlineColorAndroid="transparent" style={styles.input} />
              <ButtonText
                label={passwordSaving ? "Saving..." : "Change password"}
                onPress={() => {
                  onChangePassword(newPassword);
                  setNewPassword("");
                }}
                disabled={passwordSaving}
                secondary
              />
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Save status</Text>
        <StatusLine
          icon={pendingSyncCount > 0 ? "cloud-sync-outline" : session ? "cloud-check-outline" : "cellphone"}
          title={pendingSyncCount > 0 ? "Pending sync" : session ? "Synced account" : "Local backup"}
          text={pendingSyncCount > 0 ? `${pendingSyncCount} saved change${pendingSyncCount === 1 ? "" : "s"} will sync when Supabase is reachable.` : session ? "Your latest saved budget is stored locally and synced to Supabase when online." : "Your budget is saved on this phone until Supabase sync is enabled."}
        />
        {pendingSyncCount > 0 ? <ButtonText label="Sync now" onPress={onSyncPending} secondary /> : null}
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Bill reminders</Text>
        <Text style={styles.emptyText}>Schedule Android notifications for unpaid bills due tomorrow and due today.</Text>
        <ButtonText label={remindersBusy ? "Scheduling..." : "Enable reminders"} onPress={onEnableReminders} disabled={remindersBusy} secondary />
      </View>
      <TemplatePicker onApply={onApplyTemplate} compact />
      <PinSecuritySection onPinEnabledChange={onPinEnabledChange} />
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Balance glance (Android)</Text>
        <Text style={styles.emptyText}>
          Shows money left this week in your notification shade. This is the quick alternative to a home-screen widget in Expo.
        </Text>
        <ButtonText
          label={glanceBusy ? "Updating..." : glanceEnabled ? "Turn off balance glance" : "Show balance in notifications"}
          onPress={onToggleBalanceGlance}
          disabled={glanceBusy}
          secondary
        />
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Savings and notes</Text>
        <MoneyField label="Save first" value={String(budget.savings_goal || "")} onChangeText={(value) => onUpdate({ savings_goal: toAmount(value) })} />
        <TextInput
          value={budget.notes}
          onChangeText={(notes) => onUpdate({ notes })}
          placeholder="Reminder, payday note, or reason you overspent"
          placeholderTextColor="#94A3B8"
          multiline
          returnKeyType="done"
          underlineColorAndroid="transparent"
          style={[styles.input, styles.notes]}
        />
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Export or backup</Text>
        <Text style={styles.emptyText}>Create a simple weekly summary with CSV rows for income, bills, and expenses.</Text>
        <ButtonText label="Export summary" onPress={onExport} secondary />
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
  billFrequency: billFrequencyValue,
  dueDayOfMonth,
  recurring,
  onTitle,
  onAmount,
  onCategory,
  onDay,
  onBillFrequency,
  onDueDayOfMonth,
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
  billFrequency: BillFrequency;
  dueDayOfMonth: string;
  recurring: boolean;
  onTitle: (value: string) => void;
  onAmount: (value: string) => void;
  onCategory: (value: string) => void;
  onDay: (value: string) => void;
  onBillFrequency: (value: BillFrequency) => void;
  onDueDayOfMonth: (value: string) => void;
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
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.modalKeyboard}>
        <View style={styles.modalBackdrop}>
          <ScrollView contentContainerStyle={styles.modalScrollContent} keyboardShouldPersistTaps="handled">
            <View style={styles.modalCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>{editing ? "Edit" : "Add"} {kind}</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close entry form" hitSlop={8}>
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
            returnKeyType="next"
            underlineColorAndroid="transparent"
            style={[styles.input, Boolean(error) && !title.trim() && styles.inputError]}
            autoFocus
          />
          <TextInput
            value={amount}
            onChangeText={(v) => { setError(""); onAmount(v); }}
            placeholder="Amount"
            placeholderTextColor="#94A3B8"
            keyboardType="numeric"
            inputMode="decimal"
            returnKeyType="done"
            underlineColorAndroid="transparent"
            style={[styles.input, Boolean(error) && (!amount.trim() || isNaN(Number(amount.replace(/,/g, ""))) || Number(amount.replace(/,/g, "")) <= 0) && styles.inputError]}
          />
          <QuickAmountChips onSelect={(value) => onAmount(String(value))} />
          <OptionRow values={categoryOptions(kind)} selected={category} onSelect={onCategory} />
          {kind === "bill" ? (
            <View style={styles.segment}>
              <SegmentButton active={billFrequencyValue === "weekly"} label="Every week" onPress={() => onBillFrequency("weekly")} />
              <SegmentButton active={billFrequencyValue === "monthly"} label="Every month" onPress={() => onBillFrequency("monthly")} />
            </View>
          ) : null}
          {kind === "bill" && billFrequencyValue === "weekly" ? <OptionRow values={[...days]} selected={day} onSelect={onDay} compact /> : null}
          {kind === "bill" && billFrequencyValue === "monthly" ? (
            <>
              <Text style={styles.fieldLabel}>Due day of month</Text>
              <OptionRow values={monthDays} selected={dueDayOfMonth} onSelect={onDueDayOfMonth} compact />
            </>
          ) : null}
          {kind === "expense" ? <OptionRow values={[...days]} selected={day} onSelect={onDay} compact /> : null}
          <Pressable style={styles.toggleRow} onPress={() => onRecurring(!recurring)} accessibilityRole="checkbox" accessibilityState={{ checked: recurring }} android_ripple={{ color: "#DBEAFE", borderless: false }}>
            <View style={[styles.checkbox, recurring && styles.checkboxActive]} />
            <Text style={styles.toggleText}>
              {kind === "income" ? "Repeat income in new weeks" : kind === "bill" ? "Repeat this bill automatically" : "Repeat this expense in new weeks"}
            </Text>
          </Pressable>
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <ButtonText label={editing ? "Save changes" : `Add ${kind}`} onPress={handleSave} />
          <Text style={styles.helperText}>All fields are required. Double-check before saving.</Text>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function ResetPasswordModal({
  visible,
  value,
  busy,
  onValue,
  onClose,
  onSave
}: {
  visible: boolean;
  value: string;
  busy: boolean;
  onValue: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.modalKeyboard}>
        <View style={styles.modalBackdrop}>
          <View style={styles.confirmCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Reset password</Text>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close reset password" hitSlop={8}>
                <Text style={styles.linkText}>Close</Text>
              </Pressable>
            </View>
            <Text style={styles.emptyText}>Enter a new password for your SmartKwarta account.</Text>
            <TextInput value={value} onChangeText={onValue} placeholder="New password" placeholderTextColor="#94A3B8" secureTextEntry autoCapitalize="none" underlineColorAndroid="transparent" style={styles.input} />
            <ButtonText label={busy ? "Saving..." : "Save password"} onPress={onSave} disabled={busy} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function ConfirmDeleteModal({
  target,
  onCancel,
  onConfirm
}: {
  target: ConfirmDelete;
  onCancel: () => void;
  onConfirm: (target: Exclude<ConfirmDelete, null>) => void;
}) {
  if (!target) {
    return null;
  }
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.modalBackdrop}>
        <View style={styles.confirmCard}>
          <View style={styles.confirmIcon}>
            <MaterialCommunityIcons name="delete-alert-outline" size={26} color="#BE123C" />
          </View>
          <Text style={styles.sectionTitle}>Remove this {target.kind}?</Text>
          <Text style={styles.emptyText}>{target.item.title} is {money.format(target.item.amount)}. You can still use Undo after removing it.</Text>
          <View style={styles.actionRow}>
            <ButtonText label="Cancel" onPress={onCancel} secondary />
            <ButtonText label="Remove" onPress={() => onConfirm(target)} />
          </View>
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
      <TextInput value={value} onChangeText={onChangeText} keyboardType="numeric" inputMode="decimal" returnKeyType="done" underlineColorAndroid="transparent" style={styles.input} />
      <QuickAmountChips onSelect={(amount) => onChangeText(String(amount))} />
    </View>
  );
}

function QuickAmountChips({ onSelect }: { onSelect: (amount: number) => void }) {
  return (
    <View style={styles.amountChips}>
      {quickAmounts.map((amount) => (
        <Pressable key={amount} style={styles.amountChip} onPress={() => onSelect(amount)} accessibilityRole="button" accessibilityLabel={`Use ${money.format(amount)}`} android_ripple={{ color: "#DBEAFE", borderless: false }}>
          <Text style={styles.amountChipText}>{money.format(amount)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function EmptyAction({ text, action, onPress }: { text: string; action: string; onPress: () => void }) {
  return (
    <View style={styles.emptyAction}>
      <Text style={styles.emptyText}>{text}</Text>
      <Pressable style={styles.emptyActionButton} onPress={onPress} accessibilityRole="button" accessibilityLabel={action} android_ripple={{ color: "#DBEAFE", borderless: false }}>
        <MaterialCommunityIcons name={buttonIcon(action)} size={17} color="#075985" />
        <Text style={styles.emptyActionText}>{action}</Text>
      </Pressable>
    </View>
  );
}

function StatusLine({ icon, title, text }: { icon: IconName; title: string; text: string }) {
  return (
    <View style={styles.statusLine}>
      <View style={styles.accountIcon}>
        <MaterialCommunityIcons name={icon} size={22} color="#0F766E" />
      </View>
      <View style={styles.accountCopy}>
        <Text style={styles.accountTitle}>{title}</Text>
        <Text style={styles.emptyText}>{text}</Text>
      </View>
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
        <TextInput defaultValue={item.limit ? String(item.limit) : ""} onEndEditing={(event) => onChangeText(event.nativeEvent.text)} placeholder="Limit" placeholderTextColor="#94A3B8" keyboardType="numeric" inputMode="decimal" returnKeyType="done" underlineColorAndroid="transparent" style={styles.limitInput} />
      </View>
      <AnimatedProgressBar
        percent={item.percent}
        trackStyle={styles.lightTrack}
        fillStyle={[styles.lightFill, item.over && styles.limitFillOver]}
        danger={item.over}
      />
    </View>
  );
}

function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [biometricReady, setBiometricReady] = useState(false);

  useEffect(() => {
    canUseBiometric()
      .then(setBiometricReady)
      .catch(() => setBiometricReady(false));
    isBiometricEnabled()
      .then(async (enabled) => {
        if (enabled && (await canUseBiometric())) {
          const ok = await authenticateBiometric();
          if (ok) {
            onUnlock();
          }
        }
      })
      .catch(() => null);
  }, [onUnlock]);

  async function submit() {
    const ok = await verifyPin(pin);
    if (!ok) {
      setError("Wrong PIN. Try again.");
      setPin("");
      void hapticWarning();
      return;
    }
    void hapticSuccess();
    onUnlock();
  }

  async function unlockWithBiometric() {
    const ok = await authenticateBiometric();
    if (ok) {
      void hapticSuccess();
      onUnlock();
      return;
    }
    setError("Biometric unlock failed. Enter your PIN.");
  }

  return (
    <ImageBackground source={coverImage} resizeMode="cover" style={styles.authBackground} imageStyle={styles.backgroundImage}>
      <View style={styles.authBackgroundWash} />
      <SafeAreaView style={styles.authSafeArea}>
        <View style={styles.authContent}>
          <Image source={logoImage} style={styles.authLogo} resizeMode="contain" />
          <Text style={styles.authScreenTitle}>Unlock SmartKwarta</Text>
          <Text style={styles.emptyText}>Enter your PIN to open your budget.</Text>
          <TextInput
            value={pin}
            onChangeText={(value) => {
              setError("");
              setPin(value.replace(/\D/g, "").slice(0, 6));
            }}
            placeholder="PIN"
            placeholderTextColor="#94A3B8"
            keyboardType="number-pad"
            secureTextEntry
            maxLength={6}
            underlineColorAndroid="transparent"
            style={styles.input}
          />
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <ButtonText label="Unlock" onPress={submit} />
          {biometricReady ? <ButtonText label="Use fingerprint" onPress={unlockWithBiometric} secondary /> : null}
        </View>
      </SafeAreaView>
    </ImageBackground>
  );
}

function PinSecuritySection({ onPinEnabledChange }: { onPinEnabledChange: (enabled: boolean) => void }) {
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [biometric, setBiometric] = useState(false);
  const [canBio, setCanBio] = useState(false);

  useEffect(() => {
    hasPin().then(setEnabled).catch(() => setEnabled(false));
    isBiometricEnabled().then((value) => setBiometric(value)).catch(() => setBiometric(false));
    canUseBiometric().then(setCanBio).catch(() => setCanBio(false));
  }, []);

  async function save() {
    if (pin.length < 4 || pin.length > 6) {
      Alert.alert("PIN length", "Use 4 to 6 digits.");
      return;
    }
    if (pin !== confirm) {
      Alert.alert("PIN mismatch", "PIN and confirm PIN must match.");
      return;
    }
    try {
      await savePin(pin);
      setEnabled(true);
      onPinEnabledChange(true);
      setPin("");
      setConfirm("");
      Alert.alert("PIN saved", "SmartKwarta will lock when you leave the app.");
    } catch (err) {
      Alert.alert("Could not save PIN", err instanceof Error ? err.message : "Try again.");
    }
  }

  async function clear() {
    await removePin();
    setEnabled(false);
    setBiometric(false);
    onPinEnabledChange(false);
    Alert.alert("PIN removed", "The app will no longer lock on open.");
  }

  async function toggleBiometric() {
    if (!enabled) {
      Alert.alert("Set a PIN first", "Create a PIN before enabling fingerprint unlock.");
      return;
    }
    const next = !biometric;
    await setBiometricEnabled(next);
    setBiometric(next);
  }

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>App lock</Text>
      <Text style={styles.emptyText}>Optional PIN for shared phones. Locks when the app goes to the background.</Text>
      {enabled ? <Text style={styles.recommendText}>PIN is on.</Text> : null}
      <TextInput
        value={pin}
        onChangeText={(value) => setPin(value.replace(/\D/g, "").slice(0, 6))}
        placeholder="New PIN (4-6 digits)"
        placeholderTextColor="#94A3B8"
        keyboardType="number-pad"
        secureTextEntry
        underlineColorAndroid="transparent"
        style={styles.input}
      />
      <TextInput
        value={confirm}
        onChangeText={(value) => setConfirm(value.replace(/\D/g, "").slice(0, 6))}
        placeholder="Confirm PIN"
        placeholderTextColor="#94A3B8"
        keyboardType="number-pad"
        secureTextEntry
        underlineColorAndroid="transparent"
        style={styles.input}
      />
      <ButtonText label={enabled ? "Update PIN" : "Set PIN"} onPress={save} />
      {enabled ? <ButtonText label="Remove PIN" onPress={clear} secondary /> : null}
      {canBio ? (
        <Pressable style={styles.toggleRow} onPress={toggleBiometric} accessibilityRole="checkbox" accessibilityState={{ checked: biometric }}>
          <View style={[styles.checkbox, biometric && styles.checkboxActive]} />
          <Text style={styles.toggleText}>Unlock with fingerprint after PIN is set</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function CelebrationOverlay({
  celebration,
  anim
}: {
  celebration: { title: string; subtitle: string } | null;
  anim: Animated.Value;
}) {
  if (!celebration) {
    return null;
  }
  return (
    <View style={styles.celebrationWrap} pointerEvents="none">
      <Animated.View
        style={[
          styles.celebrationCard,
          {
            opacity: anim,
            transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }]
          }
        ]}
      >
        <MaterialCommunityIcons name="party-popper" size={28} color="#0F766E" />
        <Text style={styles.celebrationTitle}>{celebration.title}</Text>
        <Text style={styles.celebrationSubtitle}>{celebration.subtitle}</Text>
      </Animated.View>
    </View>
  );
}

function ItemRow({
  item,
  kind,
  onEdit,
  onRemove,
  onTogglePaid,
  onPartialPay,
  weekStart
}: {
  item: BudgetItem;
  kind: ItemKind;
  onEdit?: () => void;
  onRemove?: () => void;
  onTogglePaid?: (id: string) => void;
  onPartialPay?: (item: BudgetItem) => void;
  weekStart?: string;
}) {
  const dueStatus = kind === "bill" && weekStart ? billDueStatus(item, weekStart) : null;
  const fullyPaid = kind === "bill" ? isBillFullyPaid(item) : false;
  const paymentLabel = kind === "bill" ? billPaymentLabel(item) : "";
  const remaining = kind === "bill" ? billAmountRemaining(item) : 0;
  return (
    <View style={styles.itemRow}>
      <Pressable style={styles.itemMain} onPress={onEdit} disabled={!onEdit} accessibilityRole="button" accessibilityLabel={onEdit ? `Edit ${item.title}` : item.title} accessibilityState={{ disabled: !onEdit }} android_ripple={{ color: '#DBEAFE', borderless: false }}>
        <Text style={[styles.itemTitle, fullyPaid && styles.paidText]}>{item.title}</Text>
        <Text style={styles.itemMeta}>
          {kind === "bill" ? billScheduleLabel(item) : item.category}
          {kind !== "bill" && item.spentDay ? ` - ${item.spentDay}` : ""}
          {item.recurring ? " - repeats" : ""}
        </Text>
        {dueStatus ? (
          <Text style={[styles.dueLabel, dueStatus.tone === "danger" && styles.dueLabelDanger, dueStatus.tone === "warning" && styles.dueLabelWarning]}>{dueStatus.label}</Text>
        ) : null}
      </Pressable>
      <View style={styles.itemAmountCol}>
        <Text style={styles.itemAmount}>{money.format(item.amount)}</Text>
        {kind === "bill" && remaining > 0 && billAmountPaid(item) > 0 ? <Text style={styles.itemMeta}>{money.format(remaining)} left</Text> : null}
      </View>
      {kind === "bill" && onTogglePaid ? (
        <Pressable style={[styles.smallButton, fullyPaid && styles.smallButtonDone]} onPress={() => onTogglePaid(item.id)} android_ripple={{ color: '#FEF3C7', borderless: false }} accessibilityRole="button" accessibilityLabel={fullyPaid ? 'Mark unpaid' : 'Mark paid'} hitSlop={4}>
          <Text style={[styles.smallButtonText, fullyPaid && styles.smallButtonDoneText]}>{paymentLabel}</Text>
        </Pressable>
      ) : null}
      {kind === "bill" && onPartialPay && remaining > 0 ? (
        <Pressable style={styles.partialButton} onPress={() => onPartialPay(item)} android_ripple={{ color: '#DBEAFE', borderless: false }} accessibilityRole="button" accessibilityLabel={`Record partial payment for ${item.title}`} hitSlop={4}>
          <Text style={styles.partialButtonText}>Part</Text>
        </Pressable>
      ) : null}
      {onRemove ? (
        <Pressable style={styles.removeButton} onPress={onRemove} android_ripple={{ color: '#FEE2E2', borderless: false }} accessibilityRole="button" accessibilityLabel={`Remove ${item.title}`} hitSlop={4}>
          <Text style={styles.removeButtonText}>Remove</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function SegmentButton({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable style={[styles.segmentButton, active && styles.segmentButtonActive]} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }} android_ripple={{ color: "#E0F2FE", borderless: false }}>
      <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{label}</Text>
    </Pressable>
  );
}

function OptionRow({ values, selected, onSelect, compact }: { values: string[]; selected: string; onSelect: (value: string) => void; compact?: boolean }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.optionRow}>
      {values.map((value) => (
        <Pressable key={value} onPress={() => onSelect(value)} style={[styles.option, compact && styles.optionCompact, selected === value && styles.optionActive]} accessibilityRole="button" accessibilityLabel={value} accessibilityState={{ selected: selected === value }} android_ripple={{ color: "#E0F2FE", borderless: false }}>
          <Text style={[styles.optionText, selected === value && styles.optionTextActive]}>{value}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function buttonIcon(label: string): IconName {
  const normalized = label.toLowerCase();
  if (normalized.includes("income")) {
    return "cash-plus";
  }
  if (normalized.includes("bill")) {
    return "script-text-outline";
  }
  if (normalized.includes("expense")) {
    return "cart-plus";
  }
  if (normalized.includes("login") || normalized.includes("log in")) {
    return "login-variant";
  }
  if (normalized.includes("create")) {
    return "account-plus-outline";
  }
  if (normalized.includes("save")) {
    return "content-save-outline";
  }
  if (normalized.includes("profile")) {
    return "account-edit-outline";
  }
  if (normalized.includes("password")) {
    return "lock-reset";
  }
  if (normalized.includes("export")) {
    return "file-export-outline";
  }
  if (normalized.includes("sync")) {
    return "cloud-sync-outline";
  }
  if (normalized.includes("reminder")) {
    return "bell-outline";
  }
  if (normalized.includes("cancel")) {
    return "close-circle-outline";
  }
  if (normalized.includes("remove")) {
    return "delete-outline";
  }
  if (normalized.includes("done")) {
    return "check-circle-outline";
  }
  if (normalized.includes("prev")) {
    return "chevron-left";
  }
  if (normalized.includes("next")) {
    return "chevron-right";
  }
  if (normalized.includes("week")) {
    return "calendar-week";
  }
  return "gesture-tap-button";
}

function ButtonText({ label, onPress, secondary, accessibilityLabel, disabled }: { label: string; onPress: () => void; secondary?: boolean; accessibilityLabel?: string; disabled?: boolean }) {
  const icon = buttonIcon(label);
  return (
    <Pressable
      style={({ pressed }) => [styles.primaryButton, secondary && styles.secondaryButton, disabled && styles.buttonDisabled, pressed && !disabled && styles.buttonPressed]}
      onPress={onPress}
      disabled={disabled}
      android_ripple={{ color: secondary ? '#FED7AA' : '#7DD3FC', borderless: false }}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      hitSlop={4}
    >
      <View style={styles.primaryButtonContent}>
        <MaterialCommunityIcons name={icon} size={18} color={secondary ? "#9A3412" : "#FFFFFF"} />
        <Text
          style={[styles.primaryButtonText, secondary && styles.secondaryButtonText]}
          numberOfLines={2}
          adjustsFontSizeToFit
          minimumFontScale={0.82}
          maxFontSizeMultiplier={1.05}
        >
          {label}
        </Text>
      </View>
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
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderRightColor: '#BAE6FD',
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
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    padding: 20,
    backgroundColor: '#F0FDFA',
    borderBottomColor: '#BAE6FD',
    borderBottomWidth: 1,
  },
  drawerBrand: { flex: 1, gap: 2, minWidth: 0 },
  drawerLogo: { height: 48, marginBottom: 4, width: 150 },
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
  drawerTabActive: { backgroundColor: '#E0F2FE' },
  drawerTabText: {
    fontSize: 16,
    color: '#0F172A',
    fontWeight: '800',
  },
  drawerTabTextActive: {
    color: '#0369A1',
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
  headerMenuButton: { marginRight: 10, minHeight: 44, width: 44, borderRadius: 8, backgroundColor: '#0EA5E9', alignItems: 'center', justifyContent: 'center', shadowColor: '#0284C7', shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.25, shadowRadius: 10, elevation: 4 },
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
    borderColor: "#FDBA74",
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
  background: { flex: 1, backgroundColor: "#E0F7FA" },
  authBackground: { flex: 1, backgroundColor: "#E0F7FA" },
  loadingBackground: { flex: 1, backgroundColor: "#E0F7FA" },
  backgroundImage: { opacity: 0.22 },
  backgroundWash: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(240, 249, 255, 0.84)" },
  authBackgroundWash: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(255, 255, 255, 0.72)" },
  safeArea: { flex: 1, backgroundColor: "transparent" },
  authSafeArea: { flex: 1, backgroundColor: "transparent" },
  keyboard: { flex: 1 },
  appShell: { flex: 1 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "transparent", padding: 24 },
  loadingLogo: { height: 108, marginBottom: 18, width: 260 },
  loadingText: { marginTop: 12, color: "#334155", fontSize: 16, fontWeight: "700" },
  authContent: { flexGrow: 1, justifyContent: "center", gap: 16, padding: 18, width: "100%", maxWidth: 520, alignSelf: "center" },
  authBrandBlock: { alignItems: "center", gap: 6, marginBottom: 4 },
  authLogoShell: { alignItems: "center", backgroundColor: "rgba(255,255,255,0.86)", borderColor: "#BAE6FD", borderRadius: 8, borderWidth: 1, justifyContent: "center", paddingHorizontal: 18, paddingVertical: 12, shadowColor: "#0369A1", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.12, shadowRadius: 20, elevation: 4 },
  authLogo: { height: 110, width: 284 },
  authBrandMark: { alignItems: "center", backgroundColor: "#0F172A", borderColor: "#14B8A6", borderRadius: 8, borderWidth: 2, height: 64, justifyContent: "center", width: 64 },
  authBrandMarkText: { color: "#FFFFFF", fontSize: 21, fontWeight: "900" },
  authBrandTitle: { color: "#0F172A", fontSize: 34, fontWeight: "900", letterSpacing: 0 },
  authBrandSubtitle: { color: "#0369A1", fontSize: 13, fontWeight: "900" },
  authCard: { backgroundColor: "rgba(255,255,255,0.94)", borderColor: "#BAE6FD", borderRadius: 8, borderWidth: 1, gap: 12, padding: 16, shadowColor: "#0369A1", shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.14, shadowRadius: 20, elevation: 5 },
  authCardHeader: { alignItems: "center", flexDirection: "row", gap: 12, marginBottom: 2 },
  authScreenTitle: { color: "#0F172A", fontSize: 22, fontWeight: "900" },
  authSwitchCard: { alignItems: "center", backgroundColor: "rgba(255,255,255,0.9)", borderColor: "#C4B5FD", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 10, padding: 12 },
  authSwitchText: { color: "#475569", flex: 1, fontSize: 14, fontWeight: "800" },
  content: { padding: 16, paddingBottom: Platform.OS === "android" ? 164 : 136, gap: 16, width: "100%", maxWidth: 760, alignSelf: "center" },
  screenMotion: { gap: 16 },
  header: { gap: 12 },
  headerTopRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 12 },
  headerText: { flex: 1 },
  brandHero: { backgroundColor: "#FFFFFF", borderColor: "#BAE6FD", borderRadius: 8, borderWidth: 1, gap: 10, overflow: "hidden", padding: 14, shadowColor: "#0369A1", shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.12, shadowRadius: 14, elevation: 3 },
  brandHeroImage: { ...StyleSheet.absoluteFillObject, height: undefined, opacity: 0.28, width: undefined },
  brandHeroTint: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(255,255,255,0.72)" },
  brandHeroTop: { alignItems: "center", flexDirection: "row", gap: 12 },
  brandRow: { alignItems: "center", flexDirection: "row", gap: 10 },
  brandMark: { alignItems: "center", backgroundColor: "#0B1220", borderColor: "#14B8A6", borderRadius: 8, borderWidth: 2, height: 48, justifyContent: "center", width: 48 },
  brandMarkText: { color: "#FFFFFF", fontSize: 15, fontWeight: "900" },
  brandLogoShell: { alignItems: "center", backgroundColor: "rgba(255,255,255,0.88)", borderColor: "#99F6E4", borderRadius: 8, borderWidth: 1, height: 58, justifyContent: "center", overflow: "hidden", width: 92 },
  brandLogo: { height: 52, width: 118 },
  brandCopy: { flex: 1, minWidth: 0 },
  creatorText: { color: "#0284C7", fontSize: 12, fontWeight: "900", marginTop: 1 },
  kicker: { color: "#64748B", fontSize: 13, fontWeight: "700" },
  title: { color: "#0F172A", fontSize: 27, fontWeight: "900", letterSpacing: 0 },
  weekBadge: { alignItems: "center", alignSelf: "flex-start", backgroundColor: "rgba(255,255,255,0.9)", borderColor: "#BAE6FD", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 6, paddingHorizontal: 9, paddingVertical: 7 },
  syncPill: { alignItems: "center", backgroundColor: "#E0F2FE", borderColor: "#7DD3FC", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 5, maxWidth: 210, paddingHorizontal: 10, paddingVertical: 7 },
  syncText: { color: "#075985", fontSize: 12, fontWeight: "800" },
  greetingBalance: { color: "#0F172A", fontSize: 13, fontWeight: "800", marginTop: 4 },
  weekNav: { flexDirection: "row", gap: 8 },
  balancePanel: { backgroundColor: "#082F49", borderColor: "#38BDF8", borderRadius: 8, borderWidth: 1, padding: 18, shadowColor: "#0284C7", shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.22, shadowRadius: 20, elevation: 6 },
  panelTopRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 10 },
  panelLabel: { color: "#CBD5E1", fontSize: 13, fontWeight: "800" },
  remaining: { color: "#FFFFFF", fontSize: 42, fontWeight: "900", letterSpacing: 0, marginTop: 6 },
  panelSubtext: { color: "#CBD5E1", fontSize: 13, fontWeight: "700", lineHeight: 18, marginTop: 4 },
  dangerText: { color: "#FCA5A5" },
  progressTrack: { backgroundColor: "#0F172A", borderRadius: 999, height: 10, marginTop: 14, overflow: "hidden" },
  progressFill: { backgroundColor: "#FACC15", height: "100%" },
  statusChip: { backgroundColor: "#D1FAE5", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  statusChipDanger: { backgroundColor: "#FFE4E6" },
  statusChipWarning: { backgroundColor: "#FEF3C7" },
  statusChipText: { color: "#047857", fontSize: 12, fontWeight: "900" },
  statusChipTextDanger: { color: "#BE123C" },
  statusChipTextWarning: { color: "#92400E" },
  budgetPulse: { alignItems: "center", backgroundColor: "#F0FDFA", borderColor: "#99F6E4", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 12, marginTop: 14, padding: 12 },
  pulseIcon: { alignItems: "center", backgroundColor: "#BAE6FD", borderRadius: 8, height: 38, justifyContent: "center", width: 38 },
  pulseTextBlock: { flex: 1, minWidth: 0 },
  pulseLabel: { color: "#475569", fontSize: 12, fontWeight: "800" },
  pulseValue: { color: "#0F172A", fontSize: 15, fontWeight: "900", marginTop: 2 },
  reserveCard: { alignItems: "center", backgroundColor: "#EFF6FF", borderColor: "#BFDBFE", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 10, marginTop: 10, padding: 12 },
  reserveLabel: { color: "#0369A1", fontSize: 12, fontWeight: "800" },
  reserveValue: { color: "#0F172A", fontSize: 15, fontWeight: "900", marginTop: 2 },
  weekBanner: { alignItems: "center", backgroundColor: "#FEF3C7", borderColor: "#FCD34D", borderRadius: 8, borderWidth: 1, flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "space-between", padding: 12 },
  weekBannerText: { color: "#92400E", flex: 1, fontSize: 13, fontWeight: "700", minWidth: 200 },
  templateCard: { backgroundColor: "#FFFFFF", borderColor: "#BAE6FD", borderRadius: 8, borderWidth: 1, gap: 10, padding: 14 },
  templateCardCompact: { marginBottom: 0 },
  templateGrid: { gap: 8 },
  templateButton: { backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, gap: 4, padding: 12 },
  templateButtonTitle: { color: "#0F172A", fontSize: 15, fontWeight: "900" },
  templateButtonDetail: { color: "#64748B", fontSize: 12, fontWeight: "600", lineHeight: 16 },
  calendarCard: { backgroundColor: "#FFFFFF", borderColor: "#BAE6FD", borderRadius: 8, borderWidth: 1, gap: 8, padding: 14 },
  calendarRow: { flexDirection: "row", gap: 4, justifyContent: "space-between" },
  calendarCell: { alignItems: "center", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flex: 1, gap: 2, minWidth: 40, paddingVertical: 8 },
  calendarCellToday: { backgroundColor: "#ECFEFF", borderColor: "#14B8A6" },
  calendarDay: { color: "#64748B", fontSize: 10, fontWeight: "800" },
  calendarDayToday: { color: "#0F766E" },
  calendarDate: { color: "#0F172A", fontSize: 14, fontWeight: "900" },
  calendarDots: { alignItems: "center", flexDirection: "row", gap: 3, minHeight: 8, marginTop: 2 },
  calendarDot: { backgroundColor: "#0EA5E9", borderRadius: 4, height: 6, width: 6 },
  calendarDotPaid: { backgroundColor: "#94A3B8" },
  calendarDotEmpty: { backgroundColor: "transparent", height: 6, width: 6 },
  calendarBillCount: { color: "#0369A1", fontSize: 9, fontWeight: "800" },
  upcomingRow: { alignItems: "center", backgroundColor: "#FFFFFF", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 10, marginTop: 8, padding: 12 },
  upcomingCopy: { flex: 1, gap: 2 },
  reviewCard: { backgroundColor: "#ECFDF5", borderColor: "#6EE7B7", borderRadius: 8, borderWidth: 1, gap: 10, padding: 14 },
  compareRow: { alignItems: "center", borderBottomColor: "#E2E8F0", borderBottomWidth: 1, flexDirection: "row", gap: 10, paddingVertical: 10 },
  compareDelta: { color: "#64748B", fontSize: 14, fontWeight: "900" },
  compareDeltaUp: { color: "#059669" },
  compareDeltaDown: { color: "#E11D48" },
  itemAmountCol: { alignItems: "flex-end", gap: 2 },
  partialButton: { backgroundColor: "#EFF6FF", borderColor: "#BFDBFE", borderRadius: 8, borderWidth: 1, minWidth: 44, paddingHorizontal: 8, paddingVertical: 8 },
  partialButtonText: { color: "#0369A1", fontSize: 12, fontWeight: "900", textAlign: "center" },
  streakBadge: { alignItems: "center", alignSelf: "flex-start", backgroundColor: "#FFEDD5", borderRadius: 8, flexDirection: "row", gap: 6, marginTop: 8, paddingHorizontal: 10, paddingVertical: 6 },
  streakBadgeText: { color: "#9A3412", fontSize: 12, fontWeight: "900" },
  streakCard: { alignItems: "center", backgroundColor: "#FFFBEB", borderColor: "#FDE68A", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 8, marginBottom: 8, padding: 12 },
  streakCardText: { color: "#92400E", flex: 1, fontSize: 14, fontWeight: "800" },
  celebrationWrap: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", zIndex: 50 },
  celebrationCard: { alignItems: "center", backgroundColor: "rgba(255,255,255,0.96)", borderColor: "#6EE7B7", borderRadius: 12, borderWidth: 2, gap: 6, maxWidth: 320, padding: 20, shadowColor: "#000", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.2, shadowRadius: 16, elevation: 8 },
  celebrationTitle: { color: "#0F172A", fontSize: 20, fontWeight: "900", textAlign: "center" },
  celebrationSubtitle: { color: "#475569", fontSize: 14, fontWeight: "700", textAlign: "center" },
  visualCard: { backgroundColor: "rgba(255,255,255,0.94)", borderColor: "#C4B5FD", borderRadius: 8, borderWidth: 1, gap: 12, padding: 14, shadowColor: "#7C3AED", shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.09, shadowRadius: 14, elevation: 2 },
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
  lightFill: { backgroundColor: "#0EA5E9", height: "100%" },
  limitFillOver: { backgroundColor: "#E11D48" },
  metricsRow: { flexDirection: "row", gap: 10, marginTop: 16 },
  metricsRowLight: { flexDirection: "row", gap: 10 },
  metric: { flex: 1 },
  metricLabel: { color: "#94A3B8", fontSize: 12, fontWeight: "800" },
  metricValue: { color: "#F8FAFC", fontSize: 14, fontWeight: "900", marginTop: 2 },
  statBox: { flex: 1, backgroundColor: "#F8FAFC", borderRadius: 8, padding: 10 },
  statValue: { color: "#0F172A", fontSize: 15, fontWeight: "900", marginTop: 4 },
  badgeText: { backgroundColor: "#E0F2FE", borderColor: "#7DD3FC", borderRadius: 8, borderWidth: 1, color: "#075985", fontSize: 12, fontWeight: "900", paddingHorizontal: 9, paddingVertical: 6 },
  monthForecast: { backgroundColor: "#ECFDF5", borderColor: "#99F6E4", borderRadius: 8, borderWidth: 1, padding: 12 },
  monthForecastDanger: { backgroundColor: "#FFF1F2", borderColor: "#FECDD3" },
  monthForecastLabel: { color: "#475569", fontSize: 13, fontWeight: "800" },
  monthForecastValue: { color: "#0F172A", fontSize: 25, fontWeight: "900", marginTop: 3 },
  section: { backgroundColor: "rgba(255,255,255,0.94)", borderColor: "#BAE6FD", borderRadius: 8, borderWidth: 1, padding: 14, gap: 10, shadowColor: "#0369A1", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.07, shadowRadius: 12, elevation: 2 },
  sectionAccent: { backgroundColor: "#ECFEFF", borderColor: "#67E8F9", borderRadius: 8, borderWidth: 1, padding: 14, gap: 10 },
  onboardCard: { paddingVertical: 12 },
  onboardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  onboardSteps: { gap: 8, marginTop: 6 },
  onboardStep: { color: '#0F172A', fontSize: 13, marginTop: 4, fontWeight: '700' },
  setupStep: { alignItems: "center", backgroundColor: "#FFFFFF", borderColor: "#CCFBF1", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 10, padding: 10 },
  setupStepIndex: { alignItems: "center", backgroundColor: "#0F766E", borderRadius: 999, height: 26, justifyContent: "center", width: 26 },
  setupStepIndexText: { color: "#FFFFFF", fontSize: 12, fontWeight: "900" },
  setupStepCopy: { flex: 1, minWidth: 0 },
  setupStepText: { color: "#0F172A", flex: 1, fontSize: 13, fontWeight: "800", lineHeight: 18 },
  setupStepDetail: { color: "#64748B", fontSize: 12, fontWeight: "700", lineHeight: 17, marginTop: 1 },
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
  profileForm: { backgroundColor: "#FFFFFF", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, gap: 9, padding: 10 },
  statusLine: { alignItems: "center", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 10, padding: 12 },
  dailyChart: { alignItems: "flex-end", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 8, height: 138, justifyContent: "space-between", paddingHorizontal: 10, paddingTop: 12, paddingBottom: 8 },
  dailyBarColumn: { alignItems: "center", flex: 1, gap: 7, height: "100%", justifyContent: "flex-end" },
  dailyBarTrack: { alignItems: "stretch", backgroundColor: "#E2E8F0", borderRadius: 999, flex: 1, justifyContent: "flex-end", overflow: "hidden", width: "100%" },
  dailyBarFill: { backgroundColor: "#8B5CF6", borderRadius: 999, minHeight: 6 },
  dailyBarLabel: { color: "#64748B", fontSize: 11, fontWeight: "900" },
  input: { backgroundColor: "#F8FAFC", borderColor: "#CBD5E1", borderRadius: 8, borderWidth: 1, color: "#0F172A", fontSize: 16, fontWeight: "700", includeFontPadding: false, lineHeight: 22, minHeight: 52, paddingHorizontal: 12, paddingVertical: Platform.OS === "android" ? 8 : 10, textAlignVertical: "center" },
  notes: { lineHeight: 21, minHeight: 104, paddingTop: 12, textAlignVertical: "top" },
  field: { gap: 6 },
  fieldLabel: { color: "#475569", fontSize: 13, fontWeight: "800" },
  amountChips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  amountChip: { backgroundColor: "#E0F2FE", borderColor: "#7DD3FC", borderRadius: 8, borderWidth: 1, minHeight: 38, justifyContent: "center", overflow: "hidden", paddingHorizontal: 10, paddingVertical: 7 },
  amountChipText: { color: "#075985", fontSize: 13, fontWeight: "900" },
  segment: { backgroundColor: "#E2E8F0", borderRadius: 8, flexDirection: "row", padding: 4 },
  segmentButton: { alignItems: "center", borderRadius: 6, flex: 1, minHeight: 44, justifyContent: "center", overflow: "hidden", paddingVertical: 10 },
  segmentButtonActive: { backgroundColor: "#FFFFFF" },
  segmentText: { color: "#475569", fontSize: 13, fontWeight: "900" },
  segmentTextActive: { color: "#0F766E" },
  optionRow: { gap: 8, paddingVertical: 2 },
  option: { borderColor: "#CBD5E1", borderRadius: 8, borderWidth: 1, minHeight: 44, justifyContent: "center", minWidth: 82, overflow: "hidden", paddingHorizontal: 12, paddingVertical: 10 },
  optionCompact: { minWidth: 56 },
  optionActive: { backgroundColor: "#DBEAFE", borderColor: "#0EA5E9" },
  optionText: { color: "#475569", fontSize: 14, fontWeight: "800", textAlign: "center" },
  optionTextActive: { color: "#075985" },
  primaryButton: { alignItems: "center", backgroundColor: "#0EA5E9", borderRadius: 8, flex: 1, minHeight: 54, justifyContent: "center", overflow: "hidden", paddingHorizontal: 8, paddingVertical: 10, shadowColor: "#0284C7", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.2, shadowRadius: 8, elevation: 2 },
  primaryButtonContent: { alignItems: "center", flexDirection: "row", gap: 5, justifyContent: "center", maxWidth: "100%" },
  primaryButtonText: { color: "#FFFFFF", flexShrink: 1, fontSize: 14, fontWeight: "900", includeFontPadding: false, lineHeight: 17, textAlign: "center" },
  secondaryButton: { backgroundColor: "#FFF7ED", borderColor: "#FDBA74", borderWidth: 1, shadowOpacity: 0.04 },
  secondaryButtonText: { color: "#9A3412" },
  buttonDisabled: { opacity: 0.62 },
  buttonPressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
  quickGrid: { flexDirection: "row", gap: 6 },
  actionRow: { flexDirection: "row", gap: 6 },
  insightText: { backgroundColor: "#F8FAFC", borderRadius: 8, color: "#334155", fontSize: 14, fontWeight: "700", lineHeight: 20, padding: 10 },
  emptyText: { color: "#64748B", fontSize: 14, fontWeight: "700", lineHeight: 20 },
  emptyAction: { alignItems: "center", backgroundColor: "#F8FAFC", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 10, padding: 10 },
  emptyActionButton: { alignItems: "center", backgroundColor: "#E0F2FE", borderColor: "#7DD3FC", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 5, minHeight: 40, overflow: "hidden", paddingHorizontal: 10, paddingVertical: 7 },
  emptyActionText: { color: "#075985", fontSize: 13, fontWeight: "900" },
  accountRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 10 },
  linkText: { color: "#0284C7", fontSize: 14, fontWeight: "900" },
  linkTextCenter: { color: "#0284C7", fontSize: 14, fontWeight: "900", textAlign: "center" },
  limitRow: { gap: 8 },
  limitHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", gap: 10 },
  limitInput: { backgroundColor: "#F8FAFC", borderColor: "#CBD5E1", borderRadius: 8, borderWidth: 1, color: "#0F172A", fontSize: 14, fontWeight: "800", includeFontPadding: false, lineHeight: 19, minHeight: 48, paddingHorizontal: 10, paddingVertical: Platform.OS === "android" ? 6 : 8, textAlignVertical: "center", width: 96 },
  limitOver: { color: "#BE123C" },
  toggleRow: { alignItems: "center", borderRadius: 8, flexDirection: "row", gap: 10, minHeight: 48, overflow: "hidden" },
  checkbox: { borderColor: "#94A3B8", borderRadius: 6, borderWidth: 2, height: 22, width: 22 },
  checkboxActive: { backgroundColor: "#0EA5E9", borderColor: "#0EA5E9" },
  toggleText: { color: "#334155", flex: 1, fontSize: 14, fontWeight: "800" },
  itemRow: { alignItems: "center", backgroundColor: "#FFFFFF", borderColor: "#E2E8F0", borderRadius: 8, borderWidth: 1, flexDirection: "row", gap: 8, padding: 10 },
  itemMain: { borderRadius: 6, flex: 1, minHeight: 44, justifyContent: "center", minWidth: 0, overflow: "hidden" },
  itemTitle: { color: "#0F172A", fontSize: 15, fontWeight: "900" },
  paidText: { color: "#64748B", textDecorationLine: "line-through" },
  itemMeta: { color: "#64748B", fontSize: 12, fontWeight: "700", marginTop: 2 },
  dueLabel: { alignSelf: "flex-start", backgroundColor: "#E0F2FE", borderRadius: 6, color: "#075985", fontSize: 11, fontWeight: "900", marginTop: 5, paddingHorizontal: 7, paddingVertical: 4 },
  dueLabelDanger: { backgroundColor: "#FFE4E6", color: "#BE123C" },
  dueLabelWarning: { backgroundColor: "#FEF3C7", color: "#92400E" },
  itemAmount: { color: "#0F172A", fontSize: 14, fontWeight: "900" },
  smallButton: { backgroundColor: "#FEF3C7", borderRadius: 6, justifyContent: "center", minHeight: 44, overflow: "hidden", paddingHorizontal: 10, paddingVertical: 7 },
  smallButtonDone: { backgroundColor: "#DCFCE7" },
  smallButtonText: { color: "#92400E", fontSize: 12, fontWeight: "900" },
  smallButtonDoneText: { color: "#166534" },
  removeButton: { borderRadius: 6, justifyContent: "center", minHeight: 44, overflow: "hidden", paddingHorizontal: 6, paddingVertical: 8 },
  removeButtonText: { color: "#BE123C", fontSize: 12, fontWeight: "900" },
  bottomTabs: { alignItems: "center", backgroundColor: "rgba(255,255,255,0.96)", borderColor: "#BAE6FD", borderRadius: 8, borderWidth: 1, bottom: Platform.OS === "android" ? 24 : 14, flexDirection: "row", gap: 4, left: 14, paddingHorizontal: 8, paddingVertical: 8, position: "absolute", right: 14, shadowColor: "#0369A1", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.16, shadowRadius: 18, elevation: 8 },
  tabButton: { alignItems: "center", borderRadius: 8, flex: 1, gap: 2, minHeight: 52, justifyContent: "center" },
  tabButtonActive: { backgroundColor: "#0EA5E9" },
  tabText: { color: "#64748B", fontSize: 12, fontWeight: "900" },
  tabTextActive: { color: "#FFFFFF" },
  fab: { alignItems: "center", backgroundColor: "#F97316", borderRadius: 999, bottom: Platform.OS === "android" ? 104 : 92, height: 56, justifyContent: "center", overflow: "hidden", position: "absolute", right: 18, width: 56, shadowColor: "#EA580C", shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.28, shadowRadius: 16, elevation: 8 },
  fabText: { color: "#FFFFFF", fontSize: 32, fontWeight: "700", lineHeight: 34 },
  undoBar: { alignItems: "center", backgroundColor: "#0F172A", borderRadius: 8, bottom: Platform.OS === "android" ? 104 : 92, flexDirection: "row", justifyContent: "space-between", left: 18, paddingHorizontal: 14, paddingVertical: 12, position: "absolute", right: 86 },
  undoText: { color: "#FFFFFF", flex: 1, fontSize: 13, fontWeight: "800" },
  undoAction: { color: "#5EEAD4", fontSize: 14, fontWeight: "900" },
  modalKeyboard: { flex: 1 },
  modalBackdrop: { backgroundColor: "rgba(15, 23, 42, 0.5)", flex: 1, justifyContent: "flex-end" },
  modalScrollContent: { flexGrow: 1, justifyContent: "flex-end" },
  modalCard: { backgroundColor: "#FFFFFF", borderTopLeftRadius: 12, borderTopRightRadius: 12, gap: 10, maxHeight: "92%", padding: 16 },
  confirmCard: { backgroundColor: "#FFFFFF", borderTopLeftRadius: 12, borderTopRightRadius: 12, gap: 12, padding: 16 },
  confirmIcon: { alignItems: "center", backgroundColor: "#FFE4E6", borderRadius: 8, height: 46, justifyContent: "center", width: 46 },
});
