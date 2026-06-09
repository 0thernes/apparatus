import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Apparatus — grounded peer review for your manuscript",
  description:
    "Upload your paper, get a peer review grounded in real academic search, and edit it agentically without ever breaking a citation.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
