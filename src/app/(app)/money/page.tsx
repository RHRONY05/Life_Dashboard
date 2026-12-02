import React, { Suspense } from "react";
import { requireOwner } from "@/lib/auth";
import { getSpendingSummary, listExpenses } from "@/lib/services/spending";
import { getMoneyOverview } from "@/lib/services/money";
import { listPaymentTodos } from "@/lib/services/payment-todos";
import { MoneyClient } from "@/components/money/MoneyClient";
import { HydrationMark } from "@/components/shell/HydrationMark";
import { todayIn } from "@/lib/domain/dates";

const APP_TIMEZONE = process.env.APP_TIMEZONE || "Asia/Dhaka";

export default async function MoneyPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; tab?: string }>;
}) {
  const ctx = await requireOwner();
  const now = new Date();
  const currentMonth = todayIn(now, APP_TIMEZONE).slice(0, 7);
  const { month: rawMonth } = await searchParams;
  const isValidMonth =
    Boolean(rawMonth) &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth!) &&
    rawMonth! <= currentMonth;
  const initialMonth = isValidMonth ? rawMonth! : currentMonth;

  const [summary, expensesData, moneyOverview, paymentTodos] = await Promise.all([
    getSpendingSummary(ctx, now, initialMonth),
    listExpenses(ctx, { month: initialMonth }, 14, now),
    getMoneyOverview(ctx),
    listPaymentTodos(ctx),
  ]);

  return (
    <Suspense>
      <HydrationMark />
      <MoneyClient
        initialSummary={summary}
        initialDays={expensesData.days}
        initialHasMoreSpending={expensesData.hasMore}
        initialMonth={initialMonth}
        initialMoneyOverview={moneyOverview}
        initialPaymentTodos={[...paymentTodos.open, ...paymentTodos.paid]}
      />
    </Suspense>
  );
}
