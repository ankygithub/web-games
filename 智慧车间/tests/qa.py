# -*- coding: utf-8 -*-
# 智慧车间 · 无头 QA（Python Playwright / webapp-testing）
# 用法：python tests/qa.py --round 1|2   （依赖本地 8017 服务器已启动）
import sys, os, json, time
from playwright.sync_api import sync_playwright

BASE = 'http://localhost:8017/'
SHOTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots')
os.makedirs(SHOTS, exist_ok=True)
ROUND = '1'
if '--round' in sys.argv:
    ROUND = sys.argv[sys.argv.index('--round') + 1]

results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('  [PASS] ' if ok else '  [FAIL] ') + name + (('  ' + str(detail)) if detail else ''))

def collect(page, label):
    return {
        'console_errors': [c.text for c in page.context.on_console_errors if c],
        'page_errors': page.context.page_errors,
    }

from PIL import Image
def px_stats(path):
    im = Image.open(path).convert('RGB')
    px = list(im.getdata())
    n = len(px)
    mean = tuple(sum(c[i] for c in px) // n for i in range(3))
    lum = sum(mean) / 3 / 255
    uniq = len(set(px))
    bright = sum(1 for c in px if sum(c) / 3 > 200) / n
    green = sum(1 for r, g, b in px if g > 150 and r < 130 and b < 130) / n
    red = sum(1 for r, g, b in px if r > 90 and r > g * 1.6 and b < 110) / n
    return {'mean': mean, 'lum': round(lum, 3), 'uniq': uniq, 'bright': round(bright, 4), 'green': round(green, 4), 'red': round(red, 4)}

def run(playwright):
    errs = {'console': [], 'page': []}
    # 工作区验证过的 swiftshader 软渲染配置（缺少会丢 WebGL 上下文）
    b = playwright.chromium.launch(headless=True, args=['--enable-unsafe-swiftshader', '--use-gl=angle', '--disable-gpu-sandbox'])
    page = b.new_page(viewport={'width': 1280, 'height': 800})
    page.on('console', lambda m: errs['console'].append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errs['page'].append(str(e)))

    print('=== 智慧车间 QA 第 %s 轮 ===' % ROUND)

    # 1) 加载
    page.goto(BASE, wait_until='load')
    page.wait_for_selector('#app canvas', timeout=20000)
    page.wait_for_timeout(1500)  # 等渲染循环启动
    check('页面加载：canvas 存在', True)
    check('无控制台错误', not errs['console'], errs['console'][:3])
    check('无页面异常', not errs['page'], errs['page'][:3])

    diag = page.evaluate('window.__diag ? window.__diag.errors : []')
    check('__diag 无错误', len(diag) == 0, diag[:3])

    # 2) 引擎与模块
    rev = page.evaluate('window.THREE ? THREE.REVISION : null')
    check('Three r152', int(rev) == 152, 'got ' + str(rev))
    st_count = page.evaluate('window.__ws && window.__ws.sim.stations.length')
    check('工位数 = 10', st_count == 10, 'got ' + str(st_count))

    # 3) 动态：托盘在移动，产量已产生（软件渲染较慢，轮询等待首个产出）
    page.wait_for_timeout(2500)
    p1 = page.evaluate('[__ws.sim.metrics.production, __ws.sim.metrics.oee]')
    for _ in range(8):
        if p1[0] > 0:
            break
        page.wait_for_timeout(1000)
        p1 = page.evaluate('[__ws.sim.metrics.production, __ws.sim.metrics.oee]')
    check('产量已产生', p1[0] > 0, 'prod=%d oee=%.2f time=%.1f' % (p1[0], p1[1], page.evaluate('__ws.Env.time')))
    check('OEE 在 [0,1]', 0 <= p1[1] <= 1, '%.2f' % p1[1])

    move = page.evaluate('(() => { const ps = window.WS.Conveyor.pallets; return ps.map(p => ({x: p.obj.position.x, z: p.obj.position.z})); })()')
    page.wait_for_timeout(1200)
    move2 = page.evaluate('(() => { const ps = window.WS.Conveyor.pallets; return ps.map(p => ({x: p.obj.position.x, z: p.obj.position.z})); })()')
    maxd = max((abs(a['x'] - b['x']) + abs(a['z'] - b['z']) for a, b in zip(move, move2)), default=0)
    check('托盘在移动', maxd > 0.05, 'max_disp=%.3f' % maxd)

    # 4) 像素回读 + 截图
    shot1 = os.path.join(SHOTS, 'qa%s_default.png' % ROUND)
    page.screenshot(path=shot1, full_page=False)
    s1 = px_stats(shot1)
    check('画面非空白(色数>200)', s1['uniq'] > 200, s1)
    check('有绿色状态灯像素', s1['green'] > 0.0002, s1)

    # 5) 确定性：seed=1 两次一致，seed=2 不同（显式推进 120s 覆盖首故障）
    def alarm_seq(seed, seconds=120):
        pg = b.new_page(viewport={'width': 1280, 'height': 800})
        e2 = {'c': [], 'p': []}
        pg.on('console', lambda m: e2['c'].append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: e2['p'].append(str(e)))
        pg.goto(BASE + '?seed=%d' % seed, wait_until='load')
        pg.wait_for_selector('#app canvas', timeout=20000)
        seq = pg.evaluate('''(() => {
          const s = [];
          for (let i = 0; i < %d; i++) {
            __ws.sim.tick(0.1);
            const a = __ws.sim.alarms.map(x => x.id).join(',');
            if (a) s.push(a);
          }
          return { seq: s.slice(0, 6), alarms: __ws.sim.alarms.length };
        })()''' % (seconds * 10))
        pg.close()
        return seq

    a1 = alarm_seq(1)
    a1b = alarm_seq(1)
    a2 = alarm_seq(2)
    check('同 seed 逐位可复现', a1['seq'] == a1b['seq'], str(a1['seq']))
    check('不同 seed 序列不同', a1['seq'] != a2['seq'], 's1=%s s2=%s' % (a1['seq'][:1], a2['seq'][:1]))

    # 6) probe 断言汇总
    probes = page.evaluate('''(() => {
      const out = {};
      for (const k of ['Sim','Floor','Stations','Conveyor','AGV','Board','Alarm','Post','Controls','HUD','Label','Detail']) {
        if (window.WS && WS[k] && WS[k].probe) {
          const r = WS[k].probe();
          out[k] = Object.values(r.asserts).every(Boolean);
        }
      }
      return out;
    })()''')
    all_probe = True
    for k, v in probes.items():
        if not v: all_probe = False
    check('全模块 probe 通过', all_probe, str(probes))

    # 7) 点击详情（投影坐标 + 真实鼠标点击）
    click_res = page.evaluate('''(() => {
      const cam = window.__ws.camera;
      const n = WS.Layout.line.find(x => x.id === 'cnc1');
      const v = new THREE.Vector3(n.pos[0], 1.5, n.pos[2]).project(cam);
      return { x: (v.x + 1) / 2 * window.innerWidth, y: (-v.y + 1) / 2 * window.innerHeight };
    })()''')
    page.mouse.click(click_res['x'], click_res['y'])
    page.wait_for_timeout(400)
    detail_visible = page.evaluate('document.querySelector(".ws-detail") && document.querySelector(".ws-detail").style.display !== "none"')
    check('点击设备弹出详情卡', detail_visible, str(click_res))
    detail_title = page.evaluate('document.querySelector(".ws-detail-title") ? document.querySelector(".ws-detail-title").textContent : ""')
    page.keyboard.press('Escape')
    page.wait_for_timeout(200)
    detail_hidden = page.evaluate('!document.querySelector(".ws-detail") || document.querySelector(".ws-detail").style.display === "none"')
    check('Esc 关闭详情卡', detail_hidden)

    # 8) 故障注入 → 告警 + 红光（聚焦到故障站，保证光柱在视野内）
    page.evaluate('''(() => {
      __ws.injectFault("qc");
      const n = WS.Layout.line.find(x => x.id === "qc");
      __ws.Controls.target.set(n.pos[0], 1, n.pos[2]);
      __ws.Controls.radius = 10;
      __ws.Controls.phi = 1.0;
      __ws.Controls.theta = 0.9;
    })()''')
    page.wait_for_timeout(800)
    beam_visible = page.evaluate('__ws.scene ? (function(){ const bs = Array.from(WS.Alarm.beams.values()); return bs.some(b => b.visible); })() : false')
    shot2 = os.path.join(SHOTS, 'qa%s_fault.png' % ROUND)
    page.screenshot(path=shot2, full_page=False)
    s2 = px_stats(shot2)
    alarm_count = page.evaluate('__ws.sim.alarms.length')
    check('注入故障后告警数增加', alarm_count > 0, 'alarms=%d' % alarm_count)
    check('故障光柱已显示', beam_visible)
    check('故障时有红色像素(光柱)', s2['red'] > 0.0005, s2)

    # 9) URL 参数与暂停
    q = page.evaluate('__ws.quality.level')
    check('默认质量档已应用', q in ('low', 'medium', 'high'), q)
    page.evaluate('__ws.setPaused(true)')
    t0 = page.evaluate('__ws.Env.time')
    page.wait_for_timeout(800)
    t1 = page.evaluate('__ws.Env.time')
    check('暂停后时间冻结', abs(t1 - t0) < 0.001, '%.3f -> %.3f' % (t0, t1))
    page.evaluate('__ws.setPaused(false)')

    # 11) 第二轮：设计对齐专项（FR/NFR）
    if ROUND == '2':
        # NFR-2 零资产：无外部资源请求（全部本地）
        ext = page.evaluate('performance.getEntriesByType("resource").map(r=>r.name).filter(n=>!/^http:\/\/localhost:8017/.test(n))')
        check('NFR-2 零外部资源', len(ext) == 0, str(ext[:3]))

        # FR-3 AGV 巡线动画
        a1 = page.evaluate('[WS.AGV.obj.position.x, WS.AGV.obj.position.z]')
        page.wait_for_timeout(1200)
        a2 = page.evaluate('[WS.AGV.obj.position.x, WS.AGV.obj.position.z]')
        check('FR-3 AGV 巡线移动', (a2[0] - a1[0]) ** 2 + (a2[1] - a1[1]) ** 2 > 0.01, '%s -> %s' % (a1, a2))

        # FR-5 看板大屏刷新（_last 时间戳前进）
        b1 = page.evaluate('WS.Board._last')
        page.wait_for_timeout(900)
        b2 = page.evaluate('WS.Board._last')
        check('FR-5 看板大屏周期刷新', b2 > b1, '%.2f -> %.2f' % (b1, b2))

        # FR-7 设备铭牌可见
        labels = page.evaluate('Array.from(document.querySelectorAll(".ws-label")).filter(e => e.style.display !== "none").length')
        check('FR-7 铭牌已显示', labels > 0, 'visible=%d' % labels)

        # FR-9 质量档切换（另开页面）
        for qv in ('low', 'high'):
            pg = b.new_page(viewport={'width': 1280, 'height': 800})
            pg.goto(BASE + '?q=%s' % qv, wait_until='load')
            pg.wait_for_selector('#app canvas', timeout=20000)
            pg.wait_for_timeout(500)
            lv = pg.evaluate('__ws.quality.level')
            check('FR-9 质量档 ?q=%s 生效' % qv, lv == qv, lv)
            pg.close()

        # FR-10 启动即暂停（?paused=1）
        pg = b.new_page(viewport={'width': 1280, 'height': 800})
        pg.goto(BASE + '?paused=1', wait_until='load')
        pg.wait_for_selector('#app canvas', timeout=20000)
        pg.wait_for_timeout(400)
        check('FR-10 ?paused=1 启动即暂停', pg.evaluate('__ws.Env.paused') is True)
        pg.close()

        # FR-2 状态灯颜色随状态切换（fault → 红）
        page.evaluate('''(() => { __ws.sim.reset(); __ws.injectFault("cnc2"); })()''')
        page.wait_for_timeout(500)
        lamp = page.evaluate('''(() => {
          const g = WS.Stations.map.get("cnc2");
          const c = g.userData.lamp.material.color;
          return "#" + c.getHex().toString(16).padStart(6, "0");
        })()''')
        check('FR-2 故障站状态灯变红', lamp in ('#ff5d5d', '#ff5d5d'), lamp)
        page.evaluate('__ws.sim.reset()')

        # NFR 全局位置无 NaN
        nan = page.evaluate('''(() => {
          let bad = [];
          __ws.scene.traverse(o => { if (o.position && !isFinite(o.position.x + o.position.y + o.position.z)) bad.push(o.name || "?"); });
          return bad;
        })()''')
        check('NFR 场景无 NaN 位置', len(nan) == 0, str(nan[:5]))

        # HUD 数据实时刷新（产量严格递增，轮询最多 5s）
        h1 = page.evaluate('document.querySelector(".ws-hud-metrics b[data-k=prod]").textContent')
        h2 = h1
        for _ in range(5):
            page.wait_for_timeout(1000)
            h2 = page.evaluate('document.querySelector(".ws-hud-metrics b[data-k=prod]").textContent')
            if h1 != h2:
                break
        check('FR-5 HUD 数据实时刷新', h1 != h2, '%s -> %s' % (h1, h2))

    # 10) 控制台最终复核 + 保存
    check('最终无控制台错误', not errs['console'] and not errs['page'], errs['console'][:3] + errs['page'][:3])

    page.close()
    b.close()

    fails = [r for r in results if not r[1]]
    print('\n=== 结果：%d/%d 通过 ===' % (len(results) - len(fails), len(results)))
    for n, ok, d in results:
        print(('  PASS ' if ok else '  FAIL ') + n)
    if fails:
        print('\n失败项：')
        for n, ok, d in fails:
            print('  - ' + n + '  ' + str(d))
    return len(fails) == 0

with sync_playwright() as p:
    ok = run(p)
    sys.exit(0 if ok else 1)
