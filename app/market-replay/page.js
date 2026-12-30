
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import MarketReplay from "../../components/replay/MarketReplay";
import { verifySessionToken } from "../../lib/websiteAuth";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "NIFTY 50 Market Replay",
  description: "Historical NIFTY market replay",
};

export default async function MarketReplayPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get("bhaski_website_session")?.value;

  if (!verifySessionToken(token)) {
    redirect("/login");
  }

  return <MarketReplay />;
}
