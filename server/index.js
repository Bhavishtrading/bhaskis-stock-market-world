require("dotenv").config();

const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { SmartAPI, WebSocketV2 } = require("smartapi-javascript");
const { sendTelegramAlert } = require("./telegramAlerts");

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT || 5005);
const SYMBOL = "^NSEI";
const NIFTY_TOKEN = "99926000";
const ANGEL_SESSION_FILE = path.join(__dirname, ".angel-session.json");

const IST_OFFSET = 330 * 60;
const SESSION_START = 9 * 60 + 15;
const SESSION_END = 15 * 60 + 30;

app.use(
  cors({
    origin: [
      "http://localhost:3005",
      "https://bhaskis-stock-market-world.vercel.app",
    ],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json());
// ========================================
// WEBSITE BACKEND AUTHENTICATION
// ========================================

function verifyBackendToken(token) {
  try {
    if (!token || typeof token !== "string") return false;

    const parts = token.split(".");
    if (parts.length !== 2) return false;

    const [encoded, signature] = parts;

    const secret = process.env.AUTH_SESSION_SECRET;
    if (!secret) {
      console.error("AUTH_SESSION_SECRET is missing.");
      return false;
    }

    const expected = crypto
      .createHmac("sha256", secret)
      .update(encoded)
      .digest();

    const received = Buffer.from(signature, "base64url");

    if (
      received.length !== expected.length ||
      !crypto.timingSafeEqual(received, expected)
    ) {
      return false;
    }

    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    );

    const now = Math.floor(Date.now() / 1000);

    return (
      payload.aud === "bhaski-render-api" &&
      Number.isFinite(payload.iat) &&
      Number.isFinite(payload.exp) &&
      payload.iat <= now &&
      payload.exp > now &&
      payload.exp - payload.iat <= 10 * 60
    );
  } catch {
    return false;
  }
}

function backendAuthMiddleware(req, res, next) {
  const authorization = req.headers.authorization || "";

  const token = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : null;

  if (!verifyBackendToken(token)) {
    return res.status(401).json({
      success: false,
      error: "Unauthorized. Website OTP login required.",
    });
  }

  next();
}

// Protect all backend API routes.
app.use("/api", backendAuthMiddleware);

const io = new Server(server, {
  cors: {
    origin: [
      "http://localhost:3005",
      "https://bhaskis-stock-market-world.vercel.app",
    ],
    allowedHeaders: ["Content-Type", "Authorization"],
  },
});

let angelSocket = null;
let latestPrice = null;
let latestTickTime = null;
let angelConnecting = false;
let lastReconnectAttempt = 0;
let angelLastTickAt = 0;
let angelConnectedAt = 0;

const TIMEFRAME_SECONDS = {
  minute: 60,
  "3minute": 180,
  "5minute": 300,
  "15minute": 900,
};

const currentCandles = new Map();

let dailyStats = {
  open: null,
  high: null,
  low: null,
  previousClose: null,
};

// ========================================
// NIFTY WEEKLY EXPIRY PCR / OPEN INTEREST
// ========================================

const INSTRUMENT_MASTER_URL =
  "https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json";

const OPTION_SNAPSHOT_MODE = 3;
const OPTION_EXCHANGE_TYPE = 2;

const optionContractsByToken = new Map();
const optionOISnapshots = new Map();
const optionInitialOI = new Map();

let weeklyOptionContracts = [];
let weeklyExpiry = null;
let pcrSnapshot = null;
let optionSubscriptionCount = 0;
let optionReceivedCount = 0;
let optionMasterLoadedAt = null;
let lastPcrEmitAt = 0;

function parseAngelExpiry(value) {
  if (!/^\d{2}[A-Z]{3}\d{4}$/.test(String(value || ""))) {
    return null;
  }

  const day = Number(value.slice(0, 2));

  const monthNames = [
    "JAN", "FEB", "MAR", "APR",
    "MAY", "JUN", "JUL", "AUG",
    "SEP", "OCT", "NOV", "DEC",
  ];

  const month = monthNames.indexOf(value.slice(2, 5));
  const year = Number(value.slice(5, 9));

  if (month < 0) return null;

  const date = new Date(Date.UTC(year, month, day));

  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month &&
    date.getUTCDate() === day
    ? date
    : null;
}

function getTodayISTDateOnly() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );

  return `${values.year}-${values.month}-${values.day}`;
}

