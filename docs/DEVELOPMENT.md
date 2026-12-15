# 開發流程（現況結論）

## 兩個專案、一個成品

- **建模專案**（不在本 repo）：Blender 程序化建模腳本 `build_guanghua.py`
  與原始資料（OSM、樹木、照片、使用者模型）。產出 GLB＋碰撞資料。
- **本 repo**（遊戲）：`index.html`＋`style.css`＋`game.js`＋`vendor/`（Three.js r147）
  ＋`guanghua_campus.glb`＋`collision.json`，GitHub Pages 直接發布。
- 換新版模型＝覆蓋 repo 內的 `guanghua_campus.glb` 與 `collision.json`，遊戲程式不用改
  （除非新增建築標籤／視點，見 `game.js` 的 `LABELS`、`VIEWS`）。

## 建模與匯出（建模專案端）

```bash
# 1. 建模（遊戲版，預設）：重建 .blend 並輸出 web_tour/collision.json
#    校門伸縮門預設開啟（--gate open）；--gate closed 為關閉狀態，兩版一致
blender --background --python build_guanghua.py -- --out guanghua_junior_high.blend

# 1b. 建模（影片版）：實心外觀、無內部空間、不寫 collision.json
#     --frames 控制空拍鏡頭總格數（30fps，900=30秒）
blender --background --python build_guanghua.py -- --variant video --frames 900 \
  --out guanghua_video.blend

# 2. 匯出 GLB + 驗證截圖（CPU 低取樣：俯視、操場、光華園、各棟局部）
blender --background guanghua_junior_high.blend --python export_viewer.py -- \
  --glb web_tour/guanghua_campus.glb --previews previews
```

- 碰撞資料由建模腳本同步輸出：牆、圍牆、隔間的實心段轉成線段
  （門洞除外），格式 `{"segments": [[x1,y1,x2,y2],...], "spawn": [58,-94]}`（出生點在校門外），
  Blender XY 公尺座標。改模型幾何後必須重新匯出 GLB 與 collision 兩者。
- GLB 匯出排除標籤、相機、燈光與樹木原型物件；貼圖 JPEG 品質 72。
- 建模知識與各棟依據見 [MODELING_NOTES.md](MODELING_NOTES.md)。

## 影片渲染（影片版模型）

- 環境空拍：`guanghua_video.blend` 內建環繞鏡頭（四元數 keyframe，
  勿用 rotation_euler 插值，跨 ±180° 會跳接），900 格／30 秒。
- 穿越機：`fpv_route.py` 定義路徑航點與淨空驗證（建築 footprint＋樹木，
  `python3 fpv_route.py` 須 CLEARANCE_BAD=0）；`fpv_camera.py` 沿樣條生成
  banking 鏡頭（roll 上限 26°、四元數、結尾轉向校園中心），1800 格／60 秒，
  `--preview` 先出關鍵幀截圖驗證再正式渲染。
- GPU 渲染 `render_videos_gpu.sh`：4 張卡平行分格、Cycles 16 samples＋OIDN，
  1920×1080／30fps；配樂 Lyria 生成後以 ffmpeg 裁切、淡入淡出、loudnorm
  -14 LUFS 混入，靜音版與配樂版各一份。合成後逐格影像差驗證無跳接尖峰。

## 本機執行遊戲

純靜態、相對路徑；`fetch` 不能用 `file://`，需 http server：

```bash
cd game && python3 -m http.server 8000
# 開 http://localhost:8000/（預設走入校門外起點；#game 直接開打、#orbit 環視、#walk 走入）
```

## 打包單檔（離線／Drive 分享）

```bash
python3 build_single.py            # 輸出 ../光華國中校園立體檢視器.html
python3 build_single.py --glb 新模型.glb --collision collision.json --out 輸出.html
```

單檔把 CSS、Three.js、game.js 內嵌，GLB 以 base64 注入
`window.__GLB_B64__`、碰撞注入 `window.__COLLISION__`；
`game.js` 偵測到注入就用，沒有才 fetch 外部檔（Pages 模式）。
`collision.json` 可缺，缺了用內建校園邊界矩形 fallback（`FALLBACK_SEGMENTS`）。

## 部署 GitHub Pages

- repo `main` 分支根目錄即網站根目錄，push 後 Pages 自動更新：
  https://chihhsiangchien.github.io/guanghua-campus-game/
- 更新模型流程：建模專案匯出新 GLB＋collision → 覆蓋 repo 同名檔 →
  需要時跑 `build_single.py` 更新單檔 → commit＋push →
  等 Pages built 後 curl 驗證首頁與 GLB 皆 200。
- 不進 repo：教室配置圖、照片原檔、憑證、個人資料。

## 驗證方法

- 模型：匯出腳本的俯視與局部截圖對照照片（左照片、右渲染的對照圖在建模專案）。
- 碰撞／路徑：用 `collision.json` 線段做圓形推擠模擬，
  檢查關鍵路徑（校門→風雨走廊→忠孝穿堂→光華園）零阻擋、建築 footprint 全擋，
  以及往圍牆外移動被擋。
- 遊戲：headless Chrome 載入實測——進遊戲、任務推進、開寶箱、敵人生成、
  Boss、升級、音樂開關、iPad 版面，page errors 為 0。
  除錯把手 `window.__game`（mode、player、slimes、chests、adv、
  spawnAt、openChest 等）供自動化驗證。
- 效能與觸控：一整屏不捲動、100dvh＋safe-area、`touch-action:none`、
  DPR 上限 2、deltaTime 上限 0.05、粒子池 900 顆；
  模式切換／暫停／升級時清空輸入狀態。

## 檔案結構

| 檔案 | 說明 |
|---|---|
| `index.html` | 頁面、HUD、任務面板、開始／暫停／升級／勝利／結束畫面 |
| `game.js` | 全部邏輯：場景、檢視模式、控制、碰撞、敵人 AI、任務／寶箱／Boss、音樂音效、存檔 |
| `style.css` | 樣式（iPad 觸控、大按鈕） |
| `vendor/` | Three.js r147（MIT），無 CDN、離線可跑 |
| `guanghua_campus.glb` | 校園模型（約 15 MB） |
| `collision.json` | 碰撞線段與出生點 |
| `build_single.py` | 打包單檔 HTML |
| `docs/` | 知識文件與 README 截圖 |
