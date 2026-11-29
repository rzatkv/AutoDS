/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        // LMP parity: Poppins is the Latin UI font (LMP index.css body
        // stack); Vazirmatn covers Persian via the html[lang="fa"] rule
        // in styles.css. (Was Vazirmatn/Inter before.)
        sans: ['Poppins', 'Vazirmatn', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#eef6ff', 100: '#d9eaff', 500: '#2563eb', 600: '#1d4ed8',
          700: '#1e40af', 900: '#0f2449',
        },
      },
    },
  },
  plugins: [],
}