async function loadWeeklyNiftyOptionContracts() {
  const response = await fetch(INSTRUMENT_MASTER_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(
      `Angel instrument master HTTP ${response.status}`
    );
  }

  const instruments = await response.json();

  if (!Array.isArray(instruments)) {
    throw new Error(
      "Angel instrument master response is not an array."
    );
  }

  const today = getTodayISTDateOnly();

  const contracts = instruments.filter(
    (item) =>
      item.name === "NIFTY" &&
      item.exch_seg === "NFO" &&
      item.instrumenttype === "OPTIDX" &&
      (
        String(item.symbol || "").endsWith("CE") ||
        String(item.symbol || "").endsWith("PE")
      )
  );

  const expiries = [
    ...new Set(
      contracts.map((item) => item.expiry).filter(Boolean)
    ),
  ]
    .map((expiry) => ({
      expiry,
      date: parseAngelExpiry(expiry),
    }))
    .filter(
      (item) =>
        item.date &&
        item.date.toISOString().slice(0, 10) >= today
    )
    .sort((a, b) => a.date - b.date);

  if (!expiries.length) {
    throw new Error(
      "No upcoming NIFTY option expiry found in Angel instrument master."
    );
  }

  weeklyExpiry = expiries[0].expiry;

  weeklyOptionContracts = contracts
    .filter((item) => item.expiry === weeklyExpiry)
    .map((item) => ({
      token: String(item.token),
      symbol: String(item.symbol),
      strike: Number(item.strike) / 100,
      optionType: String(item.symbol).endsWith("CE")
        ? "CE"
        : "PE",
      expiry: item.expiry,
    }))
    .filter(
      (item) =>
        item.token &&
        Number.isFinite(item.strike) &&
        item.strike > 0
    );

  optionContractsByToken.clear();

  for (const contract of weeklyOptionContracts) {
    optionContractsByToken.set(contract.token, contract);
  }

  optionOISnapshots.clear();
  optionInitialOI.clear();

  optionSubscriptionCount = weeklyOptionContracts.length;
  optionReceivedCount = 0;
  optionMasterLoadedAt = new Date().toISOString();

  if (!weeklyOptionContracts.length) {
    throw new Error(
      `No NIFTY contracts found for expiry ${weeklyExpiry}.`
    );
  }

  console.log(
    `NIFTY weekly expiry selected: ${weeklyExpiry}; option contracts: ${weeklyOptionContracts.length}`
  );

  return weeklyOptionContracts;
}

