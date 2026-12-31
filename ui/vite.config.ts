import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: "./" for HA ingress compatibility (page lives at /<slug>/)
export default defineConfig({
  base: "./",
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./src/setupTests.ts"],
    globals: true,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
