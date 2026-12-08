import "server-only";

import { ObjectId, type Collection, type Filter } from "mongodb";
import { z } from "zod";
import {
  allTransactionsResponseSchema,
  creditCategorySchema,
  dateString,
  transactionPageSize,
  transactionPeriodDays,
  transactionPeriodSchema,
  transactionPeriodSummarySchema,
  transactionRowsSchema,
  transactionTypeSchema,
  type AllTransactionsResponse,
  type ApiMessageResponse,
  type Credit,
  type Expense,
  type Transaction,
  type TransactionPeriod,
  type TransactionResponse,
} from "@/lib/api-contracts";
import { normalizeExpenseCategory, transportationCategory, transportationCategoryPattern } from "@/lib/categories";
import { authorize } from "./auth";
import { extractTransactions } from "./ai";
import { formatStoredTransactionDate, mongoIds, shiftDate, storedDateRange, storedTransactionDay, type ExpenseRecord } from "./db";
import { invalidateFinancialCache, readFinancialCache } from "./financial-cache";
import { apiRoute, formatDate, HttpError, readBody } from "./http";

const transactionFields = z.object({
  amount: z.number().finite().positive(),
  category: z.string().nullish(),
  date: dateString.nullish(),
});
const transactionCreate = transactionFields.extend({ type: transactionTypeSchema.default("expense") });
const transactionPatch = transactionFields.partial().extend({
  amount: transactionFields.shape.amount.nullish(),
});
const promptSchema = z.object({ prompt: z.string().trim().min(1).max(4_000) });
const pageQuery = z.object({
  period: transactionPeriodSchema.default("7d"),
  page: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().max(1_000_000)).default(1),
});

type UserContext = { params: Promise<{ userId: string }> };
type TransactionContext = { params: Promise<{ userId: string; transactionId: string }> };
const transactionCache = { kind: "transactions" } as const;

function toExpense({ _id, amount, category, date }: ExpenseRecord): Expense {
  return {
    id: _id.toString(),
    amount,
    category: normalizeExpenseCategory(category ?? "Other"),
    transactionDate: formatStoredTransactionDate(date),
  };
}

function toTransaction(record: ExpenseRecord): Transaction {
  const entry = toExpense(record);
  if (record.type !== "credit") return entry;
  const category = creditCategorySchema.safeParse(record.category);
  return { ...entry, type: "credit", category: category.success ? category.data : "Salary" };
}

function splitTransactions(records: ExpenseRecord[]) {
  const expenses: Expense[] = [];
  const credits: Credit[] = [];
  for (const record of records) {
    const entry = toTransaction(record);
    if ("type" in entry) {
      credits.push(entry);
    } else {
      expenses.push(entry);
    }
  }
  return { expenses, credits };
}

interface TransactionFacets {
  count: { total: number }[];
  categories: { _id: string; amount: number; count: number; firstDay: string }[];
  daily: { _id: string; amount: number }[];
  previous: { amount: number }[];
}

async function readTransactionRows(
  expenses: Collection<ExpenseRecord>, userId: string, start: string | null, endDate: string, page: number,
) {
  const range = start === null ? { userId } : { userId, ...storedDateRange(start, endDate) };
  const rows = await expenses.aggregate<ExpenseRecord>([
    { $match: range },
    { $set: { day: storedTransactionDay() } },
    ...(start === null ? [] : [{ $match: { day: { $gte: start, $lte: endDate } } }]),
    { $sort: { day: -1, _id: -1 } },
    { $skip: (page - 1) * transactionPageSize },
    { $limit: transactionPageSize },
  ], { allowDiskUse: true }).toArray();
  return rows.map(toTransaction);
}

