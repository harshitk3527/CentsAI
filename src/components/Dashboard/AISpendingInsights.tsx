import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import type { SpendingInsightResponse } from "@/lib/api-contracts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const dateLabel = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const dayOptions = [1, 2, 3, 4, 5, 6, 7];

export function AISpendingInsights() {
  const [days, setDays] = useState(7);
  const [result, setResult] = useState<SpendingInsightResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setResult(null);
    setError(null);
    setLoading(true);
    try {
      setResult(await api.generateSpendingInsight(days));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Failed to generate AI insights");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Sparkles className="mr-2 h-4 w-4" aria-hidden="true" />
          AI Spending Insights
        </Button>
      </DialogTrigger>
      <DialogContent className="glass max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            AI spending insights
          </DialogTitle>
          <DialogDescription>Compare recent spending with the preceding period and see how it fits your monthly budget.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-32 space-y-1">
            <Label htmlFor="insight-range">Expense period</Label>
            <Select
              value={String(days)}
              disabled={loading}
              onValueChange={(value) => {
                setDays(Number(value));
                setResult(null);
                setError(null);
              }}
            >
              <SelectTrigger id="insight-range"><SelectValue /></SelectTrigger>
              <SelectContent>
                {dayOptions.map((day) => (
                  <SelectItem key={day} value={String(day)}>{day === 1 ? "Today" : `Last ${day} days`}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="button" onClick={generate} disabled={loading}>
            {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {loading ? "Generating…" : "Generate insights"}
          </Button>
        </div>
        {loading && <p role="status" className="text-sm text-muted-foreground">Reviewing your recorded spending…</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && <div aria-live="polite" className="space-y-4"><InsightResult result={result} /></div>}
      </DialogContent>
    </Dialog>
  );
}

function InsightResult({ result: { snapshot, insight } }: { result: SpendingInsightResponse }) {
  const {
    startDate, endDate, budgetMonth, budgetRemaining, creditsReceived, recentExpenses, expenseCount,
    previousPeriodExpenses, previousExpenseCount, monthToDateExpenses,
  } = snapshot;
  const period = startDate === endDate
    ? dateLabel.format(new Date(endDate))
    : `${dateLabel.format(new Date(startDate))} – ${dateLabel.format(new Date(endDate))}`;
  const month = monthLabel.format(new Date(`${budgetMonth}-01`));

  return (
    <>
      <dl className="grid gap-3 rounded-lg bg-muted/50 p-3 sm:grid-cols-2">
        <div>
          <dt className="text-sm text-muted-foreground">Expenses · {period}</dt>
          <dd className="font-semibold">{expenseCount > 0 ? currency.format(recentExpenses) : "None logged"}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Expenses · Previous period</dt>
          <dd className="font-semibold">{previousExpenseCount > 0 ? currency.format(previousPeriodExpenses) : "None logged"}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Spent so far · {month}</dt>
          <dd className="font-semibold">{currency.format(monthToDateExpenses)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Credits received so far · {month}</dt>
          <dd className="font-semibold">{creditsReceived === null ? "None logged" : currency.format(creditsReceived)}</dd>
        </div>
        {budgetRemaining !== null && (
          <div>
            <dt className="text-sm text-muted-foreground">{budgetRemaining < 0 ? "Over budget" : "Budget remaining"} · {month}</dt>
            <dd className="font-semibold">{currency.format(Math.abs(budgetRemaining))}</dd>
          </div>
        )}
      </dl>
      {insight ? (
        <>
          <section className="space-y-1">
            <h3 className="text-sm font-semibold">What stands out</h3>
            <p className="text-sm leading-relaxed">{insight.summary}</p>
          </section>
          <section className="space-y-1">
            <h3 className="text-sm font-semibold">What to do next</h3>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {insight.actions.map((action, index) => <li key={index}>{action}</li>)}
            </ul>
          </section>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Log an expense or credit, or set a monthly budget to generate insights.</p>
      )}
    </>
  );
}
