import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "#FFFFFF",
        surface: "#F8FAFF",
        border: "#E2E8F0",
        text: {
          DEFAULT: "#0F172A",
          muted: "#64748B",
        },
        brand: {
          50: "#EFF6FF",
          100: "#DBEAFE",
          300: "#93C5FD",
          600: "#2563EB",
          700: "#1D4ED8",
        },
        error: "#DC2626",
      },
      fontFamily: {
        sans: ["var(--font-inter)", "Inter", "sans-serif"],
        serif: ["var(--font-playfair)", "Playfair Display", "Georgia", "serif"],
      },
      borderRadius: {
        card: "16px",
        input: "12px",
        btn: "12px",
      },
      boxShadow: {
        card: "0 1px 3px 0 rgba(15, 23, 42, 0.04), 0 1px 2px -1px rgba(15, 23, 42, 0.02)",
      },
    },
  },
  plugins: [],
};

export default config;
