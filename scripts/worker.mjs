import "dotenv/config";
const origin=process.env.APP_ORIGIN||"http://localhost:3000";
if(!process.env.WORKER_SECRET||process.env.WORKER_SECRET.length<32)throw Error("Set WORKER_SECRET to 32+ random characters.");
async function tick(){
 try{const res=await fetch(new URL("/api/worker",origin),{method:"POST",headers:{Authorization:"Bearer "+process.env.WORKER_SECRET},signal:AbortSignal.timeout(120000)});console.log(new Date().toISOString(),res.status,await res.text())}catch{console.error("Queue worker request failed. Check application status.")}
}
for(;;){await tick();await new Promise(resolve=>setTimeout(resolve,60000))}
