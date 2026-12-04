import {notFound,redirect} from "next/navigation";
import {currentUser} from "@/services/auth";
import {Dashboard} from "@/components/Dashboard";
import {sections} from "@/services/navigation";
export const dynamic="force-dynamic";
export default async function Page({params}:{params:Promise<{section:string}>}){
 const {section}=await params;if(!sections.includes(section))notFound();
 const user=await currentUser();if(!user)redirect("/");
 return <Dashboard section={section} user={user}/>;
}
