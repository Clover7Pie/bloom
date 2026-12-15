# 素材來源

《綻放 Bloom》目前**沒有使用任何外部圖片、音效或音樂檔**，所有素材都是遊戲執行時由程式產生的：

| 素材 | 產生方式 | 程式位置 |
| --- | --- | --- |
| 地面材質（枯土、草地、石牆） | Canvas 2D 程式繪製，固定亂數種子 | `src/client/art.ts` |
| 角色、怪物、巢穴、特效 | Canvas 2D 向量繪製 | `src/client/renderer.ts` |
| 介面與 HUD | CSS 與 Canvas 2D | `src/ui/style.css`、`src/client/hud.ts` |
| 音效 | WebAudio 即時合成（振盪器＋濾波雜訊） | `src/client/audio.ts` |
| 配樂（選單、對局兩首） | WebAudio 步進音序器，旋律與和弦寫在程式裡 | `src/client/audio.ts` |

原本計畫使用 CC0 素材（例如 Kenney 的素材包），但開發時無法自動下載，所以改用上面的程式產生方式。之後如果要換成外部素材，請只放 CC0 授權的檔案到 `public/assets/`，並在下表登記來源：

| 檔案 | 作者 | 來源網址 | 授權 |
| --- | --- | --- | --- |
| （目前沒有） | | | |

## 使用的程式庫

| 程式庫 | 用途 | 授權 |
| --- | --- | --- |
| [PeerJS](https://peerjs.com/) | WebRTC P2P 連線與公共配對伺服器 | MIT |
| [Vite](https://vite.dev/) | 開發伺服器與打包 | MIT |
| [TypeScript](https://www.typescriptlang.org/) | 型別檢查 | Apache-2.0 |
| [Vitest](https://vitest.dev/) | 單元測試 | MIT |

字型使用玩家系統內建字型（Noto Sans TC／微軟正黑體／蘋方），沒有隨遊戲散布。
