
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { calculateIndicators } from "../../utils/indicatorEngine.js";
import { calculateAVRTrend } from "./avrTrendEngine.js";

const SERVER = "http://localhost:5005";
const TARGET_DATE = "2026-12-17";

const REGIONS = [
  { name: "Region 1", start: "10:10", end: "11:05" },
  { name: "Region 2", start: "11:20", end: "12:20" },
  { name: "Region 3", start: "14:45", end: "15:30" },
];

function istDateTime(timestamp) {
  const date = new Date((timestamp + 19800) * 1000);

  return {
    date: date.toISOString().slice(0, 10),
    time: date.toISOString().slice(11, 16),
  };
}

function getRegion(time) {
  return REGIONS.find(
    (region) => time >= region.start && time <= region.end
  );
}

function csvValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "YES" : "NO";

  const text = String(value);

  return /[",\n]/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

function buildCsv(rows) {
  if (!rows.length) return "";

  const headers = Object.keys(rows[0]);

  return [
    headers.join(","),
    ...rows.map((row) =>
      headers.map((header) => csvValue(row[header])).join(",")
    ),
  ].join("\r\n");
}

async function main() {
  console.log("Fetching Yahoo Finance candles...");

  const response = await fetch(
    `${SERVER}/api/history?interval=5minute`
  );

  if (!response.ok) {
    throw new Error(`History API error: ${response.status}`);
  }

  const data = await response.json();

  if (!Array.isArray(data.candles) || !data.candles.length) {
    throw new Error("No candles received from Yahoo Finance.");
  }

  const candles = data.candles
    .map((c) => ({
      time: Number(c.time),
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
    }))
    .filter((c) =>
      Object.values(c).every(Number.isFinite)
    )
    .sort((a, b) => a.time - b.time);

  console.log("Yahoo candles:", candles.length);

  // Calculate both engines on the complete available history.
  const bhavish = calculateIndicators(candles);
  const avr = calculateAVRTrend(candles);

  if (
    bhavish.length !== candles.length ||
    avr.length !== candles.length
  ) {
    throw new Error("Indicator output length mismatch.");
  }

  // Reproduce NiftyChart's consecutive same-direction
  // signal suppression (signals less than 3 candles apart).
  let lastDisplayedSignal = null;
  let lastDisplayedIndex = -999;

  const rows = [];

  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i];
    const b = bhavish[i];
    const a = avr[i];

    const dt = istDateTime(candle.time);

    if (dt.date !== TARGET_DATE) continue;

    const region = getRegion(dt.time);
    if (!region) continue;

    const rawSignal = b.buySignal
      ? "BUY"
      : b.sellSignal
        ? "SELL"
        : "";

    let displayedSignal = "";

    if (rawSignal) {
      const sameDirection =
        rawSignal === lastDisplayedSignal;

      const tooClose =
        i - lastDisplayedIndex < 3;

      if (!(sameDirection && tooClose)) {
        displayedSignal = rawSignal;
        lastDisplayedSignal = rawSignal;
        lastDisplayedIndex = i;
      }
    }

    const reasons = [];

    if (!a.bullish && !a.bearish) {
      if (a.rsi === null) {
        reasons.push("RSI_NOT_READY");
      } else if (a.rsi <= 55 && a.rsi >= 45) {
        reasons.push("RSI_NOT_ABOVE_55_OR_BELOW_45");
      } else if (candle.close <= a.basis && a.rsi > 55) {
        reasons.push("CLOSE_NOT_ABOVE_SMA20");
      } else if (candle.close >= a.basis && a.rsi < 45) {
        reasons.push("CLOSE_NOT_BELOW_SMA20");
      } else {
        reasons.push("BULLISH_BEARISH_SETUP_NOT_MET");
      }
    }

    if (!a.activityOK) {
      reasons.push("ACTIVITY_FILTER_FAILED");
    }

    if (a.bullish && !a.atrBullish) {
      reasons.push("ATR_TREND_NOT_BULLISH");
    }

    if (a.bearish && !a.atrBearish) {
      reasons.push("ATR_TREND_NOT_BEARISH");
    }

    if (
      a.bullStartSetup &&
      !a.atrBullish
    ) {
      reasons.push("BULL_SETUP_BLOCKED_BY_ATR_DIRECTION");
    }

    if (
      a.bearStartSetup &&
      !a.atrBearish
    ) {
      reasons.push("BEAR_SETUP_BLOCKED_BY_ATR_DIRECTION");
    }

    if (a.smartWait) {
      reasons.push("AVR_SMART_TREND_WAIT");
    }

    rows.push({
      Date: dt.date,
      Time: dt.time,
      Region: region.name,

      Open: candle.open,
      High: candle.high,
      Low: candle.low,
      Close: candle.close,

      EMA9: b.ema9,
      EMA20: b.ema20,
      EMA200: b.ema200,

      AlphaTrend: b.alphaTrend,
      AlphaBullish: b.alphaBullish,
      BhavishRawSignal: rawSignal,
      BhavishDisplayedSignal: displayedSignal,

      Supertrend: b.supertrend,
      SupertrendDirection: b.supertrendDirection,

      RSI: a.rsi,
      SMA20Basis: a.basis,
      AVR_Bullish: a.bullish,
      AVR_Bearish: a.bearish,

      ATR: a.atr,
      ATR_Average: a.atrAverage,
      ATR_Active: a.atrActive,

      BB_Width: a.bbWidth,
      Vol_Average: a.volAverage,
      Vol_Active: a.volActive,

      ActivityOK: a.activityOK,
      BullStartSetup: a.bullStartSetup,
      BearStartSetup: a.bearStartSetup,

      ATR_TrendLine: a.atrTrendLine,
      ATR_TrendDirection: a.atrTrendDir,
      ATR_Bullish: a.atrBullish,
      ATR_Bearish: a.atrBearish,

      SmartTrend: a.smartTrend,
      SmartColor: a.smartColor,
      SmartCE: a.smartCE,
      SmartPE: a.smartPE,
      AVR_Wait: a.smartWait,

      AVR_Reason: reasons.join(" | "),

      PlaceholderCandle:
        candle.open === candle.high &&
        candle.high === candle.low &&
        candle.low === candle.close,
    });
  }

  if (!rows.length) {
    throw new Error(
      `No candles found for ${TARGET_DATE} in the selected regions.`
    );
  }

  const outputDir = path.resolve("data/analysis");
  fs.mkdirSync(outputDir, { recursive: true });

  const outputPath = path.join(
    outputDir,
    "NIFTY_2026-12-17_Bhavish_AVR_Comparison.csv"
  );

  fs.writeFileSync(
    outputPath,
    "\uFEFF" + buildCsv(rows),
    "utf8"
  );

  console.log("\nExport completed.");
  console.log("Source:", data.source);
  console.log("Total history candles:", candles.length);
  console.log("Exported candles:", rows.length);
  console.log("Output:", outputPath);

  for (const region of REGIONS) {
    const count = rows.filter(
      (r) => r.Region === region.name
    ).length;

    console.log(`${region.name}: ${count} candles`);
  }
}

main().catch((error) => {
  console.error("Export failed:", error.message);
  process.exitCode = 1;
});
