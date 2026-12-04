
const DEFAULTS = {
  ema9: 9,
  ema20: 20,
  ema200: 200,
  stAtrPeriod: 10,
  stFactor: 3,
  utKeyValue: 1,
  utAtrPeriod: 10,
  htAmplitude: 2,
  alphaATRPeriod: 14,
  alphaMultiplier: 1,
  slAtrPeriod: 14,
  slAtrMultiplier: 1.5,
  rr1: 2,
  rr2: 3,
  rr3: 4,
};

function calculateEMA(values, period) {
  const result = Array(values.length).fill(null);
  const multiplier = 2 / (period + 1);

  let previous = null;

  values.forEach((value, i) => {
    if (!Number.isFinite(value)) return;

    if (previous === null) {
      previous = value;
    } else {
      previous = value * multiplier + previous * (1 - multiplier);
    }

    result[i] = previous;
  });

  return result;
}

function calculateATR(candles, period) {
  const tr = candles.map((candle, i) => {
    if (i === 0) return candle.high - candle.low;

    const previousClose = candles[i - 1].close;

    return Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - previousClose),
      Math.abs(candle.low - previousClose)
    );
  });

  const result = Array(candles.length).fill(null);

  let previousATR = null;

  tr.forEach((value, i) => {
    if (i === period - 1) {
      previousATR =
        tr.slice(0, period).reduce((sum, item) => sum + item, 0) /
        period;

      result[i] = previousATR;
    } else if (i >= period) {
      previousATR =
        (previousATR * (period - 1) + value) / period;

      result[i] = previousATR;
    }
  });

  return result;
}

function calculateSuperTrend(candles, atr, factor) {
  const result = Array(candles.length).fill(null);
  const direction = Array(candles.length).fill(null);

  let finalUpper = null;
  let finalLower = null;
  let previousST = null;
  let previousDirection = 1;

  candles.forEach((candle, i) => {
    if (atr[i] == null) return;

    const middle = (candle.high + candle.low) / 2;
    const basicUpper = middle + factor * atr[i];
    const basicLower = middle - factor * atr[i];

    const upper =
      finalUpper == null || basicUpper < finalUpper ||
      candles[i - 1]?.close > finalUpper
        ? basicUpper
        : finalUpper;

    const lower =
      finalLower == null || basicLower > finalLower ||
      candles[i - 1]?.close < finalLower
        ? basicLower
        : finalLower;

    let currentDirection = previousDirection;

    if (previousST == null) {
      currentDirection = 1;
    } else if (previousST === finalUpper) {
      currentDirection =
        candle.close > upper ? -1 : 1;
    } else {
      currentDirection =
        candle.close < lower ? 1 : -1;
    }

    const currentST =
      currentDirection === -1 ? lower : upper;

    result[i] = currentST;
    direction[i] = currentDirection;

    finalUpper = upper;
    finalLower = lower;
    previousST = currentST;
    previousDirection = currentDirection;
  });

  return { value: result, direction };
}

function calculateUTBot(candles, atr, keyValue) {
  const result = Array(candles.length).fill(null);
  const buy = Array(candles.length).fill(false);
  const sell = Array(candles.length).fill(false);

  let previousStop = 0;

  candles.forEach((candle, i) => {
    if (atr[i] == null) return;

    const source = candle.close;
    const previousClose = candles[i - 1]?.close ?? source;
    const loss = keyValue * atr[i];

    let stop;

    if (source > previousStop && previousClose > previousStop) {
      stop = Math.max(previousStop, source - loss);
    } else if (
      source < previousStop &&
      previousClose < previousStop
    ) {
      stop = Math.min(previousStop, source + loss);
    } else if (source > previousStop) {
      stop = source - loss;
    } else {
      stop = source + loss;
    }

    buy[i] =
      i > 0 &&
      source > stop &&
      previousClose <= previousStop;

    sell[i] =
      i > 0 &&
      source < stop &&
      previousClose >= previousStop;

    result[i] = stop;
    previousStop = stop;
  });

  return { value: result, buy, sell };
}

