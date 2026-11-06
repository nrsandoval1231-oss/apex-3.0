import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { authentication, database } from "../../lib/server";
import { listPipeline, PipelineError, staffIdentity } from "../../lib/pipeline";
import { PipelineWorkspace } from "../../components/workspace";
export const dynamic = "force-dynamic";
export default async function Workspace() {
  if (!process.env.DATABASE_URL || !process.env.BETTER_AUTH_SECRET || !process.env.BETTER_AUTH_URL) {
    return <section className="panel"><h1>Workspace setup is incomplete</h1><p>Your administrator needs to configure the database and sign-in service before saved records are available.</p></section>;
  }
  const session = await authentication().api.getSession({ headers: await headers(), query: { disableRefresh: true } });
  if (!session) redirect("/sign-in");
  try {
    const actor = await staffIdentity(database(), session.user.id);
    const records = await listPipeline(database(), actor.userId);
    return <PipelineWorkspace records={records} name={session.user.name} role={actor.role} />;
  } catch (error) {
    if (error instanceof PipelineError) return <section className="panel"><h1>Access unavailable</h1><p>Your account has no active pipeline access. Contact your administrator.</p><a href="/sign-in">Return to sign in</a></section>;
    throw error;
  }
}
