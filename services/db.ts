import { PrismaClient } from "@prisma/client";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { mkdirSync } from "node:fs";
mkdirSync("data", {recursive:true});
const globalDb = globalThis as typeof globalThis & {leadDb?: PrismaClient};
export const db = globalDb.leadDb ??= new PrismaClient({adapter:new PrismaLibSql({url:process.env.DATABASE_URL || "file:./data/leadengine.db"})});
