import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#faf9f6",
        chrome: "#f3f2ee",
        panel: "#ffffff",
        line: "#e7e4dc",
        ink: { DEFAULT: "#1c1c1a", soft: "#46443e", faint: "#9b978d" },
        accent: { DEFAULT: "#2f54eb", soft: "#eef1ff", ink: "#1d3bb8" },
        ok: { DEFAULT: "#1f9d55", soft: "#e9f7ef" },
        warn: { DEFAULT: "#b7791f", soft: "#fbf3e2" },
        miss: { DEFAULT: "#8b8f96", soft: "#eeeeef" },
        danger: { DEFAULT: "#c0392b", soft: "#fbeae8" },
      },
      fontFamily: {
        serif: ["Charter", "Georgia", "Cambria", "Times New Roman", "serif"],
        sans: [
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "sans-serif",
        ],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      boxShadow: {
        panel: "0 1px 2px rgba(28,28,26,0.04), 0 1px 12px rgba(28,28,26,0.04)",
        pop: "0 8px 30px rgba(28,28,26,0.12)",
      },
      keyframes: {
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "slide-up": {
          from: { opacity: "0", transform: "translateY(6px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        shimmer: { "100%": { transform: "translateX(100%)" } },
      },
      animation: {
        "fade-in": "fade-in 0.25s ease",
        "slide-up": "slide-up 0.25s ease",
      },
    },
  },
  plugins: [],
};

export default config;
