import { connection } from "next/server";
import NotFoundView from "../components/not-found-view";

/** Resolve the unmatched request before choosing its public or workspace shell. */
export default async function NotFound() {
  await connection();
  return <NotFoundView />;
}
