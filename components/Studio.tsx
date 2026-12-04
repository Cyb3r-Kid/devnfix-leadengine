"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import type {DraftInput,Message,Project} from "../services/message";
import {readApiResult} from "../services/task-client";
import { FilePenLine, Mail, CheckCheck, Save, Eye, Plus, Send, Copy, Bold, Italic, List, ShieldCheck } from "lucide-react";
import "./studio.css";

type Lead={id:string;name:string;industry:string;contacts:{email:string}[]};
type Template={id:string;name:string;industry:string;subject:string;body:string};
type Version={revision:number;payload:string;digest:string;sent?:{status:string;detail:string;gmailMessageId:string|null}|null};
type Draft={id:string;revision:number;input:string;status:string;lead:{name:string};versions:Version[]};
type Store={leads:Lead[];campaigns:{id:string;name:string;members:{leadId:string}[];templateId:string|null;portfolioIds:string}[];projects:Project[];templates:Template[];drafts:Draft[];from:string;signature:string;defaultPortfolio:string;demo:boolean};
const initial:DraftInput={leadId:"",campaignId:"",to:"",cc:[],bcc:[],replyTo:"",subject:"",body:"",format:"plain",signature:"",portfolioIds:[],contactName:"",variables:{}};
const starters=["Interior designers","Construction businesses","Furniture businesses","Architecture firms","Healthcare businesses"].map((industry,i)=>({id:"starter-"+i,name:industry,industry,subject:"Website enquiry for {{business_name}}",body:"Hello {{business_name}} team,\n\nI came across your "+industry.toLowerCase().replace(/businesses|firms|designers/,"work")+" in {{city}}. I’d like to ask whether you’re considering any changes to your website.\n\nWould a short conversation be useful?"}));
const textValue=(html:string)=>{
  const box=document.createElement("template");
  box.innerHTML=html;
  box.content.querySelectorAll("br").forEach(el=>el.replaceWith("\n"));
  box.content.querySelectorAll("div,p,li").forEach(el=>el.append("\n"));
  return box.content.textContent||"";
};
const escapeText=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/\n/g,"<br>");
const parseIds=(s:string)=>{try{const a:unknown=JSON.parse(s);return Array.isArray(a)?a.filter((x):x is string=>typeof x==="string"):[];}catch{return []}};
function safeFragment(html:string) {
  const source=document.createElement("template");
  source.innerHTML=html;
  const allowed=new Set(["DIV","BR","P","STRONG","B","I","U","EM","UL","OL","LI"]);
  function clean(node:Node):Node{
    if(node.nodeType===Node.TEXT_NODE)return document.createTextNode(node.textContent||"");
    const element=node instanceof HTMLElement && allowed.has(node.tagName)?document.createElement(node.tagName):document.createDocumentFragment();
    node.childNodes.forEach(child=>element.appendChild(clean(child)));
    return element;
  }
  return clean(source.content);
}
function RichEditor({value,change}:{value:string;change:(s:string)=>void}){
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(ref.current && ref.current.innerHTML!==value)ref.current.replaceChildren(safeFragment(value));},[value]);
  return <div className="richbox"><div className="formatbar">{([["bold",Bold],["italic",Italic],["insertUnorderedList",List]] as const).map(([name,Icon])=><button key={name} type="button" aria-label={name} onMouseDown={e=>e.preventDefault()} onClick={()=>{ref.current?.focus();document.execCommand(name);change(ref.current?.innerHTML||"");}}><Icon size={16}/></button>)}</div><div ref={ref} role="textbox" aria-label="Rich-text email body" aria-multiline="true" contentEditable suppressContentEditableWarning onPaste={e=>{e.preventDefault();document.execCommand("insertText",false,e.clipboardData.getData("text/plain"));}} onDrop={e=>e.preventDefault()} onInput={()=>change(ref.current?.innerHTML||"")}/></div>;
}

