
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
import { getBackendToken } from "../lib/clientAuth";
import { calculateIndicators } from "../utils/indicatorEngine";
import { calculateAVRTrend } from "../src/utils/avrTrendEngine";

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
  const avrTrendRef = useRef(null);
  const markersRef = useRef(null);

  const candlesRef = useRef([]);
  const currentMarkersRef = useRef([]);
  const socketRef = useRef(null);

  const alertedSignalKeysRef = useRef(new Set());
  const alertedAVRKeysRef = useRef(new Set());

  const showSignalsRef = useRef(true);
  const showAVRRef = useRef(true);

  const [message, setMessage] = useState("Loading candles...");

  // Existing indicators
  const [showEMA9, setShowEMA9] = useState(true);
  const [showEMA20, setShowEMA20] = useState(true);
  const [showEMA200, setShowEMA200] = useState(true);
  const [showAlphaTrend, setShowAlphaTrend] = useState(true);
  const [showSignals, setShowSignals] = useState(true);

  // AVR visibility
  const [showAVR, setShowAVR] = useState(true);
  const [avrStatus, setAvrStatus] = useState("WAIT");
  const [avrRSI, setAvrRSI] = useState("--");

  // UPDATE INDICATORS
  function updateIndicators(allCandles) {
    if (!allCandles.length) return;

    // Existing indicator engine
    const indicators = calculateIndicators(allCandles);

    // AVR engine
    const avrIndicators = calculateAVRTrend(allCandles);

    const latestCandle = allCandles[allCandles.length - 1];
    const latestDate = getISTDate(latestCandle.time);

    // Latest trading date only
    const todayCandles = allCandles.filter(
      (candle) => getISTDate(candle.time) === latestDate
    );

    const todayIndicators = indicators.filter(
      (item) => getISTDate(Number(item.time)) === latestDate
    );

    const todayAVR = avrIndicators.filter(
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

    // AVR THREE COLOUR TREND
    avrTrendRef.current?.setData(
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

    // AVR STATUS
    const latestAVR = todayAVR[todayAVR.length - 1];

    if (latestAVR) {
      setAvrStatus(
        latestAVR.smartColor === "green"
          ? "BULLISH"
          : latestAVR.smartColor === "red"
            ? "BEARISH"
            : "WAIT"
      );

      setAvrRSI(
        latestAVR.rsi == null
          ? "--"
          : latestAVR.rsi.toFixed(2)
      );
    }

    // EXISTING BUY / SELL DISPLAY FILTERING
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

    // AVR SMART CE / PE MARKERS
    const avrMarkers = todayAVR
      .filter((item) => item.smartCE || item.smartPE)
      .map((item) => ({
        time: item.time,
        position: item.smartCE ? "belowBar" : "aboveBar",
        color: item.smartCE ? "#15803d" : "#b91c1c",
        shape: "arrow",
        text: item.smartCE ? "SMART CE" : "SMART PE",
        size: 2,
      }));

    currentMarkersRef.current = [
      ...(showSignalsRef.current ? signalMarkers : []),
      ...(showAVRRef.current ? avrMarkers : []),
    ].sort((a, b) => a.time - b.time);

    markersRef.current?.setMarkers(currentMarkersRef.current);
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

    // AVR TREND LINE
    const avrTrend = chart.addSeries(LineSeries, {
      color: "#eab308",
      lineWidth: 3,
      title: "AVR Smart Trend",
      lastValueVisible: true,
      priceLineVisible: false,
    });

    chartRef.current = chart;
    seriesRef.current = candleSeries;

    ema9Ref.current = ema9;
    ema20Ref.current = ema20;
    ema200Ref.current = ema200;
    alphaTrendRef.current = alphaTrend;
    avrTrendRef.current = avrTrend;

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
      avrTrendRef.current = null;
      markersRef.current = null;
      currentMarkersRef.current = [];
    };
  }, []);

  // ========================================
  // LOAD HISTORY + AUTHENTICATED LIVE DATA
  // ========================================

  useEffect(() => {
    let cancelled = false;
    let socket = null;
    let tokenRefreshTimer = null;

    async function startLiveChart() {
      setMessage("Loading historical candles...");

      try {
        // Get backend authentication token
        const token = await getBackendToken();

        if (cancelled) return;

        // Load historical candles with authentication
        const response = await fetch(
          `${SERVER}/api/history?interval=${encodeURIComponent(timeframe || "5minute")}`,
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
            data.error || "Unable to load historical candles"
          );
        }

        if (cancelled || !seriesRef.current) return;

        candlesRef.current = prepareCandles(data.candles);

        if (candlesRef.current.length > 0) {
          updateIndicators(candlesRef.current);
          chartRef.current?.timeScale().fitContent();

          setMessage(
            "Historical candles loaded. Waiting for live feed..."
          );
        } else {
          setMessage("No historical candles available.");
        }

        // Socket.IO authenticated connection
        socket = io(SERVER, {
          transports: ["websocket", "polling"],
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 2000,
          auth: { token },
        });

        socketRef.current = socket;

        socket.on("connect", () => {
          if (!cancelled) {
            socket.emit(
              "market:timeframe:select",
              timeframe || "5minute"
            );

            setMessage(
              `Connected to live feed (${timeframe || "5minute"}). Waiting for market ticks...`
            );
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

        // CLOSED CANDLE ALERT PROCESSING
        socket.on("market:candle:closed", (closedCandle) => {
          if (cancelled) return;

          try {
            const closedTime = Number(closedCandle?.time);
            const allCandles = candlesRef.current;

            if (!Number.isFinite(closedTime) || !allCandles.length) return;

            const lastCandle = allCandles[allCandles.length - 1];

            if (Number(lastCandle?.time) !== closedTime) return;

            // EXISTING BUY / SELL ALERT LOGIC
            const indicators = calculateIndicators(allCandles);
            const latestDate = getISTDate(closedTime);

            const todayCandles = allCandles.filter(
              (c) => getISTDate(c.time) === latestDate
            );

            const todayIndicators = indicators.filter(
              (item) => getISTDate(Number(item.time)) === latestDate
            );

            const rawSignals = todayIndicators.filter(
              (item) => item.buySignal || item.sellSignal
            );

            const filteredSignals = [];
            let previousSignalIndex = -10;
            let previousSignalType = "";

            rawSignals.forEach((item) => {
              const signalType = item.buySignal ? "BUY" : "SELL";

              const candleIndex = todayCandles.findIndex(
                (c) => c.time === item.time
              );

              if (candleIndex < 0) return;

              const sameDirection = signalType === previousSignalType;
              const tooClose = candleIndex - previousSignalIndex < 3;

              if (sameDirection && tooClose) return;

              filteredSignals.push(item);
              previousSignalIndex = candleIndex;
              previousSignalType = signalType;
            });

            const signalItem = filteredSignals.find(
              (item) => Number(item.time) === closedTime
            );

            if (signalItem?.signal) {
              const alert = signalItem.signal;
              const alertKey = `${alert.signal}:${alert.time}`;

              if (!alertedSignalKeysRef.current.has(alertKey)) {
                alertedSignalKeysRef.current.add(alertKey);
                socket.emit("alerts:signal", alert);
                console.log("Existing closed candle signal:", alert);
              }
            }

            // AVR SMART CE / PE ALERT LOGIC
            const avrResults = calculateAVRTrend(allCandles);

            const avrItem = avrResults.find(
              (item) => Number(item.time) === closedTime
            );

            if (!avrItem) return;

            if (avrItem.smartCE || avrItem.smartPE) {
              const signal = avrItem.smartCE ? "BUY" : "SELL";

              const alertKey = `AVR:${signal}:${closedTime}`;

              if (!alertedAVRKeysRef.current.has(alertKey)) {
                alertedAVRKeysRef.current.add(alertKey);

                const avrAlert = {
                  signal,
                  time: closedTime,
                  price: Number(lastCandle.close),
                  strategy: "AVR",
                  strategyName: "AVR PRO V3.0",
                  smartSignal: avrItem.smartCE ? "SMART CE" : "SMART PE",
                  smartColor: avrItem.smartColor,
                  rsi: avrItem.rsi,
                  source: "AVR",
                };

                socket.emit("alerts:signal", avrAlert);

                console.log("AVR closed candle signal:", avrAlert);
              }
            }
          } catch (error) {
            console.error("Closed candle alert processing error:", error);
          }
        });

        socket.on("disconnect", () => {
          if (!cancelled) {
            setMessage("Angel One disconnected. Reconnecting...");
          }
        });

        // Refresh backend token before its 10-minute expiry
        tokenRefreshTimer = setInterval(async () => {
          try {
            const newToken = await getBackendToken(true);

            if (cancelled || !socket) return;

            socket.auth = { token: newToken };
            socket.disconnect();
            socket.connect();
          } catch (error) {
            if (!cancelled) {
              setMessage(`Authentication error: ${error.message}`);
            }
          }
        }, 9 * 60 * 1000);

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

      if (tokenRefreshTimer) {
        clearInterval(tokenRefreshTimer);
      }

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
    showSignalsRef.current = showSignals;

    const avrMarkers = currentMarkersRef.current.filter(
      (marker) =>
        marker.text === "SMART CE" || marker.text === "SMART PE"
    );

    const existingMarkers = currentMarkersRef.current.filter(
      (marker) =>
        marker.text === "BUY" || marker.text === "SELL"
    );

    markersRef.current?.setMarkers([
      ...(showSignals ? existingMarkers : []),
      ...(showAVRRef.current ? avrMarkers : []),
    ].sort((a, b) => a.time - b.time));
  }, [showSignals]);

  useEffect(() => {
    showAVRRef.current = showAVR;

    avrTrendRef.current?.applyOptions({
      visible: showAVR,
    });

    const avrMarkers = currentMarkersRef.current.filter(
      (marker) =>
        marker.text === "SMART CE" || marker.text === "SMART PE"
    );

    const existingMarkers = currentMarkersRef.current.filter(
      (marker) =>
        marker.text === "BUY" || marker.text === "SELL"
    );

    markersRef.current?.setMarkers([
      ...(showSignalsRef.current ? existingMarkers : []),
      ...(showAVR ? avrMarkers : []),
    ].sort((a, b) => a.time - b.time));
  }, [showAVR]);

  // UI
  return (
    <div className="rounded-lg bg-white">
      <div ref={hostRef} className="w-full" />

      {/* AVR STATUS PANEL */}
      <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 bg-slate-50 px-4 py-3 text-sm">
        <span className="font-bold text-slate-700">
          AVR PRO V3.0
        </span>

        <span
          className={`rounded px-3 py-1 font-bold ${
            avrStatus === "BULLISH"
              ? "bg-green-100 text-green-700"
              : avrStatus === "BEARISH"
                ? "bg-red-100 text-red-700"
                : "bg-yellow-100 text-yellow-700"
          }`}
        >
          {avrStatus}
        </span>

        <span className="text-slate-600">
          RSI: {avrRSI}
        </span>

        <span className="text-green-700 font-semibold">
          SMART CE
        </span>

        <span className="text-red-700 font-semibold">
          SMART PE
        </span>

        <span className="text-yellow-600 font-semibold">
          WAIT
        </span>
      </div>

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

        <label className="flex cursor-pointer items-center gap-2 text-purple-700">
          <input
            type="checkbox"
            checked={showAVR}
            onChange={(e) => setShowAVR(e.target.checked)}
          />
          AVR PRO
        </label>
      </div>

      {/* STATUS BELOW CHART */}
      <div className="border-t border-slate-100 bg-white px-4 py-2 text-xs text-slate-500">
        {message}
      </div>
    </div>
  );
}
