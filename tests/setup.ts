import {DatabaseSync} from "node:sqlite";
import {readFileSync,mkdirSync,readdirSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {afterAll} from "vitest";
mkdirSync("data",{recursive:true});
const path=resolve("data","test-"+crypto.randomUUID()+".db");
process.env.DATABASE_URL="file:"+path.replaceAll("\\","/");
process.env.APP_MODE="demo";
const sql=new DatabaseSync(path);
const migrations=readdirSync("prisma/migrations",{withFileTypes:true}).filter(d=>d.isDirectory()).map(d=>d.name).sort();
for(const migration of migrations){sql.exec(readFileSync(join("prisma/migrations",migration,"migration.sql"),"utf8"))}
sql.close();
afterAll(async()=>{const {db}=await import("../services/db");await db.$disconnect();try{rmSync(path,{force:true});rmSync(path+"-wal",{force:true});rmSync(path+"-shm",{force:true});}catch{}});
