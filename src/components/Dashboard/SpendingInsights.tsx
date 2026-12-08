import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TrendingUp, TrendingDown, Crown, ArrowUpRight, ArrowDownRight, Minus } from "lucide-react";
import { getCategoryConfig } from "@/lib/categories";
import { transactionPeriodDays, type TransactionPage } from "@/lib/api-contracts";
import type { Period } from "./PeriodSelector";

interface SpendingInsightsProps {
  summary: TransactionPage["summary"];
  period: Period;
}

export function SpendingInsights({ summary, period }: SpendingInsightsProps) {
  const days = transactionPeriodDays[period];
  const { spending: currentTotal, previousSpending: previousTotal, categories, expenseCount, daysInPeriod } = summary;
  const topCategory = categories[0];
  const topCategoryConfig = topCategory ? getCategoryConfig(topCategory.category) : null;
  const TopCategoryIcon = topCategoryConfig?.icon;
  const comparisonLabel = days === 7 ? "vs last week" : days === 15 ? "vs last 15 days" : "vs last month";
  const percentChange = previousTotal > 0 ? ((currentTotal - previousTotal) / previousTotal) * 100 : 0;
  const dailyAverage = currentTotal / daysInPeriod;

  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {/* Total Spending */}
      <Card className="bg-gradient-to-br from-primary/10 to-transparent border-primary/20">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-primary" />
            Total Spending
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-3xl font-bold text-primary">₹{currentTotal.toFixed(2)}</p>
          {days && previousTotal > 0 && (
            <div className={`flex items-center gap-1 mt-1 text-sm ${
              percentChange > 0 ? "text-red-400" : percentChange < 0 ? "text-emerald-400" : "text-muted-foreground"
            }`}>
              {percentChange > 0 ? (
                <ArrowUpRight className="w-4 h-4" />
              ) : percentChange < 0 ? (
                <ArrowDownRight className="w-4 h-4" />
              ) : (
                <Minus className="w-4 h-4" />
              )}
              <span>{Math.abs(percentChange).toFixed(1)}% {comparisonLabel}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Top Category */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
            <Crown className="w-4 h-4 text-yellow-400" />
            Top Category
          </CardTitle>
        </CardHeader>
        <CardContent>
          {topCategory ? (
            <>
              <div className="flex items-center gap-2">
                {TopCategoryIcon && (
                  <div className={`w-8 h-8 rounded-lg ${topCategoryConfig?.bgColor} flex items-center justify-center`}>
                    <TopCategoryIcon className={`w-4 h-4 ${topCategoryConfig?.color}`} />
                  </div>
                )}
                <p className="text-xl font-bold">{topCategory.category}</p>
              </div>
              <p className="text-sm text-muted-foreground mt-1">
                ₹{topCategory.amount.toFixed(2)} ({(currentTotal > 0 ? topCategory.amount / currentTotal * 100 : 0).toFixed(0)}% of total)
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">No data</p>
          )}
        </CardContent>
      </Card>

      {/* Daily Average */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
            <TrendingDown className="w-4 h-4 text-sky-400" />
            Daily Average
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-3xl font-bold">₹{dailyAverage.toFixed(2)}</p>
          <p className="text-sm text-muted-foreground mt-1">per day</p>
        </CardContent>
      </Card>

      {/* Transactions Count */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
            <span className="w-4 h-4 rounded-full bg-purple-400/20 flex items-center justify-center text-xs text-purple-400">#</span>
            Transactions
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-3xl font-bold">{expenseCount}</p>
          <p className="text-sm text-muted-foreground mt-1">
            {categories.length} categories
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
