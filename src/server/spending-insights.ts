import "server-only";

import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { END, START, StateGraph, StateSchema } from "@langchain/langgraph";
import { z } from "zod";
import {
  insightDaysSchema,
  insightNarrativeSchema,
  insightSnapshotSchema,
  insightTextSchema,
  type SpendingInsightResponse,
} from "@/lib/api-contracts";
import { categoryList, normalizeExpenseCategory } from "@/lib/categories";
import { authorize } from "./auth";
import { readBudgetAmount } from "./budgets";
import { formatStoredTransactionDate, getDb, nonSalaryCreditCategories, shiftDate, storedDateRange, type ExpenseRecord } from "./db";
import { createGroqModel } from "./groq";
import { apiRoute, formatDate, HttpError, readBody } from "./http";

const requestSchema = z.object({ days: insightDaysSchema.default(7) });
const evidenceSchema = insightSnapshotSchema.extend({
  previousStartDate: z.string(),
  previousEndDate: z.string(),
  daysRemainingInMonth: z.number(),
  categories: z.array(z.object({ category: z.string(), amount: z.number(), count: z.number() })),
  peakDay: z.object({ date: z.string(), amount: z.number() }).nullable(),
});
const state = new StateSchema({
  userId: z.string(),
  days: insightDaysSchema,
  evidence: evidenceSchema.optional(),
  insight: insightTextSchema.nullable().optional(),
});

const expenseCategories = new Map(
  [...categoryList, "Bills"].map((category) => [category.toLowerCase(), category]),
);

