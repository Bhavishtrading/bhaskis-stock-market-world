
"use client";

import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries,
  LineSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
} from "lightweight-charts";

import { calculateIndicators } from "../utils/indicatorEngine";

const SERVER = "http://localhost:5005";

function formatIST(time) {
  if (typeof time !== "number") return "";

  return new Date(time * 1000).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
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

  const currentMarkersRef = useRef([]);

  const [message, setMessage] = useState("Loading candles...");

  const [showEMA9, setShowEMA9] = useState(true);
  const [showEMA20, setShowEMA20] = useState(true);
  const [showEMA200, setShowEMA200] = useState(true);
  const [showAlphaTrend, setShowAlphaTrend] = useState(true);
  const [showSignals, setShowSignals] = useState(true);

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
        rightOffset: 2,
        barSpacing: 8,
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

    // CANDLESTICKS
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#16a34a",
      downColor: "#ef4444",
      borderUpColor: "#16a34a",
      borderDownColor: "#ef4444",
      wickUpColor: "#16a34a",
      wickDownColor: "#ef4444",
    });

    // EMA 9 - YELLOW
    const ema9 = chart.addSeries(LineSeries, {
      color: "#facc15",
      lineWidth: 2,
      title: "EMA 9",
      lastValueVisible: true,
      priceLineVisible: false,
    });

    // EMA 20 - BLACK
    const ema20 = chart.addSeries(LineSeries, {
      color: "#000000",
      lineWidth: 2,
      title: "EMA 20",
      lastValueVisible: true,
      priceLineVisible: false,
    });

    // EMA 200 - RED
    const ema200 = chart.addSeries(LineSeries, {
      color: "#ef4444",
      lineWidth: 2,
      title: "EMA 200",
      lastValueVisible: true,
      priceLineVisible: false,
    });

    // ALPHA TREND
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

    // BUY / SELL MARKER PLUGIN
    markersRef.current = createSeriesMarkers(candleSeries, []);

    // RESPONSIVE RESIZE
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

  // LOAD CANDLES AND INDICATORS
  useEffect(() => {
    let cancelled = false;

    async function loadCandles() {
      setMessage("Loading Yahoo Finance candles...");

      try {
        const response = await fetch(
          `${SERVER}/api/history?interval=${timeframe}`
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "Unable to load candles");
        }

        if (cancelled || !seriesRef.current) return;

        if (!data.candles || data.candles.length === 0) {
          setMessage("No candles available from Yahoo Finance.");
          return;
        }

        const candles = data.candles;

        // DISPLAY CANDLES
        seriesRef.current.setData(candles);

        // CALCULATE INDICATORS
        const indicators = calculateIndicators(candles);

        // EMA 9
        ema9Ref.current?.setData(
          indicators
            .filter((item) => item.ema9 != null)
            .map((item) => ({
              time: item.time,
              value: item.ema9,
            }))
        );

        // EMA 20
        ema20Ref.current?.setData(
          indicators
            .filter((item) => item.ema20 != null)
            .map((item) => ({
              time: item.time,
              value: item.ema20,
            }))
        );

        // EMA 200
        ema200Ref.current?.setData(
          indicators
            .filter((item) => item.ema200 != null)
            .map((item) => ({
              time: item.time,
              value: item.ema200,
            }))
        );

        // ALPHATREND WITH DIRECTION COLORS
        const alphaData = indicators
          .filter((item) => item.alphaTrend != null)
          .map((item) => ({
            time: item.time,
            value: item.alphaTrend,
            color: item.alphaBullish ? "#06b6d4" : "#f97316",
          }));

        alphaTrendRef.current?.setData(alphaData);

        // BUY / SELL SIGNAL MARKERS
        const signalMarkers = indicators
          .filter((item) => item.buySignal || item.sellSignal)
          .map((item) => ({
            time: item.time,
            position: item.buySignal ? "belowBar" : "aboveBar",
            color: item.buySignal ? "#16a34a" : "#dc2626",
            shape: item.buySignal ? "arrowUp" : "arrowDown",
            text: item.buySignal ? "BUY" : "SELL",
          }));

        currentMarkersRef.current = signalMarkers;

        markersRef.current?.setMarkers(
          showSignals ? signalMarkers : []
        );

        // FIT CHART
        chartRef.current?.timeScale().fitContent();

        setMessage("");
      } catch (error) {
        if (!cancelled) {
          setMessage(error.message);
          console.error("Chart loading error:", error);
        }
      }
    }

    loadCandles();

    return () => {
      cancelled = true;
    };
  }, [timeframe]);

  // EMA VISIBILITY
  useEffect(() => {
    ema9Ref.current?.applyOptions({ visible: showEMA9 });
  }, [showEMA9]);

  useEffect(() => {
    ema20Ref.current?.applyOptions({ visible: showEMA20 });
  }, [showEMA20]);

  useEffect(() => {
    ema200Ref.current?.applyOptions({ visible: showEMA200 });
  }, [showEMA200]);

  // ALPHATREND VISIBILITY
  useEffect(() => {
    alphaTrendRef.current?.applyOptions({
      visible: showAlphaTrend,
    });
  }, [showAlphaTrend]);

  // BUY / SELL VISIBILITY
  useEffect(() => {
    markersRef.current?.setMarkers(
      showSignals ? currentMarkersRef.current : []
    );
  }, [showSignals]);

  return (
    <div className="relative rounded-lg bg-white">
      <div ref={hostRef} className="w-full" />

      {message && (
        <div className="absolute inset-0 grid place-items-center bg-white/80 px-4 text-center text-sm text-slate-700">
          {message}
        </div>
      )}

      {/* INDICATOR CONTROLS */}
      <div className="flex flex-wrap items-center gap-5 border-t border-slate-200 bg-white px-4 py-3 text-sm font-semibold">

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
    </div>
  );
}
