import {currentUser} from "@/services/auth";
import {db} from "@/services/db";
import {Dashboard} from "@/components/Dashboard";
import {demoMode} from "@/services/mode";
export const dynamic="force-dynamic";
export default async function Home({searchParams}:{searchParams:Promise<{error?:string}>}){
 const user=await currentUser();
 if(user)return <Dashboard section="dashboard" user={user}/>;
 const setup=await db.user.count()===0;
 const {error}=await searchParams;
 return <main className="login"><div className="brand">D<span>DEVNFIX / LEADENGINE</span></div><div className="login-card"><span className="eyebrow">YOUR NEXT CLIENT STARTS HERE</span><h1>{setup?"Set up your workspace":"Welcome back"}</h1><p>Research businesses. Review your outreach. Build lasting client relationships.</p>{error&&<p role="alert" className="error">{error}</p>}<form action="/api/session" method="post"><input type="hidden" name="mode" value={setup?"setup":"login"}/>{setup&&<label>Your name<input name="name" required maxLength={80} autoComplete="name"/></label>}{setup&&!demoMode()&&<label>Setup token<input type="password" name="setupToken" required autoComplete="off"/></label>}<label>Email<input type="email" name="email" required autoComplete="username"/></label><label>Password<input type="password" name="password" minLength={12} maxLength={256} required autoComplete={setup?"new-password":"current-password"}/></label><small>Use at least 12 characters.</small><button className="primary">{setup?"Create owner account":"Sign in"}</button></form></div></main>
}
