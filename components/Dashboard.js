
"use client";

import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import NiftyChart from "./NiftyChart";

const SERVER =
  process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:5005";

const fmt = (n) =>
  n != null && Number.isFinite(Number(n))
    ? Number(n).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "--";

export default function Dashboard() {
  const [quote, setQuote] = useState(null);
  const [status, setStatus] = useState("Connecting");
  const [timeframe, setTimeframe] = useState("5minute");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadSnapshot() {
      try {
        const response = await fetch(`${SERVER}/api/snapshot`);
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "Unable to load NIFTY data");
        }

        if (active) {
          setQuote(data);
          setStatus("Connected");
          setError("");
        }
      } catch (err) {
        if (active) {
          setError(err.message);
        }
      }
    }

    loadSnapshot();

    const socket = io(SERVER, {
      transports: ["websocket", "polling"],
      reconnection: true,
    });

    socket.on("connect", () => {
      if (active) setStatus("Connected");
    });

    socket.on("connect_error", (err) => {
      if (active) {
        setStatus("Reconnecting");
        setError(err.message);
      }
    });

    socket.on("disconnect", () => {
      if (active) setStatus("Reconnecting");
    });

    socket.on("market:quote", (data) => {
      if (!active) return;

      setQuote((previous) => ({
        ...previous,
        ...data,
      }));

      setStatus("Connected");
      setError("");
    });

    return () => {
      active = false;
      socket.disconnect();
    };
  }, []);

  const change =
    quote?.lastPrice != null && quote?.previousClose != null
      ? quote.lastPrice - quote.previousClose
      : null;

  const changePct =
    change != null && quote.previousClose
      ? (change / quote.previousClose) * 100
      : null;

  return (
    <main className="min-h-screen px-4 py-6 md:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-400">
              Market terminal
            </p>

            <h1 className="mt-2 text-2xl font-bold md:text-3xl">
              Bhaski&apos;s Stock Market World
            </h1>

            <p className="muted mt-1 text-sm">
              NIFTY 50 · NSE · Phase 1
            </p>
          </div>

          <div className="flex items-center gap-2 rounded-full border border-slate-700 px-3 py-2 text-sm">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                status === "Connected"
                  ? "bg-emerald-400"
                  : "bg-amber-400"
              }`}
            />
            {status}
          </div>
        </header>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Metric
            label="NIFTY 50 LTP"
            value={fmt(quote?.lastPrice)}
            accent
          />

          <Metric
            label="TODAY OPEN"
            value={fmt(quote?.open)}
          />

          <Metric
            label="PREVIOUS CLOSE"
            value={fmt(quote?.previousClose)}
          />

          <Metric
            label="TODAY HIGH"
            value={fmt(quote?.high)}
          />

          <Metric
            label="TODAY LOW"
            value={fmt(quote?.low)}
          />
        </section>

        {change !== null && (
          <p
            className={`mt-3 text-sm font-semibold ${
              change >= 0
                ? "text-emerald-400"
                : "text-rose-400"
            }`}
          >
            {change >= 0 ? "+" : ""}
            {fmt(change)} ({changePct.toFixed(2)}%)
          </p>
        )}

        <section className="card mt-5 p-3 md:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">
                NIFTY 50 Chart
              </h2>

              <p className="muted text-xs">
                NSE: NIFTY 50 · Live Source: Angel One
              </p>
            </div>

            <div className="flex gap-2">
              {[
                ["minute", "1m"],
                ["3minute", "3m"],
                ["5minute", "5m"],
                ["15minute", "15m"],
              ].map(([value, label]) => (
                <button
                  key={value}
                  onClick={() => setTimeframe(value)}
                  className={`rounded-lg px-3 py-2 text-sm ${
                    timeframe === value
                      ? "bg-cyan-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <NiftyChart timeframe={timeframe} />

          <p className="muted mt-3 text-xs">
            Live price and 5-minute candle updates from Angel One.
            Historical candles are currently from Yahoo Finance.
          </p>
        </section>

        <p className="muted mt-5 text-center text-xs">
          Live market feed: Angel One. Historical chart data:
          Yahoo Finance (temporary).
        </p>
      </div>
    </main>
  );
}

function Metric({ label, value, accent }) {
  return (
    <div className="card min-w-0 p-4">
      <p className="muted text-[11px] font-semibold tracking-wider">
        {label}
      </p>

      <p
        className={`mt-2 truncate text-xl font-bold md:text-2xl ${
          accent ? "text-cyan-300" : "text-white"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
