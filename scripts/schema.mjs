import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
export function postgresSchema(){return readFileSync("prisma/schema.prisma","utf8").replace('provider = "prisma-client-js"','provider = "prisma-client-js"\n output = "../generated/postgresql"').replace('provider = "sqlite"','provider = "postgresql"')}
export function syncPostgresSchema(){mkdirSync("prisma/postgresql",{recursive:true});writeFileSync("prisma/postgresql/schema.prisma",postgresSchema())}
