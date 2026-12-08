
"use client";

import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries,
  LineSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
} from "lightweight-charts";
import { io } from "socket.io-client";
import { calculateIndicators } from "../utils/indicatorEngine";

const SERVER =
  process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:5005";

// IST TIME HELPERS
function formatIST(time) {
  if (typeof time !== "number") return "";

  return new Date(time * 1000).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function getISTDate(time) {
  if (typeof time !== "number") return "";

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(time * 1000));

  const values = {};
  parts.forEach((part) => {
    values[part.type] = part.value;
  });

  return `${values.year}-${values.month}-${values.day}`;
}

// PREPARE CANDLES
function prepareCandles(candles) {
  const unique = new Map();

  for (const candle of candles || []) {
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

export default function NiftyChart({ timeframe }) {
  const hostRef = useRef(null);
  const chartRef = useRef(null);

  const seriesRef = useRef(null);
  const ema9Ref = useRef(null);
  const ema20Ref = useRef(null);
  const ema200Ref = useRef(null);
  const alphaTrendRef = useRef(null);
  const markersRef = useRef(null);

  const candlesRef = useRef([]);
  const currentMarkersRef = useRef([]);
  const socketRef = useRef(null);

  const [message, setMessage] = useState("Loading candles...");

  // All indicators ON by default
  const [showEMA9, setShowEMA9] = useState(true);
  const [showEMA20, setShowEMA20] = useState(true);
  const [showEMA200, setShowEMA200] = useState(true);
  const [showAlphaTrend, setShowAlphaTrend] = useState(true);
  const [showSignals, setShowSignals] = useState(true);

  // UPDATE INDICATORS
  function updateIndicators(allCandles) {
    if (!allCandles.length) return;

    // Calculate with complete historical candles
    const indicators = calculateIndicators(allCandles);

    const latestCandle = allCandles[allCandles.length - 1];
    const latestDate = getISTDate(latestCandle.time);

    // Display latest trading date only
    const todayCandles = allCandles.filter(
      (candle) => getISTDate(candle.time) === latestDate
    );

    const todayIndicators = indicators.filter(
      (item) => getISTDate(Number(item.time)) === latestDate
    );

    seriesRef.current?.setData(todayCandles);

    // EMA 9
    ema9Ref.current?.setData(
      todayIndicators
        .filter((item) => item.ema9 != null)
        .map((item) => ({
          time: item.time,
          value: item.ema9,
        }))
    );

    // EMA 20
    ema20Ref.current?.setData(
      todayIndicators
        .filter((item) => item.ema20 != null)
        .map((item) => ({
          time: item.time,
          value: item.ema20,
        }))
    );

    // EMA 200
    ema200Ref.current?.setData(
      todayIndicators
        .filter((item) => item.ema200 != null)
        .map((item) => ({
          time: item.time,
          value: item.ema200,
        }))
    );

    // AlphaTrend
    alphaTrendRef.current?.setData(
      todayIndicators
        .filter((item) => item.alphaTrend != null)
        .map((item) => ({
          time: item.time,
          value: item.alphaTrend,
          color: item.alphaBullish ? "#06b6d4" : "#f97316",
        }))
    );

    // BUY / SELL display filtering
    const rawSignals = todayIndicators.filter(
      (item) => item.buySignal || item.sellSignal
    );

    const filteredSignals = [];
    let previousSignalIndex = -10;
    let previousSignalType = "";

    rawSignals.forEach((item) => {
      const signalType = item.buySignal ? "BUY" : "SELL";

      const candleIndex = todayCandles.findIndex(
        (candle) => candle.time === item.time
      );

      if (candleIndex < 0) return;

      const sameDirection = signalType === previousSignalType;
      const tooClose = candleIndex - previousSignalIndex < 3;

      if (sameDirection && tooClose) return;

      filteredSignals.push(item);
      previousSignalIndex = candleIndex;
      previousSignalType = signalType;
    });

    const signalMarkers = filteredSignals.map((item) => ({
      time: item.time,
      position: item.buySignal ? "belowBar" : "aboveBar",
      color: item.buySignal ? "#16a34a" : "#dc2626",
      shape: "circle",
      text: item.buySignal ? "BUY" : "SELL",
      size: 2,
    }));

    currentMarkersRef.current = signalMarkers;

    markersRef.current?.setMarkers(
      showSignals ? signalMarkers : []
    );
  }

  // CREATE CHART
  useEffect(() => {
    if (!hostRef.current) return;

    const chart = createChart(hostRef.current, {
      width: hostRef.current.clientWidth,
      height: 470,

      layout: {
        background: {
          type: ColorType.Solid,
          color: "#ffffff",
        },
        textColor: "#1e293b",
      },

      localization: {
        locale: "en-IN",
        timeFormatter: (time) => formatIST(time),
      },

      grid: {
        vertLines: { color: "#e2e8f0" },
        horzLines: { color: "#e2e8f0" },
      },

      rightPriceScale: {
        borderColor: "#cbd5e1",
      },

      timeScale: {
        borderColor: "#cbd5e1",
        timeVisible: true,
        secondsVisible: false,
        visible: true,
        rightOffset: 3,
        barSpacing: 10,
        tickMarkFormatter: (time) => formatIST(time),
      },

      crosshair: {
        vertLine: { color: "#64748b" },
        horzLine: { color: "#64748b" },
      },

      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },

      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: true,
        axisDoubleClickReset: true,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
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
      lastValueVisible: true,
      priceLineVisible: false,
    });

    const ema20 = chart.addSeries(LineSeries, {
      color: "#000000",
      lineWidth: 2,
      title: "EMA 20",
      lastValueVisible: true,
      priceLineVisible: false,
    });

    const ema200 = chart.addSeries(LineSeries, {
      color: "#ef4444",
      lineWidth: 2,
      title: "EMA 200",
      lastValueVisible: true,
      priceLineVisible: false,
    });

    const alphaTrend = chart.addSeries(LineSeries, {
      color: "#06b6d4",
      lineWidth: 3,
      title: "AlphaTrend",
      lastValueVisible: true,
      priceLineVisible: false,
    });

    chartRef.current = chart;
    seriesRef.current = candleSeries;

    ema9Ref.current = ema9;
    ema20Ref.current = ema20;
    ema200Ref.current = ema200;
    alphaTrendRef.current = alphaTrend;

    markersRef.current = createSeriesMarkers(candleSeries, []);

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
      seriesRef.current = null;
      ema9Ref.current = null;
      ema20Ref.current = null;
      ema200Ref.current = null;
      alphaTrendRef.current = null;
      markersRef.current = null;
      currentMarkersRef.current = [];
    };
  }, []);

  // LOAD HISTORY + LIVE DATA
  useEffect(() => {
    let cancelled = false;
    let socket = null;

    async function startLiveChart() {
      if (timeframe !== "5minute") {
        setMessage(
          "Angel One live integration currently supports 5-minute candles only."
        );
        return;
      }

      setMessage("Loading historical candles...");

      try {
        const response = await fetch(
          `${SERVER}/api/history?interval=5minute`
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(
            data.error || "Unable to load historical candles"
          );
        }

        if (cancelled || !seriesRef.current) return;

        candlesRef.current = prepareCandles(data.candles);

        if (candlesRef.current.length > 0) {
          updateIndicators(candlesRef.current);
          chartRef.current?.timeScale().fitContent();
          setMessage("Historical candles loaded. Waiting for live feed...");
        } else {
          setMessage("No historical candles available.");
        }

        socket = io(SERVER, {
          transports: ["websocket", "polling"],
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 2000,
        });

        socketRef.current = socket;

        socket.on("connect", () => {
          if (!cancelled) {
            setMessage("Connected to live feed. Waiting for market ticks...");
          }
        });

        socket.on("connect_error", (error) => {
          if (!cancelled) {
            setMessage(`Live connection error: ${error.message}`);
          }
        });

        socket.on("market:candle", (incomingCandle) => {
          if (cancelled || !seriesRef.current) return;

          const candle = {
            time: Number(incomingCandle.time),
            open: Number(incomingCandle.open),
            high: Number(incomingCandle.high),
            low: Number(incomingCandle.low),
            close: Number(incomingCandle.close),
          };

          if (
            !Number.isFinite(candle.time) ||
            !Number.isFinite(candle.open) ||
            !Number.isFinite(candle.high) ||
            !Number.isFinite(candle.low) ||
            !Number.isFinite(candle.close)
          ) {
            return;
          }

          const previousCandles = candlesRef.current;
          const lastCandle = previousCandles.at(-1);

          if (!lastCandle || candle.time >= lastCandle.time) {
            if (lastCandle?.time === candle.time) {
              previousCandles[previousCandles.length - 1] = candle;
            } else {
              previousCandles.push(candle);
            }
          } else {
            candlesRef.current = prepareCandles([
              ...previousCandles,
              candle,
            ]);
          }

          updateIndicators(candlesRef.current);
          setMessage("Live candle received from Angel One.");
        });

        socket.on("disconnect", () => {
          if (!cancelled) {
            setMessage("Angel One disconnected. Reconnecting...");
          }
        });
      } catch (error) {
        if (!cancelled) {
          setMessage(error.message);
          console.error("Chart loading error:", error);
        }
      }
    }

    candlesRef.current = [];
    startLiveChart();

    return () => {
      cancelled = true;

      if (socket) {
        socket.removeAllListeners();
        socket.disconnect();
      }

      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [timeframe]);

  // INDICATOR VISIBILITY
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
    alphaTrendRef.current?.applyOptions({
      visible: showAlphaTrend,
    });
  }, [showAlphaTrend]);

  useEffect(() => {
    markersRef.current?.setMarkers(
      showSignals ? currentMarkersRef.current : []
    );
  }, [showSignals]);

  // UI
  return (
    <div className="rounded-lg bg-white">
      {/* CHART: No loading overlay */}
      <div ref={hostRef} className="w-full" />

      {/* INDICATOR CHECKBOXES */}
      <div className="relative z-20 flex flex-wrap items-center gap-5 border-t border-slate-200 bg-white px-4 py-3 text-sm font-semibold">
        <label className="flex cursor-pointer items-center gap-2 text-yellow-600">
          <input
            type="checkbox"
            checked={showEMA9}
            onChange={(e) => setShowEMA9(e.target.checked)}
          />
          EMA 9
        </label>

        <label className="flex cursor-pointer items-center gap-2 text-black">
          <input
            type="checkbox"
            checked={showEMA20}
            onChange={(e) => setShowEMA20(e.target.checked)}
          />
          EMA 20
        </label>

        <label className="flex cursor-pointer items-center gap-2 text-red-600">
          <input
            type="checkbox"
            checked={showEMA200}
            onChange={(e) => setShowEMA200(e.target.checked)}
          />
          EMA 200
        </label>

        <label className="flex cursor-pointer items-center gap-2 text-cyan-600">
          <input
            type="checkbox"
            checked={showAlphaTrend}
            onChange={(e) => setShowAlphaTrend(e.target.checked)}
          />
          AlphaTrend
        </label>

        <label className="flex cursor-pointer items-center gap-2 text-green-600">
          <input
            type="checkbox"
            checked={showSignals}
            onChange={(e) => setShowSignals(e.target.checked)}
          />
          BUY / SELL
        </label>
      </div>

      {/* STATUS BELOW CHART - DOES NOT COVER CANDLES */}
      <div className="border-t border-slate-100 bg-white px-4 py-2 text-xs text-slate-500">
        {message}
      </div>
    </div>
  );
}
