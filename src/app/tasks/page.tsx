import { getCurrentUser } from "@/lib/session";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import TasksClient from "./TasksClient";
import { PageTitle } from "@/components/ui";
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ view?: string; task?: string }> }){
  const user=await getCurrentUser();
  if(!user) redirect("/login");
  const params = await searchParams;
  const openTaskId = /^[0-9a-f-]{36}$/i.test(params.task || "") ? params.task : undefined;
  if(params.view!=="full" && !openTaskId) redirect("/work");
  const { query } = await import("@/lib/db");
  const reps = user.role==="admin" ? await query("SELECT id, name FROM users WHERE role='sales_rep' AND active ORDER BY name") : {rows:[]};
  const products = user.role==="admin" ? (await query<{id:string;name:string}>("SELECT id::text id, name FROM products WHERE active ORDER BY sort_order, name")).rows : [];
  return (
    <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/work">
      <PageTitle>المهام</PageTitle>
      <TasksClient isAdmin={user.role==="admin"} reps={reps.rows as any} products={products} currentUserId={user.id} openTaskId={openTaskId} />
    </AppShell>
  );
}
