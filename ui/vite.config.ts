import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'path';

// base: "./" for HA ingress compatibility (page lives at /<slug>/)
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: [resolve(__dirname, "src/setupTests.ts")],
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    typecheck: true,
  },
});