async function readPeriodSummary(
  expenses: Collection<ExpenseRecord>, userId: string, period: TransactionPeriod, endDate: string,
): Promise<z.infer<typeof transactionPeriodSummarySchema>> {
  const days = transactionPeriodDays[period];
  const start = days === null ? null : shiftDate(endDate, 1 - days);
  const previousStart = days === null ? null : shiftDate(endDate, 1 - days * 2);
  const range: Filter<ExpenseRecord> = previousStart === null ? { userId } : {
    userId, ...storedDateRange(previousStart, endDate),
  };
  const inPeriod = start === null ? {} : { day: { $gte: start, $lte: endDate } };
  const expenseOnly = { type: { $ne: "credit" } };
  const category = { $ifNull: ["$category", "Other"] };
  const isTransportation = { $regexMatch: { input: { $trim: { input: category } }, regex: transportationCategoryPattern } };
  const result = await expenses.aggregate<TransactionFacets>([
    { $match: range },
    { $set: { day: storedTransactionDay() } },
    {
      $facet: {
        count: [{ $match: inPeriod }, { $count: "total" }],
        categories: [
          { $match: { ...inPeriod, ...expenseOnly } },
          {
            $group: {
              _id: { $cond: [isTransportation, transportationCategory, category] },
              amount: { $sum: "$amount" },
              count: { $sum: 1 },
              firstDay: { $min: "$day" },
            },
          },
          { $sort: { amount: -1, _id: 1 } },
        ],
        daily: [
          { $match: { ...expenseOnly, day: { $gte: shiftDate(endDate, 1 - (days ?? 30)), $lte: endDate } } },
          { $group: { _id: "$day", amount: { $sum: "$amount" } } },
          { $sort: { _id: 1 } },
        ],
        previous: [
          { $match: { ...expenseOnly, day: { $gte: previousStart, $lt: start } } },
          { $group: { _id: null, amount: { $sum: "$amount" } } },
        ],
      },
    },
  ]).next();
  const categories = result?.categories ?? [];
  const firstDay = categories.reduce((first, category) => category.firstDay < first ? category.firstDay : first, endDate);
  const daysSinceFirst = (Date.parse(endDate) - Date.parse(firstDay)) / 86_400_000;
  return {
    totalTransactions: result?.count[0]?.total ?? 0,
    summary: {
      endDate,
      daysInPeriod: days ?? daysSinceFirst + 1,
      spending: categories.reduce((total, category) => total + category.amount, 0),
      previousSpending: result?.previous[0]?.amount ?? 0,
      expenseCount: categories.reduce((total, category) => total + category.count, 0),
      categories: categories.map(({ _id, amount }) => ({ category: _id, amount })),
      dailySpending: (result?.daily ?? []).map(({ _id, amount }) => ({ date: _id, amount })),
    },
  };
}

export const listTransactions = apiRoute(async (request: Request, context: UserContext) => {
  const { userId } = await context.params;
  const { db, user } = await authorize(request, userId);
  const query = new URL(request.url).searchParams;
  if (query.has("period") || query.has("page")) {
    const { period, page } = pageQuery.parse(Object.fromEntries(query));
    const endDate = formatDate(new Date());
    const days = transactionPeriodDays[period];
    const start = days === null ? null : shiftDate(endDate, 1 - days);
    const expenses = db.collection<ExpenseRecord>("expenses");
    const summaryTarget = { kind: "transactions", scope: `period:${period}:${endDate}` } as const;
    const pageTarget = { kind: "transactions", scope: `rows:${period}:${page}:${endDate}` } as const;
    const [periodSummary, transactions] = await Promise.all([
      readFinancialCache(db, user, summaryTarget, transactionPeriodSummarySchema, () => (
        readPeriodSummary(expenses, userId, period, endDate)
      )),
      readFinancialCache(db, user, pageTarget, transactionRowsSchema, () => (
        readTransactionRows(expenses, userId, start, endDate, page)
      )),
    ]);
    return Response.json({ ...periodSummary, transactions }, { headers: { "Cache-Control": "private, no-store" } });
  }

  const result = await readFinancialCache(db, user, transactionCache, allTransactionsResponseSchema, async () => {
    const records = await db.collection<ExpenseRecord>("expenses").find({ userId }).toArray();
    const { expenses: allExpenses, credits } = splitTransactions(records);
    return { userId, allExpenses, credits } satisfies AllTransactionsResponse;
  });
  return Response.json(result, {
    headers: { "Cache-Control": "private, no-store" },
  });
});

