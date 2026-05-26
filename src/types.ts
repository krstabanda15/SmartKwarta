export type BillFrequency = "weekly" | "monthly";

export type BudgetItem = {
  id: string;
  title: string;
  amount: number;
  category: string;
  dueDay?: string;
  dueDayOfMonth?: number;
  billFrequency?: BillFrequency;
  spentDay?: string;
  paid?: boolean;
  paidAmount?: number;
  recurring?: boolean;
};

export type WeeklyBudget = {
  id?: string;
  user_id?: string | null;
  device_user_id: string;
  week_start: string;
  income: number;
  income_entries: BudgetItem[];
  savings_goal: number;
  category_limits: Record<string, number>;
  bills: BudgetItem[];
  expenses: BudgetItem[];
  notes: string;
  onboarded?: boolean;
};

export type ItemKind = "bill" | "expense" | "income";
