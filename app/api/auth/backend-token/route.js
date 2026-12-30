
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  verifySessionToken,
  createBackendToken,
} from "../../../../lib/websiteAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const session = cookieStore.get("bhaski_website_session")?.value;

    if (!verifySessionToken(session)) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    const token = createBackendToken();

    return NextResponse.json(
      { success: true, token },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Backend token error:", error.message);

    return NextResponse.json(
      { success: false, error: "Unable to create backend token" },
      { status: 500 }
    );
  }
}
