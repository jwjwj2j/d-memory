/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/web/index.html", "./src/web/**/*.{ts,js}"],
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        background: "rgb(var(--bg-rgb) / <alpha-value>)",
        foreground: "rgb(var(--fg-rgb) / <alpha-value>)",
        muted: {
          DEFAULT: "rgb(var(--muted-rgb) / <alpha-value>)",
          foreground: "rgb(var(--muted-fg-rgb) / <alpha-value>)",
        },
        primary: {
          DEFAULT: "rgb(var(--primary-rgb) / <alpha-value>)",
          foreground: "#EEF2FF",
        },
        border: "rgb(var(--border-rgb) / <alpha-value>)",
      },
    },
  },
  plugins: [],
};
