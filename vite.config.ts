import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    VitePWA({
      // "prompt": a new version never reloads the page in the middle of tagging.
      registerType: "prompt",
      includeAssets: ["apple-touch-icon.png"],
      manifest: {
        name: "DU Lacrosse Stats",
        short_name: "DU Lax Stats",
        display: "standalone",
        orientation: "landscape",
        background_color: "#f4f2ee",
        theme_color: "#7a1f32",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
        ],
      },
    }),
  ],
});
