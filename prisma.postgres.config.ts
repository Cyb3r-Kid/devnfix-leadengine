import "dotenv/config";
import {defineConfig} from "prisma/config";
const configured=process.env.DIRECT_DATABASE_URL||process.env.DATABASE_URL||"";
const url=/^postgres(?:ql)?:\/\//.test(configured)?configured:process.env.PRISMA_GENERATE_ONLY==="true"?"postgresql://unconfigured:unconfigured@127.0.0.1:1/unconfigured":"";
if(!url)throw Error("Set a PostgreSQL DIRECT_DATABASE_URL for PostgreSQL migration commands.");
export default defineConfig({schema:"prisma/postgresql/schema.prisma",migrations:{path:"prisma/postgresql/migrations"},datasource:{url}});
