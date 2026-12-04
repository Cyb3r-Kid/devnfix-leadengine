import next from "eslint-config-next/core-web-vitals";
const config=[...next,{ignores:[".next/**","data/**","test-results/**","backups/**","prisma/generated/**","next-env.d.ts"]}];
export default config;
