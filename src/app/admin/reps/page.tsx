import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/fmt";
import { repBoard } from "@/lib/rep-board";
import RepsList from "./RepsList";
import ManagersCard from "./ManagersCard";
import ResetRequestsCard from "./ResetRequestsCard";
import ScoreWeights from "./ScoreWeights";

/** «المناديب»: the list. The owner also adds reps and managers, answers password requests and sets the score weights here. */
export default async function RepsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/");
  const owner = !user.manager;
  const [board, products, managers] = await Promise.all([
    repBoard(riyadhToday(), { manager: !owner }),
    owner ? query<{ id: string; name: string }>("SELECT id::text id, name FROM products WHERE active ORDER BY name").then(r => r.rows) : null,
    owner ? query<{ id: string; name: string; email: string; active: boolean; last_login_at: string | null }>("SELECT id::text id, name, email, active, last_login_at::text last_login_at FROM users WHERE role::text='sales_manager' ORDER BY active DESC, name").then(r => r.rows) : null,
  ]);
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/admin/reps">
    <div className="space-y-4">
      {owner && <ResetRequestsCard />}
      <RepsList rows={board.rows} products={products} />
      {owner && <div className="grid gap-4 lg:grid-cols-2"><ScoreWeights />{managers && <ManagersCard initial={managers} />}</div>}
    </div>
  </AppShell>;
}