function calculatePcrSnapshot() {
  if (!weeklyOptionContracts.length) return null;

  const price = Number(latestPrice);

  const strikes = [
    ...new Set(
      weeklyOptionContracts.map((item) => item.strike)
    ),
  ].sort((a, b) => a - b);

  const step =
    strikes.length > 1
      ? Math.min(
          ...strikes
            .slice(1)
            .map((value, index) => value - strikes[index])
            .filter((value) => value > 0)
        )
      : null;

  const atm =
    Number.isFinite(price) && strikes.length
      ? strikes.reduce(
          (best, value) =>
            Math.abs(value - price) < Math.abs(best - price)
              ? value
              : best,
          strikes[0]
        )
      : null;

  const atmRange =
    step && atm !== null ? step * 10 : null;

  const totals = {
    ceOI: 0,
    peOI: 0,
    ceChange: 0,
    peChange: 0,
    receivedCE: 0,
    receivedPE: 0,
  };

  const near = {
    ceOI: 0,
    peOI: 0,
    ceChange: 0,
    peChange: 0,
    receivedCE: 0,
    receivedPE: 0,
  };

  for (const contract of weeklyOptionContracts) {
    const snapshot = optionOISnapshots.get(contract.token);

    if (!snapshot) continue;

    const oi = Number(snapshot.oi || 0);
    const initialOI = Number(
      optionInitialOI.get(contract.token) ?? oi
    );
    const change = oi - initialOI;

    if (contract.optionType === "CE") {
      totals.ceOI += oi;
      totals.ceChange += change;
      totals.receivedCE += 1;
    } else {
      totals.peOI += oi;
      totals.peChange += change;
      totals.receivedPE += 1;
    }

    if (
      atm !== null &&
      atmRange !== null &&
      Math.abs(contract.strike - atm) <= atmRange
    ) {
      if (contract.optionType === "CE") {
        near.ceOI += oi;
        near.ceChange += change;
        near.receivedCE += 1;
      } else {
        near.peOI += oi;
        near.peChange += change;
        near.receivedPE += 1;
      }
    }
  }

  const totalPCR =
    totals.ceOI > 0 ? totals.peOI / totals.ceOI : null;

  const nearPCR =
    near.ceOI > 0 ? near.peOI / near.ceOI : null;

  const dataStatus =
    optionReceivedCount >= optionSubscriptionCount
      ? "Complete"
      : optionReceivedCount > 0
        ? "Partial"
        : "Waiting";

  return {
    symbol: "NIFTY",
    expiry: weeklyExpiry,
    underlyingPrice: Number.isFinite(price) ? price : null,
    atmStrike: atm,
    strikeStep: step,
    atmRange: atmRange,
    total: {
      ceOI: totals.ceOI,
      peOI: totals.peOI,
      ceChange: totals.ceChange,
      peChange: totals.peChange,
      pcr: totalPCR,
      receivedCE: totals.receivedCE,
      receivedPE: totals.receivedPE,
    },
    nearATM: {
      ceOI: near.ceOI,
      peOI: near.peOI,
      ceChange: near.ceChange,
      peChange: near.peChange,
      pcr: nearPCR,
      receivedCE: near.receivedCE,
      receivedPE: near.receivedPE,
    },
    subscribedContracts: optionSubscriptionCount,
    receivedContracts: optionReceivedCount,
    dataStatus,
    instrumentMasterLoadedAt: optionMasterLoadedAt,
    updatedAt: new Date().toISOString(),
  };
}

function publishPcrSnapshot(force = false) {
  const now = Date.now();

  if (!force && now - lastPcrEmitAt < 2000) return;

  const snapshot = calculatePcrSnapshot();

  if (!snapshot) return;

  pcrSnapshot = snapshot;
  lastPcrEmitAt = now;

  io.emit("market:pcr", snapshot);
}

