# IIoT 產線安燈看板（Andon Dashboard）

[![CI](https://github.com/m10118003/endfield-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/m10118003/endfield-dashboard/actions/workflows/ci.yml)

一套貼近真實製造現場（如自行車零組件組裝產線）的 **IIoT 產線安燈監控與操作看板**。以 **Functional Core, Imperative Shell** 思維打造，涵蓋分段生產軌跡、三班制跨日狀態機、跨分頁即時同步、離線佇列冪等補傳、亮暗雙主題與中英文即時切換。

- **Live Demo**：[https://m10118003.github.io/endfield-dashboard/](https://m10118003.github.io/endfield-dashboard/)（於網址加上 `?sim=1` 即可於生產環境啟用左下角模擬控制台，例：`https://m10118003.github.io/endfield-dashboard/?sim=1#/operator`）
- **雙模式路由**：
  - `#/operator`（預設）：產線平板操作端，含機型換線、右下角 6 大異常問題回報 FAB 與「另開大螢幕看板」入口。
  - `#/board`：大螢幕嚴格唯讀看板，隱藏所有寫入控制與 FAB，僅呈現頂部異常橫幅、3 張核心 KPI 與分段軌跡圖。

---

## 核心架構亮點

### 1. 分段生產軌跡模型（Segmented Production Trajectory）
捨棄傳統 Demo「準時開班、整班單一節拍固定上限」的失真假設，改以半開區間 `ProductionSegment[]`（`STANDBY | PRODUCTION | CHANGEOVER`）記錄班內每段作業：
- **未準時開班（`STANDBY`）與換線整備（`CHANGEOVER`）**：目標線呈水平段（增量為 `0`），不誤判掉拍。
- **班中換型不回溯歷史**：封存當前區段 `endTime = simNow`，後續以新機型節拍（`5s / 10s / 15s / 30s / 60s`）計算斜率。
- **非預期異常（`ALERT`）目標線照常爬升**：如實放大掉拍落差，符合工廠 OEE 精神。
- **ECharts 6 軌跡視覺化**：固定整班 8 小時 `time` X 軸（確保不同節拍斜率與不均勻換型時間點幾何準確），同步繪製分段目標虛線、班末淡色預估虛線、實際累計實線、換線 `markArea`、換型／異常垂直 `markLine` 與掉拍警示區間；採全面水平閱讀標記（`rotate: 0`）、密集換型 Greedy Anti-Overlap 防碰撞、換線整備圖例色塊與 `< 30m` 文字去重，並搭配底部橫向「本班事件軸」Chip 列與分鐘級 Tooltip。

### 2. 時間戳驅動防漂移與跨日三班制狀態機
- **抗背景節流漂移（`src/domain/simClock.ts`）**：所有目標與實際產出由時間戳推導，計時器僅觸發 1Hz 重繪；`1x / 10x / 30x / 60x` 採錨點重算不跳時，分頁休眠回來透過 `visibilitychange` 立即執行 `catchUp()`。
- **固定 `+08:00` 半開區間班別日曆（`src/domain/shiftCalendar.ts`）**：生產日從 `08:00` 起算，完整驗證 `23:59:59.999 → 00:00:00.000` 跨日、跨月、跨年與閏年邊界。
- **5 狀態 Discriminated Union（`src/domain/lineStateMachine.ts`）**：`STANDBY | RUNNING | CHANGEOVER | ALERT | SHIFT_ENDED` 搭配 `assertNever` 窮舉檢查；支援多筆並發 `activeAlerts`（僅至少一筆 `stopsLine: true` 時才進入 `ALERT` 並計入停機），跨班未解除安燈自動帶入下一班（`carriedOver: true`）。

### 3. 雙頻道跨分頁同步與離線冪等佇列
- **雙頻道分流（`src/services/sync/`）**：`andon:data`（受模擬斷線影響，傳遞伺服端安燈推播）與 `andon:control`（不受斷線影響，維持時鐘、網路狀態與 `HELLO → STATE_SNAPSHOT` 握手），搭配 Envelope v1 型別守衛與 LWW `(sentAt, senderId)` 衝突處理。
- **離線容錯佇列（`src/services/offline/`）**：`safeStorage` 具備 JSON 損毀隔離（`*.corrupt`）與 Quota 防護；`OfflineQueue` 實作 FIFO 保序、同 `idempotencyKey` 去重、指數退避 + ±20% jitter、Web Locks 互斥 flush（非 Secure Context 自動退化）、`online`/`visibilitychange` 自動補傳，超過 8 次失敗轉 `failed` 並支援手動重送。
- **Adapter 介面分層（`src/services/productionAdapter.ts`）**：UI 與 `AndonStore` 只依賴抽象介面，完整隔離 `MockProductionAdapter` 與未來擴充的 `WebSocketProductionAdapter` / `RestProductionAdapter` Stub。

### 4. 雙主題視覺系統、中英文切換與大螢幕單屏自適應
- **雙主題（`src/theme/ThemeProvider.tsx`）**：支援 **Industrial Dark（戰情深色）** 與 **Daylight High-Contrast（高對比亮色）**，透過 Tailwind CSS v4 OKLCH 語意色票與安燈狀態變數，三方同步 `<html>`、ECharts Canvas 主題與 Sonner 通知。
- **中英文 i18n（`src/i18n/`）**：基於 `i18next` + `react-i18next` 嚴格型別定義，支援 `zh-TW` / `en` 一鍵切換，涵蓋全站 UI、6 大工廠異常、換班交接摘要、Toast 與 ECharts Canvas 內部文案即時重繪。各分頁主題與語系獨立持久化於 `localStorage`。
- **2K / 1080p 單屏零捲軸與 TV 倍率（`src/theme/DisplayScaleProvider.tsx`）**：支援 Top Bar 一鍵切換 `100% / 125% / 150% TV` 顯示倍率與 `ResizeObserver` 圖表等比縮放；桌機版採 `h-dvh` 單屏自適應 Flex 佈局搭配常駐固定高度 `AlertBanner` 與 `scrollbar-gutter: stable`，確保 1080p / 2K 零垂直捲軸且解除異常／開關右側面板零版面跳動（Zero Layout Shift）。

---

## 雙分頁展示腳本（Live Demo Walkthrough）

1. **開啟操作端與大螢幕看板**：進入 `#/operator`（預設載入早班 `12:30` 多機型真實軌跡範本），點擊右上角「**另開大螢幕看板**」開啟 `#/board` 並排檢視。
2. **雙分頁即時安燈聯動**：在 `#/operator` 點擊右下角「**問題回報**」FAB → 選擇「**機台／設備異常**」送出 → 觀察 `#/board` 立即切換為紅色停線橫幅、脈動紅燈並在 ECharts 畫出垂直異常線；點擊「**解除異常**」後立即回復綠燈生產。
3. **離線暫存與冪等補傳**：展開左下角 **Simulator 模擬控制台** → 點擊「**模擬斷線**」→ 透過 FAB 送出「**缺料／供料異常**」觀察 `OFFLINE · 待送 1 筆` 樂觀更新 → 點擊「**恢復連線**」驗證佇列自動清空且無重複紀錄。
4. **班中換型斜率轉折與換班結算**：點擊 Simulator「**模擬班中換型（+10m 換線）**」觀察水平換線段與新節拍斜率變化；再點「**倒數 5 秒換班**」自動彈出含各機型分段明細的換班交接摘要。
5. **雙主題與雙語切換**：點擊 Top Bar 右側切換「**高對比亮色 / 戰情深色**」與「**繁中 / EN**」，確認雙分頁可獨立維持不同主題（例如大螢幕深色、平板亮色）且圖表文字即時更新。

---

## 技術棧與目錄結構

- **核心框架**：React 19、TypeScript 7、Vite 8、Tailwind CSS v4、Shadcn UI（Radix）、ECharts 6（`echarts-for-react` 按需註冊）、`react-i18next`、Sonner、Lucide Icons
- **測試與品質**：Vitest 5、Testing Library、V8 Coverage、Oxlint、GitHub Actions CI/CD

```text
src/
├─ app/           # 自製 Hash Router（#/operator, #/board）與 ?sim=1 解析
├─ charts/        # ECharts 6 按需註冊（ComposeOption）與雙主題色票 Token
├─ components/    # Shadcn UI 基礎元件與 TopBarControls（倍率／語系／主題切換）
├─ domain/        # 純函式核心：shiftCalendar、simClock、trajectory、lineStateMachine
├─ features/
│  ├─ board/      # ECharts 分段軌跡圖（buildTrajectoryOption）、ShiftEventTimeline、KPI 卡片、常駐 AlertBanner
│  ├─ operator/   # 右下角 6 大異常問題回報 FAB 與 Sheet
│  └─ simulator/  # 左下角可收合 Simulator 模擬控制台
├─ i18n/          # i18next 設定、TypeScript 型別宣告與 zh-TW / en 語系檔
├─ services/
│  ├─ adapters/   # Mock / WebSocket stub / REST stub ProductionAdapter 實作
│  ├─ offline/    # safeStorage、idempotency（UUID v4 fallback）、OfflineQueue
│  ├─ simulator/  # MockServer（localStorage 持久化與 24h 冪等去重）
│  └─ sync/       # Envelope v1、FakeBroadcastChannel、雙頻道 BroadcastChannelTransport
├─ store/         # AndonStore（useSyncExternalStore + StrictMode 安全重連）
└─ theme/         # ThemeProvider（Dark / Daylight）與 DisplayScaleProvider（100% / 125% / 150% TV）
```

---

## 本機開發與測試指令

> **Windows PowerShell 提醒**：若系統 ExecutionPolicy 限制執行 `.ps1` 腳本，請直接使用 `npm.cmd` 與 `npx.cmd`（無須放寬系統安全原則）。

```bash
# 安裝依賴
npm.cmd ci

# 啟動開發伺服器（DEV 模式自動顯示左下角 Simulator）
npm.cmd run dev

# TypeScript 型別檢查
npm.cmd run typecheck

# 執行完整單元與整合測試（Vitest）
npm.cmd run test:run

# 產生測試覆蓋率報告
npm.cmd run coverage

# Oxlint 靜態檢查
npm.cmd run lint

# 生產環境打包
npm.cmd run build
```

環境變數範本請參考 [`.env.example`](./.env.example)。
