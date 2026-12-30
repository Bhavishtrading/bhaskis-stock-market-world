
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  LineSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
} from "lightweight-charts";

import { calculateIndicators } from "../../utils/indicatorEngine";
import { calculateAVRTrend } from "../../src/utils/avrTrendEngine";
import { getBackendToken } from "../../lib/clientAuth";

const SERVER =
  process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:5005";

function getISTDate(time) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Number(time) * 1000));
}

function getTodayIST() {
  return getISTDate(Date.now() / 1000);
}

function formatTime(time) {
  return new Date(Number(time) * 1000).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatPrice(value) {
  return Number.isFinite(Number(value))
    ? Number(value).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "--";
}

function prepareCandles(raw) {
  const unique = new Map();

  for (const candle of raw || []) {
    const item = {
      time: Number(candle.time),
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
    };

    if (
      !Number.isFinite(item.time) ||
      !Number.isFinite(item.open) ||
      !Number.isFinite(item.high) ||
      !Number.isFinite(item.low) ||
      !Number.isFinite(item.close)
    ) {
      continue;
    }

    unique.set(item.time, item);
  }

  return [...unique.values()].sort((a, b) => a.time - b.time);
}

// Aggregate 1-minute candles into 1m–5m candles.
// Every trading day starts a fresh aggregation group.
function aggregateCandles(candles, interval) {
  const sessions = new Map();

  for (const candle of candles) {
    const date = getISTDate(candle.time);

    if (!sessions.has(date)) {
      sessions.set(date, []);
    }

    sessions.get(date).push(candle);
  }

  const result = [];

  for (const session of sessions.values()) {
    for (let i = 0; i < session.length; i += interval) {
      const group = session.slice(i, i + interval);

      if (!group.length) continue;

      result.push({
        time: group[0].time,
        open: group[0].open,
        high: Math.max(...group.map((c) => c.high)),
        low: Math.min(...group.map((c) => c.low)),
        close: group[group.length - 1].close,
      });
    }
  }

  return result.sort((a, b) => a.time - b.time);
}

export default function MarketReplay() {
  const hostRef = useRef(null);
  const chartRef = useRef(null);

  const candleSeriesRef = useRef(null);
  const ema9Ref = useRef(null);
  const ema20Ref = useRef(null);
  const ema200Ref = useRef(null);
  const alphaRef = useRef(null);
  const avrRef = useRef(null);
  const markersRef = useRef(null);

  const [allCandles, setAllCandles] = useState([]);
  const [selectedDate, setSelectedDate] = useState(getTodayIST());
  const [interval, setIntervalValue] = useState(1);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [speed, setSpeed] = useState(0.25);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [showEMA9, setShowEMA9] = useState(true);
  const [showEMA20, setShowEMA20] = useState(true);
  const [showEMA200, setShowEMA200] = useState(true);
  const [showAlpha, setShowAlpha] = useState(true);
  const [showAVR, setShowAVR] = useState(true);
  const [showSignals, setShowSignals] = useState(true);

  const allReplayCandles = useMemo(
    () => aggregateCandles(allCandles, interval),
    [allCandles, interval]
  );

  const availableDates = useMemo(
    () => [...new Set(allReplayCandles.map((c) => getISTDate(c.time)))],
    [allReplayCandles]
  );

  const dayCandles = useMemo(
    () =>
      allReplayCandles.filter(
        (c) => getISTDate(c.time) === selectedDate
      ),
    [allReplayCandles, selectedDate]
  );

  const currentCandle = dayCandles[currentIndex] || null;

  // ========================================
  // LOAD HISTORICAL DATA WITH AUTHENTICATION
  // ========================================

  useEffect(() => {
    let cancelled = false;

    async function loadHistory() {
      setLoading(true);
      setError("");

      try {
        // Get authenticated backend token
        const token = await getBackendToken();

        if (cancelled) return;

        const response = await fetch(
          `${SERVER}/api/history?interval=minute`,
          {
            cache: "no-store",
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(
            data.error || "Historical data loading failed."
          );
        }

        const candles = prepareCandles(data.candles);

        if (!candles.length) {
          throw new Error("No historical candles received.");
        }

        if (cancelled) return;

        setAllCandles(candles);

        const dates = [
          ...new Set(candles.map((c) => getISTDate(c.time))),
        ];

        const today = getTodayIST();

        setSelectedDate(
          dates.includes(today) ? today : dates[dates.length - 1]
        );
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadHistory();

    return () => {
      cancelled = true;
    };
  }, []);

  // Reset when date or timeframe changes
  useEffect(() => {
    setPlaying(false);
    setCurrentIndex(0);
  }, [selectedDate, interval]);

  // Create chart
  useEffect(() => {
    if (!hostRef.current) return;

    const chart = createChart(hostRef.current, {
      width: hostRef.current.clientWidth,
      height: 480,

      layout: {
        background: {
          type: ColorType.Solid,
          color: "#0f172a",
        },
        textColor: "#cbd5e1",
      },

      grid: {
        vertLines: { color: "#1e293b" },
        horzLines: { color: "#1e293b" },
      },

      rightPriceScale: {
        borderColor: "#334155",
      },

      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: "#334155",
        rightOffset: 30,
        barSpacing: 10,
        tickMarkFormatter: (time) =>
          typeof time === "number" ? formatTime(time) : "",
      },

      localization: {
        locale: "en-IN",
        timeFormatter: (time) =>
          typeof time === "number" ? formatTime(time) : "",
      },

      handleScroll: true,
      handleScale: true,
    });

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: "#16a34a",
      downColor: "#ef4444",
      borderUpColor: "#16a34a",
      borderDownColor: "#ef4444",
      wickUpColor: "#16a34a",
      wickDownColor: "#ef4444",
    });

    const ema9 = chart.addSeries(LineSeries, {
      color: "#facc15",
      lineWidth: 2,
      title: "EMA 9",
      priceLineVisible: false,
    });

    const ema20 = chart.addSeries(LineSeries, {
      color: "#ffffff",
      lineWidth: 2,
      title: "EMA 20",
      priceLineVisible: false,
    });

    const ema200 = chart.addSeries(LineSeries, {
      color: "#ef4444",
      lineWidth: 2,
      title: "EMA 200",
      priceLineVisible: false,
    });

    const alpha = chart.addSeries(LineSeries, {
      color: "#06b6d4",
      lineWidth: 2,
      title: "AlphaTrend",
      priceLineVisible: false,
    });

    const avr = chart.addSeries(LineSeries, {
      color: "#eab308",
      lineWidth: 3,
      title: "AVR Trend",
      priceLineVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candles;
    ema9Ref.current = ema9;
    ema20Ref.current = ema20;
    ema200Ref.current = ema200;
    alphaRef.current = alpha;
    avrRef.current = avr;

    markersRef.current = createSeriesMarkers(candles, []);

    const observer = new ResizeObserver(() => {
      if (hostRef.current) {
        chart.applyOptions({
          width: hostRef.current.clientWidth,
        });
      }
    });

    observer.observe(hostRef.current);

    return () => {
      observer.disconnect();
      chart.remove();

      chartRef.current = null;
      candleSeriesRef.current = null;
      ema9Ref.current = null;
      ema20Ref.current = null;
      ema200Ref.current = null;
      alphaRef.current = null;
      avrRef.current = null;
      markersRef.current = null;
    };
  }, []);

  // Calculate indicators only up to the current replay candle
  useEffect(() => {
    if (!currentCandle || !candleSeriesRef.current) return;

    const historyUntilNow = allReplayCandles.filter(
      (c) => c.time <= currentCandle.time
    );

    const visibleCandles = historyUntilNow.filter(
      (c) => getISTDate(c.time) === selectedDate
    );

    const indicators = calculateIndicators(historyUntilNow);
    const avrIndicators = calculateAVRTrend(historyUntilNow);

    const todayIndicators = indicators.filter(
      (item) => getISTDate(Number(item.time)) === selectedDate
    );

    const todayAVR = avrIndicators.filter(
      (item) => getISTDate(Number(item.time)) === selectedDate
    );

    candleSeriesRef.current.setData(visibleCandles);

    ema9Ref.current?.setData(
      todayIndicators
        .filter((item) => item.ema9 != null)
        .map((item) => ({
          time: item.time,
          value: item.ema9,
        }))
    );

    ema20Ref.current?.setData(
      todayIndicators
        .filter((item) => item.ema20 != null)
        .map((item) => ({
          time: item.time,
          value: item.ema20,
        }))
    );

    ema200Ref.current?.setData(
      todayIndicators
        .filter((item) => item.ema200 != null)
        .map((item) => ({
          time: item.time,
          value: item.ema200,
        }))
    );

    alphaRef.current?.setData(
      todayIndicators
        .filter((item) => item.alphaTrend != null)
        .map((item) => ({
          time: item.time,
          value: item.alphaTrend,
          color: item.alphaBullish ? "#06b6d4" : "#f97316",
        }))
    );

    avrRef.current?.setData(
      todayAVR
        .filter(
          (item) =>
            item.atrTrendLine != null &&
            Number.isFinite(item.atrTrendLine)
        )
        .map((item) => ({
          time: item.time,
          value: item.atrTrendLine,
          color:
            item.smartColor === "green"
              ? "#16a34a"
              : item.smartColor === "red"
                ? "#dc2626"
                : "#eab308",
        }))
    );

    const signalMarkers = todayIndicators
      .filter((item) => item.buySignal || item.sellSignal)
      .map((item) => ({
        time: item.time,
        position: item.buySignal ? "belowBar" : "aboveBar",
        color: item.buySignal ? "#16a34a" : "#dc2626",
        shape: "circle",
        text: item.buySignal ? "BUY" : "SELL",
        size: 2,
      }));

    const avrMarkers = todayAVR
      .filter((item) => item.smartCE || item.smartPE)
      .map((item) => ({
        time: item.time,
        position: item.smartCE ? "belowBar" : "aboveBar",
        color: item.smartCE ? "#16a34a" : "#dc2626",
        shape: "arrow",
        text: item.smartCE ? "SMART CE" : "SMART PE",
        size: 2,
      }));

    markersRef.current?.setMarkers([
      ...(showSignals ? signalMarkers : []),
      ...(showAVR ? avrMarkers : []),
    ].sort((a, b) => a.time - b.time));

    // Keep the latest replay candle near the center
    const lastIndex = visibleCandles.length - 1;

    chartRef.current?.timeScale().setVisibleLogicalRange({
      from: lastIndex - 30,
      to: lastIndex + 30,
    });
  }, [
    allReplayCandles,
    selectedDate,
    currentIndex,
    currentCandle,
    showSignals,
    showAVR,
  ]);

  // Indicator visibility
  useEffect(() => {
    ema9Ref.current?.applyOptions({ visible: showEMA9 });
  }, [showEMA9]);

  useEffect(() => {
    ema20Ref.current?.applyOptions({ visible: showEMA20 });
  }, [showEMA20]);

  useEffect(() => {
    ema200Ref.current?.applyOptions({ visible: showEMA200 });
  }, [showEMA200]);

  useEffect(() => {
    alphaRef.current?.applyOptions({ visible: showAlpha });
  }, [showAlpha]);

  useEffect(() => {
    avrRef.current?.applyOptions({ visible: showAVR });
  }, [showAVR]);

  // Playback timer
  useEffect(() => {
    if (!playing || dayCandles.length === 0) return;

    const timer = setInterval(() => {
      setCurrentIndex((previous) => {
        if (previous >= dayCandles.length - 1) return previous;
        return previous + 1;
      });
    }, 1000 / speed);

    return () => clearInterval(timer);
  }, [playing, speed, dayCandles.length]);

  useEffect(() => {
    if (currentIndex >= dayCandles.length - 1) {
      setPlaying(false);
    }
  }, [currentIndex, dayCandles.length]);

  function resetReplay() {
    setPlaying(false);
    setCurrentIndex(0);
  }

  function changeDate(date) {
    setPlaying(false);
    setSelectedDate(date);
  }

  function changeInterval(value) {
    setPlaying(false);
    setIntervalValue(Number(value));
  }

  const historyUntilNow = currentCandle
    ? allReplayCandles.filter((c) => c.time <= currentCandle.time)
    : [];

  const currentIndicator = historyUntilNow.length
    ? calculateIndicators(historyUntilNow).at(-1)
    : null;

  const avrLatest = historyUntilNow.length
    ? calculateAVRTrend(historyUntilNow).at(-1)
    : null;

  const progress =
    dayCandles.length > 1
      ? (currentIndex / (dayCandles.length - 1)) * 100
      : 0;

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-6 text-white md:px-8">
      <div className="mx-auto max-w-7xl">

        <header className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-400">
            Bhavish Market Tools
          </p>

          <h1 className="mt-2 text-2xl font-bold md:text-3xl">
            NIFTY 50 Market Replay
          </h1>

          <p className="mt-1 text-sm text-slate-400">
            Historical candle-by-candle replay · Indian Standard Time
          </p>
        </header>

        {error && (
          <div className="mb-4 rounded-lg border border-red-800 bg-red-950 p-4 text-sm text-red-300">
            {error}
          </div>
        )}

        {/* DATE AND TIMEFRAME */}
        <section className="mb-5 grid grid-cols-1 gap-4 rounded-xl border border-slate-800 bg-slate-900 p-4 md:grid-cols-2">

          <div>
            <label className="mb-2 block text-xs font-semibold text-slate-400">
              SELECT TRADING DATE
            </label>

            <select
              value={selectedDate}
              onChange={(e) => changeDate(e.target.value)}
              disabled={loading || availableDates.length === 0}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 text-white"
            >
              {availableDates.map((date) => (
                <option key={date} value={date}>
                  {date}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-2 block text-xs font-semibold text-slate-400">
              SELECT CANDLE TIMEFRAME
            </label>

            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  onClick={() => changeInterval(value)}
                  className={`rounded-lg px-2 py-3 text-sm font-bold ${
                    interval === value
                      ? "bg-cyan-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {value}m
                </button>
              ))}
            </div>
          </div>

          <div className="text-xs text-slate-400 md:col-span-2">
            {loading
              ? "Loading historical candles..."
              : `${dayCandles.length} candles available · ${interval}-minute timeframe`}
          </div>
        </section>

        {/* PLAYBACK CONTROLS */}
        <section className="mb-5 rounded-xl border border-slate-800 bg-slate-900 p-4">

          <div className="mb-4 flex flex-wrap items-center gap-3">

            <button
              onClick={() => setPlaying(!playing)}
              disabled={loading || dayCandles.length === 0}
              className="rounded-lg bg-cyan-600 px-5 py-3 font-semibold text-white hover:bg-cyan-500 disabled:opacity-40"
            >
              {playing ? "Pause" : "Play"}
            </button>

            <button
              onClick={resetReplay}
              className="rounded-lg bg-slate-700 px-4 py-3 font-semibold hover:bg-slate-600"
            >
              Reset
            </button>

            <button
              onClick={() =>
                setCurrentIndex((i) => Math.max(0, i - 1))
              }
              disabled={currentIndex <= 0}
              className="rounded-lg bg-slate-700 px-4 py-3 hover:bg-slate-600 disabled:opacity-40"
            >
              Previous
            </button>

            <button
              onClick={() =>
                setCurrentIndex((i) =>
                  Math.min(dayCandles.length - 1, i + 1)
                )
              }
              disabled={currentIndex >= dayCandles.length - 1}
              className="rounded-lg bg-slate-700 px-4 py-3 hover:bg-slate-600 disabled:opacity-40"
            >
              Next
            </button>

            <div className="ml-auto">
              <label className="mr-2 text-xs text-slate-400">
                SPEED
              </label>

              <select
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-3"
              >
                {[0.25, 0.5, 1, 2, 5, 10].map((value) => (
                  <option key={value} value={value}>
                    {value}x
                  </option>
                ))}
              </select>
            </div>
          </div>

          <input
            type="range"
            min="0"
            max={Math.max(0, dayCandles.length - 1)}
            value={Math.min(
              currentIndex,
              Math.max(0, dayCandles.length - 1)
            )}
            onChange={(e) => {
              setPlaying(false);
              setCurrentIndex(Number(e.target.value));
            }}
            className="w-full accent-cyan-500"
            disabled={dayCandles.length === 0}
          />

          <div className="mt-2 flex justify-between text-xs text-slate-400">
            <span>09:15 IST</span>

            <span>
              {currentIndex + 1} / {dayCandles.length}
            </span>

            <span>15:30 IST</span>
          </div>

          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-cyan-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </section>

        {/* MARKET VALUES */}
        <section className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">

          <Metric
            label="REPLAY TIME (IST)"
            value={currentCandle ? formatTime(currentCandle.time) : "--"}
          />

          <Metric label="OPEN" value={formatPrice(currentCandle?.open)} />
          <Metric label="HIGH" value={formatPrice(currentCandle?.high)} />
          <Metric label="LOW" value={formatPrice(currentCandle?.low)} />
          <Metric label="CLOSE" value={formatPrice(currentCandle?.close)} />

          <Metric label="EMA 9" value={formatPrice(currentIndicator?.ema9)} />
          <Metric label="EMA 20" value={formatPrice(currentIndicator?.ema20)} />

          <Metric
            label="AVR STATUS"
            value={
              avrLatest?.smartColor === "green"
                ? "BULLISH"
                : avrLatest?.smartColor === "red"
                  ? "BEARISH"
                  : "WAIT"
            }
          />
        </section>

        {/* CHART */}
        <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">

          <div className="border-b border-slate-800 px-4 py-3">
            <h2 className="font-semibold">
              NIFTY 50 — Replay Chart
            </h2>

            <p className="mt-1 text-xs text-slate-400">
              {selectedDate} · IST · {interval}-minute candles
            </p>
          </div>

          <div ref={hostRef} className="w-full" />

          <div className="flex flex-wrap gap-4 border-t border-slate-800 px-4 py-4 text-sm">

            <Toggle label="EMA 9" checked={showEMA9} onChange={setShowEMA9} />
            <Toggle label="EMA 20" checked={showEMA20} onChange={setShowEMA20} />
            <Toggle label="EMA 200" checked={showEMA200} onChange={setShowEMA200} />
            <Toggle label="AlphaTrend" checked={showAlpha} onChange={setShowAlpha} />
            <Toggle label="AVR" checked={showAVR} onChange={setShowAVR} />
            <Toggle label="BUY / SELL" checked={showSignals} onChange={setShowSignals} />

          </div>
        </section>

        <p className="mt-4 text-xs leading-6 text-slate-500">
          Historical source: Yahoo Finance.
          2m–5m candles are aggregated from historical 1m OHLC data.
          This is candle replay, not historical tick-by-tick replay.
          Volume is not currently available in the historical API.
        </p>

      </div>
    </main>
  );
}

function Metric({ label, value }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900 p-4">
      <p className="text-xs font-semibold text-slate-400">
        {label}
      </p>

      <p className="mt-2 text-lg font-bold text-white">
        {value}
      </p>
    </div>
  );
}

function Toggle({ label, checked, onChange }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-300">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-cyan-500"
      />
      {label}
    </label>
  );
}
