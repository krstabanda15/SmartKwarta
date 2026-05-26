import AsyncStorage from "@react-native-async-storage/async-storage";
import { isBillFullyPaid } from "./billPayments";
import { WeeklyBudget } from "./types";

const STREAK_KEY = "smartkwarta-savings-streak";

export type SavingsStreak = {
  count: number;
  lastWeek: string;
};

export async function loadSavingsStreak() {
  const raw = await AsyncStorage.getItem(STREAK_KEY);
  return raw ? (JSON.parse(raw) as SavingsStreak) : { count: 0, lastWeek: "" };
}

export async function saveSavingsStreak(streak: SavingsStreak) {
  await AsyncStorage.setItem(STREAK_KEY, JSON.stringify(streak));
}

export function weekOnTrack(budget: WeeklyBudget, remaining: number) {
  const savingsOk = budget.savings_goal <= 0 || remaining >= 0;
  const billsOk = budget.bills.length === 0 || budget.bills.every((item) => isBillFullyPaid(item));
  return savingsOk && billsOk;
}

export async function updateSavingsStreak(weekStart: string, budget: WeeklyBudget, remaining: number) {
  const streak = await loadSavingsStreak();
  const onTrack = weekOnTrack(budget, remaining);

  if (streak.lastWeek === weekStart) {
    return { streak, increased: false, onTrack };
  }

  if (!onTrack) {
    const reset = { count: 0, lastWeek: weekStart };
    await saveSavingsStreak(reset);
    return { streak: reset, increased: false, onTrack: false };
  }

  const next = { count: streak.count + 1, lastWeek: weekStart };
  await saveSavingsStreak(next);
  return { streak: next, increased: true, onTrack: true };
}
