import "server-only";

import type { Db } from "mongodb";
import { z } from "zod";
import {
  budgetAmountSchema, monthString, monthlyBudgetResponseSchema, monthlyBudgetTotalsSchema,
  type MonthlyBudget, type MonthlyBudgetDetails,
} from "@/lib/api-contracts";
import { authorize } from "./auth";
import { nonSalaryCreditCategories, storedDateRange, storedTransactionDay, type ExpenseRecord } from "./db";
import { invalidateFinancialCache, readFinancialCache } from "./financial-cache";
import { apiRoute, formatDate, readBody } from "./http";

interface BudgetRecord {
  _id: string;
  userId: string;
  month: string;
  amount: number;
}

type UserContext = { params: Promise<{ userId: string }> };
const updateSchema = z.object({ amount: budgetAmountSchema.nullable() });
const budgetHeaders = { "Cache-Control": "private, no-store" };

export async function readBudgetAmount(db: Db, userId: string, month: string) {
  const budget = await db.collection<BudgetRecord>("monthlyBudgets").findOne({ _id: `${userId}:${month}` });
  return budget?.amount ?? null;
}

async function readMonthlyTotals(db: Db, userId: string, month: string) {
  const start = `${month}-01`;
  const lastDay = new Date(start);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  const end = lastDay.toISOString().slice(0, 10);
  // Match the budget card's previous rounding per transaction.
  const paise = { $floor: { $add: [{ $multiply: ["$amount", 100] }, 0.5] } };
  const isCredit = { $eq: ["$type", "credit"] };
  const isSalary = { $and: [isCredit, { $not: [{ $in: ["$category", nonSalaryCreditCategories] }] }] };
  const totals = await db.collection<ExpenseRecord>("expenses").aggregate<z.infer<typeof monthlyBudgetTotalsSchema>>([
    { $match: { userId, ...storedDateRange(start, end) } },
    { $set: { day: storedTransactionDay() } },
    { $match: { day: { $gte: start, $lte: end } } },
    {
      $group: {
        _id: null,
        spentPaise: { $sum: { $cond: [isCredit, 0, paise] } },
        salaryPaise: { $sum: { $cond: [isSalary, paise, 0] } },
        receivedPaise: { $sum: { $cond: [isCredit, paise, 0] } },
      },
    },
    { $project: { _id: 0, spentPaise: 1, salaryPaise: 1, receivedPaise: 1 } },
  ]).next();
  return totals ?? { spentPaise: 0, salaryPaise: 0, receivedPaise: 0 };
}

async function getBudgetContext(request: Request, context: UserContext) {
  const { userId } = await context.params;
  const { db, user } = await authorize(request, userId);
  const query = new URL(request.url).searchParams;
  const month = monthString.parse(query.get("month") ?? formatDate(new Date()).slice(0, 7));
  return { db, user, month, userId, query };
}

export const getMonthlyBudget = apiRoute(async (request: Request, context: UserContext) => {
  const { db, user, month, userId, query } = await getBudgetContext(request, context);
  const budget = readFinancialCache(db, user, { kind: "budgets", month }, monthlyBudgetResponseSchema, async () => {
    return { month, amount: await readBudgetAmount(db, userId, month) };
  });
  if (query.get("includeTotals") !== "1") {
    return Response.json(await budget, { headers: budgetHeaders });
  }
  const [limit, totals] = await Promise.all([
    budget,
    readFinancialCache(db, user, { kind: "transactions", scope: `monthly-totals:${month}` }, monthlyBudgetTotalsSchema, () => (
      readMonthlyTotals(db, userId, month)
    )),
  ]);
  return Response.json({ ...limit, ...totals } satisfies MonthlyBudgetDetails, { headers: budgetHeaders });
});

export const setMonthlyBudget = apiRoute(async (request: Request, context: UserContext) => {
  const { db, user, month, userId } = await getBudgetContext(request, context);
  const { amount } = await readBody(request, updateSchema);
  const budgets = db.collection<BudgetRecord>("monthlyBudgets");
  const filter = { _id: `${userId}:${month}` };
  const target = { kind: "budgets", month } as const;
  if (amount === null) {
    const result = await budgets.deleteOne(filter);
    if (result.deletedCount > 0) await invalidateFinancialCache(db, user, target);
  } else {
    const result = await budgets.updateOne(filter, { $set: { amount }, $setOnInsert: { userId, month } }, { upsert: true });
    if (result.modifiedCount > 0 || result.upsertedCount > 0) await invalidateFinancialCache(db, user, target);
  }
  return Response.json({ month, amount } satisfies MonthlyBudget, { headers: budgetHeaders });
});
