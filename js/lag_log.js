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
 * Время реальное (performance.now), как у счётчика FPS: это не игровая логика.
 */
(function () {
    const KEY = 'avelora_lag_log', MAX = 40;
    let list = [];
    try { list = JSON.parse(localStorage.getItem(KEY) || '[]'); if (!Array.isArray(list)) list = []; } catch (e) { list = []; }
    let last = 0, acc = null, ev = null, good = null, tail = null, warm = 0;
    const blank = () => ({ t: 0, n: 0, sim: 0, draw: 0, max: 0 });
    const r1 = v => Math.round(v * 10) / 10;
    const store = () => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch (e) { /* без хранилища — только в памяти */ } };
    const state = g => {
        const i = g.renderer.info, A = window.AveloraAssets, c = g.character && g.character.position;
        return { prog: i.programs ? i.programs.length : 0, tex: i.memory.textures, geo: i.memory.geometries, calls: i.render.calls, tri: Math.round(i.render.triangles / 1000),
            load: A && A.stats ? A.stats().pending : 0, water: !!(g.water && g.water.water && g.water.water.visible && g.water.water.mirrorActive), x: c ? Math.round(c.x) : 0, z: c ? Math.round(c.z) : 0, loc: g.location ? g.location.id : '' };
    };
    const finish = () => {
        if (!ev) return;
        const e = ev; ev = null; if (e.sec < 1) return;
        list.push({ at: e.at, sec: r1(e.sec), fps: Math.round(e.n / e.sec), sim: r1(e.sim / e.n), draw: r1(e.draw / e.n), rest: r1((e.sec * 1000 - e.sim - e.draw) / e.n), max: Math.round(e.max), a: e.a, b: e.b, good: e.good });
        if (list.length > MAX) list = list.slice(-MAX); store();
    };
    window.AveloraLag = {
        /** Конец кадра: t0 — начало кадра, sim и draw — мс на симуляцию и рисование. */
        frame(g, t0, sim, draw) {
            const dt = last ? t0 - last : 0; last = t0;
            if (!dt || dt > 2000 || document.hidden) { acc = null; finish(); warm = 0; return; }   // вкладка была скрыта — не просадка
            if (!acc) acc = blank();
            acc.t += dt; acc.n++; acc.sim += sim; acc.draw += draw; if (dt > acc.max) acc.max = dt;
            if (acc.t < 1000) return;
            const s = acc; acc = null; tail = { sim: s.sim / s.n, draw: s.draw / s.n, rest: (s.t - s.sim - s.draw) / s.n };
            const cap = (window.GFX && window.GFX.fpsCap) || 60, fps = s.n * 1000 / s.t, st = state(g);
            if (fps < cap * 0.6) {
                if (!ev) ev = { at: new Date().toLocaleString('ru-RU'), sec: 0, n: 0, sim: 0, draw: 0, max: 0, a: good || st, good: good ? good.fps : 0 };
                ev.sec += s.t / 1000; ev.n += s.n; ev.sim += s.sim; ev.draw += s.draw; ev.max = Math.max(ev.max, s.max); ev.b = st;
            } else { finish(); if (warm < 3) warm++; else { good = st; good.fps = Math.round(fps); } }
        },
        reset() { last = 0; acc = null; finish(); },
        short() { return tail ? ' | код ' + r1(tail.sim) + ' рис ' + r1(tail.draw) + ' прочее ' + r1(tail.rest) + ' мс' + (ev ? ' ● пишу просадку' : list.length ? ' | просадок ' + list.length : '') : ''; },
        clear() { list = []; store(); },
        text() {
            finish(); const g = window.game, R = g && g.renderer; let gpu = '';
            try { const gl = R.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); gpu = gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER); } catch (e) { /* браузер не отдаёт */ }
            return ['Avelora — журнал просадок FPS', navigator.userAgent, 'Видеокарта: ' + gpu, 'Окно ' + innerWidth + '×' + innerHeight + ', чёткость ' + (R ? R.getPixelRatio() : '?') + ', профиль ' + (window.GFX ? GFX.tier + ', лимит ' + GFX.fpsCap : '?'), '']
                .concat(list.length ? list.map(e => e.at + ' | ' + e.b.loc + ' (' + e.b.x + '; ' + e.b.z + ') | ' + e.sec + ' с при ' + e.fps + ' FPS (до того ' + (e.good || '?') + ') | на кадр: код ' + e.sim + ', рис ' + e.draw + ', прочее ' + e.rest + ' мс, худший ' + e.max +
                    ' | вызовов ' + e.a.calls + '→' + e.b.calls + ', тр ' + e.a.tri + 'k→' + e.b.tri + 'k, шейдеров ' + e.a.prog + '→' + e.b.prog + ', текстур ' + e.a.tex + '→' + e.b.tex + ', грузится ' + e.b.load + (e.b.water ? ', отражение воды' : '')) : ['Просадок не записано.']).join('\n');
        },
        copy() {
            const t = this.text(), a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;left:-9999px;top:0'; document.body.appendChild(a); a.select();
            let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } a.remove(); return ok;   // работает на file://
        }
    };
})();
