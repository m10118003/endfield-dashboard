import { beforeEach, describe, expect, it } from 'vitest'
import { MemoryStorage } from '@/services/offline/safeStorage'
import { MockServer } from '@/services/simulator/mockServer'
import { FakeBroadcastChannel } from '@/services/sync/syncTransport'
import { AndonStore } from './andonStore'

describe('AndonStore — useSyncExternalStore、跨分頁同步、離線佇列與 Simulator', () => {
  beforeEach(() => {
    FakeBroadcastChannel.resetAll()
  })

  function createPair() {
    let realNow = 1_700_000_000_000
    const serverStorage = new MemoryStorage()
    const server = new MockServer({ storage: serverStorage })
    const channelFactory = (name: string) => new FakeBroadcastChannel(name)

    const operator = new AndonStore({
      role: 'operator',
      storage: new MemoryStorage(),
      server,
      channelFactory,
      realNow: () => realNow,
      autoStart: false,
    })

    const board = new AndonStore({
      role: 'board',
      storage: new MemoryStorage(),
      server,
      channelFactory,
      realNow: () => realNow,
      autoStart: false,
    })

    return {
      operator,
      board,
      server,
      advanceReal: (ms: number) => {
        realNow += ms
      },
      cleanup: () => {
        operator.dispose()
        board.dispose()
      },
    }
  }

  it('新開啟的看板分頁透過 HELLO → STATE_SNAPSHOT 同步操作端狀態，操作端報異常即時同步變紅並可解除', async () => {
    const { operator, board, cleanup } = createPair()

    // 操作端觸發機台異常（停線）
    await operator.raiseAlert({ code: 'EQUIPMENT_FAULT', stationId: 'ST-03', note: '主軸異音' })

    expect(operator.getSnapshot().lineState.status).toBe('ALERT')
    expect(board.getSnapshot().lineState.status).toBe('ALERT')
    expect(board.getSnapshot().lineState.ctx.activeAlerts.some((a) => a.code === 'EQUIPMENT_FAULT')).toBe(
      true,
    )

    // 操作端解除該筆異常 → 雙分頁回到 RUNNING
    const eqAlert = operator
      .getSnapshot()
      .lineState.ctx.activeAlerts.find((a) => a.code === 'EQUIPMENT_FAULT')!
    await operator.resolveAlert(eqAlert.alertId)

    expect(operator.getSnapshot().lineState.status).toBe('RUNNING')
    expect(board.getSnapshot().lineState.status).toBe('RUNNING')
    cleanup()
  })

  it('離線送出 3 筆異常 → 樂觀顯示待送 3 筆 → 恢復連線自動補傳，MockServer 嚴格 3 筆且同步至看板', async () => {
    const { operator, board, server, advanceReal, cleanup } = createPair()

    operator.setOnline(false)
    expect(operator.getSnapshot().isOnline).toBe(false)
    expect(board.getSnapshot().isOnline).toBe(false)

    await operator.raiseAlert({ code: 'MATERIAL_SHORTAGE', stationId: 'ST-01' })
    await operator.raiseAlert({ code: 'QUALITY_HOLD', stationId: 'ST-02' })
    await operator.raiseAlert({ code: 'LINE_STOP', stationId: 'ST-03' })

    expect(operator.getSnapshot().outboxItems).toHaveLength(3)
    expect(server.getProcessedCount()).toBe(0)
    // 操作端已樂觀更新為 ALERT
    expect(operator.getSnapshot().lineState.status).toBe('ALERT')

    // 恢復網路連線並重複觸發 flush
    advanceReal(5_000)
    await operator.setOnline(true)
    await operator.flushOutbox()

    expect(operator.getSnapshot().outboxItems).toHaveLength(0)
    expect(server.getProcessedCount()).toBe(3)
    expect(board.getSnapshot().lineState.status).toBe('ALERT')
    cleanup()
  })

  it('Simulator 一鍵模擬班中換型：自動插入 10 分鐘 CHANGEOVER 水平段並切換下一機型（Q7-A）', () => {
    const { operator, board, cleanup } = createPair()
    const beforeCount = operator.getSnapshot().lineState.ctx.changeoverCount

    operator.simulateMidShiftSwitch()

    const snap = operator.getSnapshot()
    expect(snap.lineState.status).toBe('RUNNING')
    expect(snap.lineState.ctx.changeoverCount).toBe(beforeCount + 1)
    const segs = snap.lineState.ctx.segments
    expect(segs.at(-2)?.kind).toBe('CHANGEOVER')
    expect((segs.at(-2)!.endTime! - segs.at(-2)!.startTime)).toBe(10 * 60_000)
    expect(segs.at(-1)?.kind).toBe('PRODUCTION')
    // 同步至看板端
    expect(board.getSnapshot().lineState.ctx.changeoverCount).toBe(beforeCount + 1)
    cleanup()
  })

  it('Simulator 連續點擊 5 次「模擬班中換型」：每段皆保留合理生產間隔與 10 分鐘換線，絕不擠在同一分鐘', () => {
    const { operator, cleanup } = createPair()

    for (let i = 0; i < 5; i++) {
      expect(operator.simulateMidShiftSwitch()).toBe(true)
    }

    const snap = operator.getSnapshot()
    const prodSegs = snap.lineState.ctx.segments.filter((s) => s.kind === 'PRODUCTION')
    const coSegs = snap.lineState.ctx.segments.filter((s) => s.kind === 'CHANGEOVER')

    // Demo 原有 2 段生產 + 5 次換型 = 7 段生產；原有 1 段換線 + 5 次 = 6 段換線
    expect(prodSegs).toHaveLength(7)
    expect(coSegs).toHaveLength(6)

    for (const co of coSegs) {
      expect(co.endTime! - co.startTime).toBe(10 * 60_000)
    }
    // 連續換型間距至少 30 分鐘（20m 生產 + 10m 換線），且最新機型已推進可見產出斜率
    for (let i = 1; i < prodSegs.length; i++) {
      expect(prodSegs[i]!.startTime - prodSegs[i - 1]!.startTime).toBeGreaterThanOrEqual(30 * 60_000)
    }
    expect(snap.simNow - prodSegs.at(-1)!.startTime).toBeGreaterThanOrEqual(15 * 60_000)
    cleanup()
  })

  it('Simulator 倒數 5 秒換班：強制 1x、5 秒後自動結算 SHIFT_ENDED 並產出分段明細摘要', () => {
    const { operator, advanceReal, cleanup } = createPair()
    operator.setSpeed(30)
    operator.triggerShiftCountdown()

    expect(operator.getSnapshot().clock.speed).toBe(1)
    expect(operator.getSnapshot().countdownSeconds).toBe(5)

    // 前進 5 秒到達班末 → 自動結算並還原原本 30x 倍率
    advanceReal(5_000)
    operator.tick()

    const snap = operator.getSnapshot()
    expect(snap.lineState.status).toBe('SHIFT_ENDED')
    expect(snap.lastSummary).not.toBeNull()
    expect(snap.lastSummary!.segments.length).toBeGreaterThanOrEqual(4)
    expect(snap.clock.speed).toBe(30)
    cleanup()
  })

  it('React 19 StrictMode 雙重 effect（disconnect → connect）後跨分頁同步仍維持暢通', async () => {
    const { operator, board, cleanup } = createPair()
    // 模擬 StrictMode cleanup 後立即 remount
    operator.disconnect()
    operator.connect(false)
    board.disconnect()
    board.connect(false)

    await operator.raiseAlert({ code: 'LINE_STOP', stationId: 'ST-01' })
    expect(board.getSnapshot().lineState.status).toBe('ALERT')
    cleanup()
  })
})
