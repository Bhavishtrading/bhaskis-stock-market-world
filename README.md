# Bhaski's Stock Market World — Phase 1

Separate local Next.js project for NIFTY 50 live chart using Zerodha Kite Connect.

## Requirements
- Node.js 20+ (use your installed Node 24)
- Zerodha Kite Connect API key
- A valid Kite Connect access token for the current trading day
- Active market-data access on your Kite Connect plan

## Setup (Windows PowerShell)

1. Extract this ZIP to a folder, for example:
   `D:\Projects\Bhaskis-Stock-Market-World`

2. Open that folder in VS Code.

3. Install packages:
   `npm install`

4. Create your environment file:
   `Copy-Item .env.example .env`

5. Open `.env` and fill:
   `KITE_API_KEY=your_api_key`
   `KITE_ACCESS_TOKEN=your_current_access_token`
   `PORT=4000`

   Do not put these values in any `NEXT_PUBLIC_` variable. Never share `.env`.

6. Start both the Next.js website and the Kite data server:
   `npm run dev`

7. Open:
   `http://localhost:3000`

## Phase 1 display
- NIFTY 50 LTP
- Today's Open
- Previous Day Close
- Today's High / Low
- 1m, 3m, 5m, 15m candle chart
- Kite WebSocket connection status

## Important notes
- NIFTY 50 index token used here is 256265 (`NSE:NIFTY 50`).
- Kite index quote packets carry LTP, day high/low/open, and previous close.
- The initial chart history comes from Kite historical candles. Live ticks update the active candle in the browser.
- Access tokens are short-lived and must be refreshed according to Zerodha's login flow. Replace the token in `.env` and restart the server when it expires.
- This starter is for local display only. It does not place orders.
- If the market is closed, live ticks will not arrive; the last available quote/history may be shown.
- Check your Kite Connect subscription for live market data and historical API entitlement.
