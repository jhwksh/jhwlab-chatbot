import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// GitHub Pages 주소가 https://계정.github.io/저장소명/ 이면 VITE_BASE=/저장소명/ 으로 빌드합니다.
export default defineConfig({
  base: process.env.VITE_BASE || "/",
  plugins: [react()],
  optimizeDeps: { exclude: ["onnxruntime-web"] },
});
