import "dotenv/config";
import {defineConfig} from "prisma/config";
import {mkdirSync,openSync,closeSync} from "node:fs";
import {resolve} from "node:path";
if(process.env.PRISMA_GENERATE_ONLY!=="true")mkdirSync("data",{recursive:true});
const uri=process.env.PRISMA_GENERATE_ONLY==="true"?"file:./data/client-generation.db":process.env.DATABASE_URL || "file:./data/leadengine.db";
if(uri.startsWith("file:")&&process.env.PRISMA_GENERATE_ONLY!=="true"){const file=resolve(uri.slice(5));closeSync(openSync(file,"a"));}
export default defineConfig({schema:"prisma/schema.prisma",migrations:{path:"prisma/migrations"},datasource:{url:uri.startsWith("file:")?"file:"+resolve(uri.slice(5)).replaceAll("\\","/"):uri}});
