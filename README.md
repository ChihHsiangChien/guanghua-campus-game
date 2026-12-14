# 光華國中史萊姆大作戰 + 校園立體檢視器

把校園 3D 模型變成可玩的第一人稱打史萊姆遊戲，同時保留環視／走入檢視模式。

## 檔案

| 檔案 | 說明 |
|---|---|
| `index.html` | 頁面結構（載入外部 GLB 與 collision.json，相對路徑） |
| `game.js` | 全部遊戲＋檢視邏輯 |
| `style.css` | 樣式（100dvh、safe-area、大按鈕） |
| `vendor/three.min.js`、`OrbitControls.js`、`GLTFLoader.js` | Three.js r147（自原單檔檢視器抽出） |
| `guanghua_campus.glb` | 校園模型（換新版直接覆蓋同名檔） |
| `collision.json` | 碰撞線段（可缺，缺了用內建校園邊界矩形） |
| `build_single.py` | 打包成單檔 HTML（離線／Drive 用） |

## 上 GitHub Pages

把整個 `game/` 目錄推上 repo，Pages 指向該目錄即可（純靜態、相對路徑、無 CDN）。
本機測試需 http server（`fetch` 不能用 file://）：

```bash
cd game && python3 -m http.server 8000
# 開 http://localhost:8000/
```

## 單檔版（離線／Drive）

```bash
python3 build_single.py            # 輸出 ../光華國中校園立體檢視器.html
python3 build_single.py --glb 新模型.glb --collision collision.json
```

單檔模式把 GLB（base64）與 collision 以 `window.__GLB_B64__` / `window.__COLLISION__`
注入；`game.js` 偵測到注入就用，沒有才 fetch 外部檔。

## collision.json 格式

```json
{"segments": [[x1, y1, x2, y2], ...], "spawn": [58, -70]}
```

座標為 Blender XY 平面公尺（three 座標 = (x, z, -y)）。玩家與史萊姆都是圓形，
對線段做推擠滑動；玩家半徑 0.45 m，史萊姆依種類 0.38–0.85 m（小於門寬，
可進穿廊與門洞）。`spawn` 可省略，預設校門內 (58, -70) 面向校園。

## 玩法

- **桌面**：滑鼠看方向（Pointer Lock）、WASD 移動、Shift 奔跑、按住左鍵射擊、Esc 暫停
- **手機／iPad**：左虛擬搖桿、右半屏拖曳看方向、長按右下射擊鈕連射
- 史萊姆：綠小（快、1 血）、藍中（3 血）、紅大（慢、8 血）、金色稀有（快、5 血、高分）
- 波次遞增（數量／血量／速度），波間休息 3 秒並回復 20 體力
- 檢視模式：環視（OrbitControls）、走入（拖曳＋WASD／搖桿＋Q/E 升降）、
  9 個預設視點、建築標籤開關、點建築顯示名稱
- 網址參數：`#game` 直接開打、`#orbit` 環視、`#walk` 走入、`#view=0..8` 指定視點

## 模型來源與授權註記

- 建築輪廓資料 © OpenStreetMap contributors（ODbL），經 Blender 程序化建模。
- 綜合大樓與警衛室為作者（簡老師）2014 年自製 SketchUp 模型，含照片貼圖。
- 樹木位置與樹種來自教育部校園樹木資訊平臺（光華國中 campusCode=183503），
  並依現場照片修正（已砍除者不種）；風雨走廊外側樹列為依指示補種。
- 校園外觀依作者現場拍攝照片修正；教室空間為遊戲用簡化隔間（空教室），
  非實際平面配置，請勿作為校園平面圖使用。
- Three.js r147（MIT）。
