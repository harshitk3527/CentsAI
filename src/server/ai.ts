import "server-only";

import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { END, START, StateGraph, StateSchema } from "@langchain/langgraph";
import { z } from "zod";
import { creditCategories, creditCategorySchema, dateString, transactionTypeSchema } from "@/lib/api-contracts";
import { formatDate, HttpError } from "./http";
import { createGroqModel } from "./groq";

const categories = [
  "food", "groceries", "entertainment", "bills", "shopping", "transportation",
  "utilities", "health", "education", "others", ...creditCategories,
] as const;
const positiveAmount = z.number().finite().positive();
const modelTransaction = z.object({
  amount: z.number(),
  currency: z.string(),
  transactionDate: z.string(),
  category: z.enum(categories),
});
const modelOutput = z.object({ transactions: z.array(modelTransaction) });
type ModelOutput = z.infer<typeof modelOutput>;
const validatedTransactions = z.array(modelTransaction.extend({
  amount: z.number().finite().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  transactionDate: dateString,
})).max(50);

const state = new StateSchema({
  prompt: z.string(),
  transactions: validatedTransactions.optional(),
  entries: z.array(z.object({
    amount: positiveAmount,
    date: dateString,
    category: z.string(),
    type: transactionTypeSchema,
  })).optional(),
});

async function getInrRate(currency: string) {
  const url = new URL(currency, "https://open.er-api.com/v6/latest/");
  const response = await fetch(url, {
    signal: AbortSignal.timeout(5_000),
    next: { revalidate: 3600 },
  });
  if (!response.ok) throw new HttpError(502, "Currency conversion is temporarily unavailable");

  const rate = z.object({ rates: z.object({ INR: positiveAmount }) })
    .safeParse(await response.json());
  if (!rate.success) throw new HttpError(502, "Currency conversion is temporarily unavailable");
  return rate.data.rates.INR;
}

const workflow = new StateGraph(state)
  .addNode("extractTransactions", async ({ prompt }) => {
    const model = createGroqModel(4096)
      .withStructuredOutput<ModelOutput>(modelOutput, { name: "extract_transactions", method: "jsonSchema" });

    const today = formatDate(new Date());
    const result = await model.invoke([
      new SystemMessage([
        "Extract actual expenses and money the user received. Today is " + today + ".",
        "Return at most 50 entries, one per completed transaction. Ignore planned or expected transactions.",
        'For money the user received, choose "Received from parents" for parental transfers, "Salary" for wages, "Sent by friend" for transfers from a friend, or "Other" for all other or unspecified sources.',
        'Use the expense categories for outgoing payments, including payments the user sent to friends or parents. Use "others" for an uncategorized expense.',
        'Use "groceries" for purchases described as groceries or grocery shopping, including the misspelling "grocies", and for ingredients or staples bought to use at home, such as vegetables, fruit, milk, eggs, rice, or atta.',
        'Use "groceries" for supermarket, kirana, or grocery delivery purchases when no specific non-grocery item is stated. Use "food" for restaurant meals, takeaway, or prepared meal delivery. Use "shopping" for explicitly non-grocery goods such as clothing or electronics, even if bought at a supermarket.',
        'Use "transportation" for fares and costs of getting from one place to another, including auto-rickshaws, taxis, buses, trains, flights, fuel, tolls, and parking.',
        "Use 0 for a missing amount. Return an empty array if none of the supported transactions occurred.",
        "Report each amount in its original currency using the ISO 4217 code. Default to INR if no currency is specified. Do not convert currencies.",
        "Use YYYY-MM-DD dates. Resolve relative dates and expressions such as aaj (today) or kal (yesterday in past-tense text) using today's date. Default to today for transactions with no date.",
      ].join("\n")),
      new HumanMessage(prompt),
    ]);
    return { transactions: validatedTransactions.parse(result.transactions) };
  })
  .addNode("convertToInr", async ({ transactions = [] }) => {
    const entries = transactions.filter(({ amount }) => amount > 0);
    const currencies = new Set(entries.map(({ currency }) => currency));
    currencies.delete("INR");

    const rates = new Map(await Promise.all(
      Array.from(currencies, async (currency) => [currency, await getInrRate(currency)] as const),
    ));
    rates.set("INR", 1);

    return {
      entries: entries.map(({ amount, currency, transactionDate, category }) => ({
        amount: positiveAmount.parse(amount * (rates.get(currency) ?? 0)),
        date: transactionDate,
        category: category.charAt(0).toUpperCase() + category.slice(1),
        type: creditCategorySchema.safeParse(category).success ? "credit" : "expense",
      })),
    };
  })
  .addEdge(START, "extractTransactions")
  .addEdge("extractTransactions", "convertToInr")
  .addEdge("convertToInr", END)
  .compile();

export async function extractTransactions(prompt: string) {
  try {
    const { entries } = await workflow.invoke({ prompt });
    return entries ?? [];
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error("Groq expense workflow failed", error instanceof Error ? error.name : "Unknown error");
    throw new HttpError(502, "AI service could not process your request");
  }
}
