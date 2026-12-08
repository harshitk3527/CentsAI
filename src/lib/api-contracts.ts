import { z } from "zod";

export const dateString = z.iso.date();
export const monthString = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a valid month in YYYY-MM format");
export const transactionTypeSchema = z.enum(["expense", "credit"]);
export const creditCategories = ["Received from parents", "Salary", "Sent by friend", "Other"] as const;
export const creditCategorySchema = z.enum(creditCategories);
export const budgetAmountSchema = z.number().nonnegative().refine(
  (amount) => Number.isSafeInteger(Math.round(amount * 100)) && Number(amount.toFixed(2)) === amount,
  "Enter a budget amount with at most two decimal places",
);

export const authResponseSchema = z.object({
  user_id: z.string(),
  username: z.string(),
  token: z.string(),
});

export const googleSignInResponseSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("signed_in"), session: authResponseSchema }),
  z.object({ status: z.literal("password_required") }),
]);

export type GoogleSignInResponse = z.infer<typeof googleSignInResponseSchema>;

const expenseSchema = z.object({
  id: z.string(),
  amount: z.number(),
  transactionDate: dateString,
  category: z.string(),
});

const creditSchema = expenseSchema.extend({
  category: creditCategorySchema,
  type: z.literal("credit"),
});

export const transactionResponseSchema = z.object({
  userId: z.string(),
  expenses: z.array(expenseSchema),
  credits: z.array(creditSchema).default([]),
});

export const allTransactionsResponseSchema = z.object({
  userId: z.string(),
  allExpenses: z.array(expenseSchema),
  credits: z.array(creditSchema).default([]),
});

export const transactionPeriodSchema = z.enum(["7d", "15d", "30d", "all"]);
export type TransactionPeriod = z.infer<typeof transactionPeriodSchema>;
export const transactionPeriodDays = { "7d": 7, "15d": 15, "30d": 30, all: null } as const;
export const transactionPageSize = 25;

export const transactionRowsSchema = z.array(z.union([creditSchema, expenseSchema]));
export const transactionPeriodSummarySchema = z.object({
  totalTransactions: z.number().int().nonnegative(),
  summary: z.object({
    endDate: dateString,
    daysInPeriod: z.number().int().positive(),
    spending: z.number(),
    previousSpending: z.number(),
    expenseCount: z.number().int().nonnegative(),
    categories: z.array(z.object({ category: z.string(), amount: z.number() })),
    dailySpending: z.array(z.object({ date: dateString, amount: z.number() })),
  }),
});
export const transactionPageSchema = transactionPeriodSummarySchema.extend({
  transactions: transactionRowsSchema,
});

export type TransactionPage = z.infer<typeof transactionPageSchema>;

export const monthlyBudgetResponseSchema = z.object({
  month: monthString,
  amount: budgetAmountSchema.nullable(),
});

export const monthlyBudgetTotalsSchema = z.object({
  spentPaise: z.number().int(),
  salaryPaise: z.number().int(),
  receivedPaise: z.number().int(),
});
export const monthlyBudgetDetailsSchema = monthlyBudgetResponseSchema.extend(monthlyBudgetTotalsSchema.shape);
export type MonthlyBudgetDetails = z.infer<typeof monthlyBudgetDetailsSchema>;

export const insightDaysSchema = z.number().int().min(1).max(7);
export const insightNarrativeSchema = z.object({
  summary: z.string(),
  actions: z.array(z.string()),
});
export const insightTextSchema = insightNarrativeSchema.extend({
  summary: z.string().trim().min(1).max(750),
  actions: z.array(z.string().trim().min(1).max(250)).min(1).max(3),
});
export const insightSnapshotSchema = z.object({
  startDate: dateString,
  endDate: dateString,
  budgetMonth: monthString,
  monthlyBudget: budgetAmountSchema.nullable(),
  salaryReceived: z.number().positive().nullable(),
  creditsReceived: z.number().positive().nullable(),
  recentExpenses: z.number(),
  expenseCount: z.number().int().nonnegative(),
  previousPeriodExpenses: z.number(),
  previousExpenseCount: z.number().int().nonnegative(),
  monthToDateExpenses: z.number(),
  budgetRemaining: z.number().nullable(),
  currentMonthExpensesInWindow: z.number(),
});
export const spendingInsightResponseSchema = z.object({
  snapshot: insightSnapshotSchema,
  insight: insightTextSchema.nullable(),
});

export const apiMessageSchema = z.object({ message: z.string() });
export const apiErrorSchema = apiMessageSchema.extend({
  errors: z.record(z.string(), z.string()).optional(),
});

export type AuthResponse = z.infer<typeof authResponseSchema>;
export type Expense = z.infer<typeof expenseSchema>;
export type Credit = z.infer<typeof creditSchema>;
export type Transaction = Expense | Credit;
export type TransactionType = z.infer<typeof transactionTypeSchema>;
export type MonthlyBudget = z.infer<typeof monthlyBudgetResponseSchema>;
export type SpendingInsightResponse = z.infer<typeof spendingInsightResponseSchema>;
export type TransactionResponse = z.infer<typeof transactionResponseSchema>;
export type AllTransactionsResponse = z.infer<typeof allTransactionsResponseSchema>;
export type ApiMessageResponse = z.infer<typeof apiMessageSchema>;
export type ApiErrorResponse = z.infer<typeof apiErrorSchema>;
