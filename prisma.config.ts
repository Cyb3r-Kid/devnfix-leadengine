import "dotenv/config";
import {defineConfig} from "prisma/config";
import {mkdirSync,openSync,closeSync} from "node:fs";
import {resolve} from "node:path";
mkdirSync("data",{recursive:true});
const uri=process.env.DATABASE_URL || "file:./data/leadengine.db";
if(uri.startsWith("file:")){const file=resolve(uri.slice(5));closeSync(openSync(file,"a"));}
export default defineConfig({schema:"prisma/schema.prisma",migrations:{path:"prisma/migrations"},datasource:{url:uri.startsWith("file:")?"file:"+resolve(uri.slice(5)).replaceAll("\\","/"):uri}});
