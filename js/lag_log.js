/**
 * lag_log.js — журнал просадок FPS (диагностика).
 *
 * Работает, пока включён счётчик FPS в настройках. Делит каждый кадр на три части:
 *   код    — симуляция игры (AveloraGame.simulate),
 *   рис    — команды рисования из JS (renderer.render),
 *   прочее — остаток до следующего кадра: видеокарта, браузер, другие программы.
 * Просадка — когда средний FPS за секунду ниже 60% лимита; она пишется в журнал с начала до конца:
 * место, длительность, доли времени, вызовы, треугольники, догрузка моделей, новые шейдеры и текстуры.
 * Клик по счётчику FPS копирует журнал. В консоли: AveloraLag.text().
 * «видеокарта» — сколько мс от начала кадра до момента, когда карта его закончила (метка gl.fenceSync, каждый 10-й кадр).
 * Shift+клик по счётчику — проверка (~40 с): по очереди отключает тени, траву, деревья и т.д. и измеряет каждый вариант.
 * Время реальное (performance.now), как у счётчика FPS: это не игровая логика.
 */
(function () {
    const KEY = 'avelora_lag_log', MAX = 40;
    let list = [];
    try { list = JSON.parse(localStorage.getItem(KEY) || '[]'); if (!Array.isArray(list)) list = []; } catch (e) { list = []; }
    let last = 0, acc = null, ev = null, good = null, tail = null, warm = 0, fr = 0, test = null, report = '';
    try { report = localStorage.getItem(KEY + '_test') || ''; } catch (e) { report = ''; }
    // Рывки: одиночные кадры дольше HITCH_MS на фоне ровной игры (просадка короче секунды в основной журнал не попадает)
    const HITCH_MS = 45, HITCH_MAX = 30;
    let hits = [], pv = null, calm = 0;
    const hitch = (g, dt, sim, draw) => {
        const i = g.renderer.info, c = g.character && g.character.position, s = { tex: i.memory.textures, geo: i.memory.geometries, prog: i.programs ? i.programs.length : 0, x: c ? c.x : 0, z: c ? c.z : 0, a: g.cameraAngle || 0, sim, draw };
        if (pv && dt > HITCH_MS && calm > 20) {
            hits.push(new Date().toLocaleTimeString('ru-RU') + ' ' + (g.location ? g.location.id : '') + ' (' + Math.round(s.x) + '; ' + Math.round(s.z) + ') кадр ' + Math.round(dt) + ' мс: код ' + r1(pv.sim) + ', рис ' + r1(pv.draw) +
                (s.tex > pv.t0 ? ', новых текстур ' + (s.tex - pv.t0) : '') + (s.geo > pv.g0 ? ', сеток ' + (s.geo - pv.g0) : '') + (s.prog > pv.p0 ? ', шейдеров ' + (s.prog - pv.p0) : '') +
                (Math.hypot(s.x - pv.x, s.z - pv.z) > 0.02 ? ', бег' : '') + (Math.abs(s.a - pv.a) > 0.01 ? ', поворот' : '') + (window.AveloraWarm && window.AveloraWarm.left() ? ', в подготовке ' + window.AveloraWarm.left() : ''));
            if (hits.length > HITCH_MAX) hits.shift();
        }
        calm = dt > HITCH_MS ? Math.min(calm, 15) : calm + 1;
        // t0/g0/p0 — счётчики на начало этого кадра: прирост относится к кадру, который только что закончился
        s.t0 = pv ? pv.tex : s.tex; s.g0 = pv ? pv.geo : s.geo; s.p0 = pv ? pv.prog : s.prog; pv = s;
    };
    const blank = () => ({ t: 0, n: 0, sim: 0, draw: 0, max: 0, gpu: 0, gn: 0 });
    const r1 = v => Math.round(v * 10) / 10;
    const store = () => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch (e) { /* без хранилища — только в памяти */ } };
    const state = g => {
        const i = g.renderer.info, A = window.AveloraAssets, c = g.character && g.character.position;
        return { prog: i.programs ? i.programs.length : 0, tex: i.memory.textures, geo: i.memory.geometries, calls: i.render.calls, tri: Math.round(i.render.triangles / 1000),
            load: A && A.stats ? A.stats().pending : 0, water: !!(g.water && g.water.water && g.water.water.visible && g.water.water.mirrorActive), x: c ? Math.round(c.x) : 0, z: c ? Math.round(c.z) : 0, loc: g.location ? g.location.id : '' };
    };
    // Метка в очереди видеокарты: done(мс) — когда карта дошла до конца этого кадра. fast — частый опрос (только на время проверки).
    const chan = new MessageChannel(); let waits = [];
    chan.port1.onmessage = () => { const w = waits; waits = []; w.forEach(f => f()); };
    const fence = (g, t0, fast, done) => {
        const gl = g.renderer.getContext(); if (!gl.fenceSync) return;
        const q = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); if (!q) return; gl.flush();
        const again = () => { if (fast) { waits.push(poll); chan.port2.postMessage(0); } else setTimeout(poll, 1); };
        const poll = () => {
            const dt = performance.now() - t0;
            if (gl.getSyncParameter(q, gl.SYNC_STATUS) === gl.SIGNALED) { gl.deleteSync(q); done(dt); } else if (dt > 1000 || gl.isContextLost()) gl.deleteSync(q); else again();
        };
        again();
    };
    // Скорость самой карты (чистый счёт, млрд операций в секунду): сразу после игрового кадра и после секунды разгона.
    // Большая разница — драйвер держит карту на низкой частоте, пока идёт игра.
    const bench = () => {
        const c = document.createElement('canvas'); c.width = 2048; c.height = 1024;
        const gl = c.getContext('webgl2', { powerPreference: 'high-performance', antialias: false }); if (!gl) return null;
        const P = gl.createProgram(), add = (t, src) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); gl.attachShader(P, o); };
        add(gl.VERTEX_SHADER, '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}');
        add(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;uniform float s;uniform int n;out vec4 o;void main(){vec4 a=vec4(gl_FragCoord.xy*.001,s,1.),b=vec4(1.0001,.9999,1.0002,.9998);for(int i=0;i<n;i++){a=a*b+b.yzwx;b=b*a.wxyz*.0001+a*.0003;}o=a+b;}');
        gl.linkProgram(P); if (!gl.getProgramParameter(P, gl.LINK_STATUS)) return null;
        gl.useProgram(P); const us = gl.getUniformLocation(P, 's'), un = gl.getUniformLocation(P, 'n'), px = new Uint8Array(4);
        const run = n => { const t = performance.now(); gl.uniform1i(un, n); gl.uniform1f(us, t % 7); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return 2048 * 1024 * n * 24 / Math.max(0.1, performance.now() - t) / 1e6; };
        run(1);
        return {
            go() {
                const a = []; for (let i = 0; i < 3; i++) a.push(run(400));
                let best = 0; const t = performance.now(); while (performance.now() - t < 1200) best = Math.max(best, run(400));
                const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext();
                return Math.round(a.sort((p, q) => p - q)[1]) + ' → ' + Math.round(best) + ' млрд операций/с (сразу после кадра игры → после разгона)';
            }
        };
    };
    // ---- проверка: что именно тормозит. Каждый шаг: [название, включить(g) → функция возврата]
    const hide = (g, ok) => { const a = []; g.scene.traverse(o => { if (o.isMesh && ok(o)) { a.push([o, o.layers.mask]); o.layers.mask = 0; } }); return () => a.forEach(e => { e[0].layers.mask = e[1]; }); };
    const STEPS = [
        ['как есть', () => null],
        ['чёткость 0.75', g => { const v = g.renderer.getPixelRatio(); g.renderer.setPixelRatio(0.75); return () => g.renderer.setPixelRatio(v); }],
        ['без пересчёта теней', g => { const m = g.renderer.shadowMap, v = m.autoUpdate; m.autoUpdate = false; return () => { m.autoUpdate = v; }; }],
        ['без отражения воды', () => { const o = window.AVELORA_WOPT, v = o.throttle; o.throttle = 1e9; return () => { o.throttle = v; }; }],
        ['без травы и кустов', () => { const v = GFX.grassRadius; GFX.grassRadius = 0.001; return () => { GFX.grassRadius = v; }; }],
        ['без деревьев', g => hide(g, o => o.isInstancedMesh && o.userData.kind === 'trees')],
        ['как есть (2)', () => null],
        ['без людей и зверей', g => hide(g, o => o.isSkinnedMesh)],
        ['без земли', g => { const m = g.terrain && g.terrain.mesh; return hide(g, o => o === m); }],
        ['без кнопок и рамок', () => { const a = []; Array.from(document.body.children).forEach(e => { if (e.id !== 'game-container' && e.id !== 'fps-counter' && e.style) { a.push([e, e.style.visibility]); e.style.visibility = 'hidden'; } }); return () => a.forEach(e => { e[0].style.visibility = e[1]; }); }],
        ['пустой экран', g => { g.scene.visible = false; return () => { g.scene.visible = true; }; }],
        ['как есть (3)', () => null]
    ];
    const SETTLE = 800, MEASURE = 2500;
    const undo = () => { if (test && test.back) { const b = test.back; test.back = null; b(); } };
    const stopTest = () => { undo(); test = null; };
    const testFrame = (g, t0, dt, sim, draw) => {
        const T = test;
        if (!T.on) {
            T.on = true; T.t = 0; T.s = blank();
            try { T.back = STEPS[T.i][1](g); } catch (e) { T.back = null; }
            return;
        }
        T.t += dt; if (T.t < SETTLE) return;
        const s = T.s; s.t += dt; s.n++; s.sim += sim; s.draw += draw; if (dt > s.max) s.max = dt;
        if (s.t < MEASURE) { if (s.n % 3 === 0) fence(g, t0, true, v => { s.gpu += v; s.gn++; }); return; }
        const i = g.renderer.info.render;
        T.rows.push(STEPS[T.i][0] + ': ' + r1(s.n * 1000 / s.t) + ' FPS, видеокарта ' + (s.gn ? r1(s.gpu / s.gn) : '?') + ' мс, код ' + r1(s.sim / s.n) + ', рис ' + r1(s.draw / s.n) + ', худший ' + Math.round(s.max) + ', вызовов ' + i.calls + ', тр ' + Math.round(i.triangles / 1000) + 'k');
        undo(); T.i++; T.on = false;
        if (T.i < STEPS.length) return;
        let speed = ''; try { if (T.bench) speed = 'скорость карты: ' + T.bench.go(); } catch (e) { speed = ''; }
        last = 0;   // замер скорости сам держит кадр ~1,2 с — не записывать это как просадку
        const st = state(g);
        report = ['Проверка ' + new Date().toLocaleString('ru-RU') + ', ' + st.loc + ' (' + st.x + '; ' + st.z + '), камера ' + Math.round((((g.cameraAngle || 0) * 180 / Math.PI) % 360 + 360) % 360) + '°, вода ' + (st.water ? 'в кадре' : 'нет')].concat(T.rows, speed ? [speed] : []).join('\n'); test = null;
        try { localStorage.setItem(KEY + '_test', report); } catch (e) { /* без хранилища */ }
        if (g.ui && g.ui.floatText) g.ui.floatText('Проверка готова: клик по счётчику — скопировать');
    };
    const finish = () => {
        if (!ev) return;
        const e = ev; ev = null; if (e.sec < 1) return;
        list.push({ at: e.at, sec: r1(e.sec), fps: Math.round(e.n / e.sec), sim: r1(e.sim / e.n), draw: r1(e.draw / e.n), rest: r1((e.sec * 1000 - e.sim - e.draw) / e.n), max: Math.round(e.max), gpu: e.gn ? r1(e.gpu / e.gn) : 0, a: e.a, b: e.b, good: e.good });
        if (list.length > MAX) list = list.slice(-MAX); store();
    };
    window.AveloraLag = {
        /** Конец кадра: t0 — начало кадра, sim и draw — мс на симуляцию и рисование. */
        frame(g, t0, sim, draw) {
            const dt = last ? t0 - last : 0; last = t0;
            if (!dt || dt > 2000 || document.hidden) { stopTest(); acc = null; finish(); warm = 0; return; }   // вкладка была скрыта — не просадка
            if (test) { testFrame(g, t0, dt, sim, draw); return; }
            hitch(g, dt, sim, draw);
            if (!acc) acc = blank();
            if (++fr % 10 === 0) { const s = acc; fence(g, t0, false, v => { s.gpu += v; s.gn++; }); }
            acc.t += dt; acc.n++; acc.sim += sim; acc.draw += draw; if (dt > acc.max) acc.max = dt;
            if (acc.t < 1000) return;
            const s = acc; acc = null; tail = { sim: s.sim / s.n, draw: s.draw / s.n, rest: (s.t - s.sim - s.draw) / s.n, gpu: s.gn ? s.gpu / s.gn : 0 };
            const cap = (window.GFX && window.GFX.fpsCap) || 60, fps = s.n * 1000 / s.t, st = state(g);
            if (fps < cap * 0.6) {
                if (!ev) ev = { at: new Date().toLocaleString('ru-RU'), sec: 0, n: 0, sim: 0, draw: 0, max: 0, gpu: 0, gn: 0, a: good || st, good: good ? good.fps : 0 };
                ev.sec += s.t / 1000; ev.n += s.n; ev.sim += s.sim; ev.draw += s.draw; ev.gpu += s.gpu; ev.gn += s.gn; ev.max = Math.max(ev.max, s.max); ev.b = st;
            } else { finish(); if (warm < 3) warm++; else { good = st; good.fps = Math.round(fps); } }
        },
        /** Проверка: шаги STEPS по очереди в той точке, где стоит герой. Повторный вызов — отмена. */
        startTest() { if (test) { stopTest(); return false; } finish(); acc = null; test = { i: 0, on: false, rows: [], back: null, bench: null }; try { test.bench = bench(); } catch (e) { /* без замера скорости */ } return true; },
        reset() { stopTest(); pv = null; calm = 0; last = 0; acc = null; finish(); },
        short() { if (test) return ' | ПРОВЕРКА ' + (test.i + 1) + '/' + STEPS.length + ' (' + STEPS[test.i][0] + ') — не двигайтесь'; return tail ? ' | код ' + r1(tail.sim) + ' рис ' + r1(tail.draw) + ' прочее ' + r1(tail.rest) + (tail.gpu ? ' видеокарта ' + r1(tail.gpu) : '') + ' мс' + (ev ? ' ● пишу просадку' : list.length ? ' | просадок ' + list.length : '') : ''; },
        clear() { list = []; store(); },
        text() {
            finish(); const g = window.game, R = g && g.renderer; let gpu = '';
            try { const gl = R.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); gpu = gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER); } catch (e) { /* браузер не отдаёт */ }
            return ['Avelora — журнал просадок FPS', navigator.userAgent, 'Видеокарта: ' + gpu, 'Окно ' + innerWidth + '×' + innerHeight + ', чёткость ' + (R ? R.getPixelRatio() : '?') + ', профиль ' + (window.GFX ? GFX.tier + ', лимит ' + GFX.fpsCap : '?'), '']
                .concat(report ? [report, ''] : [])
                .concat(hits.length ? ['Рывки (кадр дольше ' + HITCH_MS + ' мс), последние ' + hits.length + ':'].concat(hits, ['']) : ['Рывков дольше ' + HITCH_MS + ' мс не было.', ''])
                .concat(list.length ? list.map(e => e.at + ' | ' + e.b.loc + ' (' + e.b.x + '; ' + e.b.z + ') | ' + e.sec + ' с при ' + e.fps + ' FPS (до того ' + (e.good || '?') + ') | на кадр: код ' + e.sim + ', рис ' + e.draw + ', прочее ' + e.rest + ' мс' + (e.gpu ? ', видеокарта ' + e.gpu + ' мс' : '') + ', худший ' + e.max +
                    ' | вызовов ' + e.a.calls + '→' + e.b.calls + ', тр ' + e.a.tri + 'k→' + e.b.tri + 'k, шейдеров ' + e.a.prog + '→' + e.b.prog + ', текстур ' + e.a.tex + '→' + e.b.tex + ', грузится ' + e.b.load + (e.b.water ? ', отражение воды' : '')) : ['Просадок не записано.']).join('\n');
        },
        copy() {
            const t = this.text(), a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;left:-9999px;top:0'; document.body.appendChild(a); a.select();
            let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } a.remove(); return ok;   // работает на file://
        }
    };
})();
