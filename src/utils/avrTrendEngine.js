
 // src/utils/avrTrendEngine.js

const DEFAULTS = {
  atrLen: 14,
  atrAvgLen: 20,
  bbLen: 20,
  bbMult: 2,
  volLen: 20,
  rsiLen: 14,
  rsiBuy: 55,
  rsiSell: 45,
  trendAtrLen: 14,
  trendMultiplier: 2,
};

//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SMA
//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function calculateSMA(values, period) {
  const result = Array(values.length).fill(null);

  for (let i = period - 1; i < values.length; i++) {
    const window = values.slice(i - period + 1, i + 1);

    if (window.some(v => !Number.isFinite(v))) continue;

    result[i] =
      window.reduce((sum, value) => sum + value, 0) / period;
  }

  return result;
}

//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// STANDARD DEVIATION - POPULATION
// Matches Pine ta.stdev() default
//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function calculateStdDev(values, period) {
  const result = Array(values.length).fill(null);

  for (let i = period - 1; i < values.length; i++) {
    const window = values.slice(i - period + 1, i + 1);

    if (window.some(v => !Number.isFinite(v))) continue;

    const mean =
      window.reduce((sum, value) => sum + value, 0) / period;

    const variance =
      window.reduce(
        (sum, value) => sum + (value - mean) ** 2,
        0
      ) / period;

    result[i] = Math.sqrt(variance);
  }

  return result;
}

//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// WILDER RMA
// Seeds from the first valid period values.
// Handles initial null values correctly.
//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function calculateRMA(values, period) {
  const result = Array(values.length).fill(null);

  let previous = null;
  let seedValues = [];

  for (let i = 0; i < values.length; i++) {
    const value = values[i];

    if (!Number.isFinite(value)) continue;

    if (previous === null) {
      seedValues.push(value);

      if (seedValues.length === period) {
        previous =
          seedValues.reduce((sum, v) => sum + v, 0) / period;

        result[i] = previous;
      }
    } else {
      previous =
        (previous * (period - 1) + value) / period;

      result[i] = previous;
    }
  }

  return result;
}

//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ATR
//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function calculateATR(candles, period) {
  const trueRanges = candles.map((candle, i) => {
    const high = Number(candle.high);
    const low = Number(candle.low);

    if (!Number.isFinite(high) || !Number.isFinite(low)) {
      return null;
    }

    if (i === 0) {
      return high - low;
    }

    const previousClose = Number(candles[i - 1].close);

    if (!Number.isFinite(previousClose)) return null;

    return Math.max(
      high - low,
      Math.abs(high - previousClose),
      Math.abs(low - previousClose)
    );
  });

  return calculateRMA(trueRanges, period);
}

//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// RSI - WILDER
// Matches ta.rsi() initialization more closely
//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function calculateRSI(closes, period) {
  const result = Array(closes.length).fill(null);

  const gains = Array(closes.length).fill(null);
  const losses = Array(closes.length).fill(null);

  for (let i = 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];

    if (!Number.isFinite(change)) continue;

    gains[i] = Math.max(change, 0);
    losses[i] = Math.max(-change, 0);
  }

  const avgGain = calculateRMA(gains, period);
  const avgLoss = calculateRMA(losses, period);

  for (let i = 0; i < closes.length; i++) {
    if (avgGain[i] === null || avgLoss[i] === null) {
      continue;
    }

    if (avgLoss[i] === 0) {
      result[i] = avgGain[i] === 0 ? 50 : 100;
    } else if (avgGain[i] === 0) {
      result[i] = 0;
    } else {
      const rs = avgGain[i] / avgLoss[i];
      result[i] = 100 - 100 / (1 + rs);
    }
  }

  return result;
}

//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// RISING CHECK
// Current value > all previous N values
//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function isRising(values, index, length) {
  const current = values[index];

  if (!Number.isFinite(current)) return false;
  if (index < length) return false;

  for (let i = 1; i <= length; i++) {
    const previous = values[index - i];

    if (!Number.isFinite(previous)) return false;
    if (current <= previous) return false;
  }

  return true;
}

