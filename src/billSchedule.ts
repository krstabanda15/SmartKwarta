import { isBillFullyPaid } from "./billPayments";
import { BudgetItem, BillFrequency, WeeklyBudget } from "./types";

export const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export const monthDays = Array.from({ length: 31 }, (_, index) => String(index + 1));

const monthlyCategories = new Set(["Rent", "Electric", "Water", "Internet"]);
const weeklyCategories = new Set(["Load"]);

export function billFrequency(item: BudgetItem): BillFrequency {
  if (item.billFrequency === "weekly" || item.billFrequency === "monthly") {
    return item.billFrequency;
  }
  if (monthlyCategories.has(item.category)) {
    return "monthly";
  }
  return "weekly";
}

export function defaultBillFrequency(category: string): BillFrequency {
  if (weeklyCategories.has(category)) {
    return "weekly";
  }
  if (monthlyCategories.has(category)) {
    return "monthly";
  }
  return "weekly";
}

export function defaultDueDayOfMonth(category: string): number {
  const map: Record<string, number> = {
    Rent: 5,
    Electric: 28,
    Water: 15,
    Internet: 10
  };
  return map[category] ?? 1;
}

export function monthKeyFromDate(isoDate: string) {
  return isoDate.slice(0, 7);
}

export function shiftMonth(monthKey: string, delta: number) {
  const [yearText, monthText] = monthKey.split("-");
  const date = new Date(Number(yearText), Number(monthText) - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function formatMonthLabel(monthKey: string) {
  const [yearText, monthText] = monthKey.split("-");
  const date = new Date(Number(yearText), Number(monthText) - 1, 1);
  return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function clampDueDayOfMonth(year: number, monthIndex: number, dueDayOfMonth: number) {
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  return Math.min(Math.max(1, dueDayOfMonth), lastDay);
}

export function dueDayOfMonthForBill(item: BudgetItem) {
  return clampDueDayOfMonth(
    new Date().getFullYear(),
    new Date().getMonth(),
    item.dueDayOfMonth ?? defaultDueDayOfMonth(item.category)
  );
}

function dayDate(weekStart: string, shortDay?: string) {
  const index = days.indexOf((shortDay ?? "") as (typeof days)[number]);
  if (index < 0) {
    return null;
  }
  const date = new Date(`${weekStart}T00:00:00`);
  date.setDate(date.getDate() + index);
  date.setHours(0, 0, 0, 0);
  return date;
}

export function monthlyDueDateInWeek(weekStart: string, dueDayOfMonth: number) {
  const start = new Date(`${weekStart}T00:00:00`);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  end.setHours(23, 59, 59, 999);

  for (let cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    const clamped = clampDueDayOfMonth(cursor.getFullYear(), cursor.getMonth(), dueDayOfMonth);
    if (cursor.getDate() === clamped) {
      const due = new Date(cursor);
      due.setHours(0, 0, 0, 0);
      return due;
    }
  }
  return null;
}

export function isBillDueInWeek(weekStart: string, item: BudgetItem) {
  if (billFrequency(item) === "weekly") {
    return Boolean(item.dueDay && dayDate(weekStart, item.dueDay));
  }
  return Boolean(monthlyDueDateInWeek(weekStart, item.dueDayOfMonth ?? defaultDueDayOfMonth(item.category)));
}

export function billDueDate(weekStart: string, item: BudgetItem) {
  if (billFrequency(item) === "weekly") {
    return dayDate(weekStart, item.dueDay);
  }
  return monthlyDueDateInWeek(weekStart, item.dueDayOfMonth ?? defaultDueDayOfMonth(item.category));
}

export function billDueStatus(item: BudgetItem, weekStart: string) {
  if (isBillFullyPaid(item)) {
    return null;
  }
  const dueDate = billDueDate(weekStart, item);
  if (!dueDate) {
    return null;
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.round((dueDate.getTime() - today.getTime()) / 86400000);
  if (diffDays < 0) {
    return { label: "Overdue", tone: "danger" as const };
  }
  if (diffDays === 0) {
    return { label: "Due today", tone: "warning" as const };
  }
  if (diffDays === 1) {
    return { label: "Due tomorrow", tone: "notice" as const };
  }
  return null;
}

export function billScheduleLabel(item: BudgetItem) {
  if (billFrequency(item) === "monthly") {
    const dom = item.dueDayOfMonth ?? defaultDueDayOfMonth(item.category);
    return `Monthly - due day ${dom}`;
  }
  return item.dueDay ? `Weekly - ${item.dueDay}` : "Weekly";
}

export function billTemplateKey(item: BudgetItem) {
  const dom = item.dueDayOfMonth ?? defaultDueDayOfMonth(item.category);
  return `${billFrequency(item)}|${item.category}|${item.title.trim().toLowerCase()}|${item.dueDay ?? ""}|${dom}`;
}

export function dedupeBills(bills: BudgetItem[]) {
  const map = new Map<string, BudgetItem>();
  for (const bill of bills) {
    const existing = map.get(billTemplateKey(bill));
    if (!existing) {
      map.set(billTemplateKey(bill), bill);
      continue;
    }
    if (isBillFullyPaid(bill) && !isBillFullyPaid(existing)) {
      map.set(billTemplateKey(bill), bill);
    }
  }
  return [...map.values()];
}

export function collectMonthBills(budgets: WeeklyBudget[], monthKey: string) {
  const inMonth = budgets.filter((budget) => monthKeyFromDate(budget.week_start) === monthKey);
  return dedupeBills(inMonth.flatMap((budget) => budget.bills));
}

export function weeksRemainingInMonth(weekStart: string) {
  const [yearText, monthText] = monthKeyFromDate(weekStart).split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText) - 1;
  const monthEnd = new Date(year, monthIndex + 1, 0);
  monthEnd.setHours(0, 0, 0, 0);
  const cursor = new Date(`${weekStart}T00:00:00`);
  cursor.setHours(0, 0, 0, 0);
  let count = 0;
  while (cursor <= monthEnd) {
    count += 1;
    cursor.setDate(cursor.getDate() + 7);
  }
  return Math.max(1, count);
}

export function monthlyReserveAmount(bills: BudgetItem[], weekStart: string) {
  const monthKey = monthKeyFromDate(weekStart);
  const monthBills = dedupeBills(bills).filter((item) => billFrequency(item) === "monthly" && !isBillFullyPaid(item));
  const notDueThisWeek = monthBills.filter((item) => !isBillDueInWeek(weekStart, item));
  const total = notDueThisWeek.reduce((sum, item) => sum + item.amount, 0);
  if (total <= 0) {
    return 0;
  }
  return Math.round(total / weeksRemainingInMonth(weekStart));
}

export function rollForwardBills(previousBills: BudgetItem[], targetWeek: string) {
  return previousBills
    .filter((item) => item.recurring)
    .filter((item) => {
      if (billFrequency(item) === "weekly") {
        return true;
      }
      return isBillDueInWeek(targetWeek, item);
    })
    .map((item) => ({
      ...item,
      id: `${Date.now()}-${item.id}`,
      paid: false,
      paidAmount: undefined,
      billFrequency: billFrequency(item),
      dueDayOfMonth: item.dueDayOfMonth ?? defaultDueDayOfMonth(item.category)
    }));
}

export function rollForwardIncome(previousIncome: BudgetItem[]) {
  return previousIncome
    .filter((item) => item.recurring)
    .map((item) => ({
      ...item,
      id: `${Date.now()}-${item.id}`
    }));
}

export function notificationDatesForBill(weekStart: string, item: BudgetItem) {
  const due = billDueDate(weekStart, item);
  if (!due) {
    return { tomorrow: null as Date | null, due: null as Date | null };
  }
  const tomorrow = new Date(due);
  tomorrow.setDate(tomorrow.getDate() - 1);
  tomorrow.setHours(9, 0, 0, 0);
  const dueAt = new Date(due);
  dueAt.setHours(9, 0, 0, 0);
  const now = new Date();
  return {
    tomorrow: tomorrow > now ? tomorrow : null,
    due: dueAt > now ? dueAt : null
  };
}

function jsDayToShortDay(jsDay: number) {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][jsDay] ?? "Mon";
}

export function billMatchesWeekday(weekStart: string, shortDay: string, item: BudgetItem) {
  if (isBillFullyPaid(item)) {
    return false;
  }
  if (billFrequency(item) === "weekly") {
    return item.dueDay === shortDay;
  }
  const date = dayDate(weekStart, shortDay);
  const due = monthlyDueDateInWeek(weekStart, item.dueDayOfMonth ?? defaultDueDayOfMonth(item.category));
  return Boolean(date && due && date.getTime() === due.getTime());
}

export type WeekCalendarCell = {
  shortDay: string;
  dateLabel: string;
  isToday: boolean;
  bills: BudgetItem[];
};

export function buildWeekCalendar(weekStart: string, bills: BudgetItem[]): WeekCalendarCell[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return days.map((shortDay) => {
    const date = dayDate(weekStart, shortDay)!;
    return {
      shortDay,
      dateLabel: String(date.getDate()),
      isToday: date.getTime() === today.getTime(),
      bills: bills.filter((item) => billMatchesWeekday(weekStart, shortDay, item))
    };
  });
}

export function nextBillDueDate(item: BudgetItem, from = new Date()) {
  const start = new Date(from);
  start.setHours(0, 0, 0, 0);

  if (billFrequency(item) === "weekly") {
    if (!item.dueDay) {
      return null;
    }
    for (let offset = 0; offset < 14; offset += 1) {
      const candidate = new Date(start);
      candidate.setDate(candidate.getDate() + offset);
      candidate.setHours(0, 0, 0, 0);
      if (jsDayToShortDay(candidate.getDay()) === item.dueDay) {
        return candidate;
      }
    }
    return null;
  }

  const dueDayOfMonth = item.dueDayOfMonth ?? defaultDueDayOfMonth(item.category);
  let year = start.getFullYear();
  let month = start.getMonth();
  for (let attempt = 0; attempt < 14; attempt += 1) {
    const due = new Date(year, month, clampDueDayOfMonth(year, month, dueDayOfMonth));
    due.setHours(0, 0, 0, 0);
    if (due >= start) {
      return due;
    }
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
  }
  return null;
}

export function upcomingBillsWithinDays(bills: BudgetItem[], withinDays = 7, from = new Date()) {
  const today = new Date(from);
  today.setHours(0, 0, 0, 0);
  const horizon = new Date(today);
  horizon.setDate(horizon.getDate() + withinDays);
  horizon.setHours(23, 59, 59, 999);

  return dedupeBills(bills.filter((item) => !isBillFullyPaid(item)))
    .map((bill) => ({ bill, due: nextBillDueDate(bill, today) }))
    .filter((entry): entry is { bill: BudgetItem; due: Date } => Boolean(entry.due && entry.due > today && entry.due <= horizon))
    .sort((a, b) => a.due.getTime() - b.due.getTime());
}

export function formatUpcomingDue(due: Date) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((due.getTime() - today.getTime()) / 86400000);
  if (diff === 1) {
    return "Tomorrow";
  }
  return due.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

export function normalizeBillItem(item: BudgetItem): BudgetItem {
  const frequency = billFrequency(item);
  return {
    ...item,
    billFrequency: frequency,
    dueDayOfMonth: frequency === "monthly" ? item.dueDayOfMonth ?? defaultDueDayOfMonth(item.category) : undefined,
    dueDay: frequency === "weekly" ? item.dueDay : undefined
  };
}
