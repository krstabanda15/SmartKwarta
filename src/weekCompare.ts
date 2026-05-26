import { sumBillObligations } from "./billPayments";
import { WeeklyBudget } from "./types";

export type WeekSnapshot = {
  income: number;
  bills: number;
  expenses: number;
  savings: number;
  remaining: number;
};

export function weekSnapshot(budget: WeeklyBudget): WeekSnapshot {
  const income = budget.income_entries.reduce((sum, item) => sum + item.amount, 0) || budget.income;
  const bills = sumBillObligations(budget.bills);
  const expenses = budget.expenses.reduce((sum, item) => sum + item.amount, 0);
  const savings = budget.savings_goal;
  return {
    income,
    bills,
    expenses,
    savings,
    remaining: income - bills - expenses - savings
  };
}

export type WeekComparisonRow = {
  label: string;
  current: number;
  previous: number;
  delta: number;
};

export function compareWeeks(current: WeekSnapshot, previous: WeekSnapshot): WeekComparisonRow[] {
  const rows: WeekComparisonRow[] = [
    { label: "Income", current: current.income, previous: previous.income, delta: current.income - previous.income },
    { label: "Bills left", current: current.bills, previous: previous.bills, delta: current.bills - previous.bills },
    { label: "Spending", current: current.expenses, previous: previous.expenses, delta: current.expenses - previous.expenses },
    { label: "Remaining", current: current.remaining, previous: previous.remaining, delta: current.remaining - previous.remaining }
  ];
  return rows;
}
