
require("dotenv").config();

const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");
const { SmartAPI, WebSocketV2 } = require("smartapi-javascript");

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT || 5005);
const SYMBOL = "^NSEI";
const NIFTY_TOKEN = "99926000";

const IST_OFFSET = 330 * 60;
const SESSION_START = 9 * 60 + 15;
const SESSION_END = 15 * 60 + 30;

app.use(cors({ origin: "http://localhost:3005" }));
app.use(express.json());

const io = new Server(server, {
  cors: { origin: "http://localhost:3005" },
});

let angelSocket = null;
let latestPrice = null;
let latestTickTime = null;
let currentCandle = null;

let dailyStats = {
  open: null,
  high: null,
  low: null,
  previousClose: null,
};

// ========================================
// YAHOO HISTORICAL DATA (TEMPORARY)
// ========================================

async function getYahooData(interval = "1m", range = "1d") {
  const url = new URL(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(SYMBOL)}`
  );

  url.searchParams.set("interval", interval);
  url.searchParams.set("range", range);

  const response = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(20000),
  });

  if (!response.ok) {
    throw new Error(`Yahoo Finance HTTP Error: ${response.status}`);
  }

  const json = await response.json();
  const result = json.chart?.result?.[0];

  if (!result) {
    throw new Error(
      json.chart?.error?.description || "Yahoo returned no NIFTY data"
    );
  }

  return result;
}

function formatCandles(result) {
  const timestamps = result.timestamp || [];
  const quote = result.indicators?.quote?.[0];

  if (!quote) return [];

  return timestamps
    .map((timestamp, i) => ({
      time: timestamp,
      open: quote.open?.[i],
      high: quote.high?.[i],
      low: quote.low?.[i],
      close: quote.close?.[i],
    }))
    .filter(
      (c) =>
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close)
    )
    .sort((a, b) => a.time - b.time);
}

function makeThreeMinuteCandles(candles) {
  const grouped = new Map();

  for (const candle of candles) {
    const istTime = candle.time + IST_OFFSET;
    const date = new Date(istTime * 1000);
    const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();

    if (minutes < SESSION_START || minutes >= SESSION_END) continue;

    const elapsed = minutes - SESSION_START;
    const bucketMinutes = SESSION_START + Math.floor(elapsed / 3) * 3;

    const bucketDate = new Date(date);
    bucketDate.setUTCHours(
      Math.floor(bucketMinutes / 60),
      bucketMinutes % 60,
      0,
      0
    );

    const bucket =
      Math.floor(bucketDate.getTime() / 1000) - IST_OFFSET;

    if (!grouped.has(bucket)) {
      grouped.set(bucket, {
        time: bucket,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
      });
    } else {
      const current = grouped.get(bucket);
      current.high = Math.max(current.high, candle.high);
      current.low = Math.min(current.low, candle.low);
      current.close = candle.close;
    }
  }

  return Array.from(grouped.values()).sort((a, b) => a.time - b.time);
}

// ========================================
// ANGEL ONE 5-MINUTE CANDLE AGGREGATION
// ========================================

function getFiveMinuteBucket(timestamp) {
  const istTimestamp = timestamp + IST_OFFSET;
  const dayStart = Math.floor(istTimestamp / 86400) * 86400;

  const sessionStart = dayStart + SESSION_START * 60;
  const sessionEnd = dayStart + SESSION_END * 60;

  if (istTimestamp < sessionStart || istTimestamp >= sessionEnd) {
    return null;
  }

  const elapsed = istTimestamp - sessionStart;
  const bucket = sessionStart + Math.floor(elapsed / 300) * 300;

  return bucket - IST_OFFSET;
}

// ========================================
// LIVE QUOTE + CANDLE PROCESSING
// ========================================

function processAngelTick(data) {
  const price = Number(data.last_traded_price) / 100;

  const exchangeTime = Number(data.exchange_timestamp);
  const timestamp =
    Number.isFinite(exchangeTime) && exchangeTime > 0
      ? Math.floor(exchangeTime / 1000)
      : Math.floor(Date.now() / 1000);

  if (!Number.isFinite(price) || price <= 0) return;

  latestPrice = price;
  latestTickTime = timestamp;

  // Update today's live high and low.
  if (dailyStats.high === null || price > dailyStats.high) {
    dailyStats.high = price;
  }

  if (dailyStats.low === null || price < dailyStats.low) {
    dailyStats.low = price;
  }

  // Send complete quote to Dashboard on every incoming tick.
  io.emit("market:quote", {
    symbol: "NIFTY",
    lastPrice: latestPrice,
    open: dailyStats.open,
    previousClose: dailyStats.previousClose,
    high: dailyStats.high,
    low: dailyStats.low,
    source: "Angel One",
    updatedAt: new Date(timestamp * 1000).toISOString(),
  });

  io.emit("market:tick", {
    symbol: "NIFTY",
    price,
    time: timestamp,
    source: "Angel One",
  });

  // Build live 5-minute candle.
  const bucket = getFiveMinuteBucket(timestamp);

  if (bucket === null) return;

  if (!currentCandle || currentCandle.time !== bucket) {
    if (currentCandle) {
      io.emit("market:candle:closed", currentCandle);
    }

    currentCandle = {
      time: bucket,
      open: price,
      high: price,
      low: price,
      close: price,
    };
  } else {
    currentCandle.high = Math.max(currentCandle.high, price);
    currentCandle.low = Math.min(currentCandle.low, price);
    currentCandle.close = price;
  }

  io.emit("market:candle", currentCandle);
}

// ========================================
// ANGEL ONE DAILY OHLC
// ========================================

function getISTDateTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );

  return {
    date: `${values.year}-${values.month}-${values.day}`,
    dateTime: `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}`,
  };
}

async function loadDailyStats(api) {
  try {
    const now = new Date();
    const from = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);

    const response = await api.getCandleData({
      exchange: "NSE",
      symboltoken: NIFTY_TOKEN,
      interval: "ONE_DAY",
      fromdate: `${getISTDateTime(from).date} 09:00`,
      todate: getISTDateTime(now).dateTime,
    });

    const candles = (response?.data || []).slice().sort(
      (a, b) => new Date(a[0]).getTime() - new Date(b[0]).getTime()
    );

    const today = getISTDateTime().date;

    const todayCandle = candles.find(
      (candle) => String(candle[0]).slice(0, 10) === today
    );

    const previousCandle = candles
      .filter((candle) => String(candle[0]).slice(0, 10) < today)
      .at(-1);

    dailyStats = {
      open: todayCandle ? Number(todayCandle[1]) : null,
      high: todayCandle ? Number(todayCandle[2]) : null,
      low: todayCandle ? Number(todayCandle[3]) : null,
      previousClose: previousCandle ? Number(previousCandle[4]) : null,
    };

    console.log("Angel One daily OHLC:", dailyStats);
  } catch (error) {
    console.error("Daily OHLC fetch error:", error.message);
  }
}

// ========================================
// ANGEL ONE CONNECTION
// ========================================

async function connectAngel(totp) {
  if (
    !process.env.ANGEL_API_KEY ||
    !process.env.ANGEL_CLIENT_CODE ||
    !process.env.ANGEL_PIN
  ) {
    throw new Error("Angel One environment variables are missing.");
  }

  if (angelSocket) {
    try {
      angelSocket.close();
    } catch (error) {
      console.error("Previous WebSocket close error:", error.message);
    }

    angelSocket = null;
  }

  currentCandle = null;

  const api = new SmartAPI({
    api_key: process.env.ANGEL_API_KEY,
  });

  const login = await api.generateSession(
    process.env.ANGEL_CLIENT_CODE,
    process.env.ANGEL_PIN,
    totp
  );

  console.log("Angel login diagnostic:", {
    hasResponse: Boolean(login),
    status: login?.status,
    message: login?.message,
    hasData: Boolean(login?.data),
    dataKeys: Object.keys(login?.data || {}),
    hasJwt: Boolean(login?.data?.jwtToken),
    hasFeedToken: Boolean(login?.data?.feedToken),
  });

  if (!login?.data?.jwtToken || !login?.data?.feedToken) {
    throw new Error("Angel One login failed or tokens are missing.");
  }

  await loadDailyStats(api);

  const ws = new WebSocketV2({
    clientcode: process.env.ANGEL_CLIENT_CODE,
    jwttoken: login.data.jwtToken,
    apikey: process.env.ANGEL_API_KEY,
    feedtype: login.data.feedToken,
  });

  ws.on("tick", (data) => {
    try {
      const token = String(data.token || "").replace(/"/g, "");

      if (token !== NIFTY_TOKEN) return;

      processAngelTick(data);
    } catch (error) {
      console.error("Tick processing error:", error.message);
    }
  });

  await ws.connect();

  ws.fetchData({
    correlationID: "bhaski-nifty-live",
    action: 1,
    mode: 1,
    exchangeType: 1,
    tokens: [NIFTY_TOKEN],
  });

  angelSocket = ws;

  console.log("Angel One WebSocket connected.");
  console.log("Subscribed to NIFTY 50 LTP.");

  return true;
}

// ========================================
// CONNECT ANGEL ONE API
// ========================================

app.post("/api/angel/connect", async (req, res) => {
  try {
    const totp = String(req.body?.totp || "").trim();

    if (!/^\d{6}$/.test(totp)) {
      return res.status(400).json({
        success: false,
        error: "Please provide a valid 6-digit TOTP.",
      });
    }

    await connectAngel(totp);

    res.json({
      success: true,
      message: "Angel One live feed connected.",
      symbol: "NIFTY",
    });
  } catch (error) {
    console.error("Angel connection error:", error.message);

    res.status(502).json({
      success: false,
      error: error.message,
    });
  }
});

// ========================================
// LIVE SNAPSHOT API
// ========================================

app.get("/api/snapshot", async (req, res) => {
  if (latestPrice !== null) {
    return res.json({
      symbol: "NIFTY",
      lastPrice: latestPrice,
      open: dailyStats.open,
      previousClose: dailyStats.previousClose,
      high: dailyStats.high,
      low: dailyStats.low,
      source: "Angel One",
      updatedAt: new Date(latestTickTime * 1000).toISOString(),
    });
  }

  res.status(503).json({
    error: "Angel One live price not received yet. Connect Angel One first.",
  });
});

// ========================================
// HISTORICAL CHART API - TEMPORARY YAHOO
// ========================================

app.get("/api/history", async (req, res) => {
  try {
    const requested = req.query.interval || "5minute";

    const intervalMap = {
      minute: "1m",
      "3minute": "1m",
      "5minute": "5m",
      "15minute": "15m",
    };

    if (!intervalMap[requested]) {
      return res.status(400).json({ error: "Invalid interval" });
    }

    const result = await getYahooData(intervalMap[requested], "5d");

    let candles = formatCandles(result);

    if (requested === "3minute") {
      candles = makeThreeMinuteCandles(candles);
    }

    if (!candles.length) {
      return res.status(502).json({
        error: "No historical candles available.",
      });
    }

    res.json({
      symbol: SYMBOL,
      source: "Yahoo Finance (temporary historical data)",
      interval: requested,
      range: "5d",
      candles,
      count: candles.length,
      firstCandle: candles[0].time,
      lastCandle: candles[candles.length - 1].time,
    });
  } catch (error) {
    console.error("Historical data error:", error.message);
    res.status(502).json({ error: error.message });
  }
});

// ========================================
// HEALTH CHECK
// ========================================

app.get("/api/health", (req, res) => {
  res.json({
    status: "OK",
    liveSource: "Angel One",
    historicalSource: "Yahoo Finance (temporary)",
    symbol: "NIFTY",
    interval: "5minute",
    angelConnected: Boolean(angelSocket),
    server: "Bhaski Stock Market World",
  });
});

// ========================================
// SOCKET CONNECTION
// ========================================

io.on("connection", (socket) => {
  console.log("Frontend connected:", socket.id);

  if (latestPrice !== null) {
    socket.emit("market:quote", {
      symbol: "NIFTY",
      lastPrice: latestPrice,
      open: dailyStats.open,
      previousClose: dailyStats.previousClose,
      high: dailyStats.high,
      low: dailyStats.low,
      source: "Angel One",
      updatedAt: new Date(latestTickTime * 1000).toISOString(),
    });

    socket.emit("market:tick", {
      symbol: "NIFTY",
      price: latestPrice,
      time: latestTickTime,
      source: "Angel One",
    });
  }

  if (currentCandle) {
    socket.emit("market:candle", currentCandle);
  }

  socket.on("disconnect", () => {
    console.log("Frontend disconnected:", socket.id);
  });
});

// ========================================
// START SERVER
// ========================================

server.listen(PORT, () => {
  console.log("-----------------------------------");
  console.log("Bhaski Stock Market World");
  console.log("Live Provider: Angel One");
  console.log("Live Candle: 5 Minutes");
  console.log("Historical Provider: Yahoo (temporary)");
  console.log(`Backend: http://localhost:${PORT}`);
  console.log("-----------------------------------");
});
