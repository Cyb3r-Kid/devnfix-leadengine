import type {Metadata} from "next";
import "./globals.css";
export const metadata:Metadata={title:"Devnfix LeadEngine",description:"Prospecting, approved outreach and client pipeline"};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
