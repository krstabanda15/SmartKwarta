import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "./supabase";
import { WeeklyBudget } from "./types";

const DEVICE_ID_KEY = "budget-planner-device-id";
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
  await AsyncStorage.setItem(budgetKey(ownerId, budget.week_start), JSON.stringify(budget));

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
    return { synced: false, message: "Saved locally. Sync failed." };
  }

  return { synced: true, message: "Synced to Supabase" };
}

function normalizeBudget(budget: WeeklyBudget, deviceUserId: string, userId?: string | null): WeeklyBudget {
  return {
    ...budget,
    user_id: budget.user_id ?? userId ?? null,
    device_user_id: budget.device_user_id ?? deviceUserId,
    income_entries: budget.income_entries ?? [],
    category_limits: budget.category_limits ?? {},
    bills: budget.bills ?? [],
    expenses: budget.expenses ?? [],
    notes: budget.notes ?? "",
    onboarded: budget.onboarded ?? false
  };
}
