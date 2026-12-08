"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Header } from "@/components/Dashboard/Header";
import { AIInput } from "@/components/Dashboard/AIInput";
import { TransactionList } from "@/components/Dashboard/TransactionList";
import { AddTransactionDialog } from "@/components/Dashboard/AddTransactionDialog";
import { ExpenseChart } from "@/components/Dashboard/ExpenseChart";
import { PeriodSelector, type Period } from "@/components/Dashboard/PeriodSelector";
import { SpendingInsights } from "@/components/Dashboard/SpendingInsights";
import { SpendingTrendChart } from "@/components/Dashboard/SpendingTrendChart";
import { CategoryBreakdown } from "@/components/Dashboard/CategoryBreakdown";
import { BudgetEntryDialog, MonthlyBudgetCard, useMonthlyBudget } from "@/components/Dashboard/MonthlyBudgetCard";
import { AISpendingInsights } from "@/components/Dashboard/AISpendingInsights";
import { Button } from "@/components/ui/button";
import { api, auth } from "@/lib/api";
import { transactionPageSize, type TransactionPage } from "@/lib/api-contracts";
import { Loader2 } from "lucide-react";

type PageQuery = { period: Period; page: number };
type PageResult = { query: PageQuery; revision: number; data: TransactionPage | null };

export default function Dashboard() {
  const router = useRouter();
  const [query, setQuery] = useState<PageQuery>({ period: "7d", page: 1 });
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<PageResult>();
  const budget = useMonthlyBudget(revision);

  useEffect(() => {
    if (!auth.isAuthenticated()) {
      router.replace("/login");
      return;
    }
    const controller = new AbortController();
    void api.getTransactionPage(query.period, query.page, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(data.totalTransactions / transactionPageSize));
        if (query.page > lastPage) {
          setQuery((current) => current === query ? { ...current, page: lastPage } : current);
          return;
        }
        setResult({ query, revision, data });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        if (!auth.isAuthenticated()) {
          router.replace("/login");
          return;
        }
        setResult({ query, revision, data: null });
      });
    return () => controller.abort();
  }, [query, revision, router]);

  const current = result?.query === query && result.revision === revision ? result : undefined;
  const periodData = result?.query.period === query.period && result.revision === revision ? result.data : null;
  const summary = periodData?.summary;
  const totalPages = Math.ceil((periodData?.totalTransactions ?? 0) / transactionPageSize);

  function changePeriod(period: Period) {
    setQuery((current) => current.period === period ? current : { period, page: 1 });
  }

  function refreshTransactions() {
    setRevision((value) => value + 1);
  }

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Dashboard</h1>
            <p className="text-muted-foreground">Track your expenses, credits, and monthly budget</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <PeriodSelector value={query.period} onChange={changePeriod} />
            <AddTransactionDialog onSuccess={refreshTransactions} />
            <BudgetEntryDialog budget={budget.current} onSave={budget.saveBudget} />
            <AISpendingInsights />
          </div>
        </div>

        <MonthlyBudgetCard budget={budget} />
        {summary && <SpendingInsights summary={summary} period={query.period} />}
        <AIInput onSuccess={refreshTransactions} />

        {summary && (
          <div className="grid lg:grid-cols-2 gap-6">
            <SpendingTrendChart endDate={summary.endDate} dailySpending={summary.dailySpending} period={query.period} />
            <CategoryBreakdown categories={summary.categories} total={summary.spending} />
          </div>
        )}

        <div className="grid lg:grid-cols-3 gap-6">
          <section aria-labelledby="recent-transactions" className="lg:col-span-2">
            <h2 id="recent-transactions" className="text-lg font-semibold mb-4">Recent Transactions</h2>
            {!current ? (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Loading transactions…
              </p>
            ) : current.data === null ? (
              <div className="flex items-center gap-2">
                <p role="alert" className="text-sm text-destructive">Could not load transactions.</p>
                <Button variant="outline" size="sm" onClick={() => setQuery({ ...query })}>Retry</Button>
              </div>
            ) : (
              <TransactionList transactions={current.data.transactions} onUpdate={refreshTransactions} />
            )}
            {totalPages > 1 && (
              <nav aria-label="Transaction pages" className="mt-4 flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!current || query.page === 1}
                  onClick={() => setQuery({ ...query, page: query.page - 1 })}
                >
                  Previous
                </Button>
                <span aria-live="polite" className="text-sm text-muted-foreground">
                  Page {query.page} of {totalPages}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!current || query.page >= totalPages}
                  onClick={() => setQuery({ ...query, page: query.page + 1 })}
                >
                  Next
                </Button>
              </nav>
            )}
          </section>
          {summary && <ExpenseChart categories={summary.categories} />}
        </div>
      </main>
    </div>
  );
}
