import { redirect } from "next/navigation";

/** The old rep page moved to «المناديب». */
export default async function OldRepPage({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/admin/reps/${(await params).id}`);
}
