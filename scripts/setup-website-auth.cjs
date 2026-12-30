
const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const OTPAuth = require("otpauth");
const QRCode = require("qrcode");

async function main() {
  const root = process.cwd();
  const nextEnvPath = path.join(root, ".env.local");
  const serverEnvPath = path.join(root, ".env");

  for (const file of [nextEnvPath, serverEnvPath]) {
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, "utf8");

      if (
        content.includes("TOTP_SECRET=") ||
        content.includes("AUTH_SESSION_SECRET=")
      ) {
        throw new Error(
          `${path.basename(file)} already contains website auth settings.`
        );
      }
    }
  }

  // Generate a secure Base32 TOTP secret.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes = crypto.randomBytes(20);
  let bits = "";
  for (const byte of bytes) {
    bits += byte.toString(2).padStart(8, "0");
  }

  let totpSecret = "";
  for (let i = 0; i < bits.length; i += 5) {
    totpSecret += alphabet[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  }

  const sessionSecret = crypto.randomBytes(48).toString("hex");

  const totp = new OTPAuth.TOTP({
    issuer: "Bhaski Stock Market World",
    label: "Website Access",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(totpSecret),
  });

  const qrPath = path.join(root, "website-auth-setup.png");

  await QRCode.toFile(qrPath, totp.toString(), {
    width: 320,
    margin: 2,
  });

  fs.appendFileSync(
    nextEnvPath,
    `\nTOTP_SECRET=${totpSecret}\nAUTH_SESSION_SECRET=${sessionSecret}\n`
  );

  fs.appendFileSync(
    serverEnvPath,
    `\nAUTH_SESSION_SECRET=${sessionSecret}\n`
  );

  console.log("Website Authenticator QR created:", qrPath);
  console.log("Session secret generated and saved in .env.local and .env.");
  console.log("Keep all secrets private.");
}

main().catch((error) => {
  console.error("Setup failed:", error.message);
  process.exit(1);
});
