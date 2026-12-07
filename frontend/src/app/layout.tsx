import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CodeAtlas — AI Software Understanding & Pre-Change Investigation",
  description:
    "Understand unfamiliar software before you change it. Combines current architecture, historical context, and bounded AI reasoning.",
};

export const viewport: Viewport = {
  themeColor: "#f1eddf",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-ground text-ink antialiased">
        <div className="relative z-10 min-h-screen">{children}</div>
      </body>
    </html>
  );
}
