import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {it,expect} from "vitest";
it("upgrades the baseline without losing existing business records",()=>{
 const sql=new DatabaseSync(":memory:");
 try{
  sql.exec(readFileSync("prisma/migrations/202612040001_baseline/migration.sql","utf8"));
  sql.exec(`INSERT INTO Workspace (id,name) VALUES ('legacy-workspace','Existing'); INSERT INTO User (id,workspaceId,email,name,password) VALUES ('legacy-user','legacy-workspace','legacy@example.org','Existing owner','hash'); INSERT INTO BusinessLead (id,identity,name) VALUES ('legacy-lead','name:legacy','Existing business'); INSERT INTO Campaign (id,name) VALUES ('legacy-campaign','Existing campaign');`);
  sql.exec(readFileSync("prisma/migrations/202612040002_workflows/migration.sql","utf8"));
  sql.exec(readFileSync("prisma/migrations/202612040003_queue_relation/migration.sql","utf8"));
  sql.exec(readFileSync("prisma/migrations/202612040004_serverless_coordination/migration.sql","utf8"));
  expect(sql.prepare('SELECT name,websiteStatus,score FROM BusinessLead').get()).toMatchObject({name:"Existing business",websiteStatus:"Unverified",score:0});
  expect(sql.prepare('SELECT role FROM User').get()).toMatchObject({role:"Owner"});
  expect(sql.prepare('SELECT revision,approvedRevision FROM Campaign').get()).toMatchObject({revision:1,approvedRevision:null});
  expect(sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('ExecutionLease','RateLimitBucket','BackgroundTask') ORDER BY name").all()).toEqual([{name:"BackgroundTask"},{name:"ExecutionLease"},{name:"RateLimitBucket"}]);
  expect(sql.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
 }finally{sql.close()}
});