export const addTransaction = apiRoute(async (request: Request, context: UserContext) => {
  const { userId } = await context.params;
  const { db, user } = await authorize(request, userId);
  const { amount, category, date, type } = await readBody(request, transactionCreate);
  const entry: ExpenseRecord = {
    _id: new ObjectId(),
    userId,
    type,
    amount,
    category: type === "credit" ? creditCategorySchema.parse(category ?? "Salary") : normalizeExpenseCategory(category ?? "Other"),
    date: date ?? formatDate(new Date()),
  };
  await db.collection<ExpenseRecord>("expenses").insertOne(entry);
  await invalidateFinancialCache(db, user, transactionCache);
  return Response.json({ userId, ...splitTransactions([entry]) } satisfies TransactionResponse);
});

export const addAiTransactions = apiRoute(async (request: Request, context: UserContext) => {
  const { userId } = await context.params;
  const { db, user } = await authorize(request, userId);
  const { prompt } = await readBody(request, promptSchema);
  const extracted = await extractTransactions(prompt);
  if (!extracted.length) throw new HttpError(400, "No expenses or credits with a positive amount were found");

  const entries = extracted.map((entry) => ({ _id: new ObjectId(), userId, ...entry }));
  try {
    await db.collection<ExpenseRecord>("expenses").insertMany(entries);
  } finally {
    await invalidateFinancialCache(db, user, transactionCache);
  }
  return Response.json({ userId, ...splitTransactions(entries) } satisfies TransactionResponse, { status: 201 });
});

async function ownedTransaction(request: Request, context: TransactionContext) {
  const { userId, transactionId } = await context.params;
  const { db, user } = await authorize(request, userId);
  const expenses = db.collection<ExpenseRecord>("expenses");
  const existing = await expenses.findOne({ _id: mongoIds(transactionId) });
  if (!existing) throw new HttpError(404, "Transaction not found");
  if (existing.userId !== userId) throw new HttpError(403, "Access denied");
  return { db, user, expenses, filter: { _id: existing._id, userId }, type: existing.type };
}

export const updateTransaction = apiRoute(async (request: Request, context: TransactionContext) => {
  const { db, user, expenses, filter, type } = await ownedTransaction(request, context);
  const { amount, category, date } = await readBody(request, transactionPatch);
  const update: Partial<Pick<ExpenseRecord, "amount" | "category" | "date">> = {
    ...(amount != null ? { amount } : {}),
    ...(category != null ? {
      category: type === "credit" ? creditCategorySchema.parse(category) : normalizeExpenseCategory(category),
    } : {}),
    ...(date != null ? { date } : {}),
  };
  if (Object.keys(update).length) {
    const result = await expenses.updateOne(filter, { $set: update });
    if (!result.matchedCount) throw new HttpError(404, "Transaction not found");
    if (result.modifiedCount > 0) await invalidateFinancialCache(db, user, transactionCache);
  }
  return Response.json({ message: "Transaction updated successfully" } satisfies ApiMessageResponse);
});

export const deleteTransaction = apiRoute(async (request: Request, context: TransactionContext) => {
  const { db, user, expenses, filter } = await ownedTransaction(request, context);
  const result = await expenses.deleteOne(filter);
  if (!result.deletedCount) throw new HttpError(404, "Transaction not found");
  await invalidateFinancialCache(db, user, transactionCache);
  return Response.json({ message: "Transaction deleted successfully" } satisfies ApiMessageResponse);
});
