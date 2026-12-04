import "./globals.css";

export const metadata = {
  title: "Bhaski's Stock Market World",
  description: "NIFTY 50 live market dashboard",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
