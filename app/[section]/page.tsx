import {notFound,redirect} from "next/navigation";
import {currentUser} from "@/services/auth";
import {Dashboard} from "@/components/Dashboard";
import {sections} from "@/services/navigation";
export const dynamic="force-dynamic";
export default async function Page({params,searchParams}:{params:Promise<{section:string}>;searchParams:Promise<{gmail?:string}>}){
 const {section}=await params;if(!sections.includes(section))notFound();
 const user=await currentUser();if(!user)redirect("/");
 const {gmail}=await searchParams;
 return <Dashboard section={section} user={user} gmail={gmail}/>;
}
