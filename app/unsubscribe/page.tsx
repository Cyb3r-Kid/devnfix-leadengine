import {unsubscribeEmail} from "@/services/unsubscribe";
export const dynamic="force-dynamic";
export default async function Unsubscribe({searchParams}:{searchParams:Promise<{token?:string;done?:string}>}){
 const {token="",done}=await searchParams;
 let valid=false;try{unsubscribeEmail(token);valid=true}catch{}
 return <main className="login"><div className="login-card"><h1>Email preferences</h1>{done?<p>You have been unsubscribed from further marketing outreach.</p>:valid?<><p>Confirm to stop marketing emails from this workspace.</p><form action="/api/unsubscribe" method="post"><input type="hidden" name="token" value={token}/><button className="primary">Unsubscribe</button></form></>:<p>This link is invalid. Reply “unsubscribe” to the original email or contact the sender.</p>}</div></main>
}
