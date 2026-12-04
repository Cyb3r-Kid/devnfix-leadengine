"use client";
export default function ErrorPage({reset}:{reset:()=>void}){return <main className="login"><h1>Workspace unavailable</h1><p>Check the database connection and run the documented migrations.</p><button onClick={reset}>Try again</button></main>}
