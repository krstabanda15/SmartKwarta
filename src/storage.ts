import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "./supabase";
import { billAmountPaid, isBillFullyPaid } from "./billPayments";
import { normalizeBillItem } from "./billSchedule";
import { WeeklyBudget } from "./types";

const DEVICE_ID_KEY = "budget-planner-device-id";
const PENDING_SYNC_KEY = "budget-planner-pending-sync";
const budgetKey = (ownerId: string, weekStart: string) => `budget-planner-week-${ownerId}-${weekStart}`;

export async function getDeviceUserId() {
  const existing = await AsyncStorage.getItem(DEVICE_ID_KEY);
  if (existing) {
    return existing;
  }

  const generated = `device-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  await AsyncStorage.setItem(DEVICE_ID_KEY, generated);
  return generated;
}

export async function loadWeeklyBudget(
  weekStart: string,
  deviceUserId: string,
  userId?: string | null
): Promise<WeeklyBudget | null> {
  const ownerId = userId ?? deviceUserId;

  if (supabase && userId) {
    const { data, error } = await supabase
      .from("weekly_budgets")
      .select("*")
      .eq("user_id", userId)
      .eq("week_start", weekStart)
      .maybeSingle();

    if (!error && data) {
      const normalized = normalizeBudget(data as WeeklyBudget, deviceUserId, userId);
      await AsyncStorage.setItem(budgetKey(ownerId, weekStart), JSON.stringify(normalized));
      return normalized;
    }
  }

  const cached = await AsyncStorage.getItem(budgetKey(ownerId, weekStart));
  return cached ? normalizeBudget(JSON.parse(cached) as WeeklyBudget, deviceUserId, userId) : null;
}

export async function saveWeeklyBudget(budget: WeeklyBudget) {
  const ownerId = budget.user_id ?? budget.device_user_id;
  const key = budgetKey(ownerId, budget.week_start);
  await AsyncStorage.setItem(key, JSON.stringify(budget));

  if (!supabase || !budget.user_id) {
    return { synced: false, message: "Saved on this phone" };
  }

  const { error } = await supabase.from("weekly_budgets").upsert(
    {
      ...budget,
      updated_at: new Date().toISOString()
    },
    { onConflict: "user_id,week_start" }
  );

  if (error) {
    await markPendingSync(key);
    return { synced: false, message: "Saved locally. Pending sync." };
  }

  await clearPendingSync(key);
  return { synced: true, message: "Synced to Supabase" };
}

export async function loadMonthlyBudgets(
  monthDate: string,
  deviceUserId: string,
  userId?: string | null
): Promise<WeeklyBudget[]> {
  const ownerId = userId ?? deviceUserId;
  const monthStart = new Date(`${monthDate.slice(0, 7)}-01T00:00:00`);
  const monthEnd = new Date(monthStart);
  monthEnd.setMonth(monthEnd.getMonth() + 1);
  const startIso = monthStart.toISOString().slice(0, 10);
  const endIso = monthEnd.toISOString().slice(0, 10);

  if (supabase && userId) {
    const { data, error } = await supabase
      .from("weekly_budgets")
      .select("*")
      .eq("user_id", userId)
      .gte("week_start", startIso)
      .lt("week_start", endIso)
      .order("week_start", { ascending: true });

    if (!error && data) {
      const normalized = data.map((item) => normalizeBudget(item as WeeklyBudget, deviceUserId, userId));
      await Promise.all(normalized.map((item) => AsyncStorage.setItem(budgetKey(ownerId, item.week_start), JSON.stringify(item))));
      return normalized;
    }
  }

  const keys = await AsyncStorage.getAllKeys();
  const matchingKeys = keys.filter((key) => key.startsWith(`budget-planner-week-${ownerId}-`));
  const values = await AsyncStorage.multiGet(matchingKeys);
  return values
    .map(([, value]) => (value ? normalizeBudget(JSON.parse(value) as WeeklyBudget, deviceUserId, userId) : null))
    .filter((item): item is WeeklyBudget => Boolean(item))
    .filter((item) => item.week_start >= startIso && item.week_start < endIso)
    .sort((a, b) => a.week_start.localeCompare(b.week_start));
}

export async function getPendingSyncCount() {
  const raw = await AsyncStorage.getItem(PENDING_SYNC_KEY);
  return raw ? (JSON.parse(raw) as string[]).length : 0;
}

export async function retryPendingSync() {
  if (!supabase) {
    return { synced: 0, remaining: await getPendingSyncCount() };
  }

  const raw = await AsyncStorage.getItem(PENDING_SYNC_KEY);
  const pending = raw ? (JSON.parse(raw) as string[]) : [];
  let synced = 0;
  for (const key of pending) {
    const cached = await AsyncStorage.getItem(key);
    if (!cached) {
      await clearPendingSync(key);
      continue;
    }
    const budget = JSON.parse(cached) as WeeklyBudget;
    if (!budget.user_id) {
      await clearPendingSync(key);
      continue;
    }
    const { error } = await supabase.from("weekly_budgets").upsert({ ...budget, updated_at: new Date().toISOString() }, { onConflict: "user_id,week_start" });
    if (!error) {
      synced += 1;
      await clearPendingSync(key);
    }
  }
  return { synced, remaining: await getPendingSyncCount() };
}

async function markPendingSync(key: string) {
  const raw = await AsyncStorage.getItem(PENDING_SYNC_KEY);
  const pending = new Set(raw ? (JSON.parse(raw) as string[]) : []);
  pending.add(key);
  await AsyncStorage.setItem(PENDING_SYNC_KEY, JSON.stringify([...pending]));
}

async function clearPendingSync(key: string) {
  const raw = await AsyncStorage.getItem(PENDING_SYNC_KEY);
  if (!raw) {
    return;
  }
  const pending = (JSON.parse(raw) as string[]).filter((item) => item !== key);
  await AsyncStorage.setItem(PENDING_SYNC_KEY, JSON.stringify(pending));
}

function normalizeBudget(budget: WeeklyBudget, deviceUserId: string, userId?: string | null): WeeklyBudget {
  return {
    ...budget,
    user_id: budget.user_id ?? userId ?? null,
    device_user_id: budget.device_user_id ?? deviceUserId,
    income_entries: budget.income_entries ?? [],
    category_limits: budget.category_limits ?? {},
    bills: (budget.bills ?? []).map((item) => {
      const normalized = normalizeBillItem(item);
      const paidAmount = billAmountPaid(normalized);
      return {
        ...normalized,
        paid: isBillFullyPaid(normalized),
        paidAmount: paidAmount > 0 ? paidAmount : undefined
      };
    }),
    expenses: budget.expenses ?? [],
    notes: budget.notes ?? "",
    onboarded: budget.onboarded ?? false
  };
}
