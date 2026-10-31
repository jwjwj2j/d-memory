/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/web/index.html", "./src/web/**/*.{ts,js}"],
  corePlugins: { preflight: false },
  theme: { extend: {} },
  plugins: [],
};