const workflow = new StateGraph(state)
  .addNode("collectEvidence", async ({ userId, days }) => {
    const db = await getDb();
    const endDate = formatDate(new Date());
    const startDate = shiftDate(endDate, 1 - days);
    const previousStartDate = shiftDate(startDate, -days);
    const previousEndDate = shiftDate(startDate, -1);
    const budgetMonth = endDate.slice(0, 7);
    const monthStart = `${budgetMonth}-01`;
    const earliestDate = previousStartDate < monthStart ? previousStartDate : monthStart;
    const lastDayOfMonth = new Date(`${endDate}T00:00:00.000Z`);
    lastDayOfMonth.setUTCMonth(lastDayOfMonth.getUTCMonth() + 1, 0);
    const daysRemainingInMonth = lastDayOfMonth.getUTCDate() - Number(endDate.slice(-2));
    const records = db.collection<ExpenseRecord>("expenses");
    type TransactionFields = Pick<ExpenseRecord, "amount" | "date" | "category" | "type">;
    const [monthlyBudget, transactions] = await Promise.all([
      readBudgetAmount(db, userId, budgetMonth),
      records.find<TransactionFields>(
        { userId, ...storedDateRange(earliestDate, endDate) },
        { projection: { _id: 0, amount: 1, date: 1, category: 1, type: 1 } },
      ).toArray(),
    ]);

    const spendingByCategory = new Map<string, { paise: number; count: number }>();
    const spendingByDate = new Map<string, number>();
    let recentExpenses = 0;
    let previousPeriodExpenses = 0;
    let previousExpenseCount = 0;
    let monthToDateExpenses = 0;
    let currentMonthExpensesInWindow = 0;
    let creditsReceived = 0;
    let salary = 0;
    let expenseCount = 0;
    const nonSalary = new Set<string>(nonSalaryCreditCategories);
    for (const transaction of transactions) {
      const day = formatStoredTransactionDate(transaction.date);
      if (day < earliestDate || day > endDate) continue;

      const paise = Math.round(transaction.amount * 100);
      if (transaction.type === "credit") {
        if (day >= monthStart) {
          creditsReceived += paise;
          if (!nonSalary.has(transaction.category ?? "")) salary += paise;
        }
        continue;
      }
      if (day >= monthStart) monthToDateExpenses += paise;
      if (day < startDate) {
        if (day >= previousStartDate) {
          previousPeriodExpenses += paise;
          previousExpenseCount++;
        }
        continue;
      }

      const category = expenseCategories.get(normalizeExpenseCategory(transaction.category ?? "").trim().toLowerCase()) ?? "Other";
      const totals = spendingByCategory.get(category) ?? { paise: 0, count: 0 };
      spendingByCategory.set(category, { paise: totals.paise + paise, count: totals.count + 1 });
      spendingByDate.set(day, (spendingByDate.get(day) ?? 0) + paise);
      recentExpenses += paise;
      if (day >= monthStart) currentMonthExpensesInWindow += paise;
      expenseCount++;
    }

    const peakDay = [...spendingByDate].sort(([dayA, a], [dayB, b]) => b - a || dayA.localeCompare(dayB))[0];

    return {
      evidence: {
        startDate,
        endDate,
        budgetMonth,
        monthlyBudget,
        salaryReceived: salary > 0 ? salary / 100 : null,
        creditsReceived: creditsReceived > 0 ? creditsReceived / 100 : null,
        recentExpenses: recentExpenses / 100,
        expenseCount,
        previousPeriodExpenses: previousPeriodExpenses / 100,
        previousExpenseCount,
        previousStartDate,
        previousEndDate,
        monthToDateExpenses: monthToDateExpenses / 100,
        budgetRemaining: monthlyBudget === null ? null : (Math.round(monthlyBudget * 100) - monthToDateExpenses) / 100,
        daysRemainingInMonth,
        currentMonthExpensesInWindow: currentMonthExpensesInWindow / 100,
        categories: Array.from(spendingByCategory, ([category, { paise, count }]) => ({ category, amount: paise / 100, count }))
          .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category)),
        peakDay: peakDay ? { date: peakDay[0], amount: peakDay[1] / 100 } : null,
      },
    };
  })
  .addNode("generateInsight", async ({ evidence }) => {
    if (!evidence || (
      evidence.expenseCount === 0 && evidence.previousExpenseCount === 0 && evidence.monthToDateExpenses === 0
      && evidence.monthlyBudget === null && evidence.creditsReceived === null
    )) {
      return { insight: null };
    }
    try {
      const model = createGroqModel(2048)
        .withStructuredOutput<z.infer<typeof insightNarrativeSchema>>(
          insightNarrativeSchema, { name: "spending_insight", method: "jsonSchema" },
        );
      const output = await model.invoke([
        new SystemMessage([
          "Help the user understand what changed in their recorded spending and decide what to do next. Write a two- or three-sentence summary and one to three short actions, prioritizing the most actionable item.",
          "Lead with the strongest specific finding, such as a high-spending category, a peak day, a change from the previous equal-length period, or a budget overrun. Cite the relevant INR amounts and dates or categories. Skip comparisons without entries in both periods.",
          "Tie each action to a supplied figure and give the user a specific category, amount, or day to review, or a realistic limit to try. Label any proposed limit as a suggestion. Avoid generic advice such as tracking expenses, spending less, or making a budget unless you say what to review or where to start.",
          "recentExpenses, categories, and peakDay cover startDate through endDate. Compare monthlyBudget only with monthToDateExpenses or budgetRemaining. A negative budgetRemaining means the user is over budget. A null budget means no limit was set.",
          "All figures are in INR and describe recorded transactions only. A period without entries may be incomplete. Recorded credits can include transfers and are not an account balance or recurring income. Do not infer why a purchase was made, that it was wasteful, or that any unrecorded expense or income occurred. Use plain text.",
        ].join("\n")),
        new HumanMessage(JSON.stringify(evidence)),
      ]);
      return { insight: insightTextSchema.parse(output) };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      console.error("Groq spending insight failed", error instanceof Error ? error.name : "Unknown error");
      throw new HttpError(502, "AI insight could not be generated. Please try again.");
    }
  })
  .addEdge(START, "collectEvidence")
  .addEdge("collectEvidence", "generateInsight")
  .addEdge("generateInsight", END)
  .compile();

export const generateSpendingInsight = apiRoute(async (
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) => {
  const { userId } = await params;
  await authorize(request, userId);
  const { days } = await readBody(request, requestSchema);
  const { evidence, insight } = await workflow.invoke({ userId, days });
  const snapshot = insightSnapshotSchema.parse(evidence);
  return Response.json({ snapshot, insight: insight ?? null } satisfies SpendingInsightResponse, {
    headers: { "Cache-Control": "private, no-store" },
  });
});
