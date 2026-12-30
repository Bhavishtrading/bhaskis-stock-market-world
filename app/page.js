
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Dashboard from "../components/Dashboard";
import { verifySessionToken } from "../lib/websiteAuth";

export const dynamic = "force-dynamic";

export default async function Home() {
  const cookieStore = await cookies();
  const token = cookieStore.get("bhaski_website_session")?.value;

  if (!verifySessionToken(token)) {
    redirect("/login");
  }

  return <Dashboard />;
}