export function Studio({queue=false}:{queue?:boolean}){
  const [db,setDb]=useState<Store|null>(null),[input,setInput]=useState<DraftInput>(initial),[edit,setEdit]=useState<{id:string;revision:number}|null>(null);
  const [version,setVersion]=useState<Version|null>(null),[status,setStatus]=useState("Draft"),[ack,setAck]=useState(false);
  const [templateId,setTemplateId]=useState(""),[name,setName]=useState(""),[variables,setVariables]=useState("{}");
  const [selected,setSelected]=useState(""),[pending,setPending]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [filter,setFilter]=useState("All"),[cc,setCc]=useState(""),[bcc,setBcc]=useState("");
  const first=useRef(true);
  const reload=useCallback(async()=>{
    const res=await fetch("/api/outreach",{cache:"no-store"});if(!res.ok)throw Error("Could not load Email Studio. Sign in and retry.");
    const data:Store=await res.json();setDb(data);
    if(first.current){first.current=false;const lead=data.leads.find(l=>l.id===new URLSearchParams(window.location.search).get("leadId"));setInput({...initial,leadId:lead?.id||"",to:lead?.contacts[0]?.email||"",signature:data.signature,portfolioIds:parseIds(data.defaultPortfolio)});}
    return data;
  },[]);
  useEffect(()=>{const controller=new AbortController();fetch("/api/outreach",{cache:"no-store",signal:controller.signal}).then(async res=>{if(!res.ok)throw Error("Could not load Email Studio. Sign in and retry.");const data:Store=await res.json();if(controller.signal.aborted)return;setDb(data);first.current=false;const lead=data.leads.find(l=>l.id===new URLSearchParams(window.location.search).get("leadId"));setInput({...initial,leadId:lead?.id||"",to:lead?.contacts[0]?.email||"",signature:data.signature,portfolioIds:parseIds(data.defaultPortfolio)})}).catch(e=>{if(!controller.signal.aborted)setError(e.message)});return ()=>controller.abort()},[]);
  async function api<T>(data:unknown):Promise<T>{
    const res=await fetch("/api/outreach",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)});
    return readApiResult<T>(res);
  }
  async function run(fn:()=>Promise<void>){
    setError("");setNotice("");setPending(true);
    try{await fn();}catch(e){setError(e instanceof Error?e.message:"Operation failed.");}finally{setPending(false);}
  }
  const invalidate=()=>{setVersion(null);setAck(false);setStatus("Draft");setNotice("");};
  function field<K extends keyof DraftInput>(key:K,value:DraftInput[K]){invalidate();setInput(v=>({...v,[key]:value}));}
  function loadDraft(d:Draft){
    const v:DraftInput=JSON.parse(d.input);setInput(v);setCc(v.cc.join(", "));setBcc(v.bcc.join(", "));setEdit({id:d.id,revision:d.revision});setSelected(d.id);setVersion(d.versions[0]?.revision===d.revision?d.versions[0]:null);setStatus(d.status);setAck(false);setError("");setNotice("");setVariables(JSON.stringify(v.variables,null,2));
  }
  function fresh(){
    setInput({...initial,signature:db?.signature||"",portfolioIds:parseIds(db?.defaultPortfolio||"")});setCc("");setBcc("");setEdit(null);setSelected("");setVariables("{}");setTemplateId("");setName("");invalidate();setError("");
  }
  const templates=[...db?.templates||[],...starters];
  function applyTemplate(id:string){
    setTemplateId(id);const t=templates.find(t=>t.id===id);
    if(t){invalidate();setInput(v=>({...v,subject:t.subject,body:t.body,format:"plain"}));setName(t.name);}
  }
  async function save(preview:boolean){
    let custom:unknown;try{custom=JSON.parse(variables);}catch{throw Error("Custom variables must be a JSON object.");}
    const addresses=(s:string)=>s.split(/[,;]/).map(s=>s.trim()).filter(Boolean);
    const result=await api<Draft>({action:"save",...edit,input:{...input,cc:addresses(cc),bcc:addresses(bcc),variables:custom}});
    setEdit({id:result.id,revision:result.revision});setSelected(result.id);setStatus("Draft");setVersion(null);setAck(false);
    await reload();
    if(preview){
      const next=await api<Version>({action:"preview",id:result.id,revision:result.revision});
      setVersion(next);setStatus("Reviewed");setNotice("Preview saved. Review every field before approval.");await reload();
    }else setNotice("Draft saved.");
  }
  async function action(kind:"approve"|"reject"|"send"|"test"){
    const res=await api<Record<string,unknown>>({action:kind,...edit,digest:version?.digest,acknowledged:ack});
    const data=await reload(),draft=data.drafts.find(d=>d.id===edit?.id);if(draft)loadDraft(draft);
    if(res && res.queued && !res.status && res.test!==true){
      setNotice(typeof res.message==="string"?res.message:"Queued for background worker. Refresh Sending queue shortly.");
      return;
    }
    setNotice({approve:"This version is approved.",reject:"Draft rejected.",send:db?.demo?"Demo email simulated; no email sent.":"Gmail accepted this email.",test:db?.demo?"Demo test simulated; no email sent.":"Test sent to your connected mailbox."}[kind]);
  }
  const message:Message|null=version?JSON.parse(version.payload):null;
  const locked=!["Draft","Reviewed","Approved"].includes(status);
  const recent=db?.drafts.filter(d=>filter==="All"||d.status===filter)||[];
  return <div className="studio">
    {error&&<div className="studio-error" role="alert">{error}</div>}{notice&&<div className="studio-notice" role="status">{notice}</div>}
    {!db?<div className="studio-card"><p>{error?"Email Studio is unavailable.":"Loading Email Studio…"}</p>{error&&<button onClick={()=>run(async()=>{await reload();})}>Retry</button>}</div>:<>
    <div className="studio-tools"><label>{queue?"Queue status":"Saved drafts"}{queue?<select value={filter} onChange={e=>setFilter(e.target.value)}>{["All","Draft","Reviewed","Approved","Sending","Sent","Simulated","Uncertain","Rejected"].map(x=><option key={x}>{x}</option>)}</select>:<select value={selected} onChange={e=>{const d=db.drafts.find(d=>d.id===e.target.value);if(d)loadDraft(d);else fresh();}}><option value="">New draft</option>{db.drafts.map(d=><option key={d.id} value={d.id}>{d.lead.name} · {d.status} · {JSON.parse(d.input).subject}</option>)}</select>}</label>{!queue&&<button disabled={pending} onClick={fresh}><Plus size={16}/> New draft</button>}</div>
    {queue&&<section className="studio-card"><h2><Mail size={20}/>Sending queue</h2>{recent.length===0?<p>No messages in this view.</p>:<div className="studio-table">{recent.map(d=><button key={d.id} onClick={()=>loadDraft(d)}><span><b>{d.lead.name}</b><small>{JSON.parse(d.input).subject}</small></span><span>{d.versions[0]?.sent?.status||d.status}</span></button>)}</div>}</section>}
    {(!queue || edit)&&<>
    {!queue&&<fieldset disabled={pending||locked} className="studio-card"><h2><FilePenLine size={20}/> Compose email</h2>
    <div className="studio-grid"><label>Prospect<select value={input.leadId} onChange={e=>{const l=db.leads.find(l=>l.id===e.target.value);invalidate();setInput(v=>({...v,leadId:l?.id||"",campaignId:"",to:l?.contacts[0]?.email||""}));}}><option value="">Select a prospect</option>{db.leads.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
    <label>Campaign<select value={input.campaignId} onChange={e=>{const c=db.campaigns.find(c=>c.id===e.target.value);if(c?.templateId)applyTemplate(c.templateId);invalidate();setInput(v=>({...v,campaignId:c?.id||"",portfolioIds:c?parseIds(c.portfolioIds):v.portfolioIds}));}}><option value="">Individual enquiry</option>{db.campaigns.filter(c=>c.members.some(m=>m.leadId===input.leadId)).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <label>From<input value={db.from||"Connect Gmail in Settings"} readOnly/></label><label>To<input type="email" list="prospect-addresses" value={input.to} onChange={e=>field("to",e.target.value)}/><datalist id="prospect-addresses">{db.leads.find(l=>l.id===input.leadId)?.contacts.map(c=><option key={c.email} value={c.email}/>)}</datalist></label></div>
    <details><summary>CC, BCC, reply-to and contact name</summary><div className="studio-grid"><label>CC<input value={cc} onChange={e=>{setCc(e.target.value);invalidate();}}/></label><label>BCC<input value={bcc} onChange={e=>{setBcc(e.target.value);invalidate();}}/></label><label>Reply-to<input type="email" value={input.replyTo} onChange={e=>field("replyTo",e.target.value)}/></label><label>Contact name<input value={input.contactName} onChange={e=>field("contactName",e.target.value)}/></label></div></details>
    <div className="studio-grid"><label>Load template<select value={templateId} onChange={e=>applyTemplate(e.target.value)}><option value="">Choose a template</option>{templates.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label><label>Subject<input value={input.subject} maxLength={250} onChange={e=>field("subject",e.target.value)}/></label></div>
    <label>Body format<select value={input.format} onChange={e=>{const rich=e.target.value==="rich";invalidate();setInput(v=>({...v,format:rich?"rich":"plain",body:rich?escapeText(v.body):textValue(v.body)}));}}><option value="plain">Plain text</option><option value="rich">Rich text</option></select></label>
    {input.format==="rich"?<RichEditor value={input.body} change={v=>field("body",v)}/>:<label>Email body<textarea value={input.body} rows={9} onChange={e=>field("body",e.target.value)}/></label>}<small>{(input.format==="plain"?input.body:textValue(input.body)).length} characters</small>
    <details><summary>Personalization variables</summary><p>{["business_name","contact_name","website","industry","city","country","portfolio_links"].map(v=> "{{"+v+"}}").join(" · ")}</p><label>Custom values (JSON object)<textarea value={variables} onChange={e=>{setVariables(e.target.value);invalidate();}}/></label></details>
    <label>Signature<textarea rows={2} value={input.signature} onChange={e=>field("signature",e.target.value)}/></label>
    <h3>Portfolio links</h3><div className="studio-projects">{db.projects.map(p=><label key={p.id}><input type="checkbox" checked={input.portfolioIds.includes(p.id)} onChange={e=>field("portfolioIds",e.target.checked?[...input.portfolioIds,p.id]:input.portfolioIds.filter(id=>id!==p.id))}/>{p.name}</label>)}</div>
    <details><summary>Save or duplicate a template</summary><label>Template name<input value={name} onChange={e=>setName(e.target.value)}/></label><button onClick={()=>run(async()=>{const t=await api<Template>({action:"template",name,industry:db.leads.find(l=>l.id===input.leadId)?.industry||"",subject:input.subject,body:input.format==="rich"?textValue(input.body):input.body});await reload();setTemplateId(t.id);setNotice("Template saved.");})}><Copy size={16}/>{templateId?"Save as a new template":"Save template"}</button></details>
    <div className="studio-actions"><button onClick={()=>run(()=>save(false))}><Save size={16}/> Save draft</button><button className="strong" onClick={()=>run(()=>save(true))}><Eye size={16}/> Save and preview</button></div></fieldset>}
    {queue&&edit&&!version&&<p>Open this draft in Email Studio to preview it for approval.</p>}
    {message&&<section className="studio-card"><h2><ShieldCheck size={20}/> Final preview</h2><dl className="preview-headers">{Object.entries({From:message.from,To:message.to,CC:message.cc.join(", "),BCC:message.bcc.join(", "),"Reply-to":message.replyTo,Subject:message.subject}).filter(([,v])=>v).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><iframe title="Rendered email preview" sandbox="" srcDoc={'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>body{font:16px/1.6 Arial;color:#192637;overflow-wrap:anywhere}a{color:#2655ac}</style>'+message.html}/><details><summary>Plain-text version</summary><pre>{message.text}</pre></details>
    {status==="Reviewed"&&<label className="studio-check"><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>I reviewed the final recipients, content, contact source, eligibility and opt-out instructions.</label>}
    <div className="studio-actions">{["Reviewed","Approved"].includes(status)&&<button disabled={pending} onClick={()=>run(()=>action("test"))}>Send test to myself</button>}{status==="Reviewed"&&<button className="strong" disabled={!ack||pending} onClick={()=>run(()=>action("approve"))}><CheckCheck size={16}/>Approve version</button>}{status==="Approved"&&<button className="strong" disabled={pending} onClick={()=>run(()=>action("send"))}><Send size={16}/>Send approved email</button>}{!locked&&<button disabled={pending} onClick={()=>run(()=>action("reject"))}>Reject</button>}</div>{version?.sent?.detail&&<p>{version.sent.detail}</p>}{version?.sent?.gmailMessageId&&<p>Gmail message ID · {version.sent.gmailMessageId}</p>}</section>}</>}
    </>}</div>;
}
export default Studio;
