# TheCity — 風格化 3D 城市模擬

以 **TypeScript + React 19 + Three.js + Zustand + Tailwind CSS** 打造的瀏覽器端 3D 城市建設與交通模擬遊戲。專案採用**純 TypeScript 模擬核心（`src/sim`）**與 **Three.js 渲染引擎（`src/engine`）**分離架構，支援自由曲線道路、多樣式橋梁與隧道、海陸空大眾運輸、動態天氣與潮汐、災害與緊急勤務派遣、AI 代理市長，以及真實世界高程地形匯入。

---

## 核心特色

### 1. 自由曲線道路、多樣式橋梁與隧道
- **多元道路類型**：雙線道路、四線大道、高架橋、立體匝道、水下／山嶺隧道、捷運軌道，並支援單行道、轉向管制與「自動修路」路口平滑／拓撲修復。
- **多樣式跨水橋梁**：支援斜張橋、吊橋、拱橋、繫桿拱橋、桁架橋、懸臂橋、脊背橋、木造廊橋與**雙葉開合橋（Bascule Drawbridge）**——船隻接近時會自動開啟橋葉放行，通過後平順閉合。
- **立體地形互動**：支援地形抬升／降低／整平／平滑、道路自動整地與地基銜接。

### 2. 海陸空多模式交通與通勤模擬
- **細緻車流與路口號誌**：轎車、休旅車、計程車、貨車、油罐車、垃圾車、公車、機車、腳踏車與行人，具備跟車模型（IDM）、防回堵、感應式紅綠燈與停車場（平面／立體）進出停車機制。
- **大眾運輸與通勤分析**：可自訂公車路線與發車間隔、建置捷運線、渡輪碼頭、空中纜車、直升機坪與模組化機場（跑道、航廈、塔台、綜合機場），並提供即時通勤統計與路徑分析面板。

### 3. 都市分區、公共設施與市政經濟
- **R/C/I 分區與建築成長**：住宅、商業、工業三種分區與 1–5 級建築（含超高層摩天大樓），依地價、水電、公共服務與交通可及性自然成長或衰退。
- **水電環保與市政設施**：火力／太陽能／水力／核能等發電廠、水塔／抽水井／海水淡化廠／淨水廠、焚化爐、警局、消防局、診所／醫院、學校／大學、公園、商場、巨蛋體育館（含活動排程與人潮聚集）與市政廳。
- **財政、里程碑與市政政策**：可調整各分區稅率、查看收支明細、解鎖城市里程碑與切換市政政策（如免費大眾運輸等）。

### 4. 動態天氣、災害事件與緊急救援
- **12 種天氣與晝夜循環**：晴朗、多雲、毛毛雨、降雨、雷雨、冰雹、濃霧、降雪、暴風雪、強風、太陽雨、熱浪；含動態積雪、地表積水淹路、海洋潮汐與 HDR 光影模式。
- **事件與災害系統**：建築火災、車禍（含物理碰撞偵測）、治安事件，以及強震、強颱、野火、龍捲風、火山噴發與岩漿流動。支援消防車、救護車、警車自動／手動派遣、徒步救援隊與傷患送醫流程。

### 5. 真實世界地形匯入與 AI 代理市長
- **實景地形建城**：內建互動式世界地圖選點器與地名搜尋，可直接抓取真實世界高程（DEM）生成地形。
- **AI 代理市長**：可開啟全自動城市規劃代理，依策略（平衡發展、綠能生態、工業繁榮、捷運導向等）自主修路、劃區、建設水電與因應災害。
- **存檔與匯出**：支援瀏覽器本機存檔管理與 JSON 存檔匯入／匯出。

---

## 技術架構

- **前端框架**：React 19、TypeScript 5.8、Tailwind CSS v4、Lucide Icons
- **3D 渲染**：Three.js（r176），結合 CC0 GLB/GLTF 外部模型庫（含共用貼圖去重快取）與程序化幾何／材質
- **狀態管理**：Zustand 5
- **建置與測試**：Vite 6、Vitest 3

### 目錄結構

```text
src/
├── sim/            # 純 TypeScript 模擬核心（無瀏覽器 / Three.js 依賴，可直接於 Node 測試）
│   ├── road/       # 貝茲曲線道路拓撲、車道圖、高程與橋梁剖面、交通規則
│   ├── traffic/    # 車流、通勤規劃、公車營運、行人、船隻、航機、纜車、停車
│   ├── zoning/     # 地塊生成、R/C/I 分區與建築成長/衰退
│   ├── services/   # 公共設施、水電覆蓋與經濟財政系統
│   ├── realworld/  # 實景城市預設、OSM/Overpass 解析與 DEM 轉換
│   └── ai/         # AI 代理市長
├── engine/         # Three.js 場景、攝影機、光影、道路/建築/車輛/天氣/災害渲染與音效
├── assets/         # 外部 GLB/GLTF 模型載入器、程序化建築與貼圖工廠
└── ui/             # React HUD、工具列、檢視面板、財政/通勤/公車/存檔/世界地圖選點 UI
public/
└── models/         # 第三方 CC0 / 開源 3D 模型與貼圖資產
```

---

## 快速開始

### 環境需求
- Node.js 18+ 與 npm

### 安裝依賴
```bash
npm install
```

### 啟動本地開發伺服器
```bash
npm run dev
```
啟動後請於瀏覽器開啟 `http://localhost:8888`（預設固定埠號 `8888`）。

### 執行單元測試
```bash
npm test
```
或進入監看模式：
```bash
npm run test:watch
```

### 正式建置與預覽
```bash
npm run build
npm run preview
```

---

## 授權與第三方資源

本專案原始程式碼採用 **MIT License** 授權；專案內嵌之第三方 3D 模型、貼圖，以及線上串接之地圖圖磚、地名查詢與高程（DEM）圖資，皆各自遵守原授權條款。完整清單與出處請參閱 [LICENSE](LICENSE) 與 [public/models/LICENSE_CC0.txt](public/models/LICENSE_CC0.txt)：

- **3D 模型與貼圖**：
  - [KayKit — City Builder Bits 1.0](https://github.com/KayKit-Game-Assets/KayKit-City-Builder-Bits-1.0)（CC0 1.0）
  - [Kenney 3D Asset Packs & Starter Kits](https://kenney.nl/assets)（CC0 1.0）
  - 開源航空器模型（[amvlab/aircraft-models](https://github.com/amvlab/aircraft-models)、[srcejon/sdrangel-3d-models](https://github.com/srcejon/sdrangel-3d-models)）
- **地圖圖磚與高程圖資**：
  - [AWS Open Data — Terrain Tiles (Mapzen Terrarium DEM)](https://registry.opendata.aws/terrain-tiles/)
  - [OpenStreetMap & Nominatim](https://www.openstreetmap.org/copyright)（© OpenStreetMap contributors，ODbL 1.0）
  - Esri ArcGIS Online Basemaps（`World_Imagery`、`World_Topo_Map`，© Esri 及資料貢獻者）
