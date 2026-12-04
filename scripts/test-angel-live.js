require("dotenv").config();

const readline = require("readline");
const { SmartAPI, WebSocketV2 } = require("smartapi-javascript");
const { ACTION, MODE, EXCHANGES } = require("smartapi-javascript/config/constant");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

rl.question("Enter 6-digit Angel One TOTP: ", async (totp) => {
  rl.close();

  let ws;

  try {
    console.log("\nConnecting to Angel One...");

    const api = new SmartAPI({
      api_key: process.env.ANGEL_API_KEY,
    });

    const login = await api.generateSession(
      process.env.ANGEL_CLIENT_CODE,
      process.env.ANGEL_PIN,
      totp.trim()
    );

    if (!login?.data?.jwtToken || !login?.data?.feedToken) {
      throw new Error("Login failed or tokens missing");
    }

    console.log("Login successful.");

    ws = new WebSocketV2({
      clientcode: process.env.ANGEL_CLIENT_CODE,
      jwttoken: login.data.jwtToken,
      apikey: process.env.ANGEL_API_KEY,
      feedtype: login.data.feedToken,
    });

    let receivedTick = false;

    ws.on("tick", (data) => {
      if (receivedTick) return;

      receivedTick = true;

      console.log("\n================================");
      console.log("ANGEL ONE LIVE TICK RECEIVED!");
      console.log("================================");
      console.log(JSON.stringify(data, null, 2));

      ws.close();
      process.exit(0);
    });

    await ws.connect();

    console.log("WebSocket connected.");
    console.log("Subscribing to NIFTY 50 LTP...");

    ws.fetchData({
      correlationID: "nifty-live-test",
      action: ACTION.Subscribe,
      mode: MODE.LTP,
      exchangeType: EXCHANGES.nse_cm,
      tokens: ["99926000"],
    });

    setTimeout(() => {
      if (!receivedTick) {
        console.log("\nNo tick received within 20 seconds.");
        console.log("Check market status and WebSocket response.");
        ws.close();
        process.exit(1);
      }
    }, 20000);

  } catch (error) {
    console.error("\nANGEL ONE TEST FAILED:");
    console.error(error.message);

    if (ws) ws.close();

    process.exit(1);
  }
});