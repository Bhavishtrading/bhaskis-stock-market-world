import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verifySessionToken } from "../../../../lib/websiteAuth";

export const runtime = "nodejs";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("bhaski_website_session")?.value;

    const authenticated = verifySessionToken(token);

    return NextResponse.json({
      authenticated,
    });
  } catch (error) {
    console.error("Session check error:", error.message);

    return NextResponse.json(
      { authenticated: false },
      { status: 500 }
    );
  }
}