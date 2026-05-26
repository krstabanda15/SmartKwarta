import { BudgetItem } from "./types";

export function billAmountPaid(item: BudgetItem) {
  if (item.paid && item.paidAmount === undefined) {
    return item.amount;
  }
  return Math.min(item.amount, Math.max(0, item.paidAmount ?? 0));
}

export function billAmountRemaining(item: BudgetItem) {
  return Math.max(0, item.amount - billAmountPaid(item));
}

export function isBillFullyPaid(item: BudgetItem) {
  return billAmountRemaining(item) <= 0;
}

export function billPaymentLabel(item: BudgetItem) {
  const remaining = billAmountRemaining(item);
  if (remaining <= 0) {
    return "Paid";
  }
  const paid = billAmountPaid(item);
  if (paid <= 0) {
    return "Due";
  }
  return `Partial (${paid}/${item.amount})`;
}

export function sumBillObligations(bills: BudgetItem[]) {
  return bills.reduce((sum, item) => sum + billAmountRemaining(item), 0);
}
