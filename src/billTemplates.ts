import { billTemplateKey, defaultBillFrequency, defaultDueDayOfMonth } from "./billSchedule";
import { BudgetItem, WeeklyBudget } from "./types";

export type BudgetTemplateId = "student" | "family" | "freelancer";

type TemplateSpec = {
  label: string;
  detail: string;
  income: Omit<BudgetItem, "id">[];
  bills: Omit<BudgetItem, "id">[];
  category_limits: Record<string, number>;
  savings_goal: number;
};

const templates: Record<BudgetTemplateId, TemplateSpec> = {
  student: {
    label: "Student",
    detail: "Allowance, weekly load, school and fare limits",
    income: [{ title: "Allowance", amount: 3000, category: "Allowance", recurring: true }],
    bills: [
      {
        title: "Cellular load",
        amount: 99,
        category: "Load",
        billFrequency: "weekly",
        dueDay: "Sat",
        recurring: true,
        paid: false
      }
    ],
    category_limits: { Food: 1200, Fare: 500, School: 400 },
    savings_goal: 200
  },
  family: {
    label: "Family",
    detail: "Salary, rent, utilities, and weekly load",
    income: [{ title: "Salary", amount: 25000, category: "Salary", recurring: true }],
    bills: [
      { title: "House rent", amount: 8000, category: "Rent", billFrequency: "monthly", dueDayOfMonth: 5, recurring: true, paid: false },
      { title: "Electric bill", amount: 2500, category: "Electric", billFrequency: "monthly", dueDayOfMonth: 28, recurring: true, paid: false },
      { title: "Water bill", amount: 450, category: "Water", billFrequency: "monthly", dueDayOfMonth: 15, recurring: true, paid: false },
      { title: "Internet", amount: 1699, category: "Internet", billFrequency: "monthly", dueDayOfMonth: 10, recurring: true, paid: false },
      { title: "Cellular load", amount: 150, category: "Load", billFrequency: "weekly", dueDay: "Sun", recurring: true, paid: false }
    ],
    category_limits: { Food: 6000, Groceries: 3500, Health: 1000 },
    savings_goal: 2000
  },
  freelancer: {
    label: "Freelancer",
    detail: "Flexible income, internet, and rent",
    income: [
      { title: "Client payment", amount: 15000, category: "Side job", recurring: true },
      { title: "Retainer", amount: 8000, category: "Salary", recurring: false }
    ],
    bills: [
      { title: "Internet", amount: 1699, category: "Internet", billFrequency: "monthly", dueDayOfMonth: 10, recurring: true, paid: false },
      { title: "House rent", amount: 6000, category: "Rent", billFrequency: "monthly", dueDayOfMonth: 5, recurring: true, paid: false },
      { title: "Cellular load", amount: 99, category: "Load", billFrequency: "weekly", dueDay: "Fri", recurring: true, paid: false }
    ],
    category_limits: { Food: 3500, Fare: 800 },
    savings_goal: 3000
  }
};

export const budgetTemplateList: { id: BudgetTemplateId; label: string; detail: string }[] = (
  Object.entries(templates) as [BudgetTemplateId, TemplateSpec][]
).map(([id, spec]) => ({ id, label: spec.label, detail: spec.detail }));

function stampItems<T extends Omit<BudgetItem, "id">>(items: T[], prefix: string): BudgetItem[] {
  return items.map((item, index) => {
    const frequency = item.billFrequency ?? (item.dueDayOfMonth ? "monthly" : defaultBillFrequency(item.category));
    return {
      ...item,
      id: `${prefix}-${index}-${Date.now()}`,
      billFrequency: frequency,
      dueDayOfMonth: frequency === "monthly" ? item.dueDayOfMonth ?? defaultDueDayOfMonth(item.category) : undefined,
      dueDay: frequency === "weekly" ? item.dueDay ?? "Mon" : undefined
    };
  });
}

export function applyBudgetTemplate(budget: WeeklyBudget, templateId: BudgetTemplateId): WeeklyBudget {
  const spec = templates[templateId];
  const stamp = `${templateId}-${Date.now()}`;
  const existingBillKeys = new Set(budget.bills.map(billTemplateKey));
  const existingIncomeKeys = new Set(
    budget.income_entries.map((item) => `${item.category}|${item.title.trim().toLowerCase()}`)
  );

  const newBills = stampItems(spec.bills, stamp).filter((item) => !existingBillKeys.has(billTemplateKey(item)));
  const newIncome = stampItems(spec.income, stamp).filter(
    (item) => !existingIncomeKeys.has(`${item.category}|${item.title.trim().toLowerCase()}`)
  );
  const income_entries = [...newIncome, ...budget.income_entries];
  const mergedLimits = { ...spec.category_limits, ...budget.category_limits };

  return {
    ...budget,
    bills: [...newBills, ...budget.bills],
    income_entries,
    income: income_entries.reduce((sum, item) => sum + item.amount, 0) || budget.income,
    category_limits: mergedLimits,
    savings_goal: budget.savings_goal > 0 ? budget.savings_goal : spec.savings_goal
  };
}
