import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCategoryConfig } from "@/lib/categories";
import type { TransactionPage } from "@/lib/api-contracts";

interface CategoryBreakdownProps {
  categories: TransactionPage["summary"]["categories"];
  total: number;
}

const categoryColors: Record<string, string> = {
  food: "bg-orange-400",
  transport: "bg-sky-400",
  transportation: "bg-sky-400",
  entertainment: "bg-purple-400",
  groceries: "bg-emerald-400",
  shopping: "bg-pink-400",
  utilities: "bg-yellow-400",
  health: "bg-red-400",
  other: "bg-gray-400",
};

function getCategoryBarColor(category: string): string {
  const key = category.toLowerCase();
  return (Object.hasOwn(categoryColors, key) ? categoryColors[key] : undefined) ?? "bg-primary";
}

export function CategoryBreakdown({ categories, total }: CategoryBreakdownProps) {
  if (categories.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Category Breakdown</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-center h-[200px]">
          <p className="text-muted-foreground">No expenses in this period</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Category Breakdown</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {categories.map(({ category, amount }) => {
          const config = getCategoryConfig(category);
          const Icon = config.icon;
          const percentage = total > 0 ? (amount / total) * 100 : 0;
          const barColor = getCategoryBarColor(category);
          
          return (
            <div key={category} className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className={`w-8 h-8 rounded-lg ${config.bgColor} flex items-center justify-center`}>
                    <Icon className={`w-4 h-4 ${config.color}`} />
                  </div>
                  <span className="font-medium">{category}</span>
                </div>
                <div className="text-right">
                  <span className="font-semibold">₹{amount.toFixed(2)}</span>
                  <span className="text-muted-foreground text-sm ml-2">
                    ({percentage.toFixed(0)}%)
                  </span>
                </div>
              </div>
              <div className="h-2 bg-secondary rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                  style={{ width: `${percentage}%` }}
                />
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
