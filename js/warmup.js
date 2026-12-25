/**
 * warmup.js — подготовка моделей для видеокарты заранее, чтобы не было рывков при беге и поворотах.
 *
 * Three.js отправляет текстуры и сетки на видеокарту и собирает шейдер в момент, когда объект ПЕРВЫЙ раз попадает в кадр.
 * Здесь то же самое делается заранее: под экраном загрузки (load) и понемногу в фоне для догруженного позже (tick).
 * Как: текстуры — renderer.initTexture; сетка и шейдер — объект рисуется в область 1×1 точку перед обычным кадром (кадр её тут же затирает).
 * Время реальное (performance.now): это подготовка картинки, а не игровая логика.
 */
(function () {
    const LAYER = 30, LOAD_MS = 3000, TICK_MS = 3, RESCAN = 45;
    const PHONE_R = 70;   // телефон: памяти мало — готовим только ближе этого (м), остальное по мере приближения
    let done = new WeakSet(), queue = [], cam = null, scene = null, frame = 0;
    const okTex = t => { const i = t.image; return !!i && i.complete !== false && (i.width || i.videoWidth || (i.data && i.data.length)) > 0; };
    const texturesOf = o => {
        const out = [];
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m) for (const k in m) { const t = m[k]; if (t && t.isTexture && !t.isCubeTexture && !t.isRenderTargetTexture) out.push(t); }
        return out;
    };
    const scan = g => {
        if (scene !== g.scene) { scene = g.scene; }
        const seen = new Set(queue), near = window.GFX && window.GFX.mobile && g.character ? g.character.position : null;
        g.scene.traverse(o => {
            if (!o.isMesh || !o.geometry || !o.material || done.has(o) || seen.has(o)) return;
            if (Object.prototype.hasOwnProperty.call(o, 'onBeforeRender')) { done.add(o); return; }   // вода и т.п.: рисует сцену ещё раз
            if (near) { const e = o.matrixWorld.elements, dx = e[12] - near.x, dz = e[14] - near.z; if (dx * dx + dz * dz > PHONE_R * PHONE_R) return; }
            queue.push(o);
        });
    };
    const inScene = (o, s) => { while (o) { if (o === s) return true; o = o.parent; } return false; };
    /** Рисует объекты в точку 1×1: сетки и шейдеры оказываются на видеокарте. Всё изменённое сразу возвращается. */
    const draw = (g, list) => {
        const R = g.renderer, back = [], set = (o, k, v) => { if (o[k] !== v) { back.push([o, k, o[k]]); o[k] = v; } };
        if (!cam) { cam = new THREE.PerspectiveCamera(50, 1, 0.1, 2000); cam.layers.set(LAYER); }
        cam.position.copy(g.camera.position); cam.quaternion.copy(g.camera.quaternion); cam.updateMatrixWorld();
        const masks = [];
        const mask = o => { masks.push([o, o.layers.mask]); o.layers.enable(LAYER); };
        g.scene.traverseVisible(o => { if (o.isLight) mask(o); });   // только горящие: от числа источников зависит шейдер
        for (const o of list) {
            mask(o); set(o, 'frustumCulled', false);
            if (o.isInstancedMesh && o.count > 1) set(o, 'count', 1);
            for (let p = o; p && p !== g.scene; p = p.parent) set(p, 'visible', true);
        }
        const vp = R.getViewport(new THREE.Vector4()), ac = R.autoClear, au = R.shadowMap.autoUpdate, ns = R.shadowMap.needsUpdate, bg = g.scene.background;
        const info = Object.assign({}, R.info.render);
        try {
            R.autoClear = false; R.shadowMap.autoUpdate = false; R.shadowMap.needsUpdate = false; g.scene.background = null;
            R.setViewport(0, 0, 1, 1);
            R.render(g.scene, cam);
        } catch (e) { console.warn('[Avelora] warmup:', e); } finally {
            R.setViewport(vp); R.autoClear = ac; R.shadowMap.autoUpdate = au; R.shadowMap.needsUpdate = ns; g.scene.background = bg;
            for (let i = back.length - 1; i >= 0; i--) back[i][0][back[i][1]] = back[i][2];
            for (const m of masks) m[0].layers.mask = m[1];
            R.info.render.calls = info.calls; R.info.render.triangles = info.triangles;
        }
    };
    /** Работает не дольше ms. true — очередь пуста (ждущие свою картинку остаются на следующий обход). */
    const work = (g, ms, batch) => {
        const R = g.renderer, P = R.properties, t0 = performance.now(), ready = [], wait = [];
        while (queue.length && performance.now() - t0 < ms) {
            const o = queue.shift();
            if (done.has(o) || !inScene(o, g.scene)) continue;
            let hold = false, late = false;
            for (const t of texturesOf(o)) {
                if (t.version === 0 || t.__warm === t.version) continue;
                if (!okTex(t)) { hold = true; break; }
                if (performance.now() - t0 >= ms) { late = true; break; }
                R.initTexture(t); t.__warm = t.version;
            }
            if (late) { queue.unshift(o); break; }
            if (hold) { wait.push(o); continue; }
            ready.push(o);
            if (ready.length >= batch) break;
        }
        if (ready.length) { draw(g, ready); for (const o of ready) done.add(o); }
        const empty = !queue.length; queue.push(...wait);
        return empty;
    };
    window.AveloraWarm = {
        /** Под экраном загрузки: готовит всё, что уже есть в сцене, порциями (не дольше LOAD_MS). */
        async load(g) {
            if (!g || !g.renderer || !g.scene) return;
            queue = []; scan(g);
            const t0 = performance.now();
            while (performance.now() - t0 < LOAD_MS) {
                if (work(g, 40, 40)) break;
                await new Promise(r => setTimeout(r, 0));
            }
        },
        /** Каждый кадр перед рисованием: догруженное позже — понемногу. */
        tick(g) {
            if (++frame % RESCAN === 0) scan(g);
            if (queue.length) work(g, TICK_MS, 2);
        },
        left() { return queue.length; }
    };
})();
