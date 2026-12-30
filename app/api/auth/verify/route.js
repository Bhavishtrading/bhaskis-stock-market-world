import { NextResponse } from "next/server";
import {
  verifyWebsiteOTP,
  createSessionToken,
} from "../../../../lib/websiteAuth";

export const runtime = "nodejs";

export async function POST(request) {
  try {
    const body = await request.json();
    const code = String(body.code || "").trim();

    if (!verifyWebsiteOTP(code)) {
      return NextResponse.json(
        { success: false, message: "Invalid OTP. Try again." },
        { status: 401 }
      );
    }

    const token = createSessionToken();

    const response = NextResponse.json({
      success: true,
      message: "Login successful",
    });

    response.cookies.set("bhaski_website_session", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 24 * 60 * 60,
    });

    return response;
  } catch (error) {
    console.error("Website login error:", error.message);

    return NextResponse.json(
      { success: false, message: "Login failed. Please try again." },
      { status: 500 }
    );
  }
}