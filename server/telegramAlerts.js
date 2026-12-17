
const TELEGRAM_API = "https://api.telegram.org";

async function sendTelegramAlert(alert) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const personalChatId = process.env.TELEGRAM_CHAT_ID;
  const groupChatId = process.env.TELEGRAM_GROUP_CHAT_ID;

  if (!token || !personalChatId || !groupChatId) {
    throw new Error("Telegram configuration is missing in .env");
  }

  const direction = String(alert.signal || "").toUpperCase();

  if (!["BUY", "SELL"].includes(direction)) {
    throw new Error("Invalid alert direction");
  }

  const values = [
    alert.entry,
    alert.stopLoss,
    alert.target1,
    alert.target2,
    alert.target3,
  ];

  if (!values.every((value) => Number.isFinite(Number(value)))) {
    throw new Error("Invalid alert price values");
  }

  const istTime = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(alert.time || Date.now()));

  const message = [
    `🚨 BHASKIS MARKET ALERT`,
    ``,
    `📊 Symbol: NIFTY 50`,
    `🔔 Signal: ${direction}`,
    ``,
    `💰 Entry: ${Number(alert.entry).toFixed(2)}`,
    `🛑 Stop Loss: ${Number(alert.stopLoss).toFixed(2)}`,
    `🎯 Target 1: ${Number(alert.target1).toFixed(2)}`,
    `🎯 Target 2: ${Number(alert.target2).toFixed(2)}`,
    `🎯 Target 3: ${Number(alert.target3).toFixed(2)}`,
    ``,
    `⏰ Time: ${istTime}`,
    ``,
    `Bhaskis Stock Market World`,
  ].join("\n");

  const chatIds = [personalChatId, groupChatId];

  const results = await Promise.allSettled(
    chatIds.map(async (chatId) => {
      const response = await fetch(
        `${TELEGRAM_API}/bot${token}/sendMessage`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            chat_id: chatId,
            text: message,
          }),
        }
      );

      const result = await response.json();

      if (!response.ok || !result.ok) {
        throw new Error(result.description || "Telegram message failed");
      }

      return result;
    })
  );

  const successful = results.filter(
    (result) => result.status === "fulfilled"
  );

  results.forEach((result, index) => {
    if (result.status === "rejected") {
      console.error(
        `Telegram delivery failed for chat ${chatIds[index]}:`,
        result.reason.message
      );
    }
  });

  if (successful.length === 0) {
    throw new Error("Telegram delivery failed for both chats");
  }

  console.log(
    `Telegram alerts delivered to ${successful.length} of ${chatIds.length} chats`
  );

  return successful.map((result) => result.value);
}

module.exports = { sendTelegramAlert };
