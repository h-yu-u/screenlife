import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    // 2000 好记，也避开剧本里「打开网页 http://127.0.0.1:5173/」展示本地作品常用的端口。
    port: 2000,
    // 剧集清单和剧本在 player/ 外面的仓库根目录。
    fs: { allow: [".."] },
  },
});
