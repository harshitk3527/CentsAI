import "server-only";

import { MongoClient, ObjectId, type Db, type Filter } from "mongodb";
import { creditCategories, type TransactionType } from "@/lib/api-contracts";
import { ConfigurationError, formatDate } from "./http";

export interface UserRecord {
  _id: ObjectId | string;
  username: string;
  email: string;
  password?: string;
  googleSubject?: string;
  transactionsRevision?: string;
  budgetsRevision?: string;
}

export type FinancialCacheUser = Pick<UserRecord, "_id" | "transactionsRevision" | "budgetsRevision">;

export interface ExpenseRecord {
  _id: ObjectId | string;
  userId: string;
  amount: number;
  date: Date | string;
  category?: string | null;
  type?: TransactionType;
}

export const nonSalaryCreditCategories = creditCategories.filter((category) => category !== "Salary");

export function formatStoredTransactionDate(date: ExpenseRecord["date"]) {
  return typeof date === "string"
    ? date
    : formatDate(date, process.env.LEGACY_MONGO_TIME_ZONE || undefined);
}

export function shiftDate(day: string, offset: number) {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function storedDateRange(start: string, end: string): Filter<ExpenseRecord> {
  // Leave a UTC buffer for legacy BSON dates, then check the normalized calendar day.
  return {
    $or: [
      { date: { $gte: start, $lte: end } },
      { date: { $gte: new Date(shiftDate(start, -1)), $lt: new Date(shiftDate(end, 2)) } },
    ],
  };
}

export function storedTransactionDay() {
  return {
    $cond: [
      { $eq: [{ $type: "$date" }, "date"] },
      {
        $dateToString: {
          date: "$date",
          format: "%Y-%m-%d",
          timezone: process.env.LEGACY_MONGO_TIME_ZONE || process.env.APP_TIME_ZONE || "Asia/Kolkata",
        },
      },
      "$date",
    ],
  };
}

declare global {
  var centsAiDb: Promise<Db> | undefined;
}

export function getDb(): Promise<Db> {
  if (!globalThis.centsAiDb) {
    const uri = process.env.MONGO_URI;
    if (!uri) throw new ConfigurationError("Set MONGO_URI to your MongoDB connection string");

    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5_000 });
    globalThis.centsAiDb = client.connect()
      .then(() => client.db(process.env.MONGO_DB || undefined))
      .catch(async (error: unknown) => {
        globalThis.centsAiDb = undefined;
        await client.close();
        throw error;
      });
  }
  return globalThis.centsAiDb;
}

export function mongoIds(id: string) {
  return { $in: ObjectId.isValid(id) ? [new ObjectId(id), id] : [id] };
}
