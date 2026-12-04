
require("dotenv").config();

const { SmartAPI } = require("smartapi-javascript");
const readline = require("readline");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

rl.question("Enter your 6-digit Angel One TOTP: ", async (totp) => {
  try {
    if (!/^\d{6}$/.test(totp)) {
      throw new Error("Invalid TOTP. Enter 6 digits.");
    }

    const api = new SmartAPI({
      api_key: process.env.ANGEL_API_KEY,
    });

    const response = await api.generateSession(
      process.env.ANGEL_CLIENT_CODE,
      process.env.ANGEL_PIN,
      totp
    );

    if (!response?.status || !response?.data?.jwtToken) {
      console.log("LOGIN FAILED:", response?.message || "Unknown error");
      return;
    }

    console.log("\nANGEL ONE LOGIN SUCCESS");
    console.log("JWT received:", !!response.data.jwtToken);
    console.log("Refresh token received:", !!response.data.refreshToken);
    console.log("Feed token received:", !!response.data.feedToken);

    const profile = await api.getProfile(response.data.refreshToken);

    console.log("Profile API:", profile?.status ? "SUCCESS" : "FAILED");
  } catch (error) {
    console.log("LOGIN TEST FAILED:", error.message);
  } finally {
    rl.close();
  }
});
