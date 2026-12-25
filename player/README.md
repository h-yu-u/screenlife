# player · 仿 2000 桌面播放器

桌面短剧的播放器界面：仿 Windows 98 桌面，读一行一条的中文指令剧本，自动打字、弹 OICQ / Claude.exe 窗口、推镜头、移假鼠标、放音效。选 9:16 竖屏点「录制模式」，3 秒倒计时后自动开演，录屏即成片。

## 本机跑起来

```bash
cd player
npm install
npm run dev
```

打开 http://127.0.0.1:2000 。

构建静态版：`npm run build`，产物在 `dist/`，任意静态托管都能放。

## 和 Muse Space 的关系

这套界面同时是 Muse 里的「仿 2000 桌面」Space，两边共用同一份界面代码（`src/App.tsx`、`src/script.ts`、`src/show.ts`、`src/sound.ts`、`src/theme.css`），区别只在数据层：

- **本机版（这里）**：保存的剧集存在浏览器 localStorage；「从 GitHub 同步剧本」直接拉本仓库 `shows.json` 里列出的所有剧。剧本不再抄进代码，构建时直接读仓库文件。
- **Space 版**：保存走它自己的服务端存储，同步走服务端 action。它的数据层要提供和 `src/api.ts` 相同的接口：`listShows`，以及带 `show` 参数的读取、保存和删除。

改界面时以这里为准，改完同步回 Space；改剧本以仓库 `scripts/` 为准，两边都点同步拉最新版。

本机版还有一个好处：剧本里「打开网页 http://127.0.0.1:5173/ …」展示本地作品时，播放器和作品在同一台电脑的 Chrome 里，嵌得最稳。

## 文件

```text
src/App.tsx     界面与播放引擎（桌面、窗口、镜头、假鼠标、编辑器、GitHub 面板）
src/script.ts   剧本解析、语法说明
src/show.ts     每部剧的设定：默认值和校验
src/sound.ts    音效（WebAudio 合成，无音频文件）
src/theme.css   Win98 样式与主题色
src/api.ts      数据层（打包仓库里的剧本 + localStorage + GitHub 同步）
src/query.ts    极简 useQuery / useMutation，接口和 react-query 对齐 App 的用法
```