function calculateHalfTrend(candles, amplitude) {
  const trend = Array(candles.length).fill(0);

  candles.forEach((candle, i) => {
    if (i < amplitude) return;

    const previousWindow = candles.slice(
      Math.max(0, i - amplitude),
      i
    );

    const highest = Math.max(...previousWindow.map(c => c.high));
    const lowest = Math.min(...previousWindow.map(c => c.low));

    if (candle.close > highest) {
      trend[i] = 1;
    } else if (candle.close < lowest) {
      trend[i] = -1;
    } else {
      trend[i] = trend[i - 1] ?? 0;
    }
  });

  return trend;
}

function calculateAlphaTrend(candles, atr, multiplier) {
  const value = Array(candles.length).fill(null);
  const bullish = Array(candles.length).fill(false);

  candles.forEach((candle, i) => {
    if (atr[i] == null) return;

    const previous = value[i - 1] ?? 0;
    const up = candle.low - atr[i] * multiplier;
    const down = candle.high + atr[i] * multiplier;

    value[i] =
      candle.close > previous
        ? Math.max(up, previous)
        : Math.min(down, previous);

    bullish[i] = candle.close > value[i];
  });

  return { value, bullish };
}

export function calculateIndicators(candles, options = {}) {
  const settings = { ...DEFAULTS, ...options };

  if (!Array.isArray(candles) || !candles.length) {
    return [];
  }

  const closes = candles.map(c => c.close);

  const ema9 = calculateEMA(closes, settings.ema9);
  const ema20 = calculateEMA(closes, settings.ema20);
  const ema200 = calculateEMA(closes, settings.ema200);

  const stATR = calculateATR(candles, settings.stAtrPeriod);
  const utATR = calculateATR(candles, settings.utAtrPeriod);
  const alphaATR = calculateATR(candles, settings.alphaATRPeriod);
  const slATR = calculateATR(candles, settings.slAtrPeriod);

  const supertrend = calculateSuperTrend(
    candles,
    stATR,
    settings.stFactor
  );

  const utBot = calculateUTBot(
    candles,
    utATR,
    settings.utKeyValue
  );

  const halfTrend = calculateHalfTrend(
    candles,
    settings.htAmplitude
  );

  const alphaTrend = calculateAlphaTrend(
    candles,
    alphaATR,
    settings.alphaMultiplier
  );

  let lastSignal = null;

  return candles.map((candle, i) => {
    const previousBullish = alphaTrend.bullish[i - 1] ?? false;
    const currentBullish = alphaTrend.bullish[i];

    const buySignal = currentBullish && !previousBullish;
    const sellSignal = !currentBullish && previousBullish;

    let signal = null;
    let entry = null;
    let stopLoss = null;
    let target1 = null;
    let target2 = null;
    let target3 = null;

    if (buySignal || sellSignal) {
      const riskDistance =
        (slATR[i] ?? 0) * settings.slAtrMultiplier;

      signal = buySignal ? "BUY" : "SELL";
      entry = candle.close;

      stopLoss = buySignal
        ? entry - riskDistance
        : entry + riskDistance;

      const risk = Math.abs(entry - stopLoss);

      target1 = buySignal
        ? entry + risk * settings.rr1
        : entry - risk * settings.rr1;

      target2 = buySignal
        ? entry + risk * settings.rr2
        : entry - risk * settings.rr2;

      target3 = buySignal
        ? entry + risk * settings.rr3
        : entry - risk * settings.rr3;

      lastSignal = {
        signal,
        entry,
        stopLoss,
        target1,
        target2,
        target3,
        time: candle.time,
      };
    }

    return {
      time: candle.time,
      ema9: ema9[i],
      ema20: ema20[i],
      ema200: ema200[i],

      supertrend: supertrend.value[i],
      supertrendDirection: supertrend.direction[i],

      utBot: utBot.value[i],
      utBuy: utBot.buy[i],
      utSell: utBot.sell[i],

      halfTrend: halfTrend[i],

      alphaTrend: alphaTrend.value[i],
      alphaBullish: alphaTrend.bullish[i],

      buySignal,
      sellSignal,

      signal: signal ? { ...lastSignal } : null,
      activeSignal: lastSignal ? { ...lastSignal } : null,
    };
  });
}
