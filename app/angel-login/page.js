
"use client";

import { useState } from "react";

const API = "https://bhaskis-stock-market-world.onrender.com";

export default function AngelLoginPage() {
  const [totp, setTotp] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [connected, setConnected] = useState(false);

  async function connectAngel() {
    setLoading(true);
    setStatus("");
    setConnected(false);

    try {
      const response = await fetch(`${API}/api/angel/connect`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ totp: totp.trim() }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Angel One connection failed");
      }

      setConnected(true);
      setStatus("Angel One connection request successful.");

      setTotp("");
    } catch (error) {
      setStatus(error.message || "Connection failed. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#080d18] text-white flex items-center justify-center p-5">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#111b2d] p-7 shadow-2xl">
        <div className="mb-7 text-center">
          <p className="text-xs font-bold tracking-[4px] text-cyan-400">
            MARKET TERMINAL
          </p>

          <h1 className="mt-3 text-2xl font-bold">
            Angel One Login
          </h1>

          <p className="mt-2 text-sm text-slate-400">
            Connect your NIFTY live market feed
          </p>
        </div>

        <label className="mb-2 block text-sm font-semibold text-slate-300">
          6-Digit TOTP
        </label>

        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={totp}
          onChange={(e) =>
            setTotp(e.target.value.replace(/\D/g, "").slice(0, 6))
          }
          placeholder="Enter current TOTP"
          className="w-full rounded-xl border border-slate-600 bg-[#080d18] px-4 py-4 text-center text-2xl tracking-[10px] text-white outline-none focus:border-cyan-400"
        />

        <button
          onClick={connectAngel}
          disabled={loading || (totp.length !== 6 && totp.length !== 0)}
          className="mt-5 w-full rounded-xl bg-cyan-500 px-4 py-4 font-bold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "Connecting..." : "CONNECT ANGEL ONE"}
        </button>

        <p className="mt-3 text-center text-xs text-slate-400">
          Leave TOTP empty to try restoring a saved session.
        </p>

        {status && (
          <div
            className={`mt-5 rounded-xl border p-4 text-sm ${
              connected
                ? "border-green-500/40 bg-green-500/10 text-green-400"
                : "border-red-500/40 bg-red-500/10 text-red-300"
            }`}
          >
            {status}
          </div>
        )}

        <a
          href="/"
          className="mt-7 block text-center text-sm text-cyan-400 hover:underline"
        >
          Back to Dashboard
        </a>
      </div>
    </main>
  );
}