function processOptionOITick(data) {
  const token = String(data.token || "").replace(/"/g, "");
  const contract = optionContractsByToken.get(token);

  if (!contract) return;

  const oi = Number(data.open_interest ?? data.openInterest);

  if (!Number.isFinite(oi) || oi < 0) return;

  const isFirstTick = !optionOISnapshots.has(token);

  if (isFirstTick) {
    optionReceivedCount += 1;
    optionInitialOI.set(token, oi);
  }

  optionOISnapshots.set(token, {
    oi,
    updatedAt: Date.now(),
  });

  publishPcrSnapshot();
}

function subscribeWeeklyOptions(ws) {
  if (!weeklyOptionContracts.length) {
    console.warn("No weekly NIFTY option contracts to subscribe.");
    return;
  }

  const tokens = weeklyOptionContracts.map((item) => item.token);

  const batchSize = 50;

  for (let i = 0; i < tokens.length; i += batchSize) {
    const batch = tokens.slice(i, i + batchSize);

    ws.fetchData({
      correlationID: `bhaski-nifty-options-${i}`,
      action: 1,
      mode: OPTION_SNAPSHOT_MODE,
      exchangeType: OPTION_EXCHANGE_TYPE,
      tokens: batch,
    });
  }

  console.log(
    `Subscribed to ${tokens.length} NIFTY option contracts for OI.`
  );
}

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
// MULTI-TIMEFRAME CANDLE AGGREGATION
// ========================================

function getTimeframeBucket(timestamp, intervalSeconds) {
  const istTimestamp = timestamp + IST_OFFSET;
  const dayStart = Math.floor(istTimestamp / 86400) * 86400;

  const sessionStart = dayStart + SESSION_START * 60;
  const sessionEnd = dayStart + SESSION_END * 60;

  if (istTimestamp < sessionStart || istTimestamp >= sessionEnd) {
    return null;
  }

  const elapsed = istTimestamp - sessionStart;
  const bucket =
    sessionStart +
    Math.floor(elapsed / intervalSeconds) * intervalSeconds;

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
  angelLastTickAt = Date.now();

  if (dailyStats.high === null || price > dailyStats.high) {
    dailyStats.high = price;
  }

  if (dailyStats.low === null || price < dailyStats.low) {
    dailyStats.low = price;
  }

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

  for (const [timeframe, intervalSeconds] of Object.entries(
    TIMEFRAME_SECONDS
  )) {
    const bucket = getTimeframeBucket(timestamp, intervalSeconds);

    if (bucket === null) continue;

    const currentCandle = currentCandles.get(timeframe);

    if (!currentCandle || currentCandle.time !== bucket) {
      if (currentCandle) {
        io.to(`timeframe:${timeframe}`).emit(
          "market:candle:closed",
          {
            ...currentCandle,
            timeframe,
          }
        );
      }

      const nextCandle = {
        time: bucket,
        open: price,
        high: price,
        low: price,
        close: price,
      };

      currentCandles.set(timeframe, nextCandle);

      io.to(`timeframe:${timeframe}`).emit(
        "market:candle",
        {
          ...nextCandle,
          timeframe,
        }
      );
    } else {
      currentCandle.high = Math.max(currentCandle.high, price);
      currentCandle.low = Math.min(currentCandle.low, price);
      currentCandle.close = price;

      io.to(`timeframe:${timeframe}`).emit(
        "market:candle",
        {
          ...currentCandle,
          timeframe,
        }
      );
    }
  }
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
// SAVED ANGEL ONE SESSION
// ========================================

function readSavedRefreshToken() {
  try {
    if (!fs.existsSync(ANGEL_SESSION_FILE)) return null;

    const saved = JSON.parse(
      fs.readFileSync(ANGEL_SESSION_FILE, "utf8")
    );

    return typeof saved.refreshToken === "string" && saved.refreshToken
      ? saved.refreshToken
      : null;
  } catch (error) {
    console.error("Saved Angel session could not be read:", error.message);
    return null;
  }
}

function saveRefreshToken(refreshToken) {
  if (!refreshToken) return;

  fs.writeFileSync(
    ANGEL_SESSION_FILE,
    JSON.stringify(
      {
        refreshToken,
        savedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    { encoding: "utf8", mode: 0o600 }
  );
}

// ========================================
// ANGEL ONE CONNECTION + AUTO RECONNECT
// ========================================

async function connectAngelInternal(totp = null) {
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

  currentCandles.clear();
  angelLastTickAt = 0;
  angelConnectedAt = 0;

  const api = new SmartAPI({
    api_key: process.env.ANGEL_API_KEY,
  });

  let session = null;
  const savedRefreshToken = readSavedRefreshToken();

  if (savedRefreshToken) {
    try {
      console.log(
        "Trying to restore Angel One session using saved refresh token..."
      );

      const refreshed = await api.generateToken(savedRefreshToken);

      if (
        refreshed?.status &&
        refreshed?.data?.jwtToken &&
        refreshed?.data?.feedToken
      ) {
        session = refreshed.data;
        console.log("Angel One session restored using refresh token.");
      } else {
        throw new Error(
          refreshed?.message ||
            "Refresh response did not contain required tokens."
        );
      }
    } catch (error) {
      console.warn(
        "Saved refresh token could not restore the session:",
        error.message
      );
    }
  }

  if (!session) {
    if (!/^\d{6}$/.test(String(totp || ""))) {
      throw new Error(
        "Saved Angel One session is unavailable or expired. Please enter a fresh 6-digit TOTP."
      );
    }

    const login = await api.generateSession(
      process.env.ANGEL_CLIENT_CODE,
      process.env.ANGEL_PIN,
      String(totp)
    );

    console.log("Angel login diagnostic:", {
      hasResponse: Boolean(login),
      status: login?.status,
      message: login?.message,
      hasData: Boolean(login?.data),
      hasJwt: Boolean(login?.data?.jwtToken),
      hasFeedToken: Boolean(login?.data?.feedToken),
      hasRefreshToken: Boolean(login?.data?.refreshToken),
    });

    if (
      !login?.status ||
      !login?.data?.jwtToken ||
      !login?.data?.feedToken
    ) {
      throw new Error(
        login?.message || "Angel One login failed or tokens are missing."
      );
    }

    session = login.data;
  }

  if (session.refreshToken) {
    saveRefreshToken(session.refreshToken);
  } else {
    console.warn(
      "Angel One did not return a refresh token; restart auto-login may require TOTP."
    );
  }

  await loadDailyStats(api);

  // Load current weekly expiry contracts dynamically.
  try {
    await loadWeeklyNiftyOptionContracts();
  } catch (error) {
    console.error("Weekly option master loading failed:", error.message);
  }

  const ws = new WebSocketV2({
    clientcode: process.env.ANGEL_CLIENT_CODE,
    jwttoken: session.jwtToken,
    apikey: process.env.ANGEL_API_KEY,
    feedtype: session.feedToken,
  });

  if (typeof ws.reconnection === "function") {
    ws.reconnection("simple", 5000);
  } else {
    console.warn(
      "This SmartAPI SDK build does not expose WebSocket reconnection()."
    );
  }

  ws.on("tick", (data) => {
    try {
      const token = String(data.token || "").replace(/"/g, "");

      // NIFTY underlying LTP
      if (token === NIFTY_TOKEN) {
        processAngelTick(data);
        return;
      }

      // NIFTY option-chain OI
      processOptionOITick(data);
    } catch (error) {
      console.error("Tick processing error:", error.message);
    }
  });

  ws.on("error", (error) => {
    console.error(
      "Angel One WebSocket error:",
      error?.message || error
    );
  });

  ws.on("close", () => {
    console.warn(
      "Angel One WebSocket closed. SDK reconnect is enabled."
    );
  });

  await ws.connect();

  // Existing NIFTY LTP subscription.
  ws.fetchData({
    correlationID: "bhaski-nifty-live",
    action: 1,
    mode: 1,
    exchangeType: 1,
    tokens: [NIFTY_TOKEN],
  });

  // Subscribe weekly options in SNAP_QUOTE mode for OI.
  if (weeklyOptionContracts.length) {
    try {
      subscribeWeeklyOptions(ws);
    } catch (error) {
      console.error("Option subscription error:", error.message);
    }
  }

  angelSocket = ws;
  angelConnectedAt = Date.now();

  console.log("Angel One WebSocket connected.");
  console.log("Automatic WebSocket reconnect: enabled (5 seconds).");
  console.log("Subscribed to NIFTY 50 LTP.");

  return true;
}

// Prevent overlapping manual and automatic connection attempts.
async function connectAngel(totp = null) {
  if (angelConnecting) {
    console.log("Angel One connection is already in progress.");
    return false;
  }

  angelConnecting = true;

  try {
    return await connectAngelInternal(totp);
  } finally {
    angelConnecting = false;
  }
}

// ========================================
// CONNECT ANGEL ONE API
// ========================================

app.post("/api/angel/connect", async (req, res) => {
  try {
    const totp = String(req.body?.totp || "").trim();

    if (totp && !/^\d{6}$/.test(totp)) {
      return res.status(400).json({
        success: false,
        error:
          "Please provide a valid 6-digit TOTP, or leave it empty to use the saved session.",
      });
    }

    await connectAngel(totp || null);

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
// WEEKLY NIFTY PCR API
// ========================================

app.get("/api/pcr", (req, res) => {
  if (!weeklyExpiry) {
    return res.status(503).json({
      success: false,
      error: "Weekly NIFTY option contracts are not loaded yet.",
    });
  }

  const snapshot = calculatePcrSnapshot();

  if (!snapshot) {
    return res.status(503).json({
      success: false,
      error: "PCR data is not available yet.",
    });
  }

  res.json({
    success: true,
    ...snapshot,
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

    res.status(502).json({
      error: error.message,
    });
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
    supportedIntervals: Object.keys(TIMEFRAME_SECONDS),

    angelConnected:
      Boolean(angelSocket) &&
      angelLastTickAt > 0 &&
      Date.now() - angelLastTickAt < 45000,

    pcr: {
      expiry: weeklyExpiry,
      subscribedContracts: optionSubscriptionCount,
      receivedContracts: optionReceivedCount,
      available: Boolean(pcrSnapshot),
      dataStatus: pcrSnapshot?.dataStatus || "Waiting",
    },

    server: "Bhaski Stock Market World",
  });
});
// ========================================
// SOCKET CONNECTION
// ========================================

const processedAlertKeys = new Set();
const pendingAlertKeys = new Set();
// ========================================
// SOCKET.IO AUTHENTICATION
// ========================================

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;

  if (!verifyBackendToken(token)) {
    return next(new Error("Unauthorized: OTP login required."));
  }

  next();
});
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

  // Keep existing clients on the default 5-minute stream.
  socket.data.timeframe = "5minute";
  socket.join("timeframe:5minute");

  const initialCandle = currentCandles.get("5minute");
  if (initialCandle) {
    socket.emit("market:candle", initialCandle);
  }

  socket.on("market:timeframe:select", (requestedTimeframe) => {
    const timeframe = String(requestedTimeframe || "");

    if (!Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, timeframe)) {
      console.warn("Ignoring unsupported chart timeframe:", requestedTimeframe);
      return;
    }

    for (const supportedTimeframe of Object.keys(TIMEFRAME_SECONDS)) {
      socket.leave(`timeframe:${supportedTimeframe}`);
    }

    socket.data.timeframe = timeframe;
    socket.join(`timeframe:${timeframe}`);

    const activeCandle = currentCandles.get(timeframe);
    if (activeCandle) {
      socket.emit("market:candle", activeCandle);
    }
  });

  if (pcrSnapshot) {
    socket.emit("market:pcr", pcrSnapshot);
  }

  socket.on("alerts:signal", async (rawAlert) => {
    console.log('ALERT EVENT RECEIVED:', rawAlert);
    try {
      const signal = String(rawAlert?.signal || "").toUpperCase();
      const entry = Number(rawAlert?.entry);
      const stopLoss = Number(rawAlert?.stopLoss);
      const target1 = Number(rawAlert?.target1);
      const target2 = Number(rawAlert?.target2);
      const target3 = Number(rawAlert?.target3);
      const rawTime = rawAlert?.time;
      const time = typeof rawTime === "number"
        ? (rawTime < 1e12 ? rawTime * 1000 : rawTime)
        : Date.parse(rawTime);

      if (!["BUY", "SELL"].includes(signal)) return;
      if (![entry, stopLoss, target1, target2, target3].every(
        (value) => Number.isFinite(value) && value > 0
      )) return;
      if (!Number.isFinite(time)) return;

      const key = `${signal}:${time}`;
      if (processedAlertKeys.has(key) || pendingAlertKeys.has(key)) return;

      pendingAlertKeys.add(key);

      const alert = {
        signal,
        entry,
        stopLoss,
        target1,
        target2,
        target3,
        time,
      };

      try {
        await sendTelegramAlert(alert);
        processedAlertKeys.add(key);

        if (processedAlertKeys.size > 500) {
          const oldestKey = processedAlertKeys.values().next().value;
          processedAlertKeys.delete(oldestKey);
        }

        io.emit("market:alert", alert);
        console.log("Telegram alert sent:", signal, new Date(time).toISOString());
      } finally {
        pendingAlertKeys.delete(key);
      }
    } catch (error) {
      console.error("Telegram alert error:", error.message);
    }
  });
  socket.on("disconnect", () => {
    console.log("Frontend disconnected:", socket.id);
  });
});

// ========================================
// ANGEL ONE FEED WATCHDOG
// ========================================

function isNiftyMarketHours() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );

  const minutes = Number(values.hour) * 60 + Number(values.minute);

  return (
    ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(values.weekday) &&
    minutes >= SESSION_START &&
    minutes < SESSION_END
  );
}

// Check every 15 seconds; reconnect only after 45 seconds without NIFTY ticks.
// This runs only during regular NSE market hours.
setInterval(() => {
  if (!isNiftyMarketHours()) return;
  if (angelConnecting) return;
  if (!angelSocket) return;

  const lastActivity = angelLastTickAt || angelConnectedAt;
  const feedIsStale =
    !lastActivity || Date.now() - lastActivity > 45000;

  if (!feedIsStale) return;
  if (Date.now() - lastReconnectAttempt < 60000) return;

  lastReconnectAttempt = Date.now();

  console.warn(
    "Angel One NIFTY feed has been silent for 45 seconds. Starting automatic reconnect..."
  );

  connectAngel(null).catch((error) => {
    console.error(
      "Angel One automatic reconnect failed:",
      error.message
    );
  });
}, 15000);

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

  connectAngel(null).catch((error) => {
    console.warn(
      "Angel One startup auto-connect skipped:",
      error.message
    );
  });
});
