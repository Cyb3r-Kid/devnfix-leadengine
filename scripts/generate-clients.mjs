import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {syncPostgresSchema} from "./schema.mjs";
const require=createRequire(import.meta.url);
syncPostgresSchema();
for(const config of ["prisma.config.ts","prisma.postgres.config.ts"]){
 const run=spawnSync(process.execPath,[require.resolve("prisma/build/index.js"),"generate","--config",config],{stdio:"inherit",env:{...process.env,PRISMA_GENERATE_ONLY:"true"}});
 if(run.status!==0)process.exit(run.status??1);
}
