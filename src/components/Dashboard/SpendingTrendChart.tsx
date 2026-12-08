import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { transactionPeriodDays, type TransactionPage } from "@/lib/api-contracts";
import type { Period } from "./PeriodSelector";
import { format, subDays, parseISO, eachDayOfInterval } from "date-fns";

interface SpendingTrendChartProps {
  endDate: string;
  dailySpending: TransactionPage["summary"]["dailySpending"];
  period: Period;
}

export function SpendingTrendChart({ endDate, dailySpending, period }: SpendingTrendChartProps) {
  const days = transactionPeriodDays[period] ?? 30;
  const end = parseISO(endDate);
  const dateRange = eachDayOfInterval({ start: subDays(end, days - 1), end });
  const expensesByDate = new Map(dailySpending.map(({ date, amount }) => [date, amount]));
  const chartData = dateRange.map((date) => {
    const dateKey = format(date, "yyyy-MM-dd");
    return {
      date: format(date, "MMM d"),
      amount: expensesByDate.get(dateKey) ?? 0,
      fullDate: dateKey,
    };
  });

  const maxAmount = Math.max(...chartData.map((d) => d.amount), 1);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Daily Spending</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-[280px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(217 33% 17%)" vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fill: "hsl(215 20% 55%)", fontSize: 12 }}
                tickLine={false}
                axisLine={{ stroke: "hsl(217 33% 17%)" }}
                interval={period === "7d" ? 0 : period === "15d" ? 1 : 4}
              />
              <YAxis
                tick={{ fill: "hsl(215 20% 55%)", fontSize: 12 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value) => `₹${value}`}
                width={50}
                domain={[0, maxAmount * 1.1]}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "hsl(222 47% 8%)",
                  border: "1px solid hsl(217 33% 17%)",
                  borderRadius: "8px",
                }}
                labelStyle={{ color: "hsl(210 40% 98%)" }}
                formatter={(value: number) => [`₹${value.toFixed(2)}`, "Spent"]}
              />
              <Bar
                dataKey="amount"
                fill="hsl(160 84% 39%)"
                radius={[4, 4, 0, 0]}
                maxBarSize={40}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}
