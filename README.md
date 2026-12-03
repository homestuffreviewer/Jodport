# จดพอร์ต

Mobile web app (PWA) to log buy/sell trades for crypto and US ETFs and see them on a price chart.

- Data is stored only in the phone's browser (localStorage). Use the backup tab to export/import a JSON file.
- Crypto prices: Binance public API (fallback OKX).
- ETF prices: `scripts/fetch_prices.py` runs daily in GitHub Actions and writes `data/prices/<SYM>.json`. Add tickers to `tickers.txt`.
- Charts: TradingView Lightweight Charts (Apache-2.0), vendored as `lightweight-charts.js`.
