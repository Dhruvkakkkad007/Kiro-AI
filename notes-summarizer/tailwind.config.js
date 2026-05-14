/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,jsx,ts,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "Segoe UI", "sans-serif"],
      },
      colors: {
        brand: {
          purple: "#a78bfa",
          blue:   "#60a5fa",
          pink:   "#f472b6",
          green:  "#34d399",
          amber:  "#fbbf24",
          red:    "#f87171",
        },
      },
      animation: {
        "fade-up":   "fadeUp 0.4s ease both",
        "fade-in":   "fadeIn 0.25s ease both",
        "modal-in":  "modalIn 0.3s ease both",
        "pulse-slow": "pulseSlow 2.5s ease-in-out infinite",
      },
      keyframes: {
        fadeUp:    { from: { opacity: "0", transform: "translateY(12px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        fadeIn:    { from: { opacity: "0" }, to: { opacity: "1" } },
        modalIn:   { from: { opacity: "0", transform: "scale(0.93) translateY(18px)" }, to: { opacity: "1", transform: "scale(1) translateY(0)" } },
        pulseSlow: { "0%,100%": { opacity: "1", transform: "scale(1)" }, "50%": { opacity: "0.7", transform: "scale(1.15)" } },
      },
    },
  },
  plugins: [],
}
