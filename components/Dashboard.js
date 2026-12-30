
"use client";

import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import NiftyChart from "./NiftyChart";
import { getBackendToken } from "../lib/clientAuth";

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
  const [status, setStatus] = useState("Checking");
  const [timeframe, setTimeframe] = useState("5minute");
  const [error, setError] = useState("");
  const [alerts, setAlerts] = useState([]);

  const [totp, setTotp] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [connectMessage, setConnectMessage] = useState("");

  // ========================================
  // AUTHENTICATED SNAPSHOT + SOCKET CONNECTION
  // ========================================

  useEffect(() => {
    let active = true;
    let socket = null;
    let snapshotTimer = null;
    let tokenRefreshTimer = null;

    async function loadSnapshot() {
      try {
        const token = await getBackendToken();

        const response = await fetch(`${SERVER}/api/snapshot`, {
          cache: "no-store",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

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
          setStatus((previous) =>
            previous === "Connected" ? previous : "Not Connected"
          );
          setError(err.message);
        }
      }
    }

    async function startConnection() {
      try {
        const token = await getBackendToken();

        if (!active) return;

        await loadSnapshot();

        if (!active) return;

        socket = io(SERVER, {
          transports: ["websocket", "polling"],
          reconnection: true,
          auth: { token },
        });

        socket.on("connect", () => {
          if (active) {
            setError("");
          }
        });

        socket.on("connect_error", (err) => {
          if (active) {
            setError(`Backend connection: ${err.message}`);
          }
        });

        socket.on("disconnect", () => {
          if (active) {
            setStatus("Reconnecting");
          }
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

        socket.on("market:alert", (data) => {
          if (!active || !data) return;

          setAlerts((previous) => {
            const exists = previous.some(
              (item) =>
                item.signal === data.signal &&
                Number(item.time) === Number(data.time)
            );

            if (exists) return previous;

            return [data, ...previous].slice(0, 10);
          });
        });

        // Refresh snapshot every 5 seconds.
        snapshotTimer = setInterval(loadSnapshot, 5000);

        // Refresh backend token before its 10-minute expiry.
        tokenRefreshTimer = setInterval(async () => {
          try {
            const newToken = await getBackendToken(true);

            if (!active || !socket) return;

            socket.auth = { token: newToken };
            socket.disconnect();
            socket.connect();
          } catch (err) {
            if (active) {
              setError(err.message);
            }
          }
        }, 9 * 60 * 1000);
      } catch (err) {
        if (active) {
          setStatus("Not Connected");
          setError(err.message);
        }
      }
    }

    startConnection();

    return () => {
      active = false;

      if (snapshotTimer) clearInterval(snapshotTimer);
      if (tokenRefreshTimer) clearInterval(tokenRefreshTimer);

      socket?.disconnect();
    };
  }, []);

  // ========================================
  // ANGEL ONE CONNECTION
  // ========================================

  async function connectAngelOne(event) {
    event.preventDefault();

    if (!/^\d{6}$/.test(totp)) {
      setConnectMessage("Please enter a valid 6-digit TOTP.");
      return;
    }

    setConnecting(true);
    setError("");
    setConnectMessage("Connecting to Angel One...");
    setStatus("Connecting");

    try {
      // Website session nundi backend token
      const token = await getBackendToken();

      const response = await fetch(`${SERVER}/api/angel/connect`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ totp }),
      });

      const data = await response.json();

      if (!response.ok || data.success === false) {
        throw new Error(
          data.message ||
            data.error ||
            "Angel One connection failed."
        );
      }

      setTotp("");

      setConnectMessage(
        data.message ||
          "Angel One login successful. Waiting for live NIFTY data..."
      );

      // Check whether the live price has arrived.
      let receivedPrice = false;

      for (let attempt = 0; attempt < 10; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));

        const snapshotResponse = await fetch(
          `${SERVER}/api/snapshot`,
          {
            cache: "no-store",
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        const snapshot = await snapshotResponse.json();

        if (snapshotResponse.ok && snapshot.lastPrice != null) {
          setQuote(snapshot);
          setStatus("Connected");
          setError("");

          setConnectMessage(
            "Angel One connected. NIFTY live data received."
          );

          receivedPrice = true;
          break;
        }
      }

      if (!receivedPrice) {
        setStatus("Waiting for live data");

        setConnectMessage(
          "Login request accepted, but NIFTY live price has not arrived yet. Please check during market hours."
        );
      }
    } catch (err) {
      setStatus("Not Connected");
      setConnectMessage("");
      setError(err.message);
    } finally {
      setConnecting(false);
    }
  }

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

        {/* Angel One Connection */}
        <section className="card mb-5 p-4 md:p-5">
          <div className="mb-3">
            <h2 className="text-lg font-semibold">
              Angel One Connection
            </h2>

            <p className="muted mt-1 text-xs">
              Enter your current 6-digit authenticator code to connect the live feed.
            </p>
          </div>

          <form
            onSubmit={connectAngelOne}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="w-full max-w-xs">
              <label
                htmlFor="angel-totp"
                className="mb-2 block text-xs font-semibold text-slate-300"
              >
                ANGEL ONE TOTP
              </label>

              <input
                id="angel-totp"
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                pattern="[0-9]{6}"
                placeholder="Enter 6-digit TOTP"
                value={totp}
                onChange={(event) =>
                  setTotp(
                    event.target.value.replace(/\D/g, "").slice(0, 6)
                  )
                }
                disabled={connecting}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-white outline-none focus:border-cyan-500"
              />
            </div>

            <button
              type="submit"
              disabled={connecting || totp.length !== 6}
              className="rounded-lg bg-cyan-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {connecting ? "Connecting..." : "Connect Angel One"}
            </button>
          </form>

          {connectMessage && (
            <p className="mt-3 text-sm text-cyan-300">
              {connectMessage}
            </p>
          )}
        </section>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        {/* Market Metrics */}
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

        {/* NIFTY Chart */}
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

        {/* Market Alerts History */}
        <section className="card mt-5 p-4 md:p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold">
                Market Alerts
              </h2>

              <p className="muted mt-1 text-xs">
                Latest confirmed BUY / SELL signals
              </p>
            </div>

            <span className="rounded-full bg-slate-800 px-3 py-1 text-xs text-slate-300">
              {alerts.length} Alerts
            </span>
          </div>

          {alerts.length === 0 ? (
            <div className="rounded-lg border border-slate-700 p-6 text-center">
              <p className="text-sm text-slate-400">
                No alerts yet
              </p>

              <p className="muted mt-1 text-xs">
                Waiting for the next confirmed candle signal.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {alerts.map((alert, index) => (
                <div
                  key={`${alert.signal}-${alert.time}-${index}`}
                  className="rounded-lg border border-slate-700 bg-slate-900/60 p-4"
                >
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <span
                      className={`font-bold ${
                        alert.signal === "BUY"
                          ? "text-emerald-400"
                          : "text-rose-400"
                      }`}
                    >
                      {alert.signal === "BUY" ? "▲ BUY" : "▼ SELL"}
                    </span>

                    <span className="text-xs text-slate-400">
                      {new Date(
                        Number(alert.time) < 1e12
                          ? Number(alert.time) * 1000
                          : Number(alert.time)
                      ).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                      })}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
                    <div>
                      <p className="muted text-xs">Entry</p>
                      <p className="mt-1 font-semibold">
                        {fmt(alert.entry)}
                      </p>
                    </div>

                    <div>
                      <p className="muted text-xs">Stop Loss</p>
                      <p className="mt-1 font-semibold text-rose-400">
                        {fmt(alert.stopLoss)}
                      </p>
                    </div>

                    <div>
                      <p className="muted text-xs">Target 1</p>
                      <p className="mt-1 font-semibold text-emerald-400">
                        {fmt(alert.target1)}
                      </p>
                    </div>

                    <div>
                      <p className="muted text-xs">Target 2</p>
                      <p className="mt-1 font-semibold text-emerald-400">
                        {fmt(alert.target2)}
                      </p>
                    </div>

                    <div>
                      <p className="muted text-xs">Target 3</p>
                      <p className="mt-1 font-semibold text-emerald-400">
                        {fmt(alert.target3)}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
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