//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// MAIN AVR PRO V3.1 ENGINE
//━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function calculateAVRTrend(candles, options = {}) {
  const settings = { ...DEFAULTS, ...options };

  if (!Array.isArray(candles) || candles.length === 0) {
    return [];
  }

  // Normalize candle values
  const normalizedCandles = candles.map(candle => ({
    ...candle,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
  }));

  const closes = normalizedCandles.map(c => c.close);

  //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 1. ATR ENGINE
  //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  const atr = calculateATR(
    normalizedCandles,
    settings.atrLen
  );

  const atrAverage = calculateSMA(
    atr,
    settings.atrAvgLen
  );

  //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 2. VOLATILITY ENGINE
  //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  const basis = calculateSMA(
    closes,
    settings.bbLen
  );

  const deviation = calculateStdDev(
    closes,
    settings.bbLen
  );

  const bbWidth = normalizedCandles.map((candle, i) => {
    if (basis[i] === null || deviation[i] === null) {
      return null;
    }

    if (basis[i] === 0) return 0;

    const upper =
      basis[i] + settings.bbMult * deviation[i];

    const lower =
      basis[i] - settings.bbMult * deviation[i];

    return (
      ((upper - lower) / Math.abs(basis[i])) * 100
    );
  });

  const volAverage = calculateSMA(
    bbWidth,
    settings.volLen
  );

  //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 3. RSI ENGINE
  //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  const rsi = calculateRSI(
    closes,
    settings.rsiLen
  );

  //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 4. ATR TRAILING LINE
  //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  const trendATR = calculateATR(
    normalizedCandles,
    settings.trendAtrLen
  );

  const results = [];

  let atrTrendLine = null;
  let atrTrendDir = 1;

  //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // 5. SMART THREE COLOUR STATE
  //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  let smartTrend = 0;
  let smartInitialized = false;

  for (let i = 0; i < normalizedCandles.length; i++) {
    const candle = normalizedCandles[i];

    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // ATR ACTIVITY
    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    const atrReady =
      atr[i] !== null &&
      atrAverage[i] !== null;

    const atrExpansion =
      atrReady && atr[i] > atrAverage[i];

    const atrRising =
      isRising(atr, i, 3);

    const atrActive =
      atrExpansion || atrRising;

    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // VOLATILITY ACTIVITY
    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    const volReady =
      bbWidth[i] !== null &&
      volAverage[i] !== null;

    const volExpansion =
      volReady &&
      bbWidth[i] > volAverage[i] &&
      i > 0 &&
      bbWidth[i - 1] !== null &&
      bbWidth[i] > bbWidth[i - 1];

    const volRising =
      isRising(bbWidth, i, 3);

    const volActive =
      volExpansion || volRising;

    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // RSI CONDITIONS
    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    const rsiReady = rsi[i] !== null;
    const basisReady = basis[i] !== null;

    const bullish =
      rsiReady &&
      basisReady &&
      rsi[i] > settings.rsiBuy &&
      candle.close > basis[i];

    const bearish =
      rsiReady &&
      basisReady &&
      rsi[i] < settings.rsiSell &&
      candle.close < basis[i];

    const activityOK =
      atrActive ||
      volActive ||
      (rsiReady && rsi[i] > 60) ||
      (rsiReady && rsi[i] < 40);

    const bullStartSetup =
      bullish && activityOK;

    const bearStartSetup =
      bearish && activityOK;

    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // ATR TRAILING LINE
    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    if (trendATR[i] !== null) {
      const longStopRaw =
        candle.close -
        trendATR[i] * settings.trendMultiplier;

      const shortStopRaw =
        candle.close +
        trendATR[i] * settings.trendMultiplier;

      if (atrTrendLine === null) {
        atrTrendDir = 1;
        atrTrendLine = longStopRaw;
      } else if (atrTrendDir === 1) {
        if (candle.close < atrTrendLine) {
          atrTrendDir = -1;
          atrTrendLine = shortStopRaw;
        } else {
          atrTrendDir = 1;
          atrTrendLine = Math.max(
            longStopRaw,
            atrTrendLine
          );
        }
      } else {
        if (candle.close > atrTrendLine) {
          atrTrendDir = 1;
          atrTrendLine = longStopRaw;
        } else {
          atrTrendDir = -1;
          atrTrendLine = Math.min(
            shortStopRaw,
            atrTrendLine
          );
        }
      }
    }

    const atrBullish = atrTrendDir === 1;
    const atrBearish = atrTrendDir === -1;

    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // SMART THREE COLOUR ENGINE
    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    const smartBullSetup =
      atrBullish && bullStartSetup;

    const smartBearSetup =
      atrBearish && bearStartSetup;

    const candidateState =
      smartBullSetup
        ? 1
        : smartBearSetup
          ? -1
          : 0;

    let smartCE = false;
    let smartPE = false;

    if (!smartInitialized) {
      smartTrend = candidateState;
      smartInitialized = true;
    } else {
      if (
        candidateState === 1 &&
        smartTrend !== 1
      ) {
        smartTrend = 1;
        smartCE = true;
      } else if (
        candidateState === -1 &&
        smartTrend !== -1
      ) {
        smartTrend = -1;
        smartPE = true;
      } else if (candidateState === 0) {
        smartTrend = 0;
      }
    }

    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // SMART COLOUR
    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    const smartColor =
      smartTrend === 1
        ? "green"
        : smartTrend === -1
          ? "red"
          : "yellow";

    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // OUTPUT
    //━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    results.push({
      time: candle.time,

      atr: atr[i],
      atrAverage: atrAverage[i],
      atrActive,

      bbWidth: bbWidth[i],
      volAverage: volAverage[i],
      volActive,

      rsi: rsi[i],
      basis: basis[i],

      bullish,
      bearish,
      activityOK,

      bullStartSetup,
      bearStartSetup,

      atrTrendLine,
      atrTrendDir,
      atrBullish,
      atrBearish,

      smartTrend,
      smartColor,

      smartBullish: smartTrend === 1,
      smartBearish: smartTrend === -1,
      smartWait: smartTrend === 0,

      smartCE,
      smartPE,
    });
  }

  return results;
}
