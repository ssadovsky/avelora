/**
 * town.js — процедурные здания «города» (AveloraTown). Ни одной модели: форма строится кодом из коробок и цилиндров,
 * камень и мрамор рисуются на canvas при запуске (периодические текстуры 512 px на 2 м, плюс bump-карта у камня).
 *
 * Зачем так: вся геометрия здания склеивается в несколько Mesh (по одному на материал) в мировых координатах,
 * поэтому здание = 2–5 вызовов отрисовки и пара тысяч треугольников, а материалы/текстуры общие для всех зданий.
 *
 * Конфиг локации (world_data.js):
 *   town: { level: [x, z],              // точка, по высоте которой выравнивается земля под зданиями (обычно край дороги)
 *           buildings: [ { id, type: 'stoneHouse' | 'marbleTemple' | 'tavern' | 'runeGate', x, z, r, ...параметры } ] }
 * Система координат здания: локальный +Z — фасад (вход), r — поворот вокруг Y как у mesh.rotation.y
 * (фасад смотрит в мире на (sin r, cos r)).
 *
 * Коллизия: прямоугольники блокируют клетки сетки проходимости (как building.js blockCells), у храма ещё
 * платформа стилобата (ходимый настил со ступенями спереди, terrain.addPlatform).
 */
(function () {
    'use strict';

    const DECK_ATLAS = { rows: 6, row: 170, pad: 4, h: 1024 };   // deck_planks.jpg (temp_work/lib/town_tex/make_deck_planks.py): 6 досок по строке 170 px, поля 4 px
    const TEX_M = 2.0;            // сколько метров покрывает одна текстура
    // портал врат: полупрозрачная колышущаяся завеса (фиолетовая, края и верх тают); при закрытом входе — тёмная глухая пластина
    function makeGatePortalMat() {
        const m = new THREE.ShaderMaterial({
            uniforms: { uTime: { value: 0 }, uLock: { value: 0 } },
            vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: [
                'uniform float uTime; uniform float uLock; varying vec2 vUv;',
                'void main() {',
                '  float u = vUv.x, v = vUv.y, t = uTime;',
                '  float n1 = 0.5 + 0.5 * sin(u * 2.3 + t * 0.9 + sin(v * 1.7 - t * 0.6) * 1.4);',
                '  float n2 = 0.5 + 0.5 * sin(u * 4.1 - t * 1.3 + v * 2.0);',
                '  float n3 = 0.5 + 0.5 * sin(v * 1.2 - t * 0.8 + sin(u * 1.6 + t * 0.5) * 1.2);',
                '  float edge = 1.0 - smoothstep(1.6, 2.9, abs(u));',
                '  float top = 1.0 - smoothstep(5.2, 7.3, v);',
                '  float bot = 0.55 + 0.45 * smoothstep(-0.1, 1.2, v);',
                '  float glow = clamp(0.5 + 0.55 * (0.55 * n1 + 0.30 * n2 + 0.25 * n3 - 0.55), 0.0, 1.0);',
                '  float a = (0.34 + 0.34 * glow) * (0.35 + 0.65 * edge) * (0.45 + 0.55 * top) * bot;',
                '  vec3 deep = vec3(0.30, 0.14, 0.72), lite = vec3(0.74, 0.58, 1.0);',
                '  vec3 col = mix(deep, lite, glow * (0.45 + 0.55 * edge));',
                '  col = mix(col, vec3(0.20, 0.15, 0.11), uLock);',
                '  a = mix(a, 1.0, uLock);',
                '  gl_FragColor = vec4(col, a);',
                '}'
            ].join('\n'),
            transparent: true, depthWrite: false, side: THREE.DoubleSide
        });
        m.onBeforeRender = () => { m.uniforms.uTime.value = performance.now() * 0.001; };
        return m;
    }
    const TS = 512;               // размер текстуры, px

    function mulberry32(a) {
        return function () {
            a |= 0; a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    const clamp255 = (v) => v < 0 ? 0 : (v > 255 ? 255 : v);

    // ------------------------------------------------------------------ периодический шум (для бесшовных текстур)
    function makeNoise(seed, n) {
        const r = mulberry32(seed), g = new Float32Array(n * n);
        for (let i = 0; i < g.length; i++) g[i] = r();
        return function (x, y) {          // x, y в [0,1), период 1
            const fx = x * n, fy = y * n, x0 = Math.floor(fx), y0 = Math.floor(fy);
            const tx = fx - x0, ty = fy - y0, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
            const xa = ((x0 % n) + n) % n, xb = (xa + 1) % n, ya = ((y0 % n) + n) % n, yb = (ya + 1) % n;
            const a = g[ya * n + xa], b = g[ya * n + xb], c = g[yb * n + xa], d = g[yb * n + xb];
            return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
        };
    }
    function makeFbm(seed) {
        const ns = [makeNoise(seed, 4), makeNoise(seed + 1, 8), makeNoise(seed + 2, 16), makeNoise(seed + 3, 32)];
        return (x, y) => (ns[0](x, y) * 0.5 + ns[1](x, y) * 0.28 + ns[2](x, y) * 0.15 + ns[3](x, y) * 0.07);
    }

    function newCanvas() { const c = document.createElement('canvas'); c.width = c.height = TS; return c; }
    function toTexture(canvas, srgb) {
        const t = new THREE.CanvasTexture(canvas);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        if (srgb) {
            if (THREE.SRGBColorSpace !== undefined && 'colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace;
            else if (THREE.sRGBEncoding !== undefined) t.encoding = THREE.sRGBEncoding;
        }
        t.anisotropy = 4;
        return t;
    }
    function pixelPass(canvas, fn) {
        const g = canvas.getContext('2d'), im = g.getImageData(0, 0, TS, TS), d = im.data;
        for (let y = 0; y < TS; y++) for (let x = 0; x < TS; x++) {
            const i = (y * TS + x) * 4, o = fn(x, y, d[i], d[i + 1], d[i + 2]);
            d[i] = clamp255(o[0]); d[i + 1] = clamp255(o[1]); d[i + 2] = clamp255(o[2]);
        }
        g.putImageData(im, 0, 0);
    }

    // ------------------------------------------------------------------ текстуры
    /** Крупный серый тёсаный камень («Штормград»): 4 ряда по 0.5 м, блоки 0.6–1.4 м, тёмный раствор, bump по швам. */
    function makeStoneTex() {
        const rnd = mulberry32(1013), fbm = makeFbm(50), c = newCanvas(), g = c.getContext('2d');
        const hc = newCanvas(), hg = hc.getContext('2d');
        g.fillStyle = '#3b3c40'; g.fillRect(0, 0, TS, TS);
        hg.fillStyle = '#000'; hg.fillRect(0, 0, TS, TS);
        const rows = 4, rh = TS / rows;
        for (let r = 0; r < rows; r++) {
            const ws = []; let sum = 0;
            while (sum < TS * 0.92) { const w = 150 + rnd() * 190; ws.push(w); sum += w; }
            const k = TS / sum; let x = rnd() * TS;
            for (const w0 of ws) {
                const w = w0 * k, v = 120 + rnd() * 42, tint = rnd();
                const col = `rgb(${Math.round(v + (tint < 0.3 ? 8 : 0))},${Math.round(v + 1)},${Math.round(v + 6 + (tint > 0.7 ? 6 : 0))})`;
                const hv = 150 + Math.round(rnd() * 70);
                for (const off of [0, -TS]) {
                    const bx = x + off, by = r * rh;
                    if (bx > TS || bx + w < 0) continue;
                    g.fillStyle = col; g.fillRect(bx + 3, by + 3, w - 6, rh - 6);
                    g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(bx + 3, by + 3, w - 6, 3);      // скол сверху
                    g.fillStyle = 'rgba(0,0,0,0.20)'; g.fillRect(bx + 3, by + rh - 7, w - 6, 4);       // тень снизу
                    hg.fillStyle = `rgb(${hv},${hv},${hv})`; hg.fillRect(bx + 4, by + 4, w - 8, rh - 8);
                }
                x = (x + w) % TS;
            }
        }
        pixelPass(c, (px, py, r, gg, b) => {
            const n = fbm(px / TS, py / TS), s = (rnd() - 0.5) * 16, kk = 0.80 + 0.42 * n;
            return [r * kk + s, gg * kk + s, b * kk + s + 2];
        });
        const bc = newCanvas(), bg = bc.getContext('2d');
        if ('filter' in bg) bg.filter = 'blur(1.6px)';
        bg.drawImage(hc, 0, 0);
        return { map: toTexture(c, true), bump: toTexture(bc, false) };
    }

    /** Белый мрамор: тёплая белизна, серо-голубые и редкие золотистые прожилки, швы плит 1 м × 0.5 м. */
    function makeMarbleTex() {
        const f1 = makeFbm(200), f2 = makeFbm(300), f3 = makeFbm(400), c = newCanvas(), g = c.getContext('2d');
        g.fillStyle = '#efede8'; g.fillRect(0, 0, TS, TS);
        pixelPass(c, (px, py) => {
            const u = px / TS, v = py / TS;
            let L = 238 + (f3(u, v) - 0.5) * 16;
            const ph1 = 2 * u + 1 * v + 1.5 * f1(u, v), vein1 = Math.pow(1 - Math.abs(Math.sin(Math.PI * ph1)), 20);
            const ph2 = 5 * u - 3 * v + 2.2 * f2(u, v), vein2 = Math.pow(1 - Math.abs(Math.sin(Math.PI * ph2)), 28);
            let r = L + 2, gg = L, b = L - 4;
            r += (118 - r) * vein1 * 0.5; gg += (128 - gg) * vein1 * 0.5; b += (146 - b) * vein1 * 0.5;
            r += (176 - r) * vein2 * 0.22; gg += (156 - gg) * vein2 * 0.22; b += (110 - b) * vein2 * 0.22;
            const row = Math.floor(py / (TS / 4)), jx = ((px + (row & 1) * (TS / 2)) % (TS / 2)), jy = py % (TS / 4);
            if (jx < 2 || jy < 2) { r *= 0.88; gg *= 0.88; b *= 0.89; }
            return [r, gg, b];
        });
        return { map: toTexture(c, true), bump: null };
    }

    /** Тёмное дерево: вертикальные доски 0.25 м, волокна. */
    function makeWoodTex() {
        const rnd = mulberry32(555), fbm = makeFbm(600), c = newCanvas(), g = c.getContext('2d');
        const n = 8, pw = TS / n;
        for (let i = 0; i < n; i++) {
            const v = 70 + rnd() * 36;
            g.fillStyle = `rgb(${Math.round(v + 38)},${Math.round(v + 14)},${Math.round(v - 14)})`; g.fillRect(i * pw, 0, pw, TS);
            g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(i * pw, 0, 2, TS);
        }
        pixelPass(c, (px, py, r, gg, b) => {
            const grain = fbm(((px * 2) % TS) / TS, ((py / 16) % TS) / TS), kk = 0.72 + 0.5 * grain;
            return [r * kk, gg * kk, b * kk];
        });
        return { map: toTexture(c, true), bump: null };
    }

    /** Сине-серая сланцевая черепица (Штормград): ряды по 0.25 м со сдвигом. */
    function makeSlateTex() {
        const rnd = mulberry32(777), fbm = makeFbm(800), c = newCanvas(), g = c.getContext('2d');
        const hc = newCanvas(), hg = hc.getContext('2d');
        g.fillStyle = '#1d2530'; g.fillRect(0, 0, TS, TS);
        hg.fillStyle = '#000'; hg.fillRect(0, 0, TS, TS);
        const rows = 8, rh = TS / rows, tw = 64;
        for (let r = 0; r < rows; r++) {
            const off = (r & 1) * (tw / 2);
            for (let i = -1; i <= TS / tw; i++) {
                const x = i * tw + off, v = 62 + rnd() * 30;
                g.fillStyle = `rgb(${Math.round(v * 0.85)},${Math.round(v * 1.0)},${Math.round(v * 1.28)})`;
                g.fillRect(x + 1, r * rh, tw - 2, rh - 2);
                g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x + 1, r * rh + rh - 8, tw - 2, 6);
                hg.fillStyle = `rgb(${150 + Math.round(rnd() * 60)},0,0)`; hg.fillRect(x + 2, r * rh, tw - 4, rh - 4);
            }
        }
        pixelPass(c, (px, py, r, gg, b) => { const kk = 0.82 + 0.4 * fbm(px / TS, py / TS), s = (rnd() - 0.5) * 8; return [r * kk + s, gg * kk + s, b * kk + s]; });
        const him = hg.getImageData(0, 0, TS, TS), hd = him.data;
        for (let i = 0; i < hd.length; i += 4) { hd[i + 1] = hd[i + 2] = hd[i]; }
        hg.putImageData(him, 0, 0);
        const bc = newCanvas(), bg = bc.getContext('2d');
        if ('filter' in bg) bg.filter = 'blur(1.2px)';
        bg.drawImage(hc, 0, 0);
        return { map: toTexture(c, true), bump: toTexture(bc, false) };
    }

    /** Светлая штукатурка (второй этаж таверны): тёплая кость, лёгкая неровность. */
    function makePlasterTex() {
        const f = makeFbm(900), rnd = mulberry32(901), c = newCanvas(), g = c.getContext('2d');
        g.fillStyle = '#d9ceb4'; g.fillRect(0, 0, TS, TS);
        pixelPass(c, (px, py, r, gg, b) => { const k = 0.88 + 0.22 * f(px / TS, py / TS), s = (rnd() - 0.5) * 9; return [r * k + s, gg * k + s, b * k + s - 1]; });
        return { map: toTexture(c, true), bump: null };
    }

    /** Тёплые доски настила: горизонтальные ряды по 0.25 м со стыками внахлёст. */
    function makeDeckTex() {
        const rnd = mulberry32(321), fbm = makeFbm(330), c = newCanvas(), g = c.getContext('2d');
        const rows = 8, rh = TS / rows;
        g.fillStyle = '#2b1d12'; g.fillRect(0, 0, TS, TS);
        for (let r = 0; r < rows; r++) {
            let x = -rnd() * 200;
            while (x < TS) {
                const w = 170 + rnd() * 230, v = 118 + rnd() * 44;
                for (const off of [0, TS]) {
                    g.fillStyle = `rgb(${Math.round(v + 44)},${Math.round(v * 0.74 + 20)},${Math.round(v * 0.42 + 6)})`;
                    g.fillRect(x - off + 2, r * rh + 2, w - 4, rh - 4);
                    g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(x - off, r * rh, 2, rh);
                }
                x += w;
            }
            g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, r * rh, TS, 2);
        }
        pixelPass(c, (px, py, r, gg, b) => { const kk = 0.78 + 0.45 * fbm(px / TS, ((py * 8) % TS) / TS); return [r * kk, gg * kk, b * kk]; });
        return { map: toTexture(c, true), bump: null };
    }

    /** Вывеска таверны: тёмная доска, золотая рамка, надпись. Рисуется в canvas 512×192. */
    function makeSignTex() {
        const c = document.createElement('canvas'); c.width = 512; c.height = 192;
        const g = c.getContext('2d');
        const gr = g.createLinearGradient(0, 0, 0, 192); gr.addColorStop(0, '#4b2f1a'); gr.addColorStop(1, '#2f1c0f');
        g.fillStyle = gr; g.fillRect(0, 0, 512, 192);
        for (let i = 0; i < 6; i++) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 32 * i + 31, 512, 2); }
        g.strokeStyle = '#d9ad45'; g.lineWidth = 7; g.strokeRect(10, 10, 492, 172);
        g.strokeStyle = 'rgba(217,173,69,0.55)'; g.lineWidth = 2; g.strokeRect(22, 22, 468, 148);
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = '#e8c76a'; g.font = 'bold 34px Georgia, "Times New Roman", serif'; g.fillText('✦  ТАВЕРНА  ✦', 256, 52);
        g.fillStyle = '#f3dc92'; g.font = 'bold 66px Georgia, "Times New Roman", serif'; g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 6;
        g.fillText('Рунный Кубок', 256, 116);
        const t = new THREE.CanvasTexture(c);
        if (THREE.SRGBColorSpace !== undefined && 'colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace;
        else if (THREE.sRGBEncoding !== undefined) t.encoding = THREE.sRGBEncoding;
        t.anisotropy = 4;
        return { map: t, bump: null };
    }

    let SHARED = null;
    // ------------------------------------------------------------------ загон (конюшня): жердевая ограда с открытым проходом
    // W — вдоль x, D — вдоль z; проход шириной G в передней стороне (+z), без ворот. Стиль — тёмное тёсаное дерево, как у Meshy-построек.
    function buildCorral(B, cfg) {
        const W = cfg.W || 14, D = cfg.D || 11, G = cfg.gate || 3.6, STEP = cfg.step || 2.4, H = 1.45;
        const rects = [];
        const bm = (cx, cy, cz, sx, sy, sz, t, o) => B.box('mbeam', cx, cy, cz, sx, sy, sz, Object.assign({ uv: 1.36, t, vert: sy > sx && sy > sz && !(o && o.ry) }, o || {}));   // брус домов и часовни (mbeam)
        const post = (x, z, h, s) => {
            const lean = (B.rnd() - 0.5) * 0.05;
            bm(x, h / 2 - 0.15, z, s, h + 0.3, s, 1.0, { jit: 0.15, rz: lean, rx: (B.rnd() - 0.5) * 0.04 });
            bm(x, h + 0.06, z, s + 0.08, 0.1, s + 0.08, 1.05, { jit: 0.1 });        // шапка столба
        };
        // одна сторона ограды от (x0,z0) до (x1,z1): столбы через ~STEP, три жерди с лёгким прогибом
        const side = (x0, z0, x1, z1) => {
            const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / STEP)), ang = Math.atan2(z1 - z0, x1 - x0);
            for (let i = 0; i <= n; i++) post(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, H, 0.22);
            for (let i = 0; i < n; i++) {
                const ax = x0 + (x1 - x0) * i / n, az = z0 + (z1 - z0) * i / n, bx = x0 + (x1 - x0) * (i + 1) / n, bz = z0 + (z1 - z0) * (i + 1) / n;
                for (const y of [0.42, 0.82, 1.22]) {
                    const sag = (B.rnd() - 0.5) * 0.06;
                    bm((ax + bx) / 2, y + sag, (az + bz) / 2, L / n + 0.12, 0.13, 0.1, 1.0, { jit: 0.18, ry: -ang, rz: (B.rnd() - 0.5) * 0.03 });
                }
            }
            const th = 0.25;   // непроходимая полоса вдоль ограды
            rects.push({ x0: Math.min(x0, x1) - th, x1: Math.max(x0, x1) + th, z0: Math.min(z0, z1) - th, z1: Math.max(z0, z1) + th });
        };
        const hw = W / 2, hd = D / 2, g = G / 2;
        side(-hw, -hd, hw, -hd);                 // задняя
        side(-hw, -hd, -hw, hd); side(hw, -hd, hw, hd);   // боковые
        side(-hw, hd, -g, hd); side(g, hd, hw, hd);         // передняя с проходом
        return { rects, platform: null, w: W, d: D, h: 1.6 };
    }

    // ------------------------------------------------------------------ статусный загон в стиле Штормграда (у казармы)
    // Каменный цоколь и массивные столбы с пирамидками, кованые решётки/стяжки/фонари, дубовый брус (mbeam),
    // распахнутые внутрь ворота, навес с синей черепицей, корыто с водой. Пропы (сено, бочки, ящики) ставятся в world_data.js.
    function buildRoyalCorral(B, cfg) {
        const W = cfg.W || 15, D = cfg.D || 13, G = cfg.gate || 3.8, STEP = cfg.step || 2.8;
        const hw = W / 2, hd = D / 2, g = G / 2;
        const rects = [];
        const rect = (x0, x1, z0, z1) => rects.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1) });
        const IRON = 0.52;
        const BLUE_ROOF = [0.22, 0.42, 0.92];
        const bm = (cx, cy, cz, sx, sy, sz, row, o) => B.box('cbeam', cx, cy, cz, sx, sy, sz, Object.assign({ atlas: { row: row !== undefined ? row : 2, ax: sy > sx && sy > sz ? 1 : (sz > sx ? 2 : 0), beam: true }, t: 1.05, bottom: true }, o || {}));

        // Каменный столб с цоколем, кованым поясом, карнизом и 4-скатной пирамидкой (материалы домов: mstone + mplinth)
        const pillar = (x, z, big) => {
            const w = big ? 0.78 : 0.68, h = big ? 1.72 : 1.54, capH = big ? 0.44 : 0.38;
            B.box('mplinth', x, 0.08, z, w + 0.18, 0.36, w + 0.18, { uv: 0.45, t: 1.04, bottom: true });
            B.box('mstone', x, 0.26 + h / 2, z, w, h, w, { uv: 1.15, t: 1.08, bottom: true });
            B.box('dark', x, 0.26 + h * 0.48, z, w + 0.05, 0.07, w + 0.05, { t: IRON, bottom: true });
            B.box('mplinth', x, 0.26 + h + 0.07, z, w + 0.16, 0.14, w + 0.16, { uv: 0.45, t: 1.08, bottom: true });
            const yb = 0.26 + h + 0.14, yt = yb + capH, hc = w / 2 + 0.05;
            B.poly('mplinth', [[x - hc, yb, z + hc], [x + hc, yb, z + hc], [x, yt, z]], [0, 0.6, 0.8], { uv: 0.45, t: 1.10 });
            B.poly('mplinth', [[x + hc, yb, z + hc], [x + hc, yb, z - hc], [x, yt, z]], [0.8, 0.6, 0], { uv: 0.45, t: 1.05 });
            B.poly('mplinth', [[x + hc, yb, z - hc], [x - hc, yb, z - hc], [x, yt, z]], [0, 0.6, -0.8], { uv: 0.45, t: 1.00 });
            B.poly('mplinth', [[x - hc, yb, z - hc], [x - hc, yb, z + hc], [x, yt, z]], [-0.8, 0.6, 0], { uv: 0.45, t: 1.05 });
        };

        // Секция ограды от (x0,z0) до (x1,z1): каменный бордюр, дубовые балки (mbeam), кованая решётка, стяжки
        const wall = (x0, z0, x1, z1) => {
            const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / STEP));
            const ang = Math.atan2(z1 - z0, x1 - x0);
            for (let i = 0; i <= n; i++) {
                const px = x0 + (x1 - x0) * i / n, pz = z0 + (z1 - z0) * i / n;
                const isCorner = (Math.abs(Math.abs(px) - hw) < 0.1 && Math.abs(Math.abs(pz) - hd) < 0.1);
                const isGatePost = (Math.abs(pz - hd) < 0.1 && Math.abs(Math.abs(px) - g) < 0.1);
                pillar(px, pz, isCorner || isGatePost);
            }
            for (let i = 0; i < n; i++) {
                const ax = x0 + (x1 - x0) * i / n, az = z0 + (z1 - z0) * i / n;
                const bx = x0 + (x1 - x0) * (i + 1) / n, bz = z0 + (z1 - z0) * (i + 1) / n;
                const mx = (ax + bx) / 2, mz = (az + bz) / 2, segL = Math.hypot(bx - ax, bz - az);
                B.frame({ x: mx, z: mz, yaw: -ang }, () => {
                    const span = Math.max(0.5, segL - 0.62);
                    // каменный бордюр-цоколь (мелкая кладка mstone + полка mplinth, в тон домов)
                    B.box('mplinth', 0, 0.07, 0, span + 0.1, 0.24, 0.48, { uv: 0.45, t: 1.04, bottom: true });
                    B.box('mstone', 0, 0.35, 0, span + 0.06, 0.32, 0.40, { uv: 1.15, t: 1.08, bottom: true });
                    B.box('mplinth', 0, 0.54, 0, span + 0.08, 0.07, 0.46, { uv: 0.45, t: 1.08, bottom: true });
                    // нижняя (со скобами, row 1) и верхняя (со стяжками по краям, row 0) дубовые балки
                    bm(0, 0.69, 0, span + 0.08, 0.14, 0.16, 1);
                    bm(0, 1.44, 0, span + 0.08, 0.16, 0.18, 0);
                    // кованые вертикальные прутья решётки + перемычка
                    const bars = Math.max(3, Math.floor(span / 0.32));
                    for (let k = 1; k < bars; k++) {
                        const bxLocal = -span / 2 + span * k / bars;
                        B.box('dark', bxLocal, 1.06, 0, 0.04, 0.62, 0.04, { t: IRON, bottom: true });
                    }
                    B.box('dark', 0, 1.06, 0, span, 0.04, 0.05, { t: IRON, bottom: true });
                });
            }
            const th = 0.36;
            rect(Math.min(x0, x1) - th, Math.max(x0, x1) + th, Math.min(z0, z1) - th, Math.max(z0, z1) + th);
        };

        // noFront: передней стены и ворот нет — вместо неё стоит здание (двор за казармой: вход через проход в здании)
        wall(-hw, -hd, hw, -hd);               // задняя (-Z)
        wall(-hw, -hd, -hw, hd);               // левая (-X)
        wall(hw, -hd, hw, hd);                 // правая (+X)
        if (!cfg.noFront) {
            wall(-hw, hd, -g, hd);             // передняя левая (+Z)
            wall(g, hd, hw, hd);               // передняя правая (+Z)
        }

        // Двустворчатые ворота (распахнуты внутрь под ~76°, чтобы можно было заезжать верхом)
        const leafW = g - 0.16;
        const gateLeaf = (px, pz, sideSign, yaw) => {
            B.frame({ x: px, z: pz, yaw }, () => {
                const planks = 5, pw = leafW / planks;
                for (let i = 0; i < planks; i++) {
                    const lx = sideSign * (pw * (i + 0.5));
                    const archH = 1.38 + Math.sin((i + 0.5) / planks * Math.PI) * 0.22;
                    bm(lx, archH / 2 + 0.08, 0, pw - 0.015, archH, 0.09, 2 + (i % 3));
                }
                for (const hy of [0.42, 1.15]) {
                    bm(sideSign * leafW * 0.48, hy, 0, leafW * 0.92, 0.14, 0.11, 5);
                    B.box('dark', 0, hy, 0, 0.12, 0.12, 0.14, { t: IRON, bottom: true });   // кованый шарнир петли у столба
                }
                B.box('dark', sideSign * (leafW - 0.24), 0.88, 0.08, 0.13, 0.13, 0.04, { t: IRON, bottom: true });
                B.box('dark', sideSign * (leafW - 0.24), 0.88, -0.08, 0.13, 0.13, 0.04, { t: IRON, bottom: true });
            });
            // коллизия по всей длине открытой створки (перекрывающиеся квадраты вдоль угла yaw)
            const cs = Math.cos(yaw), sn = Math.sin(yaw);
            for (let d = 0.15; d <= leafW + 0.05; d += 0.25) {
                const cx = sideSign * d * cs + px, cz = -sideSign * d * sn + pz;
                rect(cx - 0.16, cx + 0.16, cz - 0.16, cz + 0.16);
            }
        };
        // петли закреплены на внутренних гранях приворотных столбов, створки распахнуты внутрь под ~152° (вдоль забора, проём полностью свободен)
        if (!cfg.noFront) {
            gateLeaf(-g + 0.40, hd - 0.34, 1, 2.65);
            gateLeaf(g - 0.40, hd - 0.34, -1, -2.65);
        }

        // Навес от дождя у задней стены (дубовые столбы + синяя черепица + фронтоны строго в системе навеса)
        if (!cfg.noShelter) {
            const shW = 5.4, shD = 3.2, shX = 0, shZ = -hd + 2.3, shH = 2.45;
            for (const sx of [-shW / 2 + 0.3, shW / 2 - 0.3]) {
                for (const sz of [-shD / 2 + 0.3, shD / 2 - 0.3]) {
                    const px = shX + sx, pz = shZ + sz;
                    B.box('mplinth', px, 0.12, pz, 0.34, 0.28, 0.34, { uv: 0.45, t: 1.04, bottom: true });
                    bm(px, 0.24 + shH / 2, pz, 0.20, shH, 0.20);
                    rect(px - 0.22, px + 0.22, pz - 0.22, pz + 0.22);
                }
                bm(shX + sx, shH + 0.18, shZ, 0.18, 0.18, shD);
            }
            for (const sz of [-shD / 2 + 0.3, shD / 2 - 0.3]) {
                bm(shX, shH + 0.18, shZ + sz, shW, 0.18, 0.18);
            }
            const ra = 0.52, rRun = shD / 2 + 0.45, rLen = rRun / Math.cos(ra) + 0.12;
            const rYE = shH + 0.24 - 0.45 * Math.tan(ra), rYR = shH + 0.24 + (shD / 2) * Math.tan(ra);
            const rYC = (rYE + rYR) / 2, rZC = rRun / 2;
            B.box('slate', shX, rYC, shZ + rZC, shW + 0.8, 0.11, rLen, { rx: ra, t: BLUE_ROOF, bottom: true, uv: 1.0 });
            B.box('slate', shX, rYC, shZ - rZC, shW + 0.8, 0.11, rLen, { rx: -ra, t: BLUE_ROOF, bottom: true, uv: 1.0 });
            bm(shX, rYR + 0.07, shZ, shW + 0.88, 0.14, 0.22);
            // Фронтоны внутри frame(shX, shZ), чтобы не улетали в z = 0
            B.frame({ x: shX, z: shZ, yaw: 0 }, () => {
                B.prism('mbeam', 'x', -shW / 2 + 0.28, shH + 0.24, shD / 2 - 0.05, (shD / 2 - 0.05) * Math.tan(ra), 0.16, { uv: 1.36, t: [1.14, 0.96, 0.78] });
                B.prism('mbeam', 'x', shW / 2 - 0.28, shH + 0.24, shD / 2 - 0.05, (shD / 2 - 0.05) * Math.tan(ra), 0.16, { uv: 1.36, t: [1.14, 0.96, 0.78] });
            });

        }

        return { rects, platform: null, w: W, d: D, h: 3.6 };
    }

    /** резная панель пилона (2.5 x 5.2 м → 480x1000), как арочные панели храма: рамка, тёмная ниша, розетка, насечки */
    function makeGatePanelTex() {
        const W = 480, H = 1000, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
        g.fillStyle = '#3e3022'; g.fillRect(0, 0, W, H);
        const arch = (m) => { g.beginPath(); g.moveTo(m, H - m); g.lineTo(m, W / 2); g.arc(W / 2, W / 2, W / 2 - m, Math.PI, 0); g.lineTo(W - m, H - m); g.closePath(); };
        arch(6); g.fillStyle = '#4c3b2a'; g.fill(); g.lineWidth = 6; g.strokeStyle = 'rgba(40,24,8,0.85)'; g.stroke();
        arch(30); g.fillStyle = '#241b13'; g.fill(); g.lineWidth = 4; g.strokeStyle = 'rgba(25,14,4,0.9)'; g.stroke();
        const fg = g.createLinearGradient(0, 0, W, H); fg.addColorStop(0, 'rgba(0,0,0,0.42)'); fg.addColorStop(0.5, 'rgba(0,0,0,0.05)'); fg.addColorStop(1, 'rgba(0,0,0,0.3)'); arch(30); g.fillStyle = fg; g.fill();
        const carve = (fn) => { for (const [ox, oy, col] of [[3, 3, 'rgba(0,0,0,0.65)'], [0, 0, 'rgba(80,64,46,0.7)']]) { g.save(); g.translate(ox, oy); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 6; g.lineCap = 'round'; fn(); g.restore(); } };
        const cx = W / 2, cy = 330;
        carve(() => {
            g.beginPath(); g.arc(cx, cy, 92, 0, 7); g.stroke(); g.beginPath(); g.arc(cx, cy, 60, 0, 7); g.stroke(); g.beginPath(); g.arc(cx, cy, 20, 0, 7); g.fill();
            for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; g.beginPath(); g.moveTo(cx + Math.cos(a) * 104, cy + Math.sin(a) * 104); g.lineTo(cx + Math.cos(a) * 134, cy + Math.sin(a) * 134); g.stroke(); }
            g.beginPath(); g.moveTo(cx - 100, 640); g.lineTo(cx + 100, 640); g.moveTo(cx - 70, 664); g.lineTo(cx + 70, 664); g.stroke();
            for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(cx + i * 36, 720); g.lineTo(cx + i * 36, 860 - Math.abs(i) * 14); g.stroke(); }
        });
        const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return { map: t };
    }
    /** фриз над проёмом (5.8 x 0.9 м → 1024x160): резные знаки стихий (волна, пламя, вихрь, меандр) */
    function makeGateSignTex() {
        const W = 1024, H = 160, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
        g.fillStyle = '#3e3022'; g.fillRect(0, 0, W, H);
        g.fillStyle = '#241b13'; g.fillRect(0, 14, W, H - 28);
        const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(0,0,0,0.35)'); gr.addColorStop(0.4, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.2)'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
        const carve = (fn) => { for (const [ox, oy, col] of [[2.5, 2.5, 'rgba(0,0,0,0.65)'], [0, 0, 'rgba(80,64,46,0.7)']]) { g.save(); g.translate(ox, oy); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 5; g.lineCap = 'round'; fn(); g.restore(); } };
        carve(() => {
            g.beginPath(); g.moveTo(0, 22); g.lineTo(W, 22); g.moveTo(0, H - 22); g.lineTo(W, H - 22); g.stroke();
            const cy = H / 2;
            { const x0 = 40; g.beginPath(); for (let x = 0; x <= 180; x += 6) { const y = cy + Math.sin(x / 180 * Math.PI * 4) * 18; x ? g.lineTo(x0 + x, y) : g.moveTo(x0 + x, y); } g.stroke(); }
            { const x0 = 290; for (let i = 0; i < 3; i++) { const x = x0 + i * 60; g.beginPath(); g.moveTo(x, cy + 34); g.bezierCurveTo(x - 24, cy + 6, x + 4, cy - 10, x - 2, cy - 36); g.bezierCurveTo(x + 22, cy - 10, x + 26, cy + 10, x, cy + 34); g.stroke(); } }
            { const x0 = 590; g.beginPath(); for (let a = 0; a < 11; a += 0.2) { const r = 4 + a * 3.4, px = x0 + 40 + Math.cos(a) * r, py = cy + Math.sin(a) * r; a ? g.lineTo(px, py) : g.moveTo(px, py); } g.stroke(); }
            { const x0 = 760; g.beginPath(); for (let i = 0; i < 6; i++) { const x = x0 + i * 40; g.moveTo(x, cy + 24); g.lineTo(x, cy - 24); g.lineTo(x + 26, cy - 24); g.lineTo(x + 26, cy + 8); g.lineTo(x + 12, cy + 8); } g.stroke(); }
        });
        const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return { map: t };
    }

    // ------------------------------------------------------------------ часовня (chapel): витраж, розетка, знамя — canvas, прозрачное по маске (alphaTest)
    function chapelTex(c) {
        const t = new THREE.CanvasTexture(c);
        if (THREE.SRGBColorSpace !== undefined && 'colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace;
        else if (THREE.sRGBEncoding !== undefined) t.encoding = THREE.sRGBEncoding;
        t.anisotropy = 4; return { map: t };
    }
    function chapelStar(g, cx, cy, R, r, n, fill) {   // n-лучевая звезда (компас)
        g.beginPath();
        for (let i = 0; i < n * 2; i++) { const a = -Math.PI / 2 + i * Math.PI / n, rr = i % 2 ? r : R; i ? g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr) : g.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
        g.closePath(); g.fillStyle = fill; g.fill();
    }
    function makeChapelGlassTex() {   // стрельчатое окно 256×512: вне арки — прозрачно; свинцовые переплёты, синее стекло с тёплым светом
        const W = 256, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
        const arch = (i) => {   // стрельчатая арка: высота стрелы 0.75 ширины (в окне 0.85×2.4 м — 0.87 м)
            const x0 = i, x1 = W - i, ys = i + 0.75 * (x1 - x0), k = 0.55 * (ys - i);
            g.beginPath(); g.moveTo(x0, H - i); g.lineTo(x0, ys);
            g.quadraticCurveTo(x0, ys - k, W / 2, i); g.quadraticCurveTo(x1, ys - k, x1, ys);
            g.lineTo(x1, H - i); g.closePath();
        };
        arch(4); g.fillStyle = '#1b1a1e'; g.fill();                       // свинцовая рама
        g.save(); arch(16); g.clip();
        const gr = g.createRadialGradient(W / 2, H * 0.55, 10, W / 2, H * 0.55, H * 0.6);
        gr.addColorStop(0, '#f2c46a'); gr.addColorStop(0.35, '#4f74c8'); gr.addColorStop(1, '#1d2f78');
        g.fillStyle = gr; g.fillRect(0, 0, W, H);
        let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
        for (let y = 16; y < H; y += 46) for (let x = 0; x < W; x += 64) {   // стёкла разного тона
            const k = rnd(); g.fillStyle = k < 0.18 ? 'rgba(240,190,90,0.55)' : k < 0.3 ? 'rgba(150,40,50,0.35)' : 'rgba(30,60,150,' + (0.1 + rnd() * 0.3).toFixed(2) + ')';
            g.fillRect(x + ((y / 46) % 2 ? 32 : 0) - 32, y, 64, 46);
        }
        chapelStar(g, W / 2, W * 0.5, 46, 16, 4, 'rgba(255,214,120,0.95)');
        g.strokeStyle = '#1b1a1e'; g.lineWidth = 7;
        g.beginPath(); g.moveTo(W / 2, W * 0.75); g.lineTo(W / 2, H); g.stroke();             // средник
        for (let y = W * 0.75 + 40; y < H; y += 58) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
        g.lineWidth = 4; for (let y = W * 0.75 + 69; y < H; y += 58) for (const x of [W * 0.25, W * 0.75]) { g.beginPath(); g.moveTo(x, y - 29); g.lineTo(x, y + 29); g.stroke(); }
        g.restore();
        return chapelTex(c);
    }
    function makeChapelRoseTex() {   // круглая розетка 512: золотое кольцо, лучи, звезда на синем
        const S = 512, c = document.createElement('canvas'); c.width = S; c.height = S; const g = c.getContext('2d'), C = S / 2;
        g.beginPath(); g.arc(C, C, C - 4, 0, Math.PI * 2); g.fillStyle = '#6b5222'; g.fill();
        g.beginPath(); g.arc(C, C, C - 26, 0, Math.PI * 2); g.fillStyle = '#c99a3a'; g.fill();
        g.beginPath(); g.arc(C, C, C - 42, 0, Math.PI * 2); const gr = g.createRadialGradient(C, C, 20, C, C, C); gr.addColorStop(0, '#5a7fd0'); gr.addColorStop(1, '#16286a'); g.fillStyle = gr; g.fill();
        g.strokeStyle = '#c99a3a'; g.lineWidth = 10;
        for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; g.beginPath(); g.moveTo(C + Math.cos(a) * 70, C + Math.sin(a) * 70); g.lineTo(C + Math.cos(a) * (C - 42), C + Math.sin(a) * (C - 42)); g.stroke(); }
        chapelStar(g, C, C, 150, 42, 4, '#f0c860'); chapelStar(g, C, C, 95, 30, 4, '#ffe9a8');
        g.beginPath(); g.arc(C, C, 26, 0, Math.PI * 2); g.fillStyle = '#c99a3a'; g.fill();
        return chapelTex(c);
    }
    function makeChapelBannerTex() {   // знамя 256×640: синее, золотая кайма и звезда, внизу «ласточкин хвост» (прозрачный вырез)
        const W = 256, H = 640, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
        const shape = (i) => { g.beginPath(); g.moveTo(i, i); g.lineTo(W - i, i); g.lineTo(W - i, H - i); g.lineTo(W / 2, H - 90 + i * 0.6); g.lineTo(i, H - i); g.closePath(); };
        shape(0); g.fillStyle = '#c99a3a'; g.fill();
        shape(14); const gr = g.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, '#13246a'); gr.addColorStop(0.5, '#2342a0'); gr.addColorStop(1, '#13246a'); g.fillStyle = gr; g.fill();
        g.strokeStyle = 'rgba(201,154,58,0.9)'; g.lineWidth = 4; shape(26); g.stroke();
        g.beginPath(); g.arc(W / 2, 250, 78, 0, Math.PI * 2); g.strokeStyle = '#c99a3a'; g.lineWidth = 8; g.stroke();
        chapelStar(g, W / 2, 250, 100, 26, 4, '#f0c860'); chapelStar(g, W / 2, 250, 62, 18, 4, '#ffe9a8');
        chapelStar(g, W / 2, 250, 50, 16, 4, '#d8a840');
        for (const y of [60, 440]) { g.fillStyle = '#c99a3a'; g.fillRect(40, y, W - 80, 6); }
        return chapelTex(c);
    }

    function sharedMaterials() {
        if (SHARED) { SHARED.refs++; return SHARED; }
        const T = { stone: makeStoneTex(), marble: makeMarbleTex(), wood: makeWoodTex(), slate: makeSlateTex(), plaster: makePlasterTex(), deck: makeDeckTex(), sign: makeSignTex(), gatePanel: makeGatePanelTex(), gateSign: makeGateSignTex(), chGlass: makeChapelGlassTex(), chRose: makeChapelRoseTex(), chBanner: makeChapelBannerTex(), ofSign: makeOfficeSignTex(), fbanner: makeFortBannerTex(), flat: makeFortLatticeTex(false), flatw: makeFortLatticeTex(true), stSign: makeCraftSignTex('shoe'), fgSign: makeCraftSignTex('anvil'), tlSign: makeCraftSignTex('thread'), acGlass: makeAcademyGlassTex(2), acGlassB: makeAcademyGlassTex(3) };
        const std = (map, bump, o) => new THREE.MeshStandardMaterial(Object.assign({ map, bumpMap: bump || null, bumpScale: bump ? 2.2 : 0, roughness: 0.92, metalness: 0, vertexColors: true }, o || {}));
        SHARED = {
            refs: 1, tex: T,
            mats: {
                stone: std(T.stone.map, T.stone.bump),
                marble: std(T.marble.map, null, { roughness: 0.38, color: 0xd8d6d0 }),
                mgrey: std(T.marble.map, null, { roughness: 0.7, color: 0x9d9686 }),
                wood: std(T.wood.map, null, { roughness: 0.85 }),
                slate: std(T.slate.map, T.slate.bump, { roughness: 0.8 }),
                glass: new THREE.MeshStandardMaterial({ color: 0x24384c, roughness: 0.15, metalness: 0, emissive: 0x0b1622, vertexColors: true }),
                gold: new THREE.MeshStandardMaterial({ color: 0xe0b84a, roughness: 0.45, metalness: 0, emissive: 0x3a2a05, vertexColors: true }),
                dark: new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.9, metalness: 0, vertexColors: true }),
                flame: new THREE.MeshBasicMaterial({ color: 0xffc064, vertexColors: true }),
                plaster: std(T.plaster.map, null, { roughness: 0.95 }),
                deck: std(T.deck.map, null, { roughness: 0.85 }),
                cloth: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, vertexColors: true, side: THREE.DoubleSide }),
                rune: new THREE.MeshBasicMaterial({ color: 0x6be3c0, vertexColors: true }),
                runeW: new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true }),
                gatePortal: makeGatePortalMat(),
                sign: new THREE.MeshStandardMaterial({ map: T.sign.map, roughness: 0.8, metalness: 0, vertexColors: true }),
                gatePanel: new THREE.MeshStandardMaterial({ map: T.gatePanel.map, roughness: 0.9, metalness: 0, vertexColors: true }),
                gateSign: new THREE.MeshStandardMaterial({ map: T.gateSign.map, roughness: 0.7, metalness: 0, vertexColors: true }),
                chGlass: new THREE.MeshStandardMaterial({ map: T.chGlass.map, alphaTest: 0.5, roughness: 0.3, metalness: 0, vertexColors: true, emissive: 0xffffff, emissiveMap: T.chGlass.map, emissiveIntensity: 0.45 }),
                chRose: new THREE.MeshStandardMaterial({ map: T.chRose.map, alphaTest: 0.5, roughness: 0.6, metalness: 0, vertexColors: true, emissive: 0xffffff, emissiveMap: T.chRose.map, emissiveIntensity: 0.15 }),
                chBanner: new THREE.MeshStandardMaterial({ map: T.chBanner.map, alphaTest: 0.5, roughness: 0.9, metalness: 0, vertexColors: true, side: THREE.DoubleSide }),
                ofSign: new THREE.MeshStandardMaterial({ map: T.ofSign.map, roughness: 0.8, metalness: 0, vertexColors: true }),
                fbanner: new THREE.MeshStandardMaterial({ map: T.fbanner.map, alphaTest: 0.5, roughness: 0.92, metalness: 0, vertexColors: true, side: THREE.DoubleSide }),
                stSign: new THREE.MeshStandardMaterial({ map: T.stSign.map, roughness: 0.85, metalness: 0, vertexColors: true }),
                fgSign: new THREE.MeshStandardMaterial({ map: T.fgSign.map, roughness: 0.85, metalness: 0, vertexColors: true }),
                tlSign: new THREE.MeshStandardMaterial({ map: T.tlSign.map, roughness: 0.85, metalness: 0, vertexColors: true }),
                acGlass: new THREE.MeshStandardMaterial({ map: T.acGlass.map, alphaTest: 0.5, roughness: 0.3, metalness: 0, vertexColors: true, emissive: 0xffffff, emissiveMap: T.acGlass.map, emissiveIntensity: 0.4 }),
                acGlassB: new THREE.MeshStandardMaterial({ map: T.acGlassB.map, alphaTest: 0.5, roughness: 0.3, metalness: 0, vertexColors: true, emissive: 0xffffff, emissiveMap: T.acGlassB.map, emissiveIntensity: 0.4 }),
                flat: new THREE.MeshStandardMaterial({ map: T.flat.map, roughness: 0.35, metalness: 0, vertexColors: true }),
                flatw: new THREE.MeshStandardMaterial({ map: T.flatw.map, roughness: 0.4, metalness: 0, vertexColors: true, emissive: 0xffffff, emissiveMap: T.flatw.map, emissiveIntensity: 0.45 })
            }
        };
        // текстуры из Meshy-коттеджа (build_assets: townMeshStone/Plinth/Window) для домов с meshTex: true; без них — обычный камень
        const A = (window.GAME_ASSETS && window.GAME_ASSETS.textures) || {}, M = SHARED.mats;
        const imgTex = (key, ry, clampV) => {
            if (!A[key]) return null;
            const t = new THREE.TextureLoader().load(A[key]);
            t.wrapS = THREE.RepeatWrapping; t.wrapT = clampV ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
            if (ry) t.repeat.set(1, ry);
            if (THREE.SRGBColorSpace !== undefined && 'colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace;
            else if (THREE.sRGBEncoding !== undefined) t.encoding = THREE.sRGBEncoding;
            t.anisotropy = 4; T['img_' + key] = { map: t };
            return t;
        };
        const ms = imgTex('townMeshStone'), mp = imgTex('townMeshPlinth', 6.29), mw = imgTex('townMeshWindow', 0, true), md = imgTex('townMeshDoor', 0, true), mb = imgTex('townMeshBeam', 6.125);
        const mws = imgTex('townWallStone', 0.4831, true);   // кирпич+цоколь, снятые с нижней части башен ворот; по длине бесшовный (период 1.667 м)
        M.mstone = ms ? std(ms, T.stone.bump, { roughness: 0.92, bumpScale: 1.4 }) : M.stone;
        M.mplinth = mp ? std(mp, T.stone.bump, { roughness: 0.9,  bumpScale: 1.0 }) : M.stone;
        M.raw = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93, metalness: 0, vertexColors: true });   // сырое дерево без текстуры: цвет задаётся вершинами (как мостик домашнего лагеря)
        M.mbeam = mb ? std(mb, null, { roughness: 0.85 }) : M.wood;
        M.mdoor = md ? new THREE.MeshStandardMaterial({ map: md, roughness: 0.8, metalness: 0, vertexColors: true, emissive: 0x2a1806, emissiveMap: md, emissiveIntensity: 0.25 }) : M.wood;
        M.mwin = mw ? new THREE.MeshStandardMaterial({ map: mw, roughness: 0.8, metalness: 0, vertexColors: true, emissive: 0x3a2508, emissiveMap: mw, emissiveIntensity: 0.35 }) : M.glass;
        // окно без цветочного ящика для первого этажа: верх картинки (рама, ставни, стекло) + каменная стена и деревянный подоконник, собранные на canvas
        if (mw && A.townMeshWindow) {
            const cv = document.createElement('canvas'); cv.width = 512; cv.height = 332;
            const tex = new THREE.CanvasTexture(cv);
            tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = 4;
            if (THREE.SRGBColorSpace !== undefined && 'colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
            else if (THREE.sRGBEncoding !== undefined) tex.encoding = THREE.sRGBEncoding;
            const img = new Image();
            img.onload = () => {
                const g = cv.getContext('2d');
                g.drawImage(img, 0, 0, 512, 290, 0, 0, 512, 290);                                              // рама, ставни, стекло
                for (let x = 0, k = 0; x < 512; x += 85, k++) {                                               // каменная стена под ставнями
                    g.save(); g.translate(k % 2 ? x + 85 : x, 0); if (k % 2) g.scale(-1, 1);
                    g.drawImage(img, 0, 322, 85, 52, 0, 290, 85, 42); g.restore();
                }
                g.drawImage(img, 112, 8, 294, 50, 108, 270, 300, 34);                                          // подоконник из бруса перемычки
                g.fillStyle = 'rgba(30,16,6,0.35)'; g.fillRect(108, 304, 300, 4);
                g.fillStyle = 'rgba(30,16,6,0.28)'; g.fillRect(10, 288, 125, 3); g.fillRect(376, 288, 130, 3);   // нижний край ставней
                tex.needsUpdate = true;
            };
            img.src = A.townMeshWindow;
            M.mwinnf = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, metalness: 0, vertexColors: true, emissive: 0x3a2508, emissiveMap: tex, emissiveIntensity: 0.35 });
        } else M.mwinnf = M.mwin || M.glass;
        // деревенская таверна (villageTavern): текстуры с Meshy «Timber Tankard Inn»; repeat.y — поправка на пропорции тайла
        const vp = imgTex('villageTavernPlaster'), vb = imgTex('villageTavernBeam', 9.14), vs = imgTex('villageTavernShingle', 1.93);
        const vd = imgTex('villageTavernDoor', 0, true), vw = imgTex('villageTavernWindow', 0, true), vg = imgTex('villageTavernSign', 0, true);
        M.vplaster = vp ? std(vp, null, { roughness: 0.95 }) : M.plaster;
        M.vbeam = vb ? std(vb, null, { roughness: 0.85 }) : M.wood;
        const pp = imgTex('portPlank');
        M.plank = pp ? std(pp, null, { roughness: 0.92 }) : M.wood;   // доски настила порта (текстура с лавочки таверны)
        const dp = imgTex('deckPlanks', 0, true);
        M.dplank = dp ? std(dp, null, { roughness: 0.93 }) : M.plank;   // атлас досок настила пирсов/мостков (6 досок, box(..., { atlas: { row } }))
        const cb = imgTex('corralBeams', 0, true);
        M.cbeam = cb ? std(cb, null, { roughness: 0.85 }) : M.mbeam;    // атлас дубовых брусьев/досок нового загона (corral_beams.jpg)
        const spk = imgTex('stallPlanks', 0, true);
        M.splank = spk ? std(spk, null, { roughness: 0.88 }) : M.dplank;   // атлас 6 досок прилавков рынка (stall_planks.jpg, раскладка как deckPlanks)
        const hb = imgTex('herbAtlas', 0, true);   // травы лавки травницы (herb_atlas.webp): карточки с вырезом, без теней
        M.herb = hb ? new THREE.MeshStandardMaterial({ map: hb, alphaTest: 0.42, roughness: 0.95, metalness: 0, vertexColors: true }) : M.raw;
        M.potion = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.16, metalness: 0, vertexColors: true });   // стекло бутылей и зелье
        M.iron = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.35, vertexColors: true });    // чугунный котёл
        // Рынок (2026-12-03): полосатые тенты лотков (awn0..3) и их фестончатые подзоры (awv0..3), вода фонтана площади
        const AWN = [['#6c302a', '#cdc2a8'], ['#2f4566', '#cdc2a8'], ['#44583a', '#ccc2a8'], ['#86622c', '#d2c8ae']];
        AWN.forEach((cc, k) => {
            for (const val of [false, true]) {
                const c = document.createElement('canvas'); c.width = 256; c.height = val ? 64 : 256;
                const g = c.getContext('2d'), H = c.height;
                for (let i = 0; i < 8; i++) { g.fillStyle = cc[i % 2]; g.fillRect(i * 32, 0, 32, H); }   // 8 полос по 0.25 м (текстура = 2 м)
                const rr = mulberry32(31 + k * 7 + (val ? 3 : 0));
                const im = g.getImageData(0, 0, 256, H), d = im.data;
                for (let y = 0; y < H; y++) for (let x = 0; x < 256; x++) {   // ткань: нить, лёгкая выгоревшая неравномерность
                    const i = (y * 256 + x) * 4, n = (rr() - 0.5) * 18 + ((x + y) % 3 === 0 ? -6 : 0) + ((y % 4) === 0 ? -5 : 0) - (val ? 0 : y / H * 14);
                    d[i] = clamp255(d[i] + n); d[i + 1] = clamp255(d[i + 1] + n); d[i + 2] = clamp255(d[i + 2] + n);
                }
                g.putImageData(im, 0, 0);
                if (val) {   // подзор: полосы + фестоны снизу (прозрачный вырез), тёмная кайма по верху
                    g.fillStyle = 'rgba(40,24,12,0.45)'; g.fillRect(0, 0, 256, 5);
                    g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000';
                    for (let i = 0; i < 8; i++) { g.beginPath(); g.ellipse(i * 32 + 32, H + 2, 16, 22, 0, 0, Math.PI * 2); g.fill(); }
                    g.globalCompositeOperation = 'source-over';
                }
                const t = toTexture(c, true); if (val) t.wrapT = THREE.ClampToEdgeWrapping;
                T[(val ? 'awv' : 'awn') + k] = { map: t };
                M[(val ? 'awv' : 'awn') + k] = new THREE.MeshStandardMaterial({ map: t, roughness: 0.95, metalness: 0, vertexColors: true, side: THREE.DoubleSide, alphaTest: val ? 0.5 : 0 });
            }
        });
        // Вода фонтана (2026-12-03, как у водопада waterfall.js): шейдеры без освещения, всё движение — в шейдере по SHARED.time (AveloraTown.update).
        // fwater: гладь; color атрибут вершин = (локальный x, локальный z, радиус падения струи) — от него расходится рябь и пена.
        // fwfall: перелив; color.r = доля пути струи сверху вниз (0…1), uv — метры по кругу / вдоль струи.
        // fspray: брызги — точки, полёт по параболе в вершинном шейдере.
        const WGL = `
            float fw_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
            float fw_noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
                return mix(mix(fw_hash(i), fw_hash(i + vec2(1.0, 0.0)), f.x), mix(fw_hash(i + vec2(0.0, 1.0)), fw_hash(i + vec2(1.0, 1.0)), f.x), f.y); }
            float fw_fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { v += a * fw_noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return v; }`;
        const TIME = SHARED.time = { value: 0 };
        const wmat = (vs, fs, o) => new THREE.ShaderMaterial(Object.assign({
            uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
            vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, fog: true
        }, o || {}));
        M.fwater = wmat(`
            attribute vec3 color;
            varying vec3 vC; varying vec3 vViewW;
            #include <fog_pars_vertex>
            void main() { vC = color; vec4 wp = modelMatrix * vec4(position, 1.0); vViewW = cameraPosition - wp.xyz;
                vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
                #include <fog_vertex>
            }`, `
            uniform float uTime;
            varying vec3 vC; varying vec3 vViewW;
            #include <fog_pars_fragment>
            ${WGL}
            void main() {
                vec2 m = vC.xy; float d = length(m), land = vC.z, dl = abs(d - land);
                float rip = sin(dl * 16.0 - uTime * 6.0) * exp(-dl * 2.2);                       // кольца от места падения струи
                float n = fw_fbm(m * 1.7 + vec2(uTime * 0.25, -uTime * 0.18));
                float foam = exp(-dl * 9.0) * (0.55 + 0.6 * fw_fbm(m * 5.0 + uTime * 1.3));       // белая вода у падения
                vec3 deep = vec3(0.05, 0.16, 0.21), light = vec3(0.22, 0.42, 0.48);
                vec3 col = mix(deep, light, clamp(n * 0.8 + rip * 0.22, 0.0, 1.0));
                vec3 V = normalize(vViewW); float fres = pow(1.0 - abs(V.y), 3.0);
                col += vec3(0.28, 0.36, 0.40) * fres;
                float spark = pow(fw_noise(m * 7.0 + vec2(uTime * 0.8, -uTime * 0.6)), 22.0) * (0.6 + rip * 0.4);
                col = mix(col, vec3(0.9, 0.96, 1.0), clamp(foam * 0.8 + spark, 0.0, 1.0));
                gl_FragColor = vec4(col, 0.94);
                #include <fog_fragment>
            }`, { depthWrite: true });
        M.fwfall = wmat(`
            attribute vec3 color;
            varying vec2 vUv; varying float vAlong; varying vec3 vNormalW; varying vec3 vViewW;
            #include <fog_pars_vertex>
            void main() { vUv = uv; vAlong = color.r; vec4 wp = modelMatrix * vec4(position, 1.0);
                vNormalW = normalize(mat3(modelMatrix) * normal); vViewW = cameraPosition - wp.xyz;
                vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
                #include <fog_vertex>
            }`, `
            uniform float uTime;
            varying vec2 vUv; varying float vAlong; varying vec3 vNormalW; varying vec3 vViewW;
            #include <fog_pars_fragment>
            ${WGL}
            void main() {
                vec2 m = vUv * ${TEX_M.toFixed(1)};                                                 // метры: x — по кругу, y — вниз по струе
                float flow = m.y - uTime * 2.6;
                float n1 = fw_fbm(vec2(m.x * 3.0, flow * 1.4)), n2 = fw_fbm(vec2(m.x * 8.0 + 5.3, flow * 3.2));
                float streak = smoothstep(0.36, 0.8, n1 * 0.55 + n2 * 0.45);
                float head = smoothstep(0.0, 0.12, vAlong), tail = smoothstep(0.72, 1.0, vAlong);
                float foam = clamp(streak * 0.7 + tail * (0.5 + 0.6 * n2), 0.0, 1.0);
                vec3 col = mix(mix(vec3(0.2, 0.4, 0.46), vec3(0.58, 0.78, 0.84), n1), vec3(0.93, 0.97, 1.0), foam);
                vec3 N = normalize(vNormalW), V = normalize(vViewW);
                col += vec3(0.1, 0.13, 0.15) * pow(1.0 - abs(dot(N, V)), 2.0);
                float a = 0.85 * head * (0.32 + 0.68 * max(streak, foam));
                if (a < 0.02) discard;
                gl_FragColor = vec4(col, a);
                #include <fog_fragment>
            }`, { side: THREE.DoubleSide });
        M.fspray = wmat(`
            uniform float uTime, uPixelScale;
            attribute vec3 aVel; attribute float aPhase, aLife, aSize, aFloor;
            varying float vAlpha;
            #include <fog_pars_vertex>
            void main() {
                float t = mod(uTime + aPhase * aLife, aLife), k = t / aLife;
                vec3 p = position + aVel * t; p.y -= 4.9 * t * t; p.y = max(p.y, aFloor);
                vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
                gl_Position = projectionMatrix * mvPosition;
                gl_PointSize = aSize * (1.0 + 0.8 * k) * uPixelScale / max(1.0, -mvPosition.z);
                vAlpha = smoothstep(0.0, 0.1, k) * (1.0 - smoothstep(0.5, 1.0, k));
                #include <fog_vertex>
            }`, `
            varying float vAlpha;
            #include <fog_pars_fragment>
            void main() { vec2 c = gl_PointCoord - 0.5; float r2 = dot(c, c) * 4.0; if (r2 > 1.0) discard;
                gl_FragColor = vec4(0.94, 0.97, 1.0, exp(-r2 * 3.0) * vAlpha * 0.75);
                #include <fog_fragment>
            }`);
        M.fspray.uniforms.uPixelScale = { value: 800 };
        for (const k of ['fwater', 'fwfall', 'fspray']) M[k].uniforms.uTime = TIME;
        M.vshingle = vs ? std(vs, null, { roughness: 0.9 }) : M.slate;
        M.vdoor = vd ? new THREE.MeshStandardMaterial({ map: vd, roughness: 0.8, metalness: 0, vertexColors: true, emissive: 0x2a1806, emissiveMap: vd, emissiveIntensity: 0.2 }) : M.wood;
        M.vwin = vw ? new THREE.MeshStandardMaterial({ map: vw, roughness: 0.8, metalness: 0, vertexColors: true, emissive: 0x3a2508, emissiveMap: vw, emissiveIntensity: 0.35 }) : M.glass;
        M.vsign = vg ? new THREE.MeshStandardMaterial({ map: vg, roughness: 0.8, metalness: 0, vertexColors: true }) : M.sign;
        // Стена: тот же камень, что у башен (sRGB-режим, как у GLB ворот и башни)
        M.wallstone = mws ? new THREE.MeshStandardMaterial({ map: mws, roughness: 0.9, metalness: 0, vertexColors: true }) : M.mstone;
        // верх стены: тот же кирпич, но с повтором по обеим осям (боковая текстура на верхней грани тянется полосами)
        const mwc = imgTex('townWallCap');
        M.wallcap = mwc ? new THREE.MeshStandardMaterial({ map: mwc, roughness: 0.9, metalness: 0, vertexColors: true }) : M.mstone;
        // крепость (ворота, башни): кладка стены без цоколя, бесшовная и по высоте. Тайл 1.667 × 0.751 м; сдвиг — чтобы ряды шли вровень со стеной (цоколь стены кончается на 0.45 м)
        M.fstone = M.wallstone; M.fblock = M.wallstone;
        if (mws) {
            const mk = (sx, sy, sw, sh, mirror) => {
                const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
                const t = chapelTex(cv).map; t.wrapS = t.wrapT = mirror ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
                const img = new Image(); img.onload = () => { cv.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, 512, 256); t.needsUpdate = true; }; img.src = A.townWallStone;
                return t;
            };
            const ts = mk(0, 445, 512, 222.5, false), tb = mk(196, 474, 158, 84, true);   // ряд кладки; середина одного камня без шва
            ts.repeat.set(1, 2.218); ts.offset.set(0, 0.399); tb.repeat.set(1.2, 2.2);
            T.fstone = { map: ts }; T.fblock = { map: tb };
            M.fstone = new THREE.MeshStandardMaterial({ map: ts, roughness: 0.9, metalness: 0, vertexColors: true });
            M.fblock = new THREE.MeshStandardMaterial({ map: tb, roughness: 0.9, metalness: 0, vertexColors: true });
            if (window.AveloraColor) { window.AveloraColor.srgb(M.fstone); window.AveloraColor.srgb(M.fblock); }
        }
        if (mws && window.AveloraColor) { window.AveloraColor.srgb(M.wallstone); window.AveloraColor.srgb(M.wallcap); }
        return SHARED;
    }
    function releaseMaterials() {
        if (!SHARED) return;
        if (--SHARED.refs > 0) return;
        new Set(Object.values(SHARED.mats)).forEach(m => m.dispose());
        Object.values(SHARED.tex).forEach(t => { if (t.map) t.map.dispose(); if (t.bump) t.bump.dispose(); });
        SHARED = null;
    }

    // ------------------------------------------------------------------ сборщик геометрии
    class Buf {
        constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
        vert(x, y, z, nx, ny, nz, u, v, r, g, b) {
            this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.c.push(r, g, b);
            return this.p.length / 3 - 1;
        }
        tris() { return this.i.length / 3; }
        mesh(mat) {
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
            geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
            geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
            geo.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
            geo.setIndex(this.i);
            geo.computeBoundingSphere();
            const m = new THREE.Mesh(geo, mat);
            m.castShadow = true; m.receiveShadow = true;
            return m;
        }
    }

    const FACES = [   // [нормаль, 4 угла (знаки hx,hy,hz) против часовой снаружи, ось u, ось v] — u/v: [индекс оси, знак]
        { n: [1, 0, 0], v: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]], u: [2, -1], w: [1, 1] },
        { n: [-1, 0, 0], v: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]], u: [2, 1], w: [1, 1] },
        { n: [0, 1, 0], v: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]], u: [0, 1], w: [2, -1], top: true },
        { n: [0, -1, 0], v: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]], u: [0, 1], w: [2, 1], bottom: true },
        { n: [0, 0, 1], v: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], u: [0, 1], w: [1, 1] },
        { n: [0, 0, -1], v: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]], u: [0, -1], w: [1, 1] }
    ];

    /** Здание: набор буферов по материалам + преобразование «локальные координаты → мир» (поворот r, сдвиг x, y, z). */
    class Builder {
        constructor(x, y, z, r, seed) {
            this.x = x; this.y = y; this.z = z; this.r = r; this.cs = Math.cos(r); this.sn = Math.sin(r);
            this.bufs = {}; this.rnd = mulberry32(seed || 1); this.fr = null;
        }
        buf(name) { return this.bufs[name] || (this.bufs[name] = new Buf()); }
        /** Локальная система внутри здания: {x, z, yaw} — точки (lx, lz) поворачиваются на yaw и сдвигаются. */
        frame(fr, fn) { const old = this.fr; this.fr = fr; fn(); this.fr = old; }
        T(lx, ly, lz) {
            let X = lx, Z = lz;
            const f = this.fr;
            if (f) { const c = Math.cos(f.yaw || 0), s = Math.sin(f.yaw || 0); X = lx * c + lz * s + (f.x || 0); Z = -lx * s + lz * c + (f.z || 0); }
            return [X * this.cs + Z * this.sn + this.x, ly + this.y, -X * this.sn + Z * this.cs + this.z];
        }
        N(nx, ny, nz) {
            let X = nx, Z = nz;
            const f = this.fr;
            if (f) { const c = Math.cos(f.yaw || 0), s = Math.sin(f.yaw || 0); X = nx * c + nz * s; Z = -nx * s + nz * c; }
            return [X * this.cs + Z * this.sn, ny, -X * this.sn + Z * this.cs];
        }
        tint(o) {
            const t = o && o.t !== undefined ? o.t : 1, j = (o && o.jit) ? 1 + (this.rnd() - 0.5) * o.jit : 1;
            return Array.isArray(t) ? [t[0] * j, t[1] * j, t[2] * j] : [t * j, t * j, t * j];
        }

        /** Коробка с центром (cx,cy,cz), размерами (sx,sy,sz), поворотом o.rx/ry/rz (Euler YXZ) вокруг центра. */
        box(mat, cx, cy, cz, sx, sy, sz, o) {
            o = o || {};
            const b = this.buf(mat), hx = sx / 2, hy = sy / 2, hz = sz / 2, col = this.tint(o);
            const rot = (o.rx || o.ry || o.rz) ? new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ')) : null;
            const us = (o.uv || 1) / TEX_M, ox = o.ou || 0, oy = o.ov || 0, h3 = [hx, hy, hz], c3 = [cx, cy, cz];
            const vec = new THREE.Vector3();
            for (const F of FACES) {
                if (F.bottom && !o.bottom) continue;
                const idx = [];
                for (const s of F.v) {
                    const lx = s[0] * hx, ly = s[1] * hy, lz = s[2] * hz, loc = [lx, ly, lz];
                    let u = ((c3[F.u[0]] + loc[F.u[0]]) * F.u[1]) * us + ox, v = ((c3[F.w[0]] + loc[F.w[0]]) * F.w[1]) * us + oy;
                    if (o.vert && !F.top && !F.bottom) { const t = u; u = v - oy + ox; v = t - ox + oy; }   // вертикальный брус: узор вдоль стойки (по u идёт высота)
                    if (o.atlas) {   // одна доска/брус атласа целиком на коробку: u — вдоль длины, v — строка атласа
                        const A = o.atlas, L = A.ax === 2 ? 2 : A.ax === 1 ? 1 : 0, t3 = [(s[0] + 1) / 2, (s[1] + 1) / 2, (s[2] + 1) / 2];
                        const C = L === 1 ? (F.n[0] ? 2 : 0) : 2 - L;
                        let U = t3[L], V = L === 1 ? t3[C] : (F.n[C] ? t3[1] * 0.08 + (F.n[C] > 0 ? 0.92 : 0) : t3[C]);
                        if (A.beam) { const N = F.n[0] ? 0 : F.n[1] ? 1 : 2, CB = [1, 0, 2].find(q => q !== L && q !== N); V = t3[CB]; }   // объёмный брус: вся строка на каждой длинной грани
                        if (A.fu) U = 1 - U; if (A.fv) V = 1 - V;
                        u = 0.002 + U * 0.996; v = 1 - (A.row * DECK_ATLAS.row + DECK_ATLAS.pad + V * (DECK_ATLAS.row - 2 * DECK_ATLAS.pad)) / DECK_ATLAS.h;
                    }
                    let px = lx, py = ly, pz = lz, nx = F.n[0], ny = F.n[1], nz = F.n[2];
                    if (rot) {
                        vec.set(lx, ly, lz).applyMatrix4(rot); px = vec.x; py = vec.y; pz = vec.z;
                        vec.set(nx, ny, nz).transformDirection(rot); nx = vec.x; ny = vec.y; nz = vec.z;
                    }
                    const P = this.T(px + cx, py + cy, pz + cz), Nn = this.N(nx, ny, nz);
                    idx.push(b.vert(P[0], P[1], P[2], Nn[0], Nn[1], Nn[2], u, v, col[0], col[1], col[2]));
                }
                b.i.push(idx[0], idx[1], idx[2], idx[0], idx[2], idx[3]);
            }
        }

        /** Выпуклый многоугольник (точки в локальных координатах); n — внешняя нормаль (нужна для порядка обхода и UV). */
        poly(mat, pts, n, o) {
            o = o || {};
            const b = this.buf(mat), col = this.tint(o), us = (o.uv || 1) / TEX_M;
            const a = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]];
            const c = [pts[2][0] - pts[0][0], pts[2][1] - pts[0][1], pts[2][2] - pts[0][2]];
            const g = [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];
            const P = (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] >= 0) ? pts : pts.slice().reverse();
            const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
            const Nn = this.N(n[0], n[1], n[2]), idx = [];
            for (const p of P) {
                let u, v;
                if (ax >= ay && ax >= az) { u = p[2]; v = p[1]; } else if (ay >= az) { u = p[0]; v = p[2]; } else { u = p[0]; v = p[1]; }
                const W = this.T(p[0], p[1], p[2]);
                idx.push(b.vert(W[0], W[1], W[2], Nn[0], Nn[1], Nn[2], u * us + (o.ou || 0), v * (o.vs || us) + (o.ov || 0), col[0], col[1], col[2]));
            }
            for (let k = 1; k < idx.length - 1; k++) b.i.push(idx[0], idx[k], idx[k + 1]);
        }

        /** Треугольная призма (фронтон): axis 'x' — треугольник в плоскости YZ, выдавлен по X; 'z' — в XY, выдавлен по Z.
         *  a — координата центра по оси выдавливания, y0 — основание, hb — половина основания, h — высота, th — толщина. */
        prism(mat, axis, a, y0, hb, h, th, o) {
            const t2 = th / 2, L = Math.hypot(hb, h);
            if (axis === 'x') {
                const A = a + t2, B = a - t2;
                this.poly(mat, [[A, y0, -hb], [A, y0, hb], [A, y0 + h, 0]], [1, 0, 0], o);
                this.poly(mat, [[B, y0, -hb], [B, y0, hb], [B, y0 + h, 0]], [-1, 0, 0], o);
                this.poly(mat, [[B, y0, -hb], [A, y0, -hb], [A, y0 + h, 0], [B, y0 + h, 0]], [0, hb / L, -h / L], o);
                this.poly(mat, [[B, y0, hb], [A, y0, hb], [A, y0 + h, 0], [B, y0 + h, 0]], [0, hb / L, h / L], o);
            } else {
                const A = a + t2, B = a - t2;
                this.poly(mat, [[-hb, y0, A], [hb, y0, A], [0, y0 + h, A]], [0, 0, 1], o);
                this.poly(mat, [[-hb, y0, B], [hb, y0, B], [0, y0 + h, B]], [0, 0, -1], o);
                this.poly(mat, [[-hb, y0, B], [-hb, y0, A], [0, y0 + h, A], [0, y0 + h, B]], [-h / L, hb / L, 0], o);
                this.poly(mat, [[hb, y0, B], [hb, y0, A], [0, y0 + h, A], [0, y0 + h, B]], [h / L, hb / L, 0], o);
            }
        }

        /** Плоская табличка (текстура на всю поверхность, uv 0–1), лицом на +Z текущей рамки. */
        sign(mat, cx, cy, cz, w, h) {
            const b = this.buf(mat), Nn = this.N(0, 0, 1), hx = w / 2, hy = h / 2, idx = [];
            for (const [sx, sy, u, v] of [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]]) {
                const P = this.T(cx + sx * hx, cy + sy * hy, cz);
                idx.push(b.vert(P[0], P[1], P[2], Nn[0], Nn[1], Nn[2], u, v, 1, 1, 1));
            }
            b.i.push(idx[0], idx[1], idx[2], idx[0], idx[2], idx[3]);
        }

        /** Вертикальный усечённый цилиндр; o.rings — колец по высоте, o.flute — желобки (колонна), o.ent — энтазис. */
        cyl(mat, cx, y0, cz, rB, rT, h, segs, o) {
            o = o || {};
            const b = this.buf(mat), col = this.tint(o), rings = o.rings || 1, us = (o.uv || 1) / TEX_M, slope = (rB - rT) / h;
            const base = [];
            for (let k = 0; k <= rings; k++) {
                const t = k / rings, y = y0 + t * h;
                let rr = rB + (rT - rB) * t;
                if (o.ent) rr *= 1 + o.ent * Math.sin(Math.PI * t);
                for (let i = 0; i <= segs; i++) {
                    const th = (i % segs) / segs * Math.PI * 2, cs = Math.cos(th), sn = Math.sin(th);
                    const fr = o.flute ? ((i % 3 === 0) ? 1 : 0.935) : 1;
                    const nl = Math.hypot(1, slope), P = this.T(cx + cs * rr * fr, y, cz + sn * rr * fr), Nn = this.N(cs / nl, slope / nl, sn / nl);
                    let cu = (i / segs) * (2 * Math.PI * rB) * us, cv = y * us;
                    if (o.atlas) { cu = 0.002 + t * 0.996; cv = 1 - (o.atlas.row * DECK_ATLAS.row + DECK_ATLAS.pad + (i / segs) * (DECK_ATLAS.row - 2 * DECK_ATLAS.pad)) / DECK_ATLAS.h; }   // доска атласа: вдоль высоты, по кругу — поперёк строки
                    base.push(b.vert(P[0], P[1], P[2], Nn[0], Nn[1], Nn[2], cu, cv, col[0], col[1], col[2]));
                }
            }
            const row = segs + 1;
            for (let k = 0; k < rings; k++) for (let i = 0; i < segs; i++) {
                const a = k * row + i, bb = a + 1, c = a + row + 1, d = a + row;
                b.i.push(base[a], base[d], base[c], base[a], base[c], base[bb]);
            }
        }
    }

    // ------------------------------------------------------------------ серый дом в стиле Штормграда
    function buildStoneHouse(B, cfg) {
        const W = cfg.W || 8.2, D = cfg.D || 6.2, H = cfg.H || 3.5, FR = D / 2;
        const rect = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        const MT = !!cfg.meshTex, ST = MT ? 'mstone' : 'stone', PL = MT ? 'mplinth' : 'stone';   // meshTex: камень/цоколь/окна из Meshy-коттеджа
        const upperFloorY = cfg.upperFloor ? (cfg.floorY || H * 0.5) : 0;
        const rects = [rect(-W / 2 - 0.3, W / 2 + 0.3, -D / 2 - 0.3, D / 2 + 0.3), cfg.meshTex ? rect(-1.05, 1.05, FR, FR + 0.75) : rect(-1.15, 1.15, FR, FR + 1.05)];

        // цоколь и тело
        B.box(PL, 0, -0.025, 0, W + 0.4, 1.15, D + 0.4, MT ? { uv: 0.303 } : { t: [0.74, 0.74, 0.76], jit: 0.0 });          // от -0.6 до 0.55
        B.box(ST, 0, (0.55 + H) / 2, 0, W, H - 0.55, D, MT ? { uv: 0.851 } : { t: [1.0, 1.0, 1.03] });
        // тёмный деревянный пояс и каменный карниз
        if (MT) B.box('mbeam', 0, H - 0.2, 0, W + 0.14, 0.24, D + 0.14, { uv: 1.36, ov: -(H - 0.32) * 0.68, bottom: true });   // брус из Meshy-коттеджа (как перемычки окон/двери), с низом
        else B.box('wood', 0, H - 0.2, 0, W + 0.14, 0.24, D + 0.14, { t: [0.8, 0.8, 0.8] });
        if (cfg.upperFloor && !MT) B.box('wood', 0, upperFloorY, 0, W + 0.2, 0.2, D + 0.2, { t: [0.76, 0.76, 0.76] }); // пояс между этажами
        if (MT) B.box(PL, 0, H + 0.08, 0, W + 0.5, 0.18, D + 0.14, { uv: 0.303, bottom: true });   // карниз ниже ската: по фасаду не выступает сквозь тонкую крышу (была серая полоса)
        else B.box('stone', 0, H + 0.12, 0, W + 0.5, 0.26, D + 0.5, { t: [0.84, 0.84, 0.88] });
        // двускатная сланцевая крыша, конёк вдоль X
        const a = 0.64, tan = Math.tan(a), ovh = 0.55, yW = H + 0.25, run = D / 2 + ovh;
        const yE = yW + 0.05 - ovh * tan, yR = yW + 0.05 + (D / 2) * tan, len = run / Math.cos(a) + 0.12, wr = W + 1.1;
        const RT = MT ? 0.1 : 0.2, zc = run / 2, yc = (yE + yR) / 2 + (MT ? -0.01 : 0.11);   // meshTex: тонкая крыша, низ ровно на карнизе и фронтонах
        B.box('slate', 0, yc, zc, wr, RT, len, { rx: a, bottom: true, uv: 1.0 });
        B.box('slate', 0, yc, -zc, wr, RT, len, { rx: -a, bottom: true, uv: 1.0 });
        B.box('wood', 0, yR + (MT ? 0.06 : 0.17), 0, wr + 0.08, 0.16, 0.42, { t: [0.7, 0.7, 0.7] });                       // коньковый брус
        // фронтоны (торцы) из камня
        for (const sx of [-1, 1]) B.prism(ST, 'x', sx * (W / 2 - 0.25), yW - 0.02, D / 2, (D / 2) * tan + 0.02, 0.5, MT ? { uv: 0.851 } : { t: [0.95, 0.95, 0.98] });
        if (MT) B.prism(PL, 'x', 0, H + 0.2, D / 2 + 0.03, (D / 2 + 0.03) * tan, W - 0.1, { uv: 0.303 });   // сплошной чердак под крышей: щели под скатами нет, внутренности не видны
        // дымоход
        const chX = -W / 2 + 1.5, chZ = -D / 2 + 1.25, chTop = yR + 0.7;
        if (!MT) {   // meshTex: без печной трубы
            B.box('stone', chX, (H - 0.3 + chTop) / 2, chZ, 0.95, chTop - H + 0.3, 0.95, { t: [0.82, 0.82, 0.85], uv: 1.0 });
            B.box('stone', chX, chTop + 0.1, chZ, 1.2, 0.2, 1.2, { t: [0.7, 0.7, 0.72] });
            B.box('dark', chX, chTop + 0.22, chZ, 0.72, 0.06, 0.72, {});
            rects.push(rect(chX - 0.5, chX + 0.5, chZ - 0.5, chZ + 0.5));
        }

        // дверь у фасада: крыльцо, косяк, перемычка с замковым камнем, створка с полосами и ручками
        const dy = 0.55;
        if (MT) {   // meshTex: дверь-картинка из Meshy-коттеджа (рама, створка, фонарь) и две каменные ступени
            B.sign('mdoor', 0, dy + 1.13, FR + 0.02, 1.98, 2.27);
            B.box(PL, 0, dy / 2, FR + 0.17, 2.0, dy, 0.34, { uv: 0.303 });
            B.box(PL, 0, dy / 4, FR + 0.52, 2.0, dy / 2, 0.36, { uv: 0.303 });
        } else {
            B.box(PL, 0, 0.25, FR + 0.55, 2.2, 0.5, 0.9, MT ? { uv: 0.303 } : { t: [0.86, 0.86, 0.9] });
            for (const sx of [-1, 1]) B.box(PL, sx * 0.98, dy + 1.3, FR + 0.1, 0.36, 2.6, 0.4, MT ? { uv: 0.303, ou: 0.4 } : { t: [0.82, 0.82, 0.86], ou: 0.4 });
            B.box(PL, 0, dy + 2.62, FR + 0.1, 2.5, 0.38, 0.46, MT ? { uv: 0.303 } : { t: [0.8, 0.8, 0.84] });
            B.box('stone', 0, dy + 2.62, FR + 0.36, 0.5, 0.42, 0.06, { t: [0.98, 0.98, 1.0] });
            B.box('wood', 0, dy + 1.15, FR + 0.03, 1.5, 2.3, 0.14, { uv: 1.0 });
            for (const yy of [0.5, 1.8]) B.box('dark', 0, dy + yy, FR + 0.11, 1.52, 0.09, 0.03, {});
            for (const sx of [-1, 1]) B.box('gold', sx * 0.16, dy + 1.1, FR + 0.12, 0.07, 0.07, 0.05, {});
        }

        // окна: подоконник, перемычка, рама, стекло, переплёт, ставни
        const boxes = MT ? herbKit(B, craftKit(B)) : null;
        const win = (fr, y) => B.frame(fr, () => {
            if (MT) { B.sign('mwinnf', 0, y + 0.14, 0.02, 2.3, 1.49); boxes.winSill(y); return; }   // окно-картинка без цветов и простой подоконник
            B.box('stone', 0, y - 0.8, 0.16, 1.55, 0.15, 0.42, { t: [0.84, 0.84, 0.88] });
            B.box('stone', 0, y + 0.8, 0.12, 1.6, 0.24, 0.34, { t: [0.82, 0.82, 0.86] });
            for (const sx of [-1, 1]) B.box('wood', sx * 0.58, y, 0.07, 0.1, 1.46, 0.14, { t: 0.8 });
            for (const sy of [-1, 1]) B.box('wood', 0, y + sy * 0.68, 0.07, 1.26, 0.1, 0.14, { t: 0.8 });
            B.box('glass', 0, y, 0.03, 1.06, 1.26, 0.04, {});
            B.box('wood', 0, y, 0.08, 0.05, 1.26, 0.06, { t: 0.7 });
            B.box('wood', 0, y, 0.08, 1.06, 0.05, 0.06, { t: 0.7 });
            for (const sx of [-1, 1]) B.box('wood', sx * 0.93, y, 0.06, 0.44, 1.34, 0.07, { t: [0.62, 0.7, 0.8], ou: sx * 0.3 });
        });
        const frontWindowX = cfg.upperFloor ? W * 0.3 : 2.7, rearWindowX = cfg.upperFloor ? W * 0.2 : 1.8;
        const windowRow = y => {
            win({ x: -frontWindowX, z: FR, yaw: 0 }, y); win({ x: frontWindowX, z: FR, yaw: 0 }, y);
            win({ x: W / 2, z: 0, yaw: Math.PI / 2 }, y); win({ x: -W / 2, z: 0, yaw: -Math.PI / 2 }, y);
            win({ x: -rearWindowX, z: -FR, yaw: Math.PI }, y); win({ x: rearWindowX, z: -FR, yaw: Math.PI }, y);
        };
        windowRow(2.05);
        if (cfg.upperFloor) windowRow(cfg.upperWindowY || upperFloorY + 1.65);

        // фонарь над дверью, бочка и ящики
        if (!MT) {
            B.box('wood', 1.55, 3.0, FR + 0.22, 0.09, 0.09, 0.46, { t: 0.7 });
            B.box('dark', 1.55, 3.28, FR + 0.43, 0.24, 0.05, 0.24, {});
            B.box('flame', 1.55, 3.08, FR + 0.43, 0.17, 0.3, 0.17, {});
        }
        return { rects, platform: null, w: W, d: D, h: yR + 1.2 };
    }

    // Процедурный коттедж в духе Meshy «Старинного дома с синими крышами»: два этажа с выносом верха (jetty), фахверк, левая пристройка,
    // слуховое окно, навес над дверью и крытая терраса справа. Текстуры те же, что у домика и таверны с meshTex: камень mstone, цоколь mplinth,
    // брус mbeam, дверь mdoor, окна-картинки mwin (с цветочным ящиком — только на втором этаже и выше) и mwinnf (без цветов — первый этаж);
    // штукатурка, сланец и настил — штатные. Если Meshy-текстур нет, материалы откатываются на процедурные.
    // Локально: фасад +Z, главный корпус x ±4.5, z ±4.1; пристройка слева (x до −9.4), терраса справа (x до 9.7).
    function buildHearthCottage(B, cfg) {
        const rect = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        const rects = [rect(-4.9, 4.9, -4.6, 4.6), rect(-9.7, -4.4, -3.3, 3.9), rect(-1.4, 1.4, 4.4, 5.9)];
        const ST = 'mstone', PL = 'mplinth', UVS = 0.851, UVP = 0.303;
        const beam = (x, y, z, sx, sy, sz, tint, o) => B.box('mbeam', x, y, z, sx, sy, sz, Object.assign({ t: tint === undefined ? 1.0 : Math.min(1.15, 0.45 + tint * 0.7), uv: 1.36, vert: !(o && (o.rx || o.ry || o.rz)) && sy > sx && sy > sz }, o || {}));   // стойки (высота больше ширины и длины): узор бруса вертикальный
        // окно-картинка (рама, ставни, стекло); flowers — с цветочным ящиком (второй этаж, мансарда), иначе без ящика
        const window = (x, z, yaw, y, scale, flowers) => B.frame({ x, z, yaw }, () => {
            const k = scale || 1;
            if (flowers) B.sign('mwin', 0, y - 0.05, 0.02, 2.3 * k, 1.87 * k);
            else B.sign('mwinnf', 0, y + 0.14 * k, 0.02, 2.3 * k, 1.49 * k);
        });
        // двускатная крыша: ось вдоль X (axis 'x') или вдоль Z (axis 'z'); half — полуширина по скату, len — длина вдоль конька
        const gable = (cx, cz, half, len, eave, ang, axis, over) => {
            const tan = Math.tan(ang), ov = over === undefined ? 0.6 : over, run = half + ov, yE = eave - ov * tan, yR = eave + half * tan;
            const slope = run / Math.cos(ang) + 0.12, yc = (yE + yR) / 2 + 0.1, c = run / 2;
            for (const s of [-1, 1]) {   // торцы скатов, коньковый и карнизные брусья — в разных плоскостях (иначе мерцают на стыках)
                const L = len + (s > 0 ? 0.03 : 0);
                if (axis === 'x') B.box('slate', cx, yc, cz + s * c, L, 0.22, slope, { rx: s * ang, bottom: true });
                else B.box('slate', cx + s * c, yc, cz, slope, 0.22, L, { rz: -s * ang, bottom: true });
            }
            if (axis === 'x') { beam(cx, yR + 0.17, cz, len + 0.16, 0.16, 0.38, 0.72); for (const s of [-1, 1]) beam(cx, yE, cz + s * run, len + 0.09, 0.18, 0.18, 0.72); }
            else { beam(cx, yR + 0.17, cz, 0.38, 0.16, len + 0.16, 0.72); for (const s of [-1, 1]) beam(cx + s * run, yE, cz, 0.18, 0.18, len + 0.09, 0.72); }
            return { yR, yE, tan };
        };

        // ---------- главный корпус: каменный низ, фахверковый верх с выносом 0.25
        const yJ = 3.82, yTop = 6.7;
        B.box(PL, 0, 0.02, 0, 9.45, 1.05, 8.65, { uv: UVP });                                                  // цоколь
        B.box(ST, 0, (0.58 + yJ) / 2, 0, 9.0, yJ - 0.58, 8.2, { uv: UVS });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(sx * 4.46, (0.58 + yJ) / 2, sz * 4.06, 0.22, yJ - 0.58, 0.22, 0.8);   // угловые стойки низа
        beam(0, yJ + 0.02, 0, 9.65, 0.24, 8.85, 0.7, { bottom: true });                                       // балка перекрытия (вынос)
        B.box('plaster', 0, (yJ + 0.14 + yTop) / 2, 0, 9.5, yTop - yJ - 0.14, 8.7, { uv: 1.0, t: [1.03, 1.0, 0.93] });
        beam(0, yTop - 0.1, 0, 9.7, 0.22, 8.9, 0.7);                                                           // верхняя обвязка
        const zU = 4.35, xU = 4.75;
        for (const sz of [-1, 1]) {      // стойки и раскосы верха на фасаде и тыле
            for (const x of [-4.62, -3.85, -1.28, 1.28, 3.85, 4.62]) beam(x, (yJ + 0.14 + yTop) / 2, sz * (zU + 0.04), 0.14, yTop - yJ - 0.3, 0.1, 0.78);
        }
        for (const sx of [-1, 1]) for (const z of [-3.85, -1.3, 1.3, 3.85]) beam(sx * (xU + 0.04), (yJ + 0.14 + yTop) / 2, z, 0.1, yTop - yJ - 0.3, 0.14, 0.78);
        const roof = gable(0, 0, 4.35, 9.5 + 1.2, yTop, 0.62, 'x');

        // фронтоны с накладками по скату
        for (const sx of [-1, 1]) {
            B.prism('plaster', 'x', sx * (xU - 0.08), yTop, 4.3, roof.yR - yTop, 0.16, { uv: 1.2, t: [1.08, 1.03, 0.96] });
            for (const sz of [-1, 1]) beam(sx * (xU + 0.05), (yTop + roof.yR) / 2 + 0.02, sz * 2.18, 0.16, 0.2, 4.35 / Math.cos(0.62), 1.0, { rx: sz * 0.62 });
            beam(sx * (xU + 0.02), yTop + 0.1, 0, 0.12, 0.14, 8.7, 0.9);
            beam(sx * (xU + 0.0), (yTop + roof.yR) / 2 - 0.1, 0, 0.1, (roof.yR - yTop) * 0.8, 0.14, 0.85);
        }
        window(xU + 0.02, 0, Math.PI / 2, 8.05, 0.75, true); window(-xU - 0.02, 0, -Math.PI / 2, 8.05, 0.75, true);

        // труба
        const chX = -2.7, chZ = -2.6, chB = 7.6, chT = roof.yR + 0.9;
        B.box(ST, chX, (chB + chT) / 2, chZ, 0.85, chT - chB, 0.85, { uv: UVS });
        B.box(PL, chX, chT + 0.08, chZ, 1.1, 0.16, 1.1, { uv: UVP });

        // слуховое окно на передней стороне крыши
        const dz0 = 3.55, dz1 = 0.95, dyB = 7.0, dyT = 8.55, dRidge = 9.15;
        B.box('plaster', 0, (dyB + dyT) / 2, (dz0 + dz1) / 2, 2.1, dyT - dyB, dz0 - dz1, { uv: 1.0, t: [1.05, 1.0, 0.93] });
        B.prism('plaster', 'z', dz0 - 0.02, dyT, 1.05, dRidge - dyT, 0.12, { uv: 1.2, t: [1.08, 1.03, 0.96] });
        const dAng = Math.atan2(dRidge - dyT, 1.05), dRun = 1.05 + 0.3, dLen = (dz0 - dz1) + 0.6;
        for (const s of [-1, 1]) B.box('slate', s * dRun / 2 * 0.95, (dyT + dRidge) / 2 + 0.2, (dz0 + dz1) / 2 + 0.22 + (s > 0 ? 0.015 : 0), dRun / Math.cos(dAng) + 0.12, 0.2, dLen + 0.2 + (s > 0 ? 0.03 : 0), { rz: -s * dAng, bottom: true });
        beam(0, dRidge + 0.22, (dz0 + dz1) / 2 + 0.22, 0.3, 0.14, dLen + 0.3, 0.72);
        for (const sx of [-1, 1]) beam(sx * 1.06, (dyB + 0.5 + dyT) / 2, dz0 + 0.03, 0.14, dyT - dyB - 0.5, 0.12, 0.8);
        beam(0, dyT - 0.02, dz0 + 0.03, 2.3, 0.14, 0.14, 0.72);
        window(0, dz0 + 0.05, 0, 7.95, 0.62, true);

        // окна главного корпуса: первый этаж без цветов, второй с ящиками
        window(-2.45, 4.12, 0, 2.2, 1, false); window(2.45, 4.12, 0, 2.2, 1, false);
        for (const x of [-2.55, 0, 2.55]) window(x, zU + 0.02, 0, 5.1, 1, true);
        window(-2.45, -4.12, Math.PI, 2.2, 1, false); window(2.45, -4.12, Math.PI, 2.2, 1, false);
        for (const x of [-2.55, 0, 2.55]) window(x, -zU - 0.02, Math.PI, 5.1, 1, true);
        window(4.58, -2.15, Math.PI / 2, 2.2, 1, false); window(4.58, 1.9, Math.PI / 2, 2.2, 1, false);
        window(-xU - 0.02, 2.0, -Math.PI / 2, 5.6, 0.9, true); window(-xU - 0.02, -2.0, -Math.PI / 2, 5.6, 0.9, true);

        // дверь-картинка с Meshy, каменные ступени, навес на двух столбах
        const dy = 0.55;
        B.sign('mdoor', 0, 0.62 + 1.135, 4.14, 1.98, 2.27);
        B.box(PL, 0, 0.31, 4.3, 2.0, 0.62, 0.34, { uv: UVP });
        B.box(PL, 0, dy / 4, 4.65, 2.6, dy / 2, 0.45, { uv: UVP });
        B.box(PL, 0, 0.07, 5.2, 2.8, 0.14, 0.6, { uv: UVP });
        for (const sx of [-1, 1]) beam(sx * 1.25, 1.55, 5.55, 0.2, 3.1, 0.2, 0.82);
        const pr = gable(0, 4.9, 1.45, 2.3, 3.15, 0.5, 'z', 0.25);
        B.prism('plaster', 'z', 5.95, 3.15, 1.3, pr.yR - 3.15, 0.1, { uv: 1.2, t: [1.08, 1.03, 0.96] });
        beam(0, 3.15, 5.95, 2.9, 0.16, 0.16, 0.72);

        // ---------- левая пристройка: камень, фронтонная крыша конём к фасаду
        const wx = -6.9, wz = 0.3, wHalf = 2.45, wEave = 3.05;
        B.box(PL, wx, 0.01, wz, 5.35, 1.03, 6.85, { uv: UVP });
        B.box(ST, wx, (0.58 + wEave) / 2, wz, 4.9, wEave - 0.58, 6.4, { uv: UVS });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(wx + sx * 2.36, (0.58 + wEave) / 2, wz + sz * 3.06, 0.22, wEave - 0.58, 0.22, 0.8);
        beam(wx, wEave - 0.1, wz, 5.1, 0.22, 6.6, 0.7);
        const wRoof = gable(wx, wz, wHalf, 6.4 + 0.8, wEave, 0.62, 'z', 0.5);
        B.frame({ x: wx, z: 0, yaw: 0 }, () => B.prism('plaster', 'z', wz + 3.18, wEave, wHalf, wRoof.yR - wEave, 0.16, { uv: 1.2, t: [1.08, 1.03, 0.96] }));
        B.frame({ x: wx, z: 0, yaw: 0 }, () => B.prism('plaster', 'z', wz - 3.18, wEave, wHalf, wRoof.yR - wEave, 0.16, { uv: 1.2, t: [1.08, 1.03, 0.96] }));   // задний фронтон
        for (const sx of [-1, 1]) {
            beam(wx + sx * wHalf / 2, (wEave + wRoof.yR) / 2 + 0.02, wz + 3.28, wHalf / Math.cos(0.62), 0.2, 0.16, 1.0, { rz: -sx * 0.62 });
            beam(wx + sx * wHalf / 2, (wEave + wRoof.yR) / 2 + 0.02, wz - 3.28, wHalf / Math.cos(0.62), 0.2, 0.16, 1.0, { rz: -sx * 0.62 });
        }
        window(wx, wz + 3.2, 0, 1.95, 1, false);
        window(wx, wz - 3.2, Math.PI, 1.95, 1, false);
        window(wx - 2.45, wz, -Math.PI / 2, 1.95, 1, false);

        // ---------- терраса справа: настил (ходимый, как в таверне), столбы, перила с проёмом и ступенями спереди, односкатная крыша
        // Вход на террасу — со стороны фасада (+Z) по каменным ступеням в проёме перил; торец (x 9.15) закрыт перилами.
        B.box(PL, 6.85, 0.04, 0, 5.35, 0.42, 9.2, { uv: UVP });
        B.box('deck', 6.85, 0.29, 0, 5.1, 0.12, 8.95, { uv: 1.0 });
        const gapX0 = 5.85, gapX1 = 7.85;                                                    // проём перил на фасадной стороне
        for (const x of [4.75, 6.8, 9.15]) for (const z of [-4.25, 0, 4.25]) {
            if (x === 6.8 && z === 4.25) continue;                                           // на месте проёма столба нет
            const postH = 5.1 - (x - 4.55) * 0.26;
            beam(x, postH / 2, z, 0.24, postH, 0.24, 0.82);
            if (z === -4.25 || z === 4.25) beam(x, 1.25, z, 0.18, 1.8, 0.18, 0.74);
        }
        for (const x of [gapX0, gapX1]) {                                                    // столбики по краям проёма (стойка крыши по ним не нужна: крыша опирается на соседние)
            beam(x, 1.0, 4.25, 0.2, 2.0, 0.2, 0.82);
        }
        const rail = (x0, x1, z) => { const cx = (x0 + x1) / 2, L = x1 - x0; beam(cx, 1.65, z, L, 0.16, 0.16, 0.74); beam(cx, 0.85, z, L, 0.12, 0.12, 0.74); for (let x = x0 + 0.2; x <= x1 - 0.1; x += 0.65) beam(x, 1.22, z, 0.07, 0.72, 0.07, 0.8); };
        rail(4.85, 9.05, -4.25);                                                              // задняя сторона
        rail(4.85, gapX0 - 0.1, 4.25); rail(gapX1 + 0.1, 9.05, 4.25);                         // фасадная сторона с проёмом
        for (const s of [1]) { beam(9.15, 1.65, 0, 0.16, 0.16, 8.3, 0.74); beam(9.15, 0.85, 0, 0.12, 0.12, 8.3, 0.74); for (let z = -3.6; z <= 3.7; z += 0.65) beam(9.15, 1.22, z, 0.07, 0.72, 0.07, 0.8); }   // торцевые перила
        B.box(PL, 6.85, 0.125, 4.8, 2.0, 0.25, 0.4, { uv: UVP });                            // верхняя ступень (z 4.6…5.0)
        B.box(PL, 6.85, 0.06, 5.3, 2.0, 0.12, 0.6, { uv: UVP });                             // нижняя ступень (z 5.0…5.6)
        B.box('slate', 6.85, 4.48, 0, 5.8, 0.2, 9.7, { rz: -0.24, bottom: true });
        beam(6.85, 4.48, 0, 5.9, 0.18, 0.2, 0.72, { rz: -0.24 });
        // коллизия террасы: только столбы и перила, настил свободный
        for (const x of [4.75, 6.8, 9.15]) for (const z of [-4.25, 0, 4.25]) if (!(x === 6.8 && z === 4.25)) rects.push(rect(x - 0.2, x + 0.2, z - 0.2, z + 0.2));
        rects.push(rect(4.6, 9.3, -4.4, -4.1), rect(4.6, gapX0, 4.1, 4.4), rect(gapX1, 9.3, 4.1, 4.4), rect(9.0, 9.3, -4.4, 4.4));
        // ходимые настилы: настил террасы и ступени (скат вниз к земле, как у таверны)
        const platforms = [
            { cx: 6.85, cz: 0, hx: 2.55, hz: 4.475, y: 0.35, rampLen: 0.02, rampHx: 0, endY: 0 },
            { cx: 6.85, cz: 4.6, hx: 0.95, hz: 0.1, y: 0.35, rampLen: 1.0, rampHx: 0.95, endY: 0 }
        ];
        return { rects, platforms, platform: null, w: 19.4, d: 11.8, h: roof.yR + 1.0 };
    }

    // ------------------------------------------------------------------ дом с синей крышей и большой террасой (форма — по референсу, 2026-12-02, v2)
    // Форма: два этажа (каменный низ, верх с брусом), крутая двускатная крыша конём вдоль X с боковыми фронтонами и окном в каждом,
    // слуховое окно на фасадном скате, на фасаде (+Z) большая крытая терраса во всю ширину: лестница посередине, дверь и два окна по бокам,
    // перила «крестом»; главный вход — на боковой (+X) стене, с каменным крыльцом и навесом. Верх: три окна симметрично, брусья только между ними.
    // Материалы и окна — как у остальных процедурных домов (mstone, mplinth, mbeam, slate, mdoor, mwinnf — без цветочных ящиков). Трубы нет.
    // Локально: фасад +Z, корпус x ±6.0, z ±3.8; терраса z 3.8…8.0; крыльцо на +X до x ≈ 7.4. Дом не заходимый, терраса ходимая.
    function buildTimberLodge(B, cfg) {
        const rect = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        const ST = 'mstone', PL = 'mplinth', UVS = 0.851, UVP = 0.303;
        const beam = (x, y, z, sx, sy, sz, tint, o) => B.box('mbeam', x, y, z, sx, sy, sz, Object.assign({ t: tint === undefined ? 1.0 : Math.min(1.15, 0.45 + tint * 0.7), uv: 1.36, vert: !(o && (o.rx || o.ry || o.rz)) && sy > sx && sy > sz }, o || {}));
        const window = (x, z, yaw, y, k) => B.frame({ x, z, yaw }, () => B.sign('mwinnf', 0, y + 0.14 * k, 0.02, 2.3 * k, 1.49 * k));
        const gable = (cx, cz, half, len, eave, ang, ov) => {   // двускатная крыша, конёк вдоль X
            const tan = Math.tan(ang), run = half + ov, yE = eave - ov * tan, yR = eave + half * tan;
            const slope = run / Math.cos(ang) + 0.12, yc = (yE + yR) / 2 + 0.1, c = run / 2;
            for (const s of [-1, 1]) B.box('slate', cx, yc, cz + s * c, len + (s > 0 ? 0.03 : 0), 0.22, slope, { rx: s * ang, bottom: true });
            beam(cx, yR + 0.17, cz, len + 0.16, 0.16, 0.38, 0.72);
            for (const s of [-1, 1]) beam(cx, yE, cz + s * run, len + 0.09, 0.18, 0.18, 0.72);
            return { yR, yE, tan };
        };
        const rects = [];
        const XL = -6.0, XR = 6.0, WM = XR - XL, HZ = 3.8, yJ = 3.4, yTop = 6.2, ANG = 0.66;
        const HU = HZ + 0.15, XUL = XL - 0.15, XUR = XR + 0.15;      // верхний этаж выступает на 0.15

        // ---------- корпус (спереди цоколя нет: перед фасадом настил террасы)
        B.box(PL, 0, 0.02, -0.11, WM + 0.45, 1.05, 2 * HZ + 0.25, { uv: UVP });
        B.box(ST, 0, (0.58 + yJ) / 2, 0, WM, yJ - 0.58, 2 * HZ, { uv: UVS });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(sx * (WM / 2 - 0.04), (0.58 + yJ) / 2, sz * (HZ - 0.04), 0.22, yJ - 0.58, 0.22, 0.8);
        beam(0, yJ + 0.02, 0, WM + 0.65, 0.24, 2 * HZ + 0.65, 0.7, { bottom: true });
        B.box(ST, 0, (yJ + 0.14 + yTop) / 2, 0, WM + 0.3, yTop - yJ - 0.14, 2 * HU, { uv: UVS });
        beam(0, yTop - 0.1, 0, WM + 0.5, 0.22, 2 * HU + 0.2, 0.7);
        const studH = yTop - yJ - 0.3, studY = (yJ + 0.14 + yTop) / 2;
        // верх фасада и тыла: три окна (x −4, 0, 4), брусья — по углам и ровно между окнами (x ±2), окон не перекрывают
        for (const sz of [-1, 1]) for (const x of [-6.1, -2.0, 2.0, 6.1]) beam(x, studY, sz * (HU + 0.04), 0.14, studH, 0.1, 0.78);
        for (const sx of [-1, 1]) for (const z of [-3.6, -1.8, 0, 1.8, 3.6]) beam(sx > 0 ? XUR + 0.04 : XUL - 0.04, studY, z, 0.1, studH, 0.14, 0.78);
        const roof = gable(0, 0, HU, WM + 1.3, yTop, ANG, 0.75);
        for (const x of [-4, 0, 4]) { window(x, HU + 0.02, 0, 5.2, 0.75); window(x, -HU - 0.02, Math.PI, 5.2, 0.75); }

        // ---------- боковые фронтоны: каменное заполнение, раскосы по скату, окно по центру (вертикальных брусьев в нём нет)
        for (const sx of [-1, 1]) {
            const xe = sx > 0 ? XUR : XUL;
            B.prism(ST, 'x', xe - sx * 0.08, yTop, HU - 0.05, roof.yR - yTop, 0.16, { uv: UVS });
            for (const sz of [-1, 1]) beam(xe + sx * 0.05, (yTop + roof.yR) / 2 + 0.02, sz * HU / 2, 0.16, 0.2, HU / Math.cos(ANG), 1.0, { rx: sz * ANG });
            beam(xe + sx * 0.02, yTop + 0.1, 0, 0.12, 0.14, 2 * HU, 0.9);
        }
        window(XUL - 0.02, 0, -Math.PI / 2, yTop + 1.1, 0.85);
        window(XUR + 0.02, 0, Math.PI / 2, yTop + 1.1, 0.85);

        // ---------- слуховое окно на фасадном скате (по центру)
        const dx0 = 0, dz0 = 3.1, dz1 = 0.75, dyB = 6.3, dyT = 7.95, dRidge = 8.7, dw = 1.05;
        B.box(ST, dx0, (dyB + dyT) / 2, (dz0 + dz1) / 2, 2 * dw, dyT - dyB, dz0 - dz1, { uv: UVS });
        B.frame({ x: dx0, z: 0, yaw: 0 }, () => B.prism(ST, 'z', dz0 - 0.02, dyT, dw, dRidge - dyT, 0.12, { uv: UVS }));
        const dAng = Math.atan2(dRidge - dyT, dw), dRun = dw + 0.3, dLen = (dz0 - dz1) + 0.6;
        for (const s of [-1, 1]) B.box('slate', dx0 + s * dRun / 2 * 0.95, (dyT + dRidge) / 2 + 0.2, (dz0 + dz1) / 2 + 0.22 + (s > 0 ? 0.015 : 0), dRun / Math.cos(dAng) + 0.12, 0.2, dLen + 0.2 + (s > 0 ? 0.03 : 0), { rz: -s * dAng, bottom: true });
        beam(dx0, dRidge + 0.22, (dz0 + dz1) / 2 + 0.22, 0.3, 0.14, dLen + 0.3, 0.72);
        for (const sx of [-1, 1]) beam(dx0 + sx * (dw + 0.01), (dyB + 0.5 + dyT) / 2, dz0 + 0.03, 0.14, dyT - dyB - 0.5, 0.12, 0.8);
        beam(dx0, dyT - 0.02, dz0 + 0.03, 2 * dw + 0.2, 0.14, 0.14, 0.72);
        window(dx0, dz0 + 0.05, 0, 7.3, 0.65);

        // ---------- нижний этаж: окна побольше. Фасад: дверь на террасу посередине, по окну с каждой стороны
        const TD = cfg.TD || 4.2, zF = HZ + TD, ZP = zF - 0.3;        // TD — глубина террасы (cfg.TD), в игре 6.1
        window(-3.5, HZ + 0.02, 0, 1.95, 1.05); window(3.5, HZ + 0.02, 0, 1.95, 1.05);
        for (const x of [-4, 0, 4]) window(x, -HZ - 0.02, Math.PI, 2.0, 1.0);       // тыл
        for (const z of [-2.0, 2.0]) window(XL - 0.02, z, -Math.PI / 2, 2.0, 1.0);   // восточная стена
        for (const z of [-2.7, 2.7]) window(XR + 0.02, z, Math.PI / 2, 2.0, 0.8);    // по бокам главной двери (западная стена, к дороге)

        // дверь на террасу (на уровне настила) с наличником
        B.sign('mdoor', 0, 0.35 + 1.135, HZ + 0.04, 1.98, 2.27);
        for (const sx of [-1, 1]) beam(sx * 1.1, 1.62, HZ + 0.06, 0.16, 2.5, 0.1, 0.8);
        beam(0, 2.7, HZ + 0.06, 2.4, 0.16, 0.12, 0.72);

        // главная дверь на западной (+X) стене — на дорогу: каменное крыльцо и навес на двух столбах
        B.frame({ x: XR + 0.04, z: 0, yaw: Math.PI / 2 }, () => B.sign('mdoor', 0, 0.62 + 1.135, 0, 1.98, 2.27));
        B.box(PL, XR + 0.2, 0.31, 0, 0.34, 0.62, 2.0, { uv: UVP });
        B.box(PL, XR + 0.55, 0.14, 0, 0.45, 0.28, 2.6, { uv: UVP });
        B.box(PL, XR + 1.1, 0.07, 0, 0.6, 0.14, 2.8, { uv: UVP });
        B.box('slate', XR + 0.85, 3.35, 0, 1.9, 0.16, 3.5, { rz: -0.22, bottom: true });
        beam(XR + 1.8, 3.1, 0, 0.16, 0.16, 3.6, 0.72);
        for (const sz of [-1, 1]) { beam(XR + 1.3, 1.55, sz * 1.3, 0.22, 3.1, 0.22, 0.82); rects.push(rect(XR + 1.15, XR + 1.45, sz * 1.3 - 0.15, sz * 1.3 + 0.15)); }

        // ---------- терраса на север: настил во всю ширину, столбы, перила с «крестами», лестница посередине, односкатная крыша
        const TW = WM + 0.6, postsX = [-6.0, -1.4, 1.4, 6.0], PH = 3.35;
        B.box(PL, 0, 0.04, HZ + TD / 2, TW + 0.2, 0.42, TD + 0.1, { uv: UVP });
        B.box('deck', 0, 0.29, HZ + TD / 2, TW, 0.12, TD, { uv: 1.0 });
        for (const x of postsX) {
            B.box(PL, x, 0.5, ZP, 0.42, 0.3, 0.42, { uv: UVP });
            beam(x, PH / 2, ZP, 0.26, PH, 0.26, 0.82);
            const sx = (x < 0) === (Math.abs(x) > 3) ? 1 : -1;                    // подкос наружу от проёма лестницы / внутрь у угловых
            beam(x + sx * 0.5, PH - 0.4, ZP, 1.0, 0.12, 0.12, 0.74, { rz: sx * 0.8 });
            rects.push(rect(x - 0.2, x + 0.2, ZP - 0.2, ZP + 0.2));
        }
        beam(0, PH - 0.07, ZP, TW, 0.16, 0.18, 0.72);
        const bayX = (x0, x1, z) => {                                    // пролёт перил вдоль X: верх, низ, крест, тонкая стойка посередине
            const L = x1 - x0, cx = (x0 + x1) / 2, a = Math.atan2(0.65, L / 2), dl = Math.hypot(L / 2, 0.65);
            beam(cx, 1.2, z, L, 0.14, 0.14, 0.74); beam(cx, 0.55, z, L, 0.12, 0.12, 0.74); beam(cx, 0.88, z, 0.1, 0.7, 0.1, 0.8);
            for (const h of [-1, 1]) for (const s of [-1, 1]) beam(cx + h * L / 4, 0.875, z, dl, 0.09, 0.07, 0.8, { rz: s * a });
        };
        const bayZ = (z0, z1, x) => {                                    // пролёт перил вдоль Z (боковая сторона)
            const L = z1 - z0, cz = (z0 + z1) / 2, a = Math.atan2(0.65, L), dl = Math.hypot(L, 0.65);
            beam(x, 1.2, cz, 0.14, 0.14, L, 0.74); beam(x, 0.55, cz, 0.12, 0.12, L, 0.74);
            for (const s of [-1, 1]) beam(x, 0.875, cz, 0.07, 0.09, dl, 0.8, { rx: s * a });
        };
        bayX(postsX[0] + 0.1, postsX[1] - 0.1, ZP); bayX(postsX[2] + 0.1, postsX[3] - 0.1, ZP);
        const zm = (HZ + ZP) / 2;                                                       // боковые перила врезаны в стену (x внутри её плоскости), щели у стены нет; на середине — тонкая стойка
        for (const x of [-5.9, 5.9]) { bayZ(HZ - 0.3, zm - 0.07, x); bayZ(zm + 0.07, ZP - 0.1, x); beam(x, 0.85, zm, 0.14, 1.0, 0.14, 0.8); }
        B.box(PL, 0, 0.125, zF + 0.2, 2.2, 0.25, 0.4, { uv: UVP });          // лестница посередине
        B.box(PL, 0, 0.06, zF + 0.7, 2.2, 0.12, 0.6, { uv: UVP });
        // крыша террасы: от стены (z HZ+0.15, верх y 4.35) до свеса перед столбами (z zF+0.45, верх y 3.45)
        const zW = HZ + 0.15, zE = zF + 0.45, yW = 4.35, yFr = 3.45, tAng = Math.atan2(yW - yFr, zE - zW);
        B.box('slate', 0, (yW + yFr) / 2 - 0.1, (zW + zE) / 2, WM + 0.9, 0.2, Math.hypot(zE - zW, yW - yFr) + 0.2, { rx: tAng, bottom: true });
        beam(0, yFr - 0.09, zE + 0.07, WM + 0.95, 0.16, 0.18, 0.72);
        rects.push(rect(postsX[0], postsX[1], ZP - 0.15, ZP + 0.15), rect(postsX[2], postsX[3], ZP - 0.15, ZP + 0.15), rect(-6.15, -5.85, HZ + 0.2, ZP), rect(5.85, 6.15, HZ + 0.2, ZP));
        rects.unshift(rect(XL - 0.35, XR + 0.35, -HZ - 0.4, HZ + 0.2));
        const platforms = [
            { cx: 0, cz: HZ + TD / 2, hx: TW / 2 - 0.1, hz: TD / 2, y: 0.35, rampLen: 0.02, rampHx: 0, endY: 0 },
            { cx: 0, cz: zF + 0.1, hx: 1.1, hz: 0.1, y: 0.35, rampLen: 1.0, rampHx: 1.1, endY: 0 }
        ];
        return { rects, platforms, platform: null, w: 15.0, d: 14.0, h: roof.yR + 1.0 };
    }

    // ------------------------------------------------------------------ деревенская таверна «Деревянная кружка» (Лесная опушка, 2026-11-20)
    // Скромная таверна по мотивам Meshy «The Timber Tankard Inn»: полтора этажа, фахверк на штукатурке, крутая крыша из дранки
    // (фронтон на фасад), открытый навес сбоку со столом и лавками, вывеска с кружкой на навесе.
    // Текстуры сняты с самой Meshy-модели (ортогональный рендер без света): штукатурка vplaster, брус vbeam, дранка vshingle,
    // арочная дверь vdoor, окно vwin (без цветочного ящика — нижняя половина окна зеркальна верхней), вывеска vsign.
    // Цоколь и ступень — Meshy-камень коттеджа (mplinth). Без Meshy-текстур материалы откатываются на процедурные.
    // Локально: фасад +Z, корпус x ±4.0, z ±3.2; навес справа (x 4…8.6). Дом не заходимый.
    function buildVillageTavern(B, cfg) {
        const HX = 4.0, HZ = 3.2, YS = 0.45, YW = 3.6, YT = 3.85, PI = Math.PI;
        const UVB = 0.484, UVS = 0.69, UVP = 0.303;          // брус: тайл 4.13 м; дранка: 2.9 м (ряды 0.5 м); цоколь — как у коттеджа
        const rects = [], rect = (x0, x1, z0, z1) => rects.push({ x0, x1, z0, z1 });
        const beam = (x, y, z, sx, sy, sz, o) => B.box('vbeam', x, y, z, sx, sy, sz, Object.assign({ uv: UVB, vert: !(o && (o.rx || o.ry || o.rz)) && sy > sx && sy > sz }, o || {}));
        const win = (fr, y, k) => B.frame(fr, () => B.sign('vwin', 0, y, 0.025, 1.02 * (k || 1), 1.36 * (k || 1)));

        // ---------- цоколь, стены, обвязка
        B.box('mplinth', 0, 0.0, 0, 2 * HX + 0.3, 0.9, 2 * HZ + 0.3, { uv: UVP });                              // −0.45…0.45 (на склоне уходит в землю)
        B.box('vplaster', 0, (0.5 + YW + 0.02) / 2, 0, 2 * HX, YW + 0.02 - 0.5, 2 * HZ, { uv: 1.0, t: [1.12, 1.1, 1.08] });
        beam(0, (YW + YT) / 2, 0, 2 * HX + 0.24, YT - YW, 2 * HZ + 0.24, { bottom: true });                    // верхняя обвязка 3.6…3.85
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(sx * (HX + 0.02), (YS + YW) / 2, sz * (HZ + 0.02), 0.32, YW - YS, 0.32);   // угловые стойки

        // стены: рамка (x вдоль стены, +z наружу); окна, стойки, ригель под окнами, нижняя обвязка (с разрывом под дверью)
        const DX = -0.7, DW = 1.8, DH = 2.12;
        const WALLS = {
            front: { fr: { x: 0, z: HZ, yaw: 0 }, len: 2 * HX, wins: [-2.95, 2.1], posts: [-1.85, 0.45], gap: [DX - DW / 2 - 0.05, DX + DW / 2 + 0.05] },
            back: { fr: { x: 0, z: -HZ, yaw: PI }, len: 2 * HX, wins: [-1.9, 1.9], posts: [0] },
            right: { fr: { x: HX, z: 0, yaw: PI / 2 }, len: 2 * HZ, wins: [-1.5, 1.5], posts: [0] },
            left: { fr: { x: -HX, z: 0, yaw: -PI / 2 }, len: 2 * HZ, wins: [1.4], posts: [-0.2] }
        };
        for (const k of Object.keys(WALLS)) {
            const W = WALLS[k], L = W.len / 2 - 0.16;
            for (const x of W.wins) win(Object.assign({}, W.fr, { x: W.fr.x + x * Math.cos(W.fr.yaw), z: W.fr.z - x * Math.sin(W.fr.yaw) }), 1.95);
            B.frame(W.fr, () => {
                for (const x of W.posts) beam(x, (YS + YW) / 2, 0.07, 0.24, YW - YS, 0.14);
                // нижняя обвязка и ригель под окнами (у двери — разрыв)
                const spans = W.gap ? [[-L, W.gap[0]], [W.gap[1], L]] : [[-L, L]];
                for (const [a, b] of spans) {
                    beam((a + b) / 2, 0.575, 0.04, b - a, 0.25, 0.16);
                    beam((a + b) / 2, 1.17, 0.05, b - a, 0.16, 0.12);
                }
                // раскосы в простенках у углов (не на окнах и стойках)
                for (const s of [-1, 1]) {
                    const xa = s * (L - 0.05), xb = s * (L - 0.95), clear = W.wins.every(w => Math.abs(w - (xa + xb) / 2) > 1.15);
                    if (!clear) continue;
                    const ya = 1.25, yb = YW - 0.05, len = Math.hypot(xb - xa, yb - ya), a = Math.atan2(yb - ya, xb - xa);
                    beam((xa + xb) / 2, (ya + yb) / 2, 0.05, len, 0.16, 0.1, { rz: a });
                }
            });
        }
        // дверь, порог, ступень
        B.sign('vdoor', DX, 0.5 + DH / 2, HZ + 0.025, DW, DH);
        beam(DX, 0.47, HZ + 0.06, DW + 0.1, 0.06, 0.14);
        B.box('mplinth', DX, 0.12, HZ + 0.5, DW + 0.5, 0.5, 0.6, { uv: UVP });                                    // ступень: верх 0.37, z 3.2…3.8
        rect(DX - DW / 2 - 0.3, DX + DW / 2 + 0.3, HZ, HZ + 0.85);

        // ---------- крыша: дранка, конёк вдоль Z (фронтон на фасад), скаты в своих рамках (ряды дранки идут вдоль конька)
        const ang = 0.78, tan = Math.tan(ang), ov = 0.55, half = HX, run = half + ov;
        const yE = YT - ov * tan, yR = YT + half * tan, slope = run / Math.cos(ang) + 0.12, yc = (yE + yR) / 2 + 0.1, LR = 2 * HZ + 1.1;
        for (const s of [1, -1]) B.frame({ x: 0, z: 0, yaw: s * PI / 2 }, () => {
            B.box('vshingle', 0, yc, run / 2, LR + (s > 0 ? 0 : 0.03), 0.2, slope, { rx: ang, bottom: true, uv: UVS });
            beam(0, yE, run, LR + (s > 0 ? 0.09 : 0.12), 0.18, 0.18);                                              // карнизный брус
        });
        beam(0, yR + 0.17, 0, 0.38, 0.16, LR + 0.16);                                                                 // коньковый брус
        // фронтоны: штукатурка, фахверк, окно, причелины
        for (const s of [1, -1]) {
            B.frame({ x: 0, z: s * (HZ + 0.02), yaw: s > 0 ? 0 : PI }, () => {
                B.prism('vplaster', 'z', 0, YT, half, half * tan, 0.2, { uv: 1.0, t: [1.12, 1.1, 1.08] });
                const yc2 = YT + 1.75, hw = half - 1.75 / tan;
                beam(0, yc2, 0.13, 2 * hw - 0.1, 0.18, 0.1);                                                       // ригель
                beam(0, (yc2 + 0.09 + yR - 0.3) / 2, 0.13, 0.2, yR - 0.3 - yc2 - 0.09, 0.1);                         // бабка над окном
                for (const sx of [-1, 1]) {
                    const xa = sx * 2.9, ya = YT + 0.05, xb = sx * 0.95, yb = yc2 - 0.08, len = Math.hypot(xb - xa, yb - ya);
                    beam((xa + xb) / 2, (ya + yb) / 2, 0.13, len, 0.16, 0.1, { rz: Math.atan2(yb - ya, xb - xa) });
                    const bx = sx * run / 2, by = YT + (half - run / 2) * tan - 0.02;                                   // причелина по скату
                    beam(bx, by, 0.5, run / Math.cos(ang) + 0.05, 0.26, 0.12, { rz: -sx * ang });
                }
                win({ x: 0, z: 0.12, yaw: 0 }, YT + 0.88, 0.75);
            });
        }

        // ---------- навес справа: столбы, балки, односкатная крыша из дранки, вывеска на кронштейне
        const PX = 8.4, PZ = HZ + 0.15, yPw = 3.2, pA = 0.112, pRun = 4.9;
        for (const z of [-PZ, PZ]) {
            B.cyl('vbeam', PX, -0.1, z, 0.18, 0.15, 2.72, 10, { uv: UVB, rings: 1 });
            beam((HX + PX) / 2 + 0.05, 2.55, z, PX - HX + 0.25, 0.24, 0.22);                                          // боковые балки
            beam(PX - 0.45, 2.15, z, 0.85, 0.12, 0.12, { rz: -0.75 });                                                // подкос
            rect(PX - 0.25, PX + 0.25, z - 0.25, z + 0.25);
        }
        beam(PX, 2.55, 0, 0.24, 0.26, 2 * PZ + 0.3);                                                                 // прогон по столбам
        beam(HX + 0.09, yPw - 0.2, 0, 0.18, 0.22, 2 * HZ - 0.1);                                                      // опорный брус на стене
        B.frame({ x: HX, z: 0, yaw: PI / 2 }, () => {
            const yA = yPw, yB = yPw - pRun * Math.tan(pA);
            B.box('vshingle', 0, (yA + yB) / 2 + 0.08, pRun / 2, 2 * PZ + 0.8, 0.14, pRun / Math.cos(pA) + 0.1, { rx: pA, bottom: true, uv: UVS });
        });
        // вывеска: доска на внешней стороне прогона по столбам, лицом наружу (к дороге), изнанка — под навес
        beam(PX + 0.16, 2.3, 0, 0.05, 0.74, 0.78, { vert: false });
        B.frame({ x: PX + 0.16, z: 0, yaw: PI / 2 }, () => B.sign('vsign', 0, 2.3, 0.03, 0.7, 0.7));
        B.frame({ x: PX + 0.16, z: 0, yaw: -PI / 2 }, () => B.sign('vsign', 0, 2.3, 0.03, 0.7, 0.7));

        // ---------- под навесом: стол с лавками, бочки у стены
        const tX = 6.3, tZ = 0.4, tL = 2.4;
        beam(tX, 0.78, tZ, 0.9, 0.08, tL);
        for (const sz of [-1, 1]) beam(tX, 0.37, tZ + sz * (tL / 2 - 0.3), 0.12, 0.74, 0.12);
        beam(tX, 0.37, tZ, 0.6, 0.1, 0.1);
        for (const sx of [-1, 1]) {
            beam(tX + sx * 0.85, 0.45, tZ, 0.32, 0.07, tL);
            for (const sz of [-1, 1]) beam(tX + sx * 0.85, 0.21, tZ + sz * (tL / 2 - 0.25), 0.1, 0.42, 0.1);
        }
        rect(tX - 1.05, tX + 1.05, tZ - tL / 2 - 0.05, tZ + tL / 2 + 0.05);
        rect(-HX - 0.2, HX + 0.2, -HZ - 0.2, HZ + 0.2);                                                               // корпус
        return { rects, platform: null, w: 2 * PX + 2, d: 2 * HZ + 2, h: yR + 1.0 };
    }

    // ------------------------------------------------------------------ белый мраморный храм (греческий периптер)
    function buildMarbleTemple(B, cfg) {
        const MB = cfg.grey ? 'mgrey' : 'marble';   // grey: серый мрамор под цвет академии
        const HX = cfg.HX || 3.9, HZ = cfg.HZ || 5.0, y0 = 0.45, rect = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        const rects = [];
        // стилобат: фундамент и три ступени (верх последней — пол на y0)
        B.box(MB, 0, -0.225, 0, 2 * HX + 1.6, 0.75, 2 * HZ + 1.6, { t: 0.95 });   // нижняя ступень уходит под землю одним куском: стык граней ровно на уровне земли мерцал со всех сторон
        B.box(MB, 0, 0.225, 0, 2 * HX + 0.8, 0.15, 2 * HZ + 0.8, { t: 1.0 });
        B.box(MB, 0, 0.375, 0, 2 * HX, 0.15, 2 * HZ, { t: 1.02 });
        // колонны: 4 по фасаду и тылу, по 3 на боках между угловыми
        const colX = [-3.0, -1.0, 1.0, 3.0], colZ = [-4.4, 4.4], sideZ = [-2.2, 0, 2.2];
        const col = (x, z) => {
            B.cyl(MB, x, y0, z, 0.44, 0.40, 0.12, 16, { t: 0.95 });
            B.cyl(MB, x, y0 + 0.12, z, 0.38, 0.36, 0.10, 16, { t: 1.0 });
            B.cyl(MB, x, y0 + 0.22, z, 0.35, 0.29, 3.2, 36, { flute: true, rings: 4, ent: 0.03, t: 1.0 });
            B.cyl(MB, x, y0 + 3.42, z, 0.30, 0.43, 0.2, 16, { t: 0.97 });
            B.box(MB, x, y0 + 3.7, z, 0.9, 0.16, 0.9, { t: 1.0 });
            rects.push(rect(x - 0.2, x + 0.2, z - 0.2, z + 0.2));
        };
        for (const z of colZ) for (const x of colX) col(x, z);
        for (const x of [-3.0, 3.0]) for (const z of sideZ) col(x, z);

        // антаблемент: архитрав, фриз с триглифами, карниз
        const yA = y0 + 3.78, hxE = 3.55, hzE = 4.95;
        B.box(MB, 0, yA + 0.275, hzE - 0.25, 2 * hxE, 0.55, 0.5, { t: 0.98 }); B.box(MB, 0, yA + 0.275, -hzE + 0.25, 2 * hxE, 0.55, 0.5, { t: 0.98 });
        for (const sx of [-1, 1]) B.box(MB, sx * (hxE - 0.25), yA + 0.275, 0, 0.5, 0.55, 2 * hzE - 1.0, { t: 0.98 });
        const yF = yA + 0.55;
        B.box(MB, 0, yF + 0.3, hzE - 0.25, 2 * hxE - 0.1, 0.6, 0.3, { t: 0.96 }); B.box(MB, 0, yF + 0.3, -hzE + 0.25, 2 * hxE - 0.1, 0.6, 0.3, { t: 0.96 });
        for (const sx of [-1, 1]) B.box(MB, sx * (hxE - 0.25), yF + 0.3, 0, 0.3, 0.6, 2 * hzE - 0.6, { t: 0.96 });
        const trig = (x, z, yaw) => B.frame({ x, z, yaw }, () => {
            B.box(MB, 0, yF + 0.3, 0.1, 0.26, 0.56, 0.07, { t: 1.02 });
            for (const gx of [-0.05, 0.05]) B.box('dark', gx, yF + 0.3, 0.14, 0.025, 0.46, 0.02, {});
        });
        for (let x = -3.3; x <= 3.31; x += 0.55) { trig(x, hzE - 0.1, 0); trig(x, -hzE + 0.1, Math.PI); }
        for (let z = -4.2; z <= 4.21; z += 0.55) { trig(hxE - 0.1, z, Math.PI / 2); trig(-hxE + 0.1, z, -Math.PI / 2); }
        const yC = yF + 0.6;
        B.box(MB, 0, yC + 0.12, 0, 2 * hxE + 0.6, 0.24, 2 * hzE + 0.6, { t: 1.03, bottom: true });
        const yB = yC + 0.24;

        // фронтоны, крыша (мрамор), акротерии
        const bhw = hxE + 0.25, ph = 0.95, ang = Math.atan2(ph, bhw), tan = ph / bhw;
        for (const sz of [-1, 1]) {
            B.prism(MB, 'z', sz * (hzE - 0.12), yB, bhw - 0.05, ph - 0.03, 0.3, { t: 0.96 });
            for (const sx of [-1, 1]) B.box(MB, sx * bhw / 2, yB + ph / 2 + 0.07, sz * (hzE + 0.02), bhw / Math.cos(ang) + 0.06, 0.2, 0.5, { rz: -sx * ang, t: 1.04 });
        }
        const yEv = yB + 0.02, yRg = yEv + (bhw + 0.1) * tan, rl = 2 * hzE + 0.7, rw = (bhw + 0.1) / Math.cos(ang) + 0.1;
        for (const sx of [-1, 1]) B.box(cfg.roof || MB, sx * (bhw + 0.1) / 2, (yEv + yRg) / 2 + 0.08, 0, rw, cfg.roof ? 0.2 : 0.16, rl - (sx < 0 && cfg.roof ? 0.05 : 0), cfg.roof ? { rz: -sx * ang, bottom: true, uv: 1.0 } : { rz: -sx * ang, t: [0.93, 0.95, 1.0], bottom: true, uv: 1.0 });   // cfg.roof: 'slate' — синяя черепица как у домиков
        B.box(MB, 0, yRg + 0.16, 0, 0.42, 0.2, rl + 0.1, { t: 1.04 });   // торцы конька выступают за торцы скатов: общие плоскости z = ±rl/2 мерцали

        // целла: стены, дверной проём 2.2 м, фризовая надстройка под крышей
        const cx = 1.7, wt = 0.4, cTop = yB + 0.42, zF = 2.6, zB = -3.6, dh = 1.1;
        B.box(MB, 0, (y0 + cTop) / 2, zB - wt / 2, 2 * cx + 0.0, cTop - y0, wt, { t: 0.99 });
        for (const sx of [-1, 1]) B.box(MB, sx * (cx - wt / 2), (y0 + cTop) / 2, (zF + zB) / 2 - wt / 2, wt, cTop - y0, zF - zB - wt, { t: 0.99, ou: sx * 0.3 });
        for (const sx of [-1, 1]) B.box(MB, sx * (dh + (cx - dh) / 2), (y0 + cTop) / 2, zF - wt / 2, cx - dh, cTop - y0, wt, { t: 1.0 });
        B.box(MB, 0, y0 + 2.9 + (cTop - y0 - 2.9) / 2, zF - wt / 2, 2 * dh, cTop - y0 - 2.9, wt, { t: 1.0 });
        B.prism(MB, 'z', zF - wt / 2, cTop, cx, 0.46, wt, { t: 0.96 }); B.prism(MB, 'z', zB + wt / 2, cTop, cx, 0.46, wt, { t: 0.96 });
        rects.push(rect(-cx, cx, zB - 0.02, zB + wt), rect(-cx, -cx + wt, zB, zF), rect(cx - wt, cx, zB, zF),
            rect(-cx, -dh, zF - wt, zF), rect(dh, cx, zF - wt, zF));
        // внутри: постамент со статуей-амфорой и жаровня
        B.box(MB, 0, y0 + 0.45, zB + 1.05, 1.3, 0.9, 1.3, { t: 1.03 });
        B.box(MB, 0, y0 + 0.95, zB + 1.05, 1.6, 0.1, 1.6, { t: 1.04 });
        B.cyl(MB, 0, y0 + 1.0, zB + 1.05, 0.25, 0.4, 0.7, 14, { rings: 2, ent: 0.15 });
        B.cyl(MB, 0, y0 + 1.7, zB + 1.05, 0.4, 0.2, 0.28, 14, {});
        B.cyl(MB, 0, y0 + 1.98, zB + 1.05, 0.2, 0.2, 0.5, 12, {});
        rects.push(rect(-0.8, 0.8, zB + 0.35, zB + 1.75));

        const stylo = { hx: HX, hz: HZ, y: y0, rampLen: 0.8 };
        return { rects, platform: stylo, w: 2 * HX + 1.6, d: 2 * HZ + 1.6, h: yRg + 0.5 };
    }

    // ------------------------------------------------------------------ часовня с колокольней (chapel) — в стиле городских Meshy-домов
    // Референс: temp_work/lib/3d/Город/«Фэнтезийная часовня с колокольней.png». Камень/цоколь/брус — Meshy-текстуры (как hearthCottage),
    // крыша — синий сланец домиков. Локально: фасад +Z, неф x ±XW, z ZB…ZF; портал и ступени впереди; колокольня — задний левый угол (−x, −z).
    // Внутрь не заходят (rects), ходима только площадка перед дверью (ступени).
    function buildChapel(B, cfg) {
        const rect = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        const ST = 'mstone', PL = 'mplinth', UVS = 0.851, UVP = 0.303;
        // неф: от XL до XR (2026-11-27: +4 м в сторону +x — к академии), стены ниже и скат положе, чтобы фасад не был высоким и узким
        const XL = -2.9, XR = cfg.XR !== undefined ? cfg.XR : 6.9, XC = (XL + XR) / 2, XW = (XR - XL) / 2, ZB = -3.4, ZF = 4.0, y0 = 0.45, yW = 4.5, ANG = 0.66;
        const beam = (x, y, z, sx, sy, sz, tint, o) => B.box('mbeam', x, y, z, sx, sy, sz, Object.assign({ t: tint === undefined ? 1.0 : Math.min(1.15, 0.45 + tint * 0.7), uv: 1.36, vert: !(o && (o.rx || o.ry || o.rz)) && sy > sx && sy > sz }, o || {}));
        const gable = (cx, cz, half, len, eave, ang, over) => {   // двускатная крыша, конёк вдоль Z (как у hearthCottage)
            const tan = Math.tan(ang), ov = over === undefined ? 0.55 : over, run = half + ov, yE = eave - ov * tan, yR = eave + half * tan;
            const slope = run / Math.cos(ang) + 0.12, yc = (yE + yR) / 2 + 0.1, c = run / 2;
            for (const s of [-1, 1]) B.box('slate', cx + s * c, yc, cz, slope, 0.22, len + (s > 0 ? 0.08 : 0), { rz: -s * ang, bottom: true });   // торцы скатов в разных плоскостях (±4 см)
            beam(cx, yR + 0.17, cz, 0.38, 0.16, len + 0.2, 0.72);
            for (const s of [-1, 1]) beam(cx + s * run, yE, cz, 0.18, 0.18, len + 0.13, 0.72);
            return { yR, yE, tan, run };
        };
        // стрельчатое окно на грани (рамка — в локальной системе, стекло — плоскость +Z рамки); w×h, низ на yb
        const lancet = (x, z, yaw, yb, w, h) => B.frame({ x, z, yaw }, () => {
            const top = yb + h, rise = 0.87 * h / 2.4, ys = top - rise, jw = 0.16, hw = w / 2 + jw / 2;
            B.sign('chGlass', 0, yb + h / 2, 0.04, w, h);                                                     // стекло в 4 см от стены (ближе — мерцание)
            for (const sx of [-1, 1]) B.box(PL, sx * hw, (yb + ys) / 2, 0.04, jw, ys - yb, 0.14, { uv: UVP, t: 1.05 });   // откосы
            B.box(PL, 0, yb - 0.07, 0.07, w + 2 * jw + 0.14, 0.14, 0.2, { uv: UVP, t: 1.08 });                 // подоконник
            const dx = hw, dy = rise + 0.1, L = Math.hypot(dx, dy) + 0.06, a = Math.atan2(dy, dx);
            for (const sx of [-1, 1]) B.box(PL, sx * dx / 2, ys + dy / 2, 0.09 + sx * 0.02, L, jw, 0.15, { uv: UVP, rz: -sx * a, t: 1.05 });   // арка (впереди откосов; половины в разных плоскостях)
            B.box(PL, 0, ys + dy - 0.02, 0.14, 0.2, 0.28, 0.2, { uv: UVP, t: 1.1 });                              // замковый камень
        });
        const banner = (x, yTop, z, yaw, w, h) => B.frame({ x, z, yaw }, () => {
            B.sign('chBanner', 0, yTop - h / 2, 0.06, w, h);
            B.box('gold', 0, yTop + 0.03, 0.08, w + 0.24, 0.06, 0.06, { t: 0.8 });                          // перекладина
            for (const sx of [-1, 1]) B.box('gold', sx * (w / 2 + 0.12), yTop + 0.03, 0.08, 0.1, 0.1, 0.1, {});
        });
        const finial = (x, y, z, k) => {   // навершие шатра: шпиль с шаром (без креста)
            B.cyl('gold', x, y, z, 0.08 * k, 0.03 * k, 0.9 * k, 8, { t: 0.8 });
            B.box('gold', x, y + 0.35 * k, z, 0.16 * k, 0.16 * k, 0.16 * k, { rx: Math.PI / 4, ry: Math.PI / 4, t: 0.85 });
        };

        // ---------- неф: цоколь, каменные стены, угловые стойки и обвязка
        const len = ZF - ZB, cz = (ZF + ZB) / 2;
        B.box(PL, XC, (y0 - 0.6) / 2, cz, 2 * XW + 0.5, y0 + 0.6, len + 0.5, { uv: UVP });
        B.box(ST, XC, (y0 + yW) / 2, cz, 2 * XW, yW - y0, len, { uv: UVS });
        const yPost = yW - 0.2;   // стойки кончаются под обвязкой (общий верх мерцал)
        for (const sx of [-1, 1]) for (const z of [ZB + 0.06, ZF - 0.06]) beam(XC + sx * (XW - 0.06), (y0 + yPost) / 2, z, 0.26, yPost - y0, 0.26, 0.8);
        for (const sx of [-1, 1]) for (const z of [-0.25, 1.95]) beam(XC + sx * (XW + 0.03), (y0 + 0.4 + yPost) / 2, z, 0.12, yPost - y0 - 0.4, 0.18, 0.78);   // промежуточные стойки
        beam(XC, yW - 0.06, cz, 2 * XW + 0.2, 0.24, len + 0.2, 0.7);                                             // верхняя обвязка (верх на 6 см выше стены)
        // окна нефа: справа три, слева два (задний пролёт закрывает колокольня)
        for (const z of [-1.4, 0.85, 3.0]) {
            lancet(XR, z, Math.PI / 2, y0 + 1.0, 0.85, 2.4);
            if (z > -1) lancet(XL, z, -Math.PI / 2, y0 + 1.0, 0.85, 2.4);
        }
        for (const sx of [-1, 1]) lancet(XC + sx * 3.55, ZF, 0, y0 + 1.0, 0.85, 2.4);                     // окна фасада по сторонам портала
        const R = gable(XC, cz, XW, len + 1.1, yW, ANG);
        // фронтоны: камень + деревянная обрешётка и розетка спереди
        const rise = R.yR - yW;
        B.frame({ x: XC, z: 0, yaw: 0 }, () => { B.prism(ST, 'z', ZF - 0.22, yW, XW, rise, 0.44, { uv: UVS }); B.prism(ST, 'z', ZB + 0.22, yW, XW, rise, 0.44, { uv: UVS }); });
        for (const [zz, s] of [[ZF + 0.07, 1], [ZB - 0.07, -1]]) {
            for (const sx of [-1, 1]) {   // накладные брусья по скату фронтона
                const L = Math.hypot(XW, rise) + 0.25;
                beam(XC + sx * XW / 2, yW + rise / 2 + 0.05, zz + s * (0.05 + sx * 0.015), L, 0.2, 0.14, 0.75, { rz: -sx * Math.atan2(rise, XW) });   // впереди затяжки; половины в разных плоскостях
            }
            beam(XC, yW + 0.12, zz, 2 * XW + 0.1, 0.2, 0.14, 0.75);
            if (s > 0) for (const sx of [-1, 1]) beam(XC + sx * 1.6, yW + 1.0, zz, 0.14, 1.6, 0.12, 0.78);
        }
        B.frame({ x: XC, z: ZF + 0.15, yaw: 0 }, () => B.sign('chRose', 0, yW + 2.05, 0, 1.9, 1.9));
        B.frame({ x: XC, z: ZB - 0.15, yaw: Math.PI }, () => B.sign('chRose', 0, yW + 1.45, 0, 1.4, 1.4));

        // ---------- портал: каменный выступ с щипцом, дверь, фонари, ступени
        const PW = 1.75, PZ = ZF + 0.9, yP = 3.9;
        B.box(ST, XC, (y0 + yP) / 2, ZF + 0.45, 2 * PW, yP - y0, 0.9 + 0.02, { uv: UVS });
        for (const sx of [-1, 1]) beam(XC + sx * (PW - 0.07), (y0 + yP - 0.06) / 2, PZ - 0.05, 0.2, yP - 0.06 - y0, 0.2, 0.82);
        const PR = gable(XC, ZF + 0.45, PW, 1.0, yP, 0.65, 0.3);
        B.frame({ x: XC, z: 0, yaw: 0 }, () => B.prism(ST, 'z', PZ - 0.12, yP, PW, PR.yR - yP, 0.24, { uv: UVS }));
        beam(XC, yP + 0.1, PZ + 0.06, 2 * PW + 0.1, 0.2, 0.14, 0.75);
        B.frame({ x: XC, z: PZ, yaw: 0 }, () => {
            B.sign('mdoor', 0, y0 + 1.25, 0.05, 1.5, 2.5);                                                    // дверь в 4 см от камня портала
            // стрельчатая арка над дверью и откосы
            for (const sx of [-1, 1]) B.box(PL, sx * 0.92, y0 + 1.3, 0.05, 0.24, 2.6, 0.16, { uv: UVP, t: 1.06 });
            const dx = 0.92, dy = 0.75, L = Math.hypot(dx, dy) + 0.08, a = Math.atan2(dy, dx);
            for (const sx of [-1, 1]) B.box(PL, sx * dx / 2, y0 + 2.6 + dy / 2, 0.11 + sx * 0.02, L, 0.24, 0.17, { uv: UVP, rz: -sx * a, t: 1.06 });
            B.box(PL, 0, y0 + 2.6 + dy, 0.17, 0.26, 0.34, 0.22, { uv: UVP, t: 1.1 });                       // замковый камень
        });
        // ступени: площадка у двери (верх y0) и ступень (0.22); нижняя часть уходит в землю
        const zL0 = ZF + 0.25, zL1 = PZ + 0.7;   // площадка от цоколя нефа до края (под порталом был сквозной просвет)
        B.box(PL, XC, (y0 - 0.6) / 2, (zL0 + zL1) / 2, 2 * PW + 0.4, y0 + 0.6, zL1 - zL0, { uv: UVP, t: 1.04 });
        B.box(PL, XC, (0.22 - 0.6) / 2, PZ + 0.95, 2 * PW + 0.8, 0.82, 0.5, { uv: UVP, t: 1.0 });
        // знамёна по сторонам портала
        banner(XC - 2.45, yW - 0.35, ZF, 0, 0.7, 2.2); banner(XC + 2.45, yW - 0.35, ZF, 0, 0.7, 2.2);   // между порталом и окнами

        // ---------- колокольня (задний левый угол)
        const TX0 = -4.45, TX1 = -1.35, TZ0 = -5.55, TZ1 = -2.45, tcx = (TX0 + TX1) / 2, tcz = (TZ0 + TZ1) / 2, TW = TX1 - TX0, yT = 7.7;
        B.box(PL, tcx, (y0 - 0.04 - 0.6) / 2, tcz, TW + 0.5, y0 - 0.04 + 0.6, TW + 0.5, { uv: UVP, t: 0.98 });   // верх на 4 см ниже цоколя нефа
        B.box(ST, tcx, (y0 + yT) / 2, tcz, TW, yT - y0, TW, { uv: UVS, t: 0.97 });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(tcx + sx * (TW / 2 - 0.06), (y0 + yT - 0.05) / 2, tcz + sz * (TW / 2 - 0.06), 0.26, yT - 0.05 - y0, 0.26, 0.8);
        B.box(PL, tcx, yT + 0.1, tcz, TW + 0.36, 0.2, TW + 0.36, { uv: UVP, t: 1.05 });                    // карниз
        B.box(PL, tcx, 3.95, tcz, TW + 0.24, 0.2, TW + 0.24, { uv: UVP, t: 1.04 });                       // каменный пояс
        lancet(TX0, tcz, -Math.PI / 2, 4.6, 0.7, 1.9); lancet(tcx, TZ0, Math.PI, 4.6, 0.7, 1.9);
        lancet(tcx - 0.4, TZ1, 0, 4.7, 0.6, 1.7);
        banner(TX0, 3.65, tcz, -Math.PI / 2, 0.75, 2.2);
        // звонница: 4 стойки, перила, балки (колокол убран 2026-11-27)
        const yB2 = yT + 0.2, hB = 2.5, yBt = yB2 + hB, ins = TW / 2 - 0.2;
        B.box(PL, tcx, yB2 + 0.03, tcz, TW + 0.1, 0.06, TW + 0.1, { uv: UVP });                            // пол звонницы (верх поверх карниза)
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(tcx + sx * ins, yB2 + (hB - 0.06) / 2, tcz + sz * ins, 0.3, hB - 0.06, 0.3, 0.75);
        for (const sz of [-1, 1]) { beam(tcx, yB2 + 0.6, tcz + sz * ins, 2 * ins, 0.12, 0.12, 0.7); beam(tcx, yBt - 0.12, tcz + sz * ins, 2 * ins + 0.36, 0.24, 0.24, 0.7); }
        for (const sx of [-1, 1]) { beam(tcx + sx * ins, yB2 + 0.6, tcz, 0.12, 0.12, 2 * ins, 0.7); beam(tcx + sx * ins, yBt - 0.06, tcz, 0.24, 0.24, 2 * ins + 0.36 + 0.01, 0.7); }
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(tcx + sx * ins * 0.5, yB2 + 0.3, tcz + sz * ins, 0.08, 0.5, 0.08, 0.7);   // балясины
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(tcx + sx * ins, yB2 + 0.3, tcz + sz * ins * 0.5, 0.08, 0.5, 0.08, 0.7);
        // шатровая крыша (4 ската) с золотым навершием
        const ov = 0.45, e = TW / 2 + ov, yE = yBt + 0.14, yA = yE + 3.4, ap = [tcx, yA, tcz];
        const corners = [[tcx - e, yE, tcz - e], [tcx + e, yE, tcz - e], [tcx + e, yE, tcz + e], [tcx - e, yE, tcz + e]];
        for (let i = 0; i < 4; i++) {
            const a = corners[i], b = corners[(i + 1) % 4], mx = (a[0] + b[0]) / 2 - tcx, mz = (a[2] + b[2]) / 2 - tcz, ml = Math.hypot(mx, mz), sl = (yA - yE) / e;
            const n = [mx / ml, 1 / sl, mz / ml], nl = Math.hypot(n[0], n[1], n[2]);
            B.poly('slate', [a, b, ap], [n[0] / nl, n[1] / nl, n[2] / nl], { uv: 1.0 });
        }
        B.poly('mbeam', corners.slice().reverse(), [0, -1, 0], { uv: 1.36, t: 0.5 });                           // подшивка карниза снизу
        for (const c of corners) { const L = Math.hypot(e * Math.SQRT2, yA - yE); B.frame({ x: (c[0] + tcx) / 2, z: (c[2] + tcz) / 2, yaw: Math.atan2(c[0] - tcx, c[2] - tcz) }, () => beam(0, (yE + yA) / 2 + 0.06, 0, 0.16, 0.14, L, 0.7, { rx: Math.atan2(yA - yE, e * Math.SQRT2) })); }
        finial(tcx, yA - 0.1, tcz, 1.3);

        const rects = [rect(XL - 0.25, XR + 0.25, ZB - 0.25, ZF + 0.25), rect(XC - PW, XC + PW, ZF, PZ), rect(TX0 - 0.25, TX1 + 0.25, TZ0 - 0.25, TZ1 + 0.25)];
        const platforms = [{ cx: XC, cz: PZ + 0.35, hx: PW + 0.2, hz: 0.35, y: y0, rampLen: 0.9, rampHx: PW + 0.2, endY: 0 }];
        return { rects, platform: null, platforms, w: XR - TX0 + 0.5, d: ZF - TZ0 + 2.4, h: yA + 1.2 };
    }
    // harbourOffice: контора начальника порта (2026-11-27) — небольшой двухэтажный дом в стиле городских: каменный низ, фахверк, синяя черепица
    // (конёк вдоль X), фронтон над входом с окном, крыльцо на двух столбах и две низкие ступени, вывеска на кованом кронштейне у угла,
    // флагшток со знаменем на коньке, каменная труба. Фасад +Z. cfg: W (вдоль x, 9.6), D (7.4). Внутрь не заходят (rects).
    function makeOfficeSignTex() {   // вывеска 512×256: тёмная доска, золотая кайма, якорь, надпись
        const W = 512, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
        g.fillStyle = '#2a1d12'; g.fillRect(0, 0, W, H);
        g.fillStyle = '#3e2c1c'; g.fillRect(12, 12, W - 24, H - 24);
        g.strokeStyle = '#c99a3a'; g.lineWidth = 6; g.strokeRect(22, 22, W - 44, H - 44);
        // якорь
        g.save(); g.translate(96, 128); g.strokeStyle = '#e8c76a'; g.fillStyle = '#e8c76a'; g.lineWidth = 9; g.lineCap = 'round';
        g.beginPath(); g.arc(0, -62, 12, 0, Math.PI * 2); g.stroke();
        g.beginPath(); g.moveTo(0, -50); g.lineTo(0, 62); g.stroke();
        g.beginPath(); g.moveTo(-30, -30); g.lineTo(30, -30); g.stroke();
        g.beginPath(); g.arc(0, 18, 46, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();
        for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(sx * 44, 34); g.lineTo(sx * 58, 18); g.lineTo(sx * 36, 20); g.closePath(); g.fill(); }
        g.restore();
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#f3dc92';
        g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 6;
        g.font = 'bold 50px Georgia, "Times New Roman", serif'; g.fillText('ПОРТОВАЯ', 300, 98);
        g.font = 'bold 50px Georgia, "Times New Roman", serif'; g.fillText('КОНТОРА', 300, 160);
        return chapelTex(c);
    }
    function buildHarbourOffice(B, cfg) {
        const W = cfg.W || 9.6, D = cfg.D || 7.4, FR = D / 2, HX = W / 2;
        const rect = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        const ST = 'mstone', PL = 'mplinth', UVS = 0.851, UVP = 0.303;
        const yP = 0.55, yJ = 3.5, yTop = 5.9, OV = 0.25, xU = HX + OV, zU = FR + OV;
        const beam = (x, y, z, sx, sy, sz, tint, o) => B.box('mbeam', x, y, z, sx, sy, sz, Object.assign({ t: tint === undefined ? 1.0 : Math.min(1.15, 0.45 + tint * 0.7), uv: 1.36, vert: !(o && (o.rx || o.ry || o.rz)) && sy > sx && sy > sz }, o || {}));
        const win = (mat, x, z, yaw, y, k) => B.frame({ x, z, yaw }, () => mat === 'mwin' ? B.sign('mwin', 0, y - 0.05 * k, 0.06, 2.3 * k, 1.87 * k) : B.sign('mwinnf', 0, y + 0.14 * k, 0.06, 2.3 * k, 1.49 * k));
        const yaw = (sx) => sx > 0 ? Math.PI / 2 : -Math.PI / 2;

        // ---------- первый этаж
        B.box(PL, 0, (yP - 0.6) / 2, 0, W + 0.4, yP + 0.6, D + 0.4, { uv: UVP });
        B.box(ST, 0, (yP + yJ) / 2, 0, W, yJ - yP, D, { uv: UVS });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(sx * (HX - 0.06), (yP + yJ - 0.14) / 2, sz * (FR - 0.06), 0.26, yJ - 0.14 - yP, 0.26, 0.8);
        beam(0, yJ + 0.02, 0, W + 0.65, 0.24, D + 0.65, 0.7, { bottom: true });

        // ---------- второй этаж: штукатурка, фахверк
        B.box('plaster', 0, (yJ + 0.14 + yTop) / 2, 0, 2 * xU, yTop - yJ - 0.14, 2 * zU, { uv: 1.0, t: [1.03, 1.0, 0.93] });
        beam(0, yTop - 0.06, 0, 2 * xU + 0.2, 0.22, 2 * zU + 0.2, 0.7);
        const yM = (yJ + 0.14 + yTop - 0.17) / 2, hM = yTop - 0.17 - yJ - 0.14;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(sx * (xU - 0.02), yM, sz * (zU - 0.02), 0.2, hM, 0.2, 0.8);
        for (const x of [-1.85, 1.85]) beam(x, yM, zU + 0.05, 0.16, hM, 0.1, 0.78);                 // фасад: стойки по краям фронтона
        for (const x of [-2.4, 0, 2.4]) beam(x, yM, -zU - 0.05, 0.16, hM, 0.1, 0.78);               // тыл
        for (const sx of [-1, 1]) beam(sx * (xU + 0.05), yM, 0, 0.1, hM, 0.16, 0.78);               // бока
        for (const sx of [-1, 1]) {                                                                   // раскосы в крайних пролётах тыла
            const x0 = sx * (xU - 0.14), x1 = sx * 2.5, dx = x1 - x0, L = Math.hypot(dx, hM) - 0.1, a = Math.atan2(hM, Math.abs(dx));
            beam((x0 + x1) / 2, yM, -zU - 0.04, L, 0.14, 0.08, 0.74, { rz: dx > 0 ? a : -a });
        }
        const yW2 = yJ + 0.22 + 0.605 * 0.8 + 0.05;
        for (const sx of [-1, 1]) win('mwin', sx * 3.2, zU, 0, yW2 + 0.25, 0.75);                    // фасад: окна с цветами
        for (const x of [-1.2, 1.2]) win('mwinnf', x, -zU, Math.PI, yW2, 0.8);
        for (const sx of [-1, 1]) for (const z of [-zU / 2, zU / 2]) win('mwinnf', sx * xU, z, yaw(sx), yW2, 0.8);

        // ---------- крыша (конёк вдоль X), фронтоны боков
        const ANG = 0.6, tan = Math.tan(ANG), ov = 0.5, run = zU + ov, yE = yTop - ov * tan, yR = yTop + zU * tan;
        const slope = run / Math.cos(ANG) + 0.12, yc = (yE + yR) / 2 + 0.1, lenR = 2 * xU + 0.9;
        for (const s of [-1, 1]) B.box('slate', 0, yc, s * run / 2, lenR + (s > 0 ? 0.08 : 0), 0.22, slope, { rx: s * ANG, bottom: true });
        beam(0, yR + 0.17, 0, lenR + 0.3, 0.16, 0.38, 0.72);
        for (const s of [-1, 1]) beam(0, yE, s * run, lenR + 0.2, 0.18, 0.18, 0.72);
        for (const sx of [-1, 1]) {
            B.prism('plaster', 'x', sx * (xU - 0.08), yTop, zU, yR - yTop, 0.16, { uv: 1.2, t: [1.08, 1.03, 0.96] });
            for (const sz of [-1, 1]) beam(sx * (xU + 0.06 + (sz > 0 ? 0.015 : 0)), (yTop + yR) / 2 - 0.04, sz * zU / 2, 0.14, 0.2, zU / Math.cos(ANG) + 0.15, 1.0, { rx: sz * ANG });
            win('mwinnf', sx * xU, 0, yaw(sx), yTop + 0.6, 0.55);
        }

        // ---------- фронтон над входом (поперечный щипец): штукатурное тело до карниза щипца, треугольник, своя крыша до основного ската
        const gH = 1.75, gA = 0.72, gT = Math.tan(gA), gEv = yTop + 0.3, gRise = gH * gT, gyR = gEv + gRise, gZ1 = 1.0;
        B.box('plaster', 0, (yTop + 0.02 + gEv) / 2, (zU + gZ1) / 2, 2 * gH, gEv - yTop - 0.02, zU - gZ1, { uv: 1.0, t: [1.03, 1.0, 0.93] });
        B.prism('plaster', 'z', zU - 0.08, gEv, gH, gRise, 0.16, { uv: 1.2, t: [1.08, 1.03, 0.96] });
        const gRun = gH + 0.3, gLen = zU + 0.3 - gZ1, gZc = (zU + 0.3 + gZ1) / 2, gyE = gEv - 0.3 * gT;
        for (const s of [-1, 1]) B.box('slate', s * gRun / 2, (gyE + gyR) / 2 + 0.1, gZc, gRun / Math.cos(gA) + 0.12, 0.2, gLen + (s > 0 ? 0.08 : 0), { rz: -s * gA, bottom: true });
        beam(0, gyR + 0.16, gZc, 0.3, 0.14, gLen + 0.2, 0.72);
        for (const sx of [-1, 1]) beam(sx * gH / 2, gEv + gRise / 2 + 0.02, zU + 0.12 + sx * 0.02, gH / Math.cos(gA) + 0.1, 0.18, 0.14, 1.0, { rz: -sx * gA });
        beam(0, gEv, zU + 0.05, 2 * gH + 0.1, 0.16, 0.12, 0.8);
        win('mwin', 0, zU, 0, gEv + 0.45, 0.5);

        // ---------- вход: дверь, окна первого этажа, крыльцо
        B.sign('mdoor', 0, yP + 1.135, FR + 0.06, 1.98, 2.27);
        for (const sx of [-1, 1]) win('mwinnf', sx * 2.75, FR, 0, 1.95, 0.9);
        for (const x of [-2.4, 2.4]) win('mwinnf', x, -FR, Math.PI, 1.95, 0.9);
        for (const sx of [-1, 1]) win('mwinnf', sx * HX, 0, yaw(sx), 1.95, 0.9);
        B.box(PL, 0, (yP - 0.6) / 2, FR + 0.2 + 0.35, 2.6, yP + 0.6, 0.7, { uv: UVP, t: 1.04 });          // площадка
        B.box(PL, 0, (0.27 - 0.6) / 2, FR + 0.9 + 0.2, 2.6, 0.87, 0.4, { uv: UVP, t: 1.0 });              // ступень
        // навес крыльца: односкатный от стены (y 3.3) к двум столбам (y 2.95)
        const pZ = FR + 1.55, pTop = 2.95, pW0 = 3.3, pZ1 = pZ + 0.3, pa = Math.atan2(pW0 - pTop, pZ1 - FR), pL = Math.hypot(pZ1 - FR + 0.05, pW0 - pTop);
        for (const sx of [-1, 1]) beam(sx * 1.3, (pTop + 0.16) / 2, pZ, 0.2, pTop + 0.16, 0.2, 0.82);   // до нижней плоскости навеса (верх уходит в черепицу)
        beam(0, pTop + 0.02, pZ, 2.9, 0.16, 0.3, 0.72);                                                 // балка навеса шире столбов (иначе грани совпадают)
        B.box('slate', 0, (pW0 + pTop) / 2 + 0.17, (FR + pZ1) / 2, 3.3, 0.18, pL, { rx: pa, bottom: true });
        for (const sx of [-1, 1]) beam(sx * 1.3, pTop + 0.15 + 0.08, (FR + pZ) / 2 + 0.05, 0.14, 0.14, pZ - FR + 0.1, 0.72, { rx: pa });   // стропила навеса

        // ---------- вывеска на кованом кронштейне у правого угла фасада (перпендикулярно стене)
        const sxS = HX - 0.45, syS = 2.85;
        B.box('dark', sxS, syS + 0.45, FR + 0.55, 0.06, 0.06, 1.1, {});                                      // кронштейн
        B.box('dark', sxS, syS + 0.2, FR + 0.25, 0.05, 0.5, 0.05, { rx: 0.7 });                              // подкос
        for (const z of [FR + 0.25, FR + 0.95]) B.box('dark', sxS, syS + 0.33, z, 0.03, 0.22, 0.03, {});     // цепи
        B.box('mbeam', sxS, syS, FR + 0.6, 0.04, 0.5, 1.0, { uv: 1.36, t: 0.6 });                             // доска
        B.frame({ x: sxS + 0.05, z: FR + 0.6, yaw: Math.PI / 2 }, () => B.sign('ofSign', 0, syS, 0, 0.96, 0.48));
        B.frame({ x: sxS - 0.05, z: FR + 0.6, yaw: -Math.PI / 2 }, () => B.sign('ofSign', 0, syS, 0, 0.96, 0.48));

        // ---------- флагшток со знаменем на коньке, труба
        const fX = -2.9, fB = yR + 0.2, fT = yR + 3.2;
        B.cyl('mbeam', fX, fB - 0.6, 0, 0.07, 0.05, fT - fB + 0.6, 8, { uv: 1.36, t: 0.7 });
        B.cyl('gold', fX, fT, 0, 0.1, 0.1, 0.16, 8, { t: 0.85 });
        B.box('mbeam', fX + 0.45, fT - 0.15, 0, 0.9, 0.06, 0.06, { uv: 1.36, t: 0.7 });
        B.frame({ x: fX + 0.45, z: 0.02, yaw: 0 }, () => B.sign('chBanner', 0, fT - 0.2 - 0.9, 0, 0.7, 1.8));
        const chX = 2.6, chZ = -1.6, chB = yTop + 0.5, chT = yR + 0.7;
        B.box(ST, chX, (chB + chT) / 2, chZ, 0.75, chT - chB, 0.75, { uv: UVS });
        B.box(PL, chX, chT + 0.08, chZ, 0.98, 0.16, 0.98, { uv: UVP });

        const rects = [rect(-HX - 0.3, HX + 0.3, -FR - 0.3, FR + 0.3), rect(-1.5, 1.5, FR, FR + 1.7)];
        return { rects, platform: null, w: W, d: D, h: fT + 0.5 };
    }

    // ------------------------------------------------------------------ большая таверна «Рунный Кубок» (летняя терраса, сцена, танцпол)
    // Локальные координаты: начало — середина передней стены зала, +Z — фасад и терраса, дорога впереди. Высоты — от земли.
    // Зал 16×8 (x ±8, z −8…0) с настоящим входом; второй этаж — фахверк на штукатурке; терраса 19×17.4 с перилами,
    // столиками под зонтами, сценой (на ступень выше) и шахматным танцполом с руническим кругом.
    function buildTavern(B, cfg) {
        const HW = 8, y0 = 0.4, Y1 = 4.0, Y2 = 7.2, XD = -2.5, DG = 1.35, DX = 9.5, ZF = 9.4, ZB = -8, WT = 0.5;
        const SX0 = 2.0, SX1 = 8.0, SZ0 = 0.0, SZ1 = 4.0, SY = 0.85;       // сцена
        const DF = { x0: 0.5, x1: 9.1, z0: 5.1, z1: 8.9 };                  // танцпол
        const TAU = Math.PI * 2, rects = [];
        const rect = (x0, x1, z0, z1) => rects.push({ x0, x1, z0, z1 });
        const MT = !!cfg.meshTex, ST = MT ? 'mstone' : 'stone', PL = MT ? 'mplinth' : 'stone';   // meshTex: камень/цоколь/окна из Meshy-коттеджа
        const pick = (a) => a[Math.floor(B.rnd() * a.length) % a.length];
        const disc = (mat, cx, y, cz, r, segs, o) => {
            const pts = [];
            for (let i = 0; i < segs; i++) { const a = i / segs * TAU; pts.push([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r]); }
            B.poly(mat, pts, [0, 1, 0], o);
        };
        // двускатная крыша с коньком вдоль Z (крыльцо, слуховые окна): yr — высота линии ската на оси, hs — полуширина с вылетом
        const gableZ = (mat, cx, yr, hs, a, z0, z1) => {
            const tan = Math.tan(a), len = hs / Math.cos(a) + 0.1, zc = (z0 + z1) / 2, zl = Math.abs(z1 - z0);
            for (const sx of [-1, 1]) B.box(mat, cx + sx * hs / 2, yr - (hs / 2) * tan + 0.1, zc, len, 0.14, zl, { rz: -sx * a, bottom: true, uv: 1.0 });
        };
        // отрезок «проволоки» между двумя точками
        const wire = (ax, ay, az, bx, by, bz, th) => {
            const dx = bx - ax, dy = by - ay, dz = bz - az, hd = Math.hypot(dx, dz), L = Math.hypot(hd, dy);
            B.box('dark', (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, th, th, L, { rx: -Math.atan2(dy, hd), ry: Math.atan2(dx, dz), t: 0.6 });
        };
        const bulbs = (xa, za, xb, zb, yTop, sag) => {
            const n = Math.max(2, Math.round(Math.hypot(xb - xa, zb - za) / 0.5));
            let px = xa, py = yTop, pz = za;
            for (let i = 1; i <= n; i++) {
                const t = i / n, x = xa + (xb - xa) * t, z = za + (zb - za) * t, y = yTop - sag * 4 * t * (1 - t);
                wire(px, py, pz, x, y, z, 0.025); px = x; py = y; pz = z;
                if (i < n) B.box('flame', x, y - 0.1, z, 0.13, 0.17, 0.13, {});
            }
        };

        // ---------------------------------------------------------------- основание и настил
        B.box(PL, 0, -0.15, (ZF + ZB) / 2, 2 * DX + 0.8, 0.9, ZF - ZB + 0.8, MT ? { uv: 0.303 } : { t: [0.74, 0.74, 0.76] });     // цоколь: от −0.6 до 0.3
        B.box('deck', 0, 0.35, (ZF + ZB) / 2, 2 * DX + 0.4, 0.1, ZF - ZB + 0.4, { uv: 1.0 });                    // настил: верх на y0
        // ступени у входа
        const sx0 = XD - 1.6, sx1 = XD + 1.6;
        B.box(PL, XD, 0.04, ZF + 0.225, sx1 - sx0, 0.46, 0.9, MT ? { uv: 0.303 } : { t: [0.86, 0.86, 0.9] });
        B.box(PL, XD, -0.04, ZF + 0.675 + 0.225, sx1 - sx0, 0.3, 0.9, MT ? { uv: 0.303 } : { t: [0.82, 0.82, 0.86] });

        // ---------------------------------------------------------------- стены зала (первый этаж, камень)
        const yb = -0.3, ym = (yb + Y1) / 2, hh = Y1 - yb;
        B.box(ST, 0, ym, ZB + WT / 2, 2 * HW, hh, WT, MT ? { uv: 0.851 } : { t: [0.97, 0.97, 1.0] });
        for (const sx of [-1, 1]) B.box(ST, sx * (HW - WT / 2), ym, ZB / 2, WT, hh, -ZB - 2 * WT, MT ? { uv: 0.851, ou: sx * 0.3 } : { t: [0.97, 0.97, 1.0], ou: sx * 0.3 });   // между задней и передней стенами: углы не перекрываются (иначе мерцание)
        const xl = XD - DG, xr = XD + DG;
        B.box(ST, (-HW + xl) / 2, ym, -WT / 2, xl + HW, hh, WT, MT ? { uv: 0.851 } : { t: [0.97, 0.97, 1.0] });
        B.box(ST, (xr + HW) / 2, ym, -WT / 2, HW - xr, hh, WT, MT ? { uv: 0.851 } : { t: [0.97, 0.97, 1.0] });
        B.box(ST, XD, (y0 + 2.95 + Y1) / 2, -WT / 2, 2 * DG, Y1 - y0 - 2.95, WT, MT ? { uv: 0.851 } : { t: [0.9, 0.9, 0.94] });
        // вход: косяки, перемычка, лампы
        if (MT) {
            // портал входа как у домика: цокольные пилоны, перемычка, замковый камень и наличник, без фонарей
            for (const sx of [-1, 1]) {
                B.box(PL, XD + sx * (DG + 0.18), y0 + 1.48, 0.08, 0.38, 2.95, 0.36, { uv: 0.303, ou: 0.4 });
                B.box('mbeam', XD + sx * (DG - 0.06), y0 + 1.48, 0.04, 0.14, 2.95, 0.22, { uv: 1.36 });
            }
            B.box('mbeam', XD, y0 + 2.92, 0.05, 2 * DG + 0.16, 0.22, 0.22, { uv: 1.36 });
            B.box(PL, XD, y0 + 3.16, 0.08, 2 * DG + 0.74, 0.36, 0.44, { uv: 0.303 });
            B.box(ST, XD, y0 + 3.16, 0.31, 0.52, 0.42, 0.08, { uv: 0.851 });   // замковый камень
        } else {
            for (const sx of [-1, 1]) B.box('wood', XD + sx * (DG - 0.08), y0 + 1.5, 0.05, 0.22, 3.0, 0.2, { t: 0.85 });
            B.box('wood', XD, y0 + 2.92, 0.06, 2 * DG + 0.1, 0.26, 0.22, { t: 0.8 });
            B.box('stone', XD, y0 + 3.2, 0.08, 2 * DG + 0.5, 0.18, 0.28, { t: [0.8, 0.8, 0.84] });
            for (const sx of [-1, 1]) {
                B.box('dark', XD + sx * (DG + 0.55), y0 + 2.45, 0.2, 0.24, 0.05, 0.24, {});
                B.box('flame', XD + sx * (DG + 0.55), y0 + 2.27, 0.2, 0.16, 0.3, 0.16, {});
            }
        }

        // ---------------------------------------------------------------- второй этаж: штукатурка, пояс, фахверк
        if (MT) B.box('mbeam', 0, Y1 - 0.12, -4, 2 * HW + 0.5, 0.3, 8.5, { uv: 1.36, bottom: true });
        else B.box('wood', 0, Y1 - 0.12, -4, 2 * HW + 0.5, 0.3, 8.5, { t: 0.8, bottom: true });
        B.box('plaster', 0, (Y1 + Y2) / 2, -4, 2 * HW + 0.3, Y2 - Y1, 8.3, { uv: 1.0 });
        if (MT) B.box('mbeam', 0, Y2 + 0.05, -4, 2 * HW + 0.5, 0.3, 8.5, { uv: 1.36, bottom: true });
        else B.box('wood', 0, Y2 + 0.05, -4, 2 * HW + 0.5, 0.3, 8.5, { t: 0.8, bottom: true });
        // потолок зала и балки
        B.box('wood', 0, Y1 - 0.05, -3.75, 2 * HW - 0.5, 0.1, 7.5, { t: 0.55, bottom: true, uv: 1.0 });
        for (const z of [-1.4, -3.4, -5.4, -7.1]) B.box(MT ? 'mbeam' : 'wood', 0, Y1 - 0.26, z, 2 * HW - 0.5, 0.3, 0.3, MT ? { uv: 1.36, bottom: true } : { t: 0.7, bottom: true });
        B.box(MT ? 'mbeam' : 'wood', 0, Y1 - 0.26, -4, 0.3, 0.3, 7.5, MT ? { uv: 1.36, bottom: true } : { t: 0.7, bottom: true });
        // внутренняя облицовка стен: светлее и теплее (в зале нет источников света — имитация тепла ламп и камина)
        {
            const LT = [1.75, 1.6, 1.4], zi = ZB + WT + 0.02, hl = Y1 - y0 - 0.1, yl = (y0 + Y1) / 2, xi = HW - WT - 0.04;
            B.box(ST, 0, yl, zi, 2 * xi, hl, 0.04, MT ? { uv: 0.851, t: LT } : { t: LT });
            for (const sx of [-1, 1]) B.box(ST, sx * (HW - WT - 0.02), yl, -4.02, 0.04, hl, 6.96, MT ? { uv: 0.851, t: LT } : { t: LT });
            B.box(ST, (-xi + xl) / 2, yl, -WT - 0.02, xl + xi, hl, 0.04, MT ? { uv: 0.851, t: LT } : { t: LT });
            B.box(ST, (xr + xi) / 2, yl, -WT - 0.02, xi - xr, hl, 0.04, MT ? { uv: 0.851, t: LT } : { t: LT });
        }

        const boxes = MT ? herbKit(B, craftKit(B)) : null;
        const win = (fr, y, th, shut) => B.frame(fr, () => {
            if (MT) {
                B.sign('mwinnf', 0, y + 0.14, 0.02, 2.3, 1.49); if (th > 0.2) boxes.winSill(y); else boxes.winBoxW(y);   // первый этаж — подоконник, второй — плоский ящик с белыми цветами между ставнями
                if (th > 0.2) {      // внутренний наличник
                    for (const sx of [-1, 1]) B.box('mbeam', sx * 0.58, y, -th - 0.02, 0.1, 1.46, 0.1, { uv: 1.36 });
                    for (const sy of [-1, 1]) B.box('mbeam', 0, y + sy * 0.68, -th - 0.02, 1.26, 0.1, 0.1, { uv: 1.36 });
                    B.box('mbeam', 0, y - 0.74, -th + 0.06, 1.4, 0.07, 0.24, { uv: 1.36 });
                    B.box('glass', 0, y, -(th + 0.02) / 2, 1.06, 1.26, 0.04, {});
                }
                return;
            }
            B.box('stone', 0, y - 0.8, 0.16, 1.55, 0.15, 0.42, { t: [0.84, 0.84, 0.88] });
            B.box('stone', 0, y + 0.8, 0.12, 1.6, 0.24, 0.34, { t: [0.82, 0.82, 0.86] });
            for (const sx of [-1, 1]) B.box('wood', sx * 0.58, y, 0.07, 0.1, 1.46, 0.14, { t: 0.8 });
            for (const sy of [-1, 1]) B.box('wood', 0, y + sy * 0.68, 0.07, 1.26, 0.1, 0.14, { t: 0.8 });
            B.box('glass', 0, y, -(th + 0.02) / 2, 1.06, 1.26, th + 0.1, {});
            B.box('wood', 0, y, 0.08, 0.05, 1.26, 0.06, { t: 0.7 });
            B.box('wood', 0, y, 0.08, 1.06, 0.05, 0.06, { t: 0.7 });
            if (th > 0.2) {      // внутренний наличник
                for (const sx of [-1, 1]) B.box('wood', sx * 0.58, y, -th - 0.02, 0.1, 1.46, 0.1, { t: 0.8 });
                for (const sy of [-1, 1]) B.box('wood', 0, y + sy * 0.68, -th - 0.02, 1.26, 0.1, 0.1, { t: 0.8 });
                B.box('wood', 0, y - 0.74, -th + 0.06, 1.4, 0.07, 0.24, { t: 0.7 });
            }
            if (shut) for (const sx of [-1, 1]) B.box('wood', sx * 0.93, y, 0.06, 0.44, 1.34, 0.07, { t: [0.55, 0.64, 0.78], ou: sx * 0.3 });
        });
        // положение рамки на стене: off — выступ наружу, lx — смещение вдоль стены (по локальному x рамки)
        const WALLS = {
            front: { fx: 0, fz: 0, yaw: 0, len: 2 * HW },
            right: { fx: HW, fz: -4, yaw: Math.PI / 2, len: 8 },
            back: { fx: 0, fz: ZB, yaw: Math.PI, len: 2 * HW },
            left: { fx: -HW, fz: -4, yaw: -Math.PI / 2, len: 8 }
        };
        const wf = (k, off, lx) => {
            const W = WALLS[k], c = Math.cos(W.yaw), s = Math.sin(W.yaw);
            return { x: W.fx + lx * c + off * s, z: W.fz - lx * s + off * c, yaw: W.yaw };
        };
        const WIN1 = { front: [-6.0, 0.6], right: [-2.5, 2.5], left: [-2.5, 2.5], back: [1.5, -6.5] };
        const SIGNX = 5.0;   // вывеска на стене над навесом сцены (x 3.25…6.75); на её прежнем месте (XD) — окно
        const WIN2 = { front: [-6.2, XD, 0.5], right: [-2.5, 2.5], left: [-2.5, 2.5], back: [-5.5, -1.8, 1.8, 5.5] };
        for (const k of Object.keys(WALLS)) {
            for (const x of WIN1[k]) win(wf(k, 0, x), y0 + 1.95, WT, true);
            for (const x of WIN2[k]) win(wf(k, 0.15, x), 5.9, 0, true);
        }
        // фахверк второго этажа: стойки, раскосы, обвязка
        const ymid = (Y1 + Y2) / 2, hF = Y2 - Y1 - 0.5;
        for (const k of Object.keys(WALLS)) {
            const L = WALLS[k].len, n = Math.round(L / 2.0), cell = L / n, wins = k === 'front' ? WIN2[k].concat([SIGNX - 0.8, SIGNX + 0.8]) : WIN2[k];   // у вывески стоек и раскосов нет
            B.frame(wf(k, 0.15, 0), () => {
                for (let i = 0; i <= n; i++) {
                    const px = -L / 2 + i * cell;
                    if (i > 0 && i < n && wins.some(w => Math.abs(w - px) < 1.2)) continue;
                    B.box('wood', px, ymid, 0.05, (i === 0 || i === n) ? 0.34 : 0.2, hF, 0.1, { t: 0.75 });
                }
                for (let i = 0; i < n; i++) {
                    const cx = -L / 2 + (i + 0.5) * cell;
                    if (wins.some(w => Math.abs(w - cx) < 1.6) || !(i === 0 || i === n - 1 || i % 3 === 1)) continue;
                    const ang = Math.atan2(cell - 0.2, hF), len = Math.hypot(cell - 0.2, hF);
                    B.box('wood', cx, ymid, 0.04, 0.14, len, 0.08, { rz: (i % 2 ? 1 : -1) * ang, t: 0.75 });
                }
            });
        }
        // вывеска на стене над навесом сцены
        B.frame({ x: 0, z: 0, yaw: 0 }, () => {
            B.sign('sign', SIGNX, 5.85, 0.16, 3.5, 1.31);
            for (const sy of [-1, 1]) B.box('wood', SIGNX, 5.85 + sy * 0.69, 0.17, 3.7, 0.1, 0.12, { t: 0.8 });
            for (const sx of [-1, 1]) B.box('wood', SIGNX + sx * 1.8, 5.85, 0.17, 0.1, 1.3, 0.12, { t: 0.8 });
        });

        // ---------------------------------------------------------------- крыша зала (сланец, как у соседнего дома), фронтоны, дымоход, слуховые окна
        const ra = 0.62, rt = Math.tan(ra), ovh = 0.65, yW = Y2 + 0.2, hbR = 4.15;
        const runR = hbR + ovh, yE = yW + 0.05 - ovh * rt, yR = yW + 0.05 + hbR * rt, lenR = runR / Math.cos(ra) + 0.12, zcR = runR / 2, ycR = (yE + yR) / 2 + 0.11, wr = 2 * HW + 1.5;
        B.frame({ x: 0, z: -4, yaw: 0 }, () => {
            B.box('slate', 0, ycR, zcR, wr, 0.2, lenR, { rx: ra, bottom: true });
            B.box('slate', 0, ycR, -zcR, wr, 0.2, lenR, { rx: -ra, bottom: true });
            B.box('wood', 0, yR + 0.17, 0, wr + 0.08, 0.16, 0.42, { t: 0.7 });
        });
        B.frame({ x: 0, z: -4, yaw: 0 }, () => {
            for (const sx of [-1, 1]) B.prism('plaster', 'x', sx * HW, Y2 + 0.15, hbR, hbR * rt + 0.02, 0.34, { uv: 1.0 });   // фронтоны по торцам зала
        });
        for (const sx of [1, -1]) {     // фахверк фронтона
            B.frame({ x: sx * (HW + 0.17), z: -4, yaw: sx * Math.PI / 2 }, () => {
                B.box('wood', 0, Y2 + 0.15 + 1.3, 0.04, 0.18, 2.6, 0.1, { t: 0.75 });
                B.box('wood', 0, Y2 + 0.15 + 1.1, 0.04, 5.4, 0.14, 0.1, { t: 0.75 });
                for (const px of [-2.4, 2.4]) B.box('wood', px, Y2 + 0.15 + 0.6, 0.04, 0.16, 1.2, 0.1, { t: 0.75 });
                for (const sg of [-1, 1]) B.box('wood', sg * 1.3, Y2 + 0.15 + 0.55, 0.04, 0.13, 1.4, 0.08, { rz: sg * 0.78, t: 0.75 });
            });
        }
        // дымоход у задней стены над камином (убираем при meshTex)
        if (!MT) {
            const cx = 4.0, top = yR + 1.1;
            B.box(ST, cx, (yb + top) / 2, ZB - 0.45, 2.0, top - yb, 0.9, { t: [0.82, 0.82, 0.85], uv: 1.0 });
            B.box(PL, cx, top + 0.1, ZB - 0.45, 2.3, 0.2, 1.2, { t: [0.7, 0.7, 0.72] });
            B.box('dark', cx - 0.45, top + 0.24, ZB - 0.45, 0.6, 0.08, 0.6, {});
            B.box('dark', cx + 0.45, top + 0.24, ZB - 0.45, 0.6, 0.08, 0.6, {});
            rect(cx - 1.1, cx + 1.1, ZB - 0.95, ZB);
        }
        // слуховые окна: 2 спереди, 2 сзади
        const dormer = (dx, zw, yaw) => B.frame({ x: dx, z: zw, yaw }, () => {
            const zf = -1.0, zr = -3.15, w = 1.7, yb2 = 7.9, yt = 9.15, a2 = 0.62, t2 = Math.tan(a2), hs = w / 2 + 0.22;
            B.box('plaster', 0, (yb2 + yt) / 2, (zf + zr) / 2, w, yt - yb2, zf - zr, { uv: 1.0 });
            B.box('glass', 0, 8.72, zf + 0.02, 0.62, 0.58, 0.04, {});
            for (const sx of [-1, 1]) B.box('wood', sx * 0.36, 8.72, zf + 0.04, 0.09, 0.72, 0.1, { t: 0.8 });
            for (const sy of [-1, 1]) B.box('wood', 0, 8.72 + sy * 0.33, zf + 0.04, 0.8, 0.09, 0.1, { t: 0.8 });
            B.box('wood', 0, 8.72, zf + 0.06, 0.05, 0.6, 0.06, { t: 0.7 });
            B.prism('plaster', 'z', zf - 0.02, yt, w / 2, (w / 2) * t2 + 0.02, 0.14, { uv: 1.0 });
            gableZ('slate', 0, yt + (w / 2) * t2, hs, a2, zf + 0.3, zr);
            B.box('wood', 0, yt + (w / 2) * t2 + 0.15, (zf + 0.3 + zr) / 2, 0.16, 0.12, zf + 0.3 - zr, { t: 0.7 });
        });
        dormer(-5.5, 0, 0); dormer(5.5, 0, 0); dormer(-5.5, ZB, Math.PI); dormer(5.5, ZB, Math.PI);

        // ---------------------------------------------------------------- крыльцо над входом (убираем навес при meshTex)
        if (!MT) {
            const pa = 0.55, ptn = Math.tan(pa), hbP = 2.1, ovp = 0.45, yPl = 3.7;
            const yrP = yPl + hbP * ptn;
            for (const sx of [-1, 1]) {
                B.box(PL, XD + sx * 1.9, y0 + 0.18, 3.1, 0.55, 0.36, 0.55, { t: [0.8, 0.8, 0.84] });
                B.box('wood', XD + sx * 1.9, 2.13, 3.1, 0.3, 2.74, 0.3, { t: 0.8 });
                B.box('wood', XD + sx * 1.9, 3.45, 1.55, 0.22, 0.24, 3.2, { t: 0.75 });
                B.box('wood', XD + sx * 1.35, y0 + 2.6, 3.1, 0.08, 0.5, 0.08, { rz: sx * 0.9, t: 0.8 });
                rect(XD + sx * 1.9 - 0.25, XD + sx * 1.9 + 0.25, 2.85, 3.35);
            }
            B.box('wood', XD, 3.45, 3.1, 4.1, 0.26, 0.26, { t: 0.75 });
            gableZ('slate', XD, yrP + 0.05, hbP + ovp, pa, 0.05, 3.6);
            B.box('wood', XD, yrP + 0.2, 1.85, 0.2, 0.12, 3.6, { t: 0.7 });
            B.frame({ x: XD, z: 0, yaw: 0 }, () => B.prism('wood', 'z', 3.4, yPl - 0.1, hbP - 0.05, (hbP - 0.05) * ptn, 0.12, { t: 0.7 }));
            B.box('dark', XD, 3.1, 3.1, 0.1, 0.5, 0.1, {});      // подвес лампы
            B.box('dark', XD, 2.8, 3.1, 0.3, 0.05, 0.3, {});
            B.box('flame', XD, 2.65, 3.1, 0.2, 0.32, 0.2, {});
        }

        // ---------------------------------------------------------------- сцена (пустая, вплотную к стене; под танцовщиц)
        {
            const cxs = (SX0 + SX1) / 2, wS = SX1 - SX0, dS = SZ1 - SZ0, czs = (SZ0 + SZ1) / 2;
            B.box('wood', cxs, (0.3 + SY - 0.05) / 2, czs, wS, SY - 0.05 - 0.3, dS, { t: 0.62 });
            B.box('deck', cxs, SY - 0.025, czs, wS, 0.05, dS, { t: [1.12, 1.1, 1.05], uv: 1.0 });
            B.box('wood', cxs, 0.48, SZ1 + 0.225, wS, 0.36, 0.45, { t: 0.7 });          // ступени сцены (верх 0.66 и 0.52)
            B.box('wood', cxs, 0.41, SZ1 + 0.675, wS, 0.22, 0.45, { t: 0.78 });
            // навес и колонны
            const ya = 4.95, yf = 4.5, zA = 0.2, zFd = 4.65, sl = Math.atan2(ya - yf, zFd - zA);
            B.box('slate', cxs, (ya + yf) / 2 + 0.1, (zA + zFd) / 2, wS + 0.9, 0.14, Math.hypot(zFd - zA, ya - yf) + 0.1, { rx: sl, bottom: true });
            B.box('wood', cxs, yf - 0.03, zFd - 0.03, wS + 0.9, 0.26, 0.12, { t: 0.7 });
            for (const sx of [SX0 + 0.15, SX1 - 0.15]) {
                B.cyl('wood', sx, SY, 3.7, 0.22, 0.2, 3.45, 10, { rings: 1, t: 0.8 });
                B.box('wood', sx, SY + 0.1, 3.7, 0.5, 0.2, 0.5, { t: 0.7 });
                B.box('wood', sx, 4.3, 3.7, 0.5, 0.18, 0.5, { t: 0.7 });
                rect(sx - 0.28, sx + 0.28, 3.42, 3.98);
            }
            B.box('wood', cxs, 4.35, 3.7, wS + 0.1, 0.3, 0.3, { t: 0.7 });
            for (const sx of [-1, 1]) B.box('wood', cxs + sx * (wS / 2 - 0.9), 4.0, 3.7, 0.12, 0.8, 0.12, { rz: sx * 0.75, t: 0.7 });   // подкосы
        }

        // ---------------------------------------------------------------- танцпол и рунический круг
        {
            const w = DF.x1 - DF.x0, d = DF.z1 - DF.z0, cx = (DF.x0 + DF.x1) / 2, cz = (DF.z0 + DF.z1) / 2;
            B.box('marble', cx, y0 + 0.006, cz, w, 0.012, d, { t: 0.92 });
            const nx = 10, nz = 4, tw = w / nx, td = d / nz;
            for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) if ((i + j) % 2 === 0)
                B.box('dark', DF.x0 + (i + 0.5) * tw, y0 + 0.011, DF.z0 + (j + 0.5) * td, tw - 0.03, 0.022, td - 0.03, { t: 0.55 });
            const rc = [cx, cz];
            disc('rune', rc[0], y0 + 0.03, rc[1], 1.6, 40);
            disc('dark', rc[0], y0 + 0.034, rc[1], 1.5, 40, { t: 0.4 });
            disc('rune', rc[0], y0 + 0.038, rc[1], 1.1, 40);
            disc('dark', rc[0], y0 + 0.042, rc[1], 1.0, 40, { t: 0.4 });
            disc('rune', rc[0], y0 + 0.046, rc[1], 0.28, 20);
            for (let k = 0; k < 8; k++) {      // руны между кольцами: ромбики
                const a = k / 8 * TAU, px = rc[0] + Math.cos(a) * 1.3, pz = rc[1] + Math.sin(a) * 1.3, c = Math.cos(a), s = Math.sin(a);
                B.poly('rune', [[px + c * 0.14, y0 + 0.05, pz + s * 0.14], [px - s * 0.06, y0 + 0.05, pz + c * 0.06], [px - c * 0.14, y0 + 0.05, pz - s * 0.14], [px + s * 0.06, y0 + 0.05, pz - c * 0.06]], [0, 1, 0], {});
            }
        }

        // ---------------------------------------------------------------- перила, фонарные столбы, гирлянды
        const bm = (cx, cy, cz, sx, sy, sz, t) => B.box('mbeam', cx, cy, cz, sx, sy, sz, { uv: 1.36, t, vert: sy > sx && sy > sz });   // тот же брус, что у домов и часовни (mbeam, Meshy-коттедж)
        const rail = (x0, z0, x1, z1) => {
            const alongX = Math.abs(z1 - z0) < 1e-6, len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0), n = Math.max(1, Math.round(len / 3));
            const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
            bm(cx, y0 + 1.0, cz, alongX ? len : 0.16, 0.1, alongX ? 0.16 : len, 1.0);
            bm(cx, y0 + 0.42, cz, alongX ? len : 0.08, 0.07, alongX ? 0.08 : len, 0.95);
            const nb = Math.max(2, Math.round(len / 0.55));
            for (let i = 1; i < nb; i++) { const t = i / nb; bm(x0 + (x1 - x0) * t, y0 + 0.48, z0 + (z1 - z0) * t, 0.06, 0.95, 0.06, 0.95); }
            for (let i = 0; i <= n; i++) {
                const t = i / n, px = x0 + (x1 - x0) * t, pz = z0 + (z1 - z0) * t;
                bm(px, y0 + 0.57, pz, 0.18, 1.14, 0.18, 1.0);
                bm(px, y0 + 1.17, pz, 0.26, 0.06, 0.26, 1.0);
            }
        };
        const RX = DX - 0.2, RF = ZF - 0.2, RB = ZB + 0.2;
        rail(RX, RB, RX, RF); rail(-RX, RB, -RX, RF);
        rail(-RX, RF, XD - 1.6, RF); rail(XD + 1.6, RF, RX, RF);
        rail(HW + 0.3, RB, RX, RB); rail(-RX, RB, -HW - 0.3, RB);
        rect(DX - 0.45, DX, ZB, ZF); rect(-DX, -DX + 0.45, ZB, ZF);
        rect(-DX, XD - 1.6, ZF - 0.45, ZF); rect(XD + 1.6, DX, ZF - 0.45, ZF);
        rect(HW, DX, ZB, ZB + 0.45); rect(-DX, -HW, ZB, ZB + 0.45);

        const lamp = (x, z) => {
            bm(x, y0 + 1.7, z, 0.2, 3.4, 0.2, 0.95);
            bm(x, y0 + 3.45, z, 0.32, 0.1, 0.32, 0.95);
            B.box('dark', x, y0 + 3.22, z + 0.0, 0.34, 0.05, 0.34, {});
            B.box('flame', x, y0 + 3.0, z, 0.22, 0.34, 0.22, {});
            rect(x - 0.25, x + 0.25, z - 0.25, z + 0.25);
        };
        const lampPts = [[-RX, RF], [RX, RF], [-RX, 1.8], [RX, 1.8], [-RX, 5.0], [RX, 5.0]];
        for (const [x, z] of lampPts) lamp(x, z);
        const yLine = y0 + 3.15;
        bulbs(-RX, RF, RX, RF, yLine, 0.55);
        bulbs(-RX, RF, -RX, 1.8, yLine, 0.4);
        bulbs(RX, RF, RX, 1.8, yLine, 0.4);
        bulbs(-RX, 1.8, -HW + 0.3, 0.5, yLine, 0.2);
        // гирлянда через танцпол — между столбами по краям
        bulbs(-RX, 5.0, RX, 5.0, y0 + 3.25, 0.65);

        // ---------------------------------------------------------------- мебель террасы
        const table = (x, z, r, n, a0) => {
            B.cyl('wood_p', x, y0 + 0.72, z, r, r, 0.08, 16, { t: 1.0 });
            disc('wood_p', x, y0 + 0.8, z, r, 16, { t: 1.05 });
            B.cyl('wood_p', x, y0, z, 0.14, 0.1, 0.72, 8, { t: 0.8 });
            B.box('wood_p', x, y0 + 0.04, z, 0.7, 0.08, 0.7, { t: 0.8 });
            for (let i = 0; i < n; i++) {
                const a = a0 + i / n * TAU, sx = x + Math.cos(a) * (r + 0.4), sz = z + Math.sin(a) * (r + 0.4);
                B.cyl('wood_p', sx, y0, sz, 0.25, 0.22, 0.5, 8, { t: 0.85 });
                disc('wood_p', sx, y0 + 0.5, sz, 0.22, 8, { t: 0.9 });
            }
            rect(x - 1.25, x + 1.25, z - 1.25, z + 1.25);
        };
        const parasol = (x, z, col) => {
            B.cyl('wood_p', x, y0, z, 0.05, 0.05, 2.75, 6, { t: 0.9 });
            B.cyl('cloth', x, y0 + 2.3, z, 2.0, 0.05, 0.7, 12, { t: col });
            B.cyl('cloth', x, y0 + 2.18, z, 2.06, 2.0, 0.12, 12, { t: [col[0] * 0.78, col[1] * 0.78, col[2] * 0.78] });
            B.box('gold', x, y0 + 3.04, z, 0.08, 0.14, 0.08, {});
        };
        const TT = [[-7.9, 2.4, [0.82, 0.2, 0.17]], [-7.9, 6.0, [0.9, 0.78, 0.5]], [-5.35, 4.2, [0.15, 0.3, 0.62]], [-5.35, 7.6, [0.82, 0.2, 0.17]]];
        for (const [x, z] of TT) table(x, z, 0.8, 4, (x + z) * 0.3);   // зонтики убраны
        const barrel = (x, z, h, r) => {
            B.cyl('wood_p', x, y0, z, r, r, h, 12, { rings: 4, ent: 0.12, t: 0.9 });
            disc('wood_p', x, y0 + h, z, r, 12, { t: 0.8 });
            for (const t of [0.18, 0.5, 0.82]) { const rr = r * (1 + 0.12 * Math.sin(Math.PI * t)) + 0.015; B.cyl('dark', x, y0 + t * h - 0.03, z, rr, rr, 0.06, 12, { t: 0.7 }); }
        };
        const crate = (x, z, s, ry) => B.box('wood_p', x, y0 + s / 2, z, s, s, s, { ry, t: 0.95 });
        barrel(-8.7, 0.8, 0.95, 0.42); barrel(-8.7, 1.7, 0.95, 0.42);
        // цветочные ящики под передними окнами (при meshTex они уже есть на текстуре mwin)
        if (!MT) for (const x of WIN1.front) {
            B.box('wood_p', x, y0 + 0.7, 0.28, 1.5, 0.28, 0.32, { t: 0.9 });
            B.box('cloth_p', x, y0 + 0.91, 0.28, 1.4, 0.18, 0.28, { t: [0.18, 0.4, 0.14] });
            for (let i = 0; i < 7; i++) B.box('cloth_p', x - 0.6 + i * 0.2, y0 + 1.05 + (i % 2) * 0.05, 0.28 + ((i * 7) % 3 - 1) * 0.05, 0.11, 0.1, 0.11, { t: pick([[0.95, 0.35, 0.55], [0.98, 0.85, 0.3], [0.7, 0.45, 0.95], [0.95, 0.95, 0.95]]) });
        }

        // ---------------------------------------------------------------- интерьер зала
        {
            // стойка и полки
            B.box('wood_p', -5.2, y0 + 0.55, -4.3, 4.4, 1.1, 0.9, { t: 0.85 });
            B.box('wood_p', -5.2, y0 + 1.13, -4.3, 4.7, 0.1, 1.2, { t: 0.6 });
            for (const x of [-6.7, -5.4, -4.1]) { B.cyl('wood_p', x, y0, -3.35, 0.24, 0.21, 0.72, 8, { t: 0.8 }); disc('wood_p', x, y0 + 0.72, -3.35, 0.24, 8, { t: 0.8 }); }
            const cols = [[0.75, 0.2, 0.15], [0.2, 0.55, 0.25], [0.2, 0.35, 0.7], [0.85, 0.7, 0.25], [0.5, 0.2, 0.55]];
            for (let k = 0; k < 3; k++) {
                const y = y0 + 1.15 + k * 0.78;
                B.box('wood_p', -5.4, y, -7.28, 4.3, 0.07, 0.38, { t: 0.8 });
                for (let i = 0; i < 10; i++) B.box('cloth_p', -7.1 + i * 0.42 + (k % 2) * 0.1, y + 0.18, -7.28, 0.12, 0.3, 0.12, { t: pick(cols) });
            }
            for (const x of [-7.55 + 0.25, -3.25]) B.box('wood_p', x, y0 + 1.7, -7.28, 0.1, 2.3, 0.4, { t: 0.7 });
            barrel(-7.1, -5.6, 1.0, 0.45); barrel(-7.1, -6.5, 1.0, 0.45);
            rect(-7.5, -3.0, -7.5, -6.8); rect(-7.5, -2.95, -4.95, -3.1);
            // камин
            B.box(ST, 4.0, (y0 + Y1) / 2, -7.2, 3.0, Y1 - y0, 0.6, MT ? { uv: 0.851 } : { t: [0.78, 0.78, 0.82], uv: 1.0 });
            B.box('dark', 4.0, y0 + 0.62, -6.88, 1.5, 1.05, 0.06, { t: 0.35 });
            B.box('flame', 4.0, y0 + 0.36, -6.84, 0.9, 0.4, 0.05, {});
            B.box('flame', 3.75, y0 + 0.72, -6.84, 0.4, 0.5, 0.05, {});
            B.box('wood', 4.0, y0 + 1.5, -6.78, 3.3, 0.14, 0.34, { t: 0.7 });
            B.box('cloth_p', 4.0, y0 + 0.016, -5.9, 2.4, 0.032, 1.4, { t: [0.5, 0.13, 0.1] });
            rect(2.4, 5.6, -7.5, -6.45);
            // столы в зале
            table(1.2, -3.3, 0.8, 4, 0.2); table(5.2, -3.7, 0.8, 4, 0.9); table(0.9, -6.2, 0.8, 3, 1.5);
            // колёса-люстры
            for (const [x, z] of [[-0.2, -3.4], [5.0, -5.2], [-4.6, -2.2]]) {
                const yw = Y1 - 1.35;
                B.box('dark', x, (Y1 + yw) / 2 - 0.1, z, 0.04, Y1 - yw - 0.1, 0.04, { t: 0.6 });
                for (let k = 0; k < 4; k++) B.box('wood_p', x, yw, z, 1.9, 0.08, 0.1, { ry: k * Math.PI / 4, t: 0.7 });
                for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; B.box('flame', x + Math.cos(a) * 0.93, yw + 0.14, z - Math.sin(a) * 0.93, 0.07, 0.17, 0.07, {}); }
            }
            // знамёна и бочки у входа
            B.box('cloth_p', HW - 0.28, y0 + 2.1, -3.5, 0.06, 1.9, 1.0, { t: [0.12, 0.25, 0.6] });
            B.box('gold', HW - 0.31, y0 + 2.1, -3.5, 0.03, 0.4, 0.4, { ry: 0, rx: 0.78 });
            B.box('cloth_p', -HW + 0.28, y0 + 2.1, -3.5, 0.06, 1.9, 1.0, { t: [0.12, 0.25, 0.6] });
            barrel(7.0, -1.0, 0.95, 0.42); barrel(7.0, -1.9, 0.95, 0.42); rect(6.4, 7.6, -2.4, -0.5);
        }

        // ---------------------------------------------------------------- стены в коллизии
        rect(-HW - 0.1, HW + 0.1, ZB, ZB + WT + 0.05);
        rect(-HW - 0.1, -HW + WT + 0.05, ZB, 0.1); rect(HW - WT - 0.05, HW + 0.1, ZB, 0.1);
        rect(-HW - 0.1, XD - DG, -WT - 0.05, 0.1); rect(XD + DG, HW + 0.1, -WT - 0.05, 0.1);

        const platforms = [
            { cx: 0, cz: (ZF + ZB) / 2, hx: DX, hz: (ZF - ZB) / 2, y: y0, rampLen: 0.02, rampHx: 0, endY: 0 },                       // настил
            { cx: XD, cz: ZF - 0.25, hx: 1.6, hz: 0.25, y: y0, rampLen: 0.9, rampHx: 1.6, endY: 0 },                                 // ступени у входа
            { cx: (SX0 + SX1) / 2, cz: (SZ0 + SZ1) / 2, hx: (SX1 - SX0) / 2, hz: (SZ1 - SZ0) / 2, y: SY, rampLen: 0.9, rampHx: (SX1 - SX0) / 2, endY: y0 }   // сцена
        ];
        return { rects, platforms, platform: null, w: 2 * DX + 0.8, d: ZF - ZB + 0.8, h: yR + 1.5 };
    }

    // ------------------------------------------------------------------ «Рунные врата»: тёмная часовня-привратница над входом в подвал
    // Нава (дом над траншеей) с готической аркой на фасаде, контрфорсами, светящимися рунными окнами и колокольной башней сзади.
    // Начало координат — центр нефа: фасад (+Z) смотрит на дорогу, спуск подвала идёт от z=+4 (верх лестницы) к -z, туннель — под башней.
    function buildRuneGate(B, cfg) {
        const HO = 3.8, HI = 3.0, ZF = 7.0, YB = -0.4, YE = 5.0, TZ = -9.7;
        const rect = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        const DK = [0.56, 0.58, 0.67], ST = [0.66, 0.68, 0.77], LT = [0.82, 0.84, 0.93];
        const rn = (k) => ({ t: [0.42 * k, 0.9 * k, 0.78 * k] });
        const rects = [rect(HI, HO + 0.75, -ZF - 0.15, ZF + 0.15), rect(-HO - 0.75, -HI, -ZF - 0.15, ZF + 0.15),
                       rect(2.75, HI, 6.2, 7.1), rect(-HI, -2.75, 6.2, 7.1), rect(-HI, HI, -7.1, -6.2), rect(-3.2, 3.2, -12.9, -6.5)];
        const pyr = (mat, cx, y, cz, s, h, o) => {
            const L = Math.hypot(s, h), a = s / L, b = h / L;
            B.poly(mat, [[cx - s, y, cz + s], [cx + s, y, cz + s], [cx, y + h, cz]], [0, a, b], o);
            B.poly(mat, [[cx - s, y, cz - s], [cx + s, y, cz - s], [cx, y + h, cz]], [0, a, -b], o);
            B.poly(mat, [[cx + s, y, cz - s], [cx + s, y, cz + s], [cx, y + h, cz]], [b, a, 0], o);
            B.poly(mat, [[cx - s, y, cz - s], [cx - s, y, cz + s], [cx, y + h, cz]], [-b, a, 0], o);
        };

        // боковые стены с цоколем и карнизом (между ними — траншея подвала, её парапет упирается в стены изнутри)
        for (const s of [-1, 1]) {
            B.box('stone', s * 3.4, (YB + YE) / 2, 0, 0.8, YE - YB, 2 * ZF, { t: DK });
            B.box('stone', s * 3.95, 0.05, 0, 0.5, 1.0, 2 * ZF + 0.3, { t: ST });
            B.box('stone', s * 3.575, YE + 0.12, 0, 1.15, 0.26, 2 * ZF + 0.5, { t: LT });
        }
        // фасадная и задняя стены (чуть утоплены относительно торцов боковых — без совпадающих плоскостей)
        const fz = ZF - 0.35;                       // центр толщины 0.7
        const wallTop = YE + 0.3;
        for (const s of [-1, 1]) B.box('stone', s * 3.0, (YB + wallTop) / 2, fz - 0.02, 0.4, wallTop - YB, 0.7, { t: DK });   // пилястры проёма (x 2.8…3.2)
        B.box('stone', 0, (4.3 + wallTop) / 2, fz - 0.02, 6.4, wallTop - 4.3, 0.7, { t: DK });                             // над проёмом
        B.box('stone', 0, (YB + wallTop) / 2, -fz + 0.02, 6.4, wallTop - YB, 0.7, { t: DK });                              // задняя стена
        // двускатная крыша с коньком вдоль Z, зелёно-синий сланец
        const a = 0.72, tan = Math.tan(a), ovh = 0.6, yW = YE + 0.25, run = HO + ovh;
        const yE = yW + 0.05 - ovh * tan, yR = yW + 0.05 + HO * tan, len = run / Math.cos(a) + 0.12, wr = 2 * ZF + 1.1;
        const xc = run / 2, yc = (yE + yR) / 2 + 0.11, sl = { rz: 0, bottom: true, uv: 1.0, t: [0.72, 0.95, 0.92] };
        B.box('slate', xc, yc, 0, len, 0.2, wr, Object.assign({}, sl, { rz: -a }));
        B.box('slate', -xc, yc, 0, len, 0.2, wr, Object.assign({}, sl, { rz: a }));
        B.box('wood', 0, yR + 0.17, 0, 0.42, 0.16, wr + 0.08, { t: 0.7 });
        for (const z of [fz - 0.02, -fz + 0.02]) B.prism('stone', 'z', z, yW - 0.02, HO, HO * tan + 0.02, 0.7, { t: DK });
        // стропильные балки и подвесные рунные лампы под крышей
        for (const z of [5.3, 1.9, -1.5, -4.9]) {
            B.box('wood', 0, YE - 0.15, z, 2 * HI + 0.4, 0.3, 0.34, { t: 0.75 });
            B.box('dark', 0, YE - 0.75, z, 0.04, 0.9, 0.04, {});
            B.box('rune', 0, YE - 1.35, z, 0.3, 0.3, 0.3, Object.assign({ rx: 0.785, rz: 0.785 }, rn(1)));
        }

        // готическая арка на фасаде: ряд клиньев + пилястры, руны в замках, сигил в тимпане
        const AR = 3.075, N = 13, zf = ZF + 0.08;
        for (let i = 0; i < N; i++) {
            const th = Math.PI * (i + 0.5) / N, cx = AR * Math.cos(th), cy = 4.3 + AR * Math.sin(th);
            B.box('stone', cx, cy, zf, 0.58, 0.8, 0.28, { rz: th - Math.PI / 2, t: i % 2 ? LT : ST });
            if (i % 2) B.box('rune', cx * 0.93, 4.3 + (AR - 0.08) * Math.sin(th), zf + 0.15, 0.1, 0.34, 0.03, Object.assign({ rz: th - Math.PI / 2 }, rn(1)));
        }
        B.box('gold', 0, 4.3 + AR + 0.55, zf + 0.04, 0.34, 0.34, 0.12, { rz: Math.PI / 4 });
        for (const s of [-1, 1]) {
            B.box('stone', s * AR, 1.95, zf, 0.58, 4.7, 0.28, { t: ST });
            B.box('stone', s * AR, -0.1, zf + 0.05, 0.78, 0.4, 0.4, { t: DK });
            B.box('stone', s * AR, 4.3, zf + 0.05, 0.74, 0.16, 0.36, { t: LT });
        }
        for (let i = 0; i < 8; i++) {       // рунное кольцо в тимпане
            const th = Math.PI * 2 * i / 8;
            B.box('rune', Math.cos(th) * 1.0, 6.0 + Math.sin(th) * 1.0, ZF - 0.03, 0.1, 0.46, 0.05, Object.assign({ rz: th - Math.PI / 2 }, rn(1)));
        }
        B.box('gold', 0, 6.0, ZF - 0.02, 0.5, 0.5, 0.07, { rz: Math.PI / 4 });
        B.box('rune', 0, 6.0, ZF - 0.03, 0.08, 1.7, 0.05, rn(0.8)); B.box('rune', 0, 6.0, ZF - 0.03, 1.7, 0.08, 0.05, rn(0.8));
        for (const s of [-1, 1]) {          // фонари в проёме
            B.box('dark', s * 2.35, 4.1, ZF + 0.05, 0.04, 0.4, 0.04, {});
            B.box('dark', s * 2.35, 3.52, ZF + 0.05, 0.3, 0.06, 0.3, {});
            B.box('flame', s * 2.35, 3.72, ZF + 0.05, 0.17, 0.3, 0.17, {});
            B.box('dark', s * 2.35, 3.92, ZF + 0.05, 0.32, 0.06, 0.32, {});
        }
        // бра с огнём на внутренних стенах (над парапетом траншеи)
        for (const z of [5.4, 2.2, -1.0, -4.2]) for (const s of [-1, 1]) {
            B.box('dark', s * 2.88, 2.35, z, 0.24, 0.1, 0.24, {});
            B.box('flame', s * 2.88, 2.55, z, 0.15, 0.28, 0.15, {});
        }

        // высокие рунные окна между контрфорсами
        const win = (fr) => B.frame(fr, () => {
            B.box('stone', 0, 1.2, 0.2, 1.3, 0.16, 0.4, { t: LT });
            B.box('stone', 0, 4.62, 0.14, 1.45, 0.24, 0.3, { t: LT });
            for (const sx of [-1, 1]) B.box('stone', sx * 0.58, 2.9, 0.13, 0.2, 3.3, 0.28, { t: LT });
            B.box('rune', 0, 2.9, 0.06, 0.8, 3.1, 0.08, rn(0.78));
            B.box('dark', 0, 2.9, 0.12, 0.07, 3.1, 0.05, {}); B.box('dark', 0, 2.0, 0.12, 0.8, 0.06, 0.05, {}); B.box('dark', 0, 3.8, 0.12, 0.8, 0.06, 0.05, {});
        });
        for (const z of [4.4, 0.4, -3.6]) { win({ x: HO, z, yaw: Math.PI / 2 }); win({ x: -HO, z, yaw: -Math.PI / 2 }); }
        // контрфорсы
        for (const z of [6.45, 2.4, -1.6, -5.6]) for (const s of [-1, 1]) {
            B.box('stone', s * 4.15, 1.85, z, 0.7, 4.5, 0.8, { t: ST });
            B.box('stone', s * 4.1, 4.3, z, 0.55, 0.5, 0.66, { t: LT });
            B.box('stone', s * 3.98, 4.7, z, 0.34, 0.3, 0.5, { t: LT });
        }

        // колокольня: основание, рунный пояс, бойницы, звонница с колоколом, шпиль
        B.box('stone', 0, 0.05, TZ - 0.05, 6.3, 1.0, 6.3, { t: ST });
        B.box('stone', 0, (YB + 9.4) / 2, TZ, 5.8, 9.8, 5.8, { t: DK });
        B.box('stone', 0, 6.6, TZ, 6.2, 0.3, 6.2, { t: LT });
        B.box('stone', 0, 9.55, TZ, 6.3, 0.3, 6.3, { t: LT });
        for (const s of [-1, 1]) {
            B.box('rune', s * 2.9, 8.1, TZ, 0.1, 0.2, 5.0, rn(1));
            for (const y of [3.4, 5.3]) {
                B.box('stone', s * 2.93, y, TZ, 0.12, 1.8, 0.62, { t: LT });
                B.box('rune', s * 3.0, y, TZ, 0.1, 1.45, 0.34, rn(0.8));
            }
        }
        B.box('rune', 0, 8.1, TZ - 2.9, 5.0, 0.2, 0.1, rn(1));
        for (const x of [-1.2, 1.2]) { B.box('stone', x, 4.4, TZ - 2.93, 0.62, 1.8, 0.12, { t: LT }); B.box('rune', x, 4.4, TZ - 3.0, 0.34, 1.45, 0.1, rn(0.8)); }
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.box('stone', sx * 2.5, 11.2, TZ + sz * 2.5, 0.7, 3.0, 0.7, { t: ST });
        for (const s of [-1, 1]) {
            B.box('stone', s * 2.5, 10.15, TZ, 0.5, 0.9, 4.3, { t: DK });
            B.box('stone', 0, 10.15, TZ + s * 2.5, 4.3, 0.9, 0.5, { t: DK });
        }
        B.box('stone', 0, 12.9, TZ, 6.3, 0.4, 6.3, { t: LT });
        B.box('wood', 0, 12.45, TZ, 0.3, 0.3, 5.0, { t: 0.7 });
        B.cyl('gold', 0, 11.2, TZ, 0.72, 0.3, 1.2, 12, {});
        B.box('dark', 0, 11.1, TZ, 0.1, 0.5, 0.1, {});
        pyr('slate', 0, 13.1, TZ, 3.15, 4.8, { t: [0.72, 0.95, 0.92], uv: 1.0 });
        B.poly('wood', [[-3.1, 13.09, TZ - 3.1], [3.1, 13.09, TZ - 3.1], [3.1, 13.09, TZ + 3.1], [-3.1, 13.09, TZ + 3.1]], [0, -1, 0], { t: 0.7 });
        B.box('gold', 0, 18.3, TZ, 0.18, 0.9, 0.18, {});
        B.box('rune', 0, 19.0, TZ, 0.3, 0.3, 0.3, Object.assign({ rx: 0.785, rz: 0.785 }, rn(1)));

        // рунные обелиски по сторонам подъезда
        for (const s of [-1, 1]) {
            const ox = s * 4.9, oz = 8.3;
            B.box('stone', ox, 0.35, oz, 1.1, 1.1, 1.1, { t: DK });
            B.box('stone', ox, 2.5, oz, 0.7, 3.3, 0.7, { t: ST });
            pyr('stone', ox, 4.15, oz, 0.35, 0.7, { t: LT });
            B.box('rune', ox, 2.5, oz + 0.37, 0.14, 2.2, 0.04, rn(1));
            B.box('rune', ox - s * 0.37, 2.5, oz, 0.04, 2.2, 0.14, rn(1));
            B.box('gold', ox, 5.1, oz, 0.16, 0.16, 0.16, { rx: 0.785, rz: 0.785 });
            rects.push(rect(ox - 0.8, ox + 0.8, oz - 0.8, oz + 0.8));
        }
        return { rects, platform: null, w: 2 * HO + 2, d: 2 * ZF + 6, h: 19.5 };
    }

    // ------------------------------------------------------------------ процедурная крепостная стена
    /**
     * buildCastleWall — ровная тонкая стена из модулей по 5 м (sections = число модулей).
     * Без зубцов, контрфорсов и боевого хода: плоская плита, внизу цоколь — всё в текстуре (камень снят с низа башен ворот).
     * Локальная ось z: 0..5*sections. UV считаются от начала стены и кратны периоду текстуры (1.667 м), поэтому
     * модули стыкуются без швов, а несколько записей подряд (x/z кратно 5 м) тоже.
     * Концы заходят внутрь башен (cfg.capS / capE, по умолчанию 0.7 м), низ заглублён в землю на 0.5 м.
     */
    function buildCastleWall(B, cfg) {
        cfg = cfg || {};
        const MOD = 5.0, N = Math.max(1, cfg.sections || 1), L = N * MOD;
        const H = cfg.H || 3.4, T = cfg.T || 0.9, BURY = 0.5;
        const capS = cfg.capS !== undefined ? cfg.capS : 0.7, capE = cfg.capE !== undefined ? cfg.capE : 0.7;
        const z0 = -capS, z1 = L + capE;
        // uv:1.2 -> период текстуры по длине 2/1.2 = 1.667 м (3 тайла на модуль)
        B.box('wallstone', 0, (H - BURY) / 2, (z0 + z1) / 2, T, H + BURY, z1 - z0, { uv: 1.2 });
        B.box('wallcap', 0, H + 0.01, (z0 + z1) / 2, T, 0.02, z1 - z0, { uv: 1.2 });   // плоский верх
        const th = T / 2 + 0.3;      // барьер чуть шире стены
        return { rects: [{ x0: -th, x1: th, z0: z0, z1: z1 }], platform: null, w: T, d: z1 - z0, h: H, length: L, sections: N };
    }

    // ------------------------------------------------------------------ крепость: процедурные ворота, дозорная башня и казарма (2026-12-23)
    // Замена Meshy-моделей starlit_castle_gate / azure_starwatch_tower / barracks: те же габариты и проходы, форма — код.
    // Камень ворот и башен — fstone (кладка городской стены: тот же масштаб, ряды совпадают по высоте), мелкие блоки — fblock, дерево mbeam, кровля slate (как у всех процедурных домов), знамёна fbanner.
    function fortTex(c) { return chapelTex(c); }
    function makeFortBannerTex() {   // знамя 256×640: синее поле, кремовая кайма, восьмилучевая звезда, резной острый низ
        const W = 256, H = 640, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
        const CR = '#e2d6b2', shape = (i) => {
            g.beginPath(); g.moveTo(6 + i, 6 + i); g.lineTo(W - 6 - i, 6 + i); g.lineTo(W - 6 - i, 500 - i * 0.2); g.lineTo(W - 34 - i, 482 - i * 0.2);
            g.lineTo(W - 44 - i, 540 - i * 0.6); g.lineTo(W / 2, H - 4 - i * 1.5); g.lineTo(44 + i, 540 - i * 0.6); g.lineTo(34 + i, 482 - i * 0.2); g.lineTo(6 + i, 500 - i * 0.2); g.closePath();
        };
        shape(0); g.fillStyle = CR; g.fill();
        shape(13); g.save(); g.clip();
        const gr = g.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, '#083a72'); gr.addColorStop(0.3, '#0e5298'); gr.addColorStop(0.55, '#0a4582'); gr.addColorStop(0.8, '#10569e'); gr.addColorStop(1, '#07366c');
        g.fillStyle = gr; g.fillRect(0, 0, W, H);
        const rnd = mulberry32(9); for (let y = 0; y < H; y += 3) { g.fillStyle = `rgba(0,0,30,${(rnd() * 0.07).toFixed(3)})`; g.fillRect(0, y, W, 1); }
        g.restore();
        const cy = 292;
        g.save(); g.translate(W / 2, cy); g.rotate(Math.PI / 4); chapelStar(g, 0, 0, 62, 20, 4, '#cdbd90'); g.restore();
        chapelStar(g, W / 2, cy, 96, 22, 4, CR);
        g.fillStyle = '#fff4d2'; g.beginPath(); g.arc(W / 2, cy, 13, 0, Math.PI * 2); g.fill();
        const lily = (y, s) => {   // лилия над и под звездой
            g.save(); g.translate(W / 2, y); g.scale(1, s); g.fillStyle = CR;
            g.beginPath(); g.moveTo(0, -46); g.quadraticCurveTo(15, -16, 0, 12); g.quadraticCurveTo(-15, -16, 0, -46); g.fill();
            for (const k of [-1, 1]) { g.beginPath(); g.moveTo(k * 3, 8); g.quadraticCurveTo(k * 20, -24, k * 46, -14); g.quadraticCurveTo(k * 32, 2, k * 22, 14); g.quadraticCurveTo(k * 14, 4, k * 3, 8); g.fill(); }
            g.fillRect(-20, 15, 40, 7); g.restore();
        };
        lily(140, 1); lily(446, -1);
        for (const k of [-1, 1]) { g.fillStyle = CR; g.beginPath(); g.moveTo(W / 2 + k * 104, 26); g.lineTo(W / 2 + k * 66, 26); g.quadraticCurveTo(W / 2 + k * 96, 36, W / 2 + k * 104, 74); g.fill(); }
        return fortTex(c);
    }
    function makeFortLatticeTex(warm) {   // окно 128: ромбы в свинцовом переплёте; warm — тёплый свет изнутри
        const S = 128, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), rnd = mulberry32(warm ? 3 : 4);
        const gr = g.createRadialGradient(S / 2, S * 0.55, 6, S / 2, S / 2, S * 0.75);
        if (warm) { gr.addColorStop(0, '#ffe9a0'); gr.addColorStop(0.55, '#e8b24c'); gr.addColorStop(1, '#8a5a1c'); } else { gr.addColorStop(0, '#8d9ba4'); gr.addColorStop(1, '#4b5962'); }
        g.fillStyle = gr; g.fillRect(0, 0, S, S);
        for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(255,255,255,${(rnd() * 0.1).toFixed(3)})`; g.beginPath(); const x = (rnd() * 5 | 0) * 32, y = (rnd() * 5 | 0) * 32; g.moveTo(x, y - 16); g.lineTo(x + 16, y); g.lineTo(x, y + 16); g.lineTo(x - 16, y); g.fill(); }
        g.strokeStyle = warm ? '#4a3014' : '#2a3036'; g.lineWidth = 4;
        for (let k = -4; k <= 8; k++) { g.beginPath(); g.moveTo(k * 32 - 16, 0); g.lineTo(k * 32 - 16 + S, S); g.moveTo(k * 32 + 16, 0); g.lineTo(k * 32 + 16 - S, S); g.stroke(); }
        return fortTex(c);
    }

    /** Инструменты крепости: грань с UV по самой грани, сужающееся тело, брус с фаской, знамя со складками, окно. */
    function fortKit(B) {
        const V = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const D = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], U = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
        const IRON = [0.16, 0.17, 0.185];
        /** Плоский выпуклый многоугольник; out — точка внутри тела (нормаль смотрит от неё). u — горизонталь грани, v — вверх по грани. */
        const face = (mat, pts, inside, o) => {
            o = o || {};
            let n = U(X(V(pts[1], pts[0]), V(pts[2], pts[0])));
            let P = pts; if (D(n, V(pts[0], inside)) < 0) { n = [-n[0], -n[1], -n[2]]; P = pts.slice().reverse(); }
            const u = Math.abs(n[1]) > 0.999 ? [1, 0, 0] : U(X([0, 1, 0], n)), v = X(n, u), us = (o.uv || 1) / TEX_M, b = B.buf(mat), c = B.tint(o), N = B.N(n[0], n[1], n[2]);
            const idx = P.map(p => { const W = B.T(p[0], p[1], p[2]); return b.vert(W[0], W[1], W[2], N[0], N[1], N[2], D(p, u) * us + (o.ou || 0), D(p, v) * us + (o.ov || 0), c[0], c[1], c[2]); });
            for (let k = 1; k < idx.length - 1; k++) b.i.push(idx[0], idx[k], idx[k + 1]);
        };
        /** Усечённая пирамида: низ w0×d0 на y0, верх w1×d1 на y0+h; (dx, dz) — сдвиг верха относительно низа. */
        const frus = (mat, x, z, y0, h, w0, d0, w1, d1, o) => {
            o = o || {};
            const y1 = y0 + h, tx = x + (o.dx || 0), tz = z + (o.dz || 0), S = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
            const lo = S.map(s => [x + s[0] * w0 / 2, y0, z + s[1] * d0 / 2]), hi = S.map(s => [tx + s[0] * w1 / 2, y1, tz + s[1] * d1 / 2]), mid = [(x + tx) / 2, (y0 + y1) / 2, (z + tz) / 2];
            for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; face(mat, w0 > 0.001 ? [lo[i], lo[j], hi[j], hi[i]] : [lo[i], hi[j], hi[i]], mid, o); }
            if (o.top !== false && w1 > 0.02) face(mat, hi, mid, o);
            if (o.bottom) face(mat, lo, mid, o);
        };
        /** Брус с фаской от точки a до точки b. Сечение: w — по горизонтали поперёк (у стойки — вдоль x), t — второе. */
        const bar = (mat, a, b, w, t, o) => {
            o = o || {};
            const d = U(V(b, a)), vert = Math.abs(d[1]) > 0.98;
            const s = vert ? [1, 0, 0] : U(X([0, 1, 0], d)), q = vert ? [0, 0, 1] : X(d, s), hw = w / 2, ht = t / 2, c = o.ch !== undefined ? o.ch : Math.min(w, t) * 0.16;
            const ring = [[hw, -ht + c], [hw, ht - c], [hw - c, ht], [-hw + c, ht], [-hw, ht - c], [-hw, -ht + c], [-hw + c, -ht], [hw - c, -ht]];
            const at = (p, r) => [p[0] + s[0] * r[0] + q[0] * r[1], p[1] + s[1] * r[0] + q[1] * r[1], p[2] + s[2] * r[0] + q[2] * r[1]];
            const bf = B.buf(mat), us = (o.uv || 1.36) / TEX_M, L = Math.hypot(...V(b, a)), col = B.tint(o), off = B.rnd() * 3;
            let per = B.rnd();
            for (let i = 0; i < 8; i++) {
                const r0 = ring[i], r1 = ring[(i + 1) % 8], e = [r1[0] - r0[0], r1[1] - r0[1]], el = Math.hypot(e[0], e[1]), n2 = [e[1] / el, -e[0] / el];
                const n = [s[0] * n2[0] + q[0] * n2[1], s[1] * n2[0] + q[1] * n2[1], s[2] * n2[0] + q[2] * n2[1]], N = B.N(n[0], n[1], n[2]), k = (i % 2) ? 1.16 : 1;   // фаска светлее: стёртая кромка
                const Q = [at(a, r0), at(a, r1), at(b, r1), at(b, r0)], uv = [[off, per], [off, per + el * us], [off + L * us, per + el * us], [off + L * us, per]];
                const id = Q.map((p, m) => { const W = B.T(p[0], p[1], p[2]); return bf.vert(W[0], W[1], W[2], N[0], N[1], N[2], uv[m][0], uv[m][1], col[0] * k, col[1] * k, col[2] * k); });
                const gn = X(V(Q[1], Q[0]), V(Q[2], Q[0]));
                if (D(gn, n) >= 0) bf.i.push(id[0], id[1], id[2], id[0], id[2], id[3]); else bf.i.push(id[0], id[2], id[1], id[0], id[3], id[2]);
                per += el * us;
            }
            const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
            if (o.caps !== false) for (const p of [a, b]) face(mat, ring.map(r => at(p, r)), mid, { t: Array.isArray(o.t) ? o.t : (o.t || 1) * 0.92, uv: 1.36 });
        };
        const wood = (a, b, w, t, k, o) => bar('mbeam', a, b, w, t, Object.assign({ t: (k === undefined ? 1.12 : k) * 0.92, jit: 0.1 }, o || {}));
        /** Кованая накладка на грани +Z рамки (центр на плоскости z). */
        const plate = (x, y, z, w, h) => { bar('raw', [x, y, z - 0.04], [x, y, z + 0.045], w, h || w, { t: IRON, ch: 0.035 }); bar('raw', [x, y, z + 0.03], [x, y, z + 0.085], 0.09, 0.09, { t: [0.2, 0.21, 0.23], ch: 0.025 }); };
        /** Знамя на грани +Z рамки: ткань со складками, перекладина с золотыми шарами, петли. yT — перекладина. */
        const flag = (x, yT, z, w, h, o) => {
            o = o || {};
            const bf = B.buf('fbanner'), nx = 6, ny = 5, id = [], amp = o.amp === undefined ? 0.045 : o.amp;
            for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
                const u = i / nx, v = j / ny, k = (0.35 + 0.65 * v) * amp, ph = u * Math.PI * 3 + v * 1.4 + x, dz = Math.sin(ph) * k, dd = Math.cos(ph) * k * Math.PI * 3 / w, nl = Math.hypot(1, dd);
                const P = B.T(x + (u - 0.5) * w, yT - 0.1 - v * h, z + dz), N = B.N(-dd / nl, 0, 1 / nl);
                id.push(bf.vert(P[0], P[1], P[2], N[0], N[1], N[2], u, 1 - v, 1, 1, 1));
            }
            for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = id[j * (nx + 1) + i], b = a + 1, c = a + nx + 1, d = c + 1; bf.i.push(a, c, d, a, d, b); }
            if (o.pole !== false) {
                wood([x - w / 2 - 0.12, yT, z], [x + w / 2 + 0.12, yT, z], 0.09, 0.09, 1.0);
                for (const s of [-1, 1]) bar('gold', [x + s * (w / 2 + 0.1), yT, z], [x + s * (w / 2 + 0.26), yT, z], 0.14, 0.14, { ch: 0.05, t: 0.85 });
            }
            for (const s of [-0.34, 0, 0.34]) bar('raw', [x + s * w, yT - 0.13, z], [x + s * w, yT + 0.065, z], 0.12, 0.13, { t: [0.012, 0.07, 0.27], ch: 0.02 });   // петли
        };
        /** Окно на грани +Z рамки: стекло, рама из бруса. */
        const win = (mat, x, y, z, w, h, f) => {
            f = f || 0.13; B.sign(mat, x, y, z + 0.03, w, h);
            for (const s of [-1, 1]) { wood([x + s * (w / 2 + f / 2), y - h / 2 - f + 0.03, z + 0.05], [x + s * (w / 2 + f / 2), y + h / 2 + f - 0.03, z + 0.05], f, 0.14, 1.05); }
            wood([x - w / 2 - f - 0.05, y - h / 2 - f / 2, z + 0.07], [x + w / 2 + f + 0.05, y - h / 2 - f / 2, z + 0.07], 0.2, f, 1.1);
            wood([x - w / 2 - f - 0.05, y + h / 2 + f / 2, z + 0.06], [x + w / 2 + f + 0.05, y + h / 2 + f / 2, z + 0.06], 0.17, f, 1.1);
        };
        /** Шатёр: свес ex×ez (полуразмеры) на yE, вершина yA; коньковые брусья по рёбрам, обвязка свеса, подшивка. bend — вогнутость. */
        const hip = (x, z, ex, ez, yE, yA, bend) => {
            const C = (k, y) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(s => [x + s[0] * ex * k, y, z + s[1] * ez * k]), yM = yE + (yA - yE) * (0.42 - (bend || 0)), km = 0.58, lo = C(1, yE), mi = C(km, yM), hi = C(0.07, yA), ins = [x, yE - 0.5, z];
            for (let i = 0; i < 4; i++) {
                const j = (i + 1) % 4;
                face('slate', [lo[i], lo[j], mi[j], mi[i]], ins); face('slate', [mi[i], mi[j], hi[j], hi[i]], ins);
                wood(lo[i], mi[i], 0.24, 0.2, 0.98); wood(mi[i], hi[i], 0.24, 0.2, 0.98);
                const e = 0.02; wood([lo[i][0] * (1 + e) - x * e, yE - 0.03, lo[i][2] * (1 + e) - z * e], [lo[j][0] * (1 + e) - x * e, yE - 0.03, lo[j][2] * (1 + e) - z * e], 0.2, 0.2 + (i % 2) * 0.02, 1.08);
            }
            face('mbeam', C(0.97, yE - 0.06), [x, yE + 1, z], { t: 0.55, uv: 1.36 });
            frus('mbeam', x, z, yA - 0.14, 0.36, 0.44, 0.44, 0.08, 0.08, { t: 1.0, uv: 1.36 });
        };
        /** Контрфорс из двух ярусов с каменной подошвой и скошенным верхом. */
        const foot = (mat, x, z, h, w0, d0, w1, d1, o) => {
            o = Object.assign({ uv: 1.2 }, o || {});
            const hs = 0.42, t0 = o.t || 1; frus(mat, x, z, -0.4, hs + 0.4, w0 + 0.1, d0 + 0.1, w0 + 0.06, d0 + 0.06, Object.assign({}, o, { t: t0 * 1.08 }));
            frus(mat, x, z, hs - 0.02, h - hs - 0.16, w0, d0, w1 + 0.1, d1 + 0.1, o);
            frus(mat === 'fstone' ? 'fblock' : mat, x, z, h - 0.2, 0.2, w1 + 0.2, d1 + 0.2, w1 + 0.04, d1 + 0.04, Object.assign({}, o, { t: t0 * 1.28 }));
        };
        return { face, frus, bar, wood, plate, flag, win, hip, foot };
    }

    /** fortGate: городские ворота. Два фасада (±Z), проход вдоль Z шириной 4.7 м, башни x ±4.83. Габарит 13.3 × 3.9 × 10.9 м. */
    function buildFortGate(B, cfg) {
        const K = fortKit(B), { face, frus, bar, wood, plate, flag, win, hip, foot } = K;
        const ST = 'fstone', UV = 1.2, TX = 4.83, W = 2.84, D = 3.5, HZ = 1.1;   // W, D — деревянный ярус башни; HZ — полуглубина стены между башнями
        const Y1 = 5.7, Y2 = 7.62;
        for (const sx of [-1, 1]) {
            const x = sx * TX;
            frus(ST, x, 0, -0.4, Y1 + 0.5, 2.78, 3.05, 2.36, 2.66, { uv: UV, t: 0.93 });
            for (const ax of [-1, 1]) for (const az of [-1, 1]) foot(ST, x + ax * 1.14, az * 1.42, 1.62, 0.82, 0.84, 0.6, 0.62);
            B.box(ST, x, (Y1 + Y2) / 2, 0, W - 0.3, Y2 - Y1, D - 0.3, { uv: UV, t: 0.94, bottom: true });
            for (const ax of [-1, 1]) for (const az of [-1, 1]) wood([x + ax * (W / 2 - 0.16), Y1 - 0.1, az * (D / 2 - 0.16)], [x + ax * (W / 2 - 0.16), Y2, az * (D / 2 - 0.16)], 0.34, 0.34);
            for (let k = 0; k < 4; k++) B.frame({ x, z: 0, yaw: k * Math.PI / 2 }, () => {
                const ev = k % 2 === 0, e = ev ? 0 : 0.018, d = (ev ? D : W) / 2, hw = (ev ? W : D) / 2, body = (ev ? 1.36 : 1.2);
                wood([-hw - 0.04, Y1 + 0.02, d - 0.08], [hw + 0.04, Y1 + 0.02, d - 0.08], 0.3, 0.34 + (ev ? 0 : 0.02), 1.15);
                wood([-hw, 6.42, d - 0.12], [hw, 6.42, d - 0.12], 0.18, 0.2 + (ev ? 0 : 0.02), 1.05);
                wood([-hw, Y2 - 0.1, d - 0.12], [hw, Y2 - 0.1, d - 0.12], 0.22, 0.24 + (ev ? 0 : 0.02), 1.1);
                for (const s of [-1, 1]) {
                    plate(s * (hw - 0.14), Y1 + 0.02, d + 0.07 + e, 0.36 - 2 * e); plate(s * (hw - 0.16), 6.42, d - 0.02 + e, 0.24 - e);
                    wood([s * (hw - 0.36), 4.75 + e, body + 0.02], [s * (hw - 0.36), Y1 - 0.12, d - 0.12], 0.26, 0.3, 1.05);          // подкос под свесом
                    wood([s * (hw - 0.36), 4.55 + e, body - 0.04], [s * (hw - 0.36), 5.1 + e, body - 0.04], 0.28, 0.26, 1.0);
                }
                for (const s of (ev ? [-0.78, -0.42, 0.42, 0.78] : [-1.1, -0.4, 0.4, 1.1])) wood([s * (ev ? 1 : 1), 7.12, d - 0.1], [s, 7.62, d + 0.26], 0.13, 0.15, 1.02);   // кобылки свеса
                if (ev) { win('flatw', 0, 6.98, d - 0.14, 0.44, 0.62, 0.11); flag(0, 6.42, d + 0.13, 1.06, 2.5); }
                else for (const s of [-0.62, 0.62]) wood([s, Y1 + 0.1, d - 0.1], [s, Y2 - 0.1, d - 0.1], 0.24, 0.16, 1.0);
            });
            hip(x, 0, 1.78, 1.92, 7.74, 9.72, 0.03);
        }
        // стена между башнями: простенки, перемычка, скошенные верхние углы проёма
        for (const sx of [-1, 1]) {
            B.box(ST, sx * 3.2, 2.6, 0, 1.1, 6.0, 2 * HZ, { uv: UV, t: 0.96 });
            for (const sz of [-1, 1]) face(ST, [[sx * 2.66, 4.25, sz * (HZ - 0.03)], [sx * 1.5, 5.6, sz * (HZ - 0.03)], [sx * 2.66, 5.6, sz * (HZ - 0.03)]], [0, 5, 0], { uv: UV, t: 0.92 });
            face(ST, [[sx * 2.66, 4.25, -HZ + 0.03], [sx * 2.66, 4.25, HZ - 0.03], [sx * 1.5, 5.6, HZ - 0.03], [sx * 1.5, 5.6, -HZ + 0.03]], [sx * 3, 6, 0], { uv: UV, t: 0.7 });
        }
        B.box(ST, 0, 6.45, 0, 7.4, 1.74, 2 * HZ, { uv: UV, t: 0.96, bottom: true });
        for (const yaw of [0, Math.PI]) B.frame({ x: 0, z: 0, yaw }, () => {
            const z = HZ;
            for (const s of [-1, 1]) {
                wood([s * 2.9, 0.3, z + 0.1], [s * 2.9, 5.5, z + 0.1], 0.32, 0.3); wood([s * 2.53, 0.3, z + 0.02], [s * 2.53, 4.45, z + 0.02], 0.3, 0.34, 1.02);
                frus('mplinth', s * 2.72, z + 0.06, -0.3, 0.64, 0.82, 0.6, 0.76, 0.52, { uv: 0.303, t: 1.05 });
                for (const y of [1.35, 3.35]) { bar('raw', [s * 2.36, y, z + 0.16], [s * 3.08, y, z + 0.16], 0.22, 0.15, { t: [0.16, 0.17, 0.185], ch: 0.02 }); }
                wood([s * 2.92, 4.2, z + 0.175], [s * 1.62, 5.56, z + 0.175], 0.26, 0.36, 1.12);                                             // скос проёма
                plate(s * 1.66, 5.66, z + 0.33, 0.36, 0.42);
                win('flatw', s * 2.62, 6.5, z, 0.5, 0.5, 0.12);
                wood([s * 1.72, 5.86, z + 0.2], [s * 1.72, 7.5, z + 0.2], 0.3, 0.24, 1.1);
                wood([s * 1.0, 6.0, z + 0.12], [s * 1.0, 7.03, z + 0.12], 0.2, 0.18, 1.0);
            }
            wood([-3.5, 5.76, z + 0.14], [3.5, 5.76, z + 0.14], 0.3, 0.42, 1.14); wood([-3.4, 7.12, z + 0.06], [3.4, 7.12, z + 0.06], 0.2, 0.2, 1.05);
            // центральный щипец
            face(ST, [[-2.02, 7.0, z + 0.08], [2.02, 7.0, z + 0.08], [2.02, 7.22, z + 0.08], [0, 8.92, z + 0.08], [-2.02, 7.22, z + 0.08]], [0, 7.5, 0], { uv: UV, t: 0.95 });
            wood([-1.0, 7.0, z + 0.14], [-1.0, 7.95, z + 0.14], 0.18, 0.16, 1.0); wood([1.0, 7.0, z + 0.14], [1.0, 7.95, z + 0.14], 0.18, 0.16, 1.0); wood([-1.55, 7.5, z + 0.16], [1.55, 7.5, z + 0.16], 0.16, 0.18, 1.05);
            for (const s of [-1, 1]) { wood([s * 2.24, 7.08, z + 0.42], [0, 8.98, z + 0.42 + s * 0.012], 0.24, 0.34, 1.12); wood([s * 1.72, 7.0, z + 0.2], [s * 1.95, 7.36, z + 0.5], 0.18, 0.18, 1.0); }
            plate(0, 8.9, z + 0.58, 0.32, 0.36);
            flag(0, 8.35, z + 0.34, 1.08, 2.4);
        });
        // кровля: щипец (конёк вдоль Z) и низкие скаты до башен
        const gz = HZ + 0.44, th = 0.14;
        for (const s of [-1, 1]) {
            const a = [s * 2.26, 7.16], b = [0, 9.08];
            face('slate', [[a[0], a[1], -gz], [a[0], a[1], gz], [b[0], b[1], gz], [b[0], b[1], -gz]], [0, 6, 0]);
            face('mbeam', [[a[0], a[1] - th, -gz], [a[0], a[1] - th, gz], [b[0], b[1] - th, gz], [b[0], b[1] - th, -gz]], [0, 20, 0], { t: 0.55, uv: 1.36 });
            wood([a[0], a[1] - 0.06, -gz - 0.03], [a[0], a[1] - 0.06, gz + 0.03], 0.18, 0.2, 1.02);
            for (const sz of [-1, 1]) {
                face('slate', [[s * 2.12, 7.18, sz * 1.42], [s * 3.62, 7.18, sz * 1.42], [s * 3.62, 7.86, 0], [s * 1.5, 7.86, 0]], [s * 2, 6, 0]);
                wood([s * 2.15, 7.14, sz * 1.42], [s * 3.5, 7.14, sz * 1.42], 0.16, 0.16, 1.02);
            }
        }
        wood([0, 9.08, -gz - 0.1], [0, 9.08, gz + 0.1], 0.3, 0.2, 1.0);
        // поднятая решётка
        const clip = (x) => Math.min(5.5, 5.6 - Math.max(0, Math.abs(x) - 1.5) * 1.16);
        for (let i = -5; i <= 5; i++) { const x = i * 0.44; if (clip(x) < 4.35) continue; wood([x, 4.2, 0], [x, clip(x), 0], 0.13, 0.13, 0.92); frus('raw', x, 0, 3.86, 0.36, 0.0, 0.0, 0.15, 0.15, { t: [0.16, 0.17, 0.185] }); }
        for (const y of [4.36, 4.76, 5.16]) { const hx = Math.min(2.62, 1.5 + (5.6 - y) / 1.16); wood([-hx, y, 0.0], [hx, y, 0.0], 0.19, 0.13, 0.98); }
        const rects = [-1, 1].map(s => ({ x0: Math.min(s * 2.42, s * 6.44), x1: Math.max(s * 2.42, s * 6.44), z0: -1.92, z1: 1.92 }));
        return { rects, platform: null, w: 13.3, d: 3.9, h: 10.9 };
    }

    /** fortTower: дозорная башня с открытой площадкой под шатром. Флаги на древках по ±X, знамёна по ±Z. Габарит 7.7 × 5 × 13.3 м. */
    function buildFortTower(B, cfg) {
        const K = fortKit(B), { face, frus, bar, wood, plate, flag, hip, foot } = K, ST = 'fstone', UV = 1.2;
        const YB = 5.62, YD = 7.0, G = 2.05;   // пояс, пол площадки, полуразмер площадки
        frus(ST, 0, 0, -0.4, YB + 0.4, 2.86, 2.86, 2.86, 2.86, { uv: UV, top: false });
        for (const ax of [-1, 1]) for (const az of [-1, 1]) foot(ST, ax * 1.26, az * 1.26, 1.66, 1.06, 1.06, 0.62, 0.62);
        frus(ST, 0, 0, YB, YD - YB, 2.7, 2.7, 2.7, 2.7, { uv: UV, top: false, t: 0.95 });
        B.box('dplank', 0, YD + 0.06, 0, 2 * G - 0.3, 0.12, 2 * G - 0.3, { bottom: true, t: 0.9 });
        for (let k = 0; k < 4; k++) B.frame({ x: 0, z: 0, yaw: k * Math.PI / 2 }, () => {
            const ev = k % 2 === 0, e = ev ? 0 : 0.015;
            for (let i = 0; i < 4; i++) bar('fblock', [-1.53 + i * 0.765 + 0.012, YB + 0.02 + e, 1.42], [-0.765 + i * 0.765 - 0.012, YB + 0.02 + e, 1.42], 0.28, 0.34, { uv: UV, t: 1.1, jit: 0.1, ch: 0.04 });   // каменный пояс из блоков
            bar('fblock', [-0.92, 1.42 + e, 1.42], [0.92, 1.42 + e, 1.42], 0.22, 0.24, { uv: UV, t: 1.08, ch: 0.04 });
            // стрельчатая бойница
            B.sign('flatw', 0, 4.62, 1.46, 0.36, 1.35);
            for (const s of [-1, 1]) { for (let i = 0; i < 3; i++) bar('fblock', [s * 0.27, 3.98 + i * 0.36, 1.46], [s * 0.27, 4.32 + i * 0.36, 1.46], 0.2 + (i % 2) * 0.05, 0.2, { uv: UV, t: 1.14, jit: 0.1, ch: 0.03 }); bar('fblock', [s * 0.32, 5.0, 1.47 + s * 0.008], [s * 0.0, 5.44, 1.47 + s * 0.008], 0.22, 0.22, { uv: UV, t: 1.14, ch: 0.03 }); }
            bar('fblock', [-0.46, 3.88, 1.49], [0.46, 3.88, 1.49], 0.28, 0.2, { uv: UV, t: 1.16, ch: 0.04 });
            // площадка: обвязка, подкосы, зубцы
            wood([-G - 0.08, YD - 0.04, G - 0.06], [G + 0.08, YD - 0.04, G - 0.06], 0.26, 0.34 + e, 1.15);
            for (const s of [-1, 1]) { wood([s * 1.12, 6.02, 1.38], [s * 1.12, 6.84, G - 0.14], 0.24, 0.24, 1.05); plate(s * (G - 0.02), YD - 0.04, G + 0.085 + e, 0.44 - 2 * e); }
            B.box(ST, 0, YD + 0.42, G - 0.16, 2 * G - 0.06 - (ev ? 0 : 0.56), 0.6, 0.28, { uv: UV, t: 0.98 + e });
            for (const x of [-0.92, 0.92].concat(ev ? [-1.82, 1.82] : [])) { frus('fblock', x, G - 0.16, YD + 0.66, 0.5, 0.52, 0.34, 0.48, 0.3, { uv: UV, t: 1.1 }); }
            for (const x of [-0.46, 0.46]) wood([x, YD + 0.2, G + 0.0], [x, YD + 0.78, G + 0.0], 0.3, 0.12, 1.0);
            // стойки, раскосы, прогоны шатра
            const p = 1.74, yT = 9.36;
            wood([-p, YD + 0.1, p], [-p, yT, p], 0.24, 0.24, 1.1); wood([0, YD + 0.7, p], [0, yT, p], 0.2, 0.2, 1.05);
            for (const s of [-1, 1]) wood([s * (p - 0.05), 8.55, p], [s * (p - 0.75), 9.26, p], 0.16, 0.16, 1.0);
            wood([-p - 0.2, yT - 0.02, p], [p + 0.2, yT - 0.02, p], 0.22, 0.24 + e, 1.1);
            if (ev) flag(0, 7.92, G + 0.16, 1.0, 2.3);
        });
        for (const s of [-1, 1]) {   // древки по ±X с флагами
            wood([s * 1.7, 9.16, 0], [s * 3.62, 9.16, 0], 0.1, 0.1, 1.05); bar('gold', [s * 3.6, 9.16, 0], [s * 3.8, 9.16, 0], 0.17, 0.17, { ch: 0.06, t: 0.9 });
            flag(s * 3.08, 9.16, 0, 1.02, 2.65, { pole: false, amp: 0.06 });
        }
        hip(0, 0, 2.36, 2.36, 9.52, 12.25, 0.1);
        return { rects: [{ x0: -1.66, x1: 1.66, z0: -1.66, z1: 1.66 }], platform: null, w: 4.2, d: 4.2, h: 13.3 };
    }

    /** barracks: казарма «Синее знамя». Два одинаковых фасада (±Z), сквозной проход вдоль Z (x ±1.5), крылья с коньком вдоль X, центральный щипец, труба в тылу. */
    function buildBarracks(B, cfg) {
        const K = fortKit(B), { face, frus, bar, wood, plate, flag, win, foot } = K;
        const ST = 'mstone', UV = 0.851, SC = [0.8, 0.83, 0.9], PL = 'mplinth', UP = 0.303, HX = 7.65, HZ = 4.15, CZ = 4.62, CX = 3.3, YW = 6.55;   // крылья до HX × ±HZ, центр |x| < CX до ±CZ
        for (const s of [-1, 1]) {
            B.box(ST, s * (1.5 + HX) / 2, (YW - 0.4) / 2, 0, HX - 1.5, YW + 0.4, 2 * HZ, { uv: UV, t: SC });                                   // крыло
            for (const sz of [-1, 1]) B.box(ST, s * (1.5 + CX) / 2, (YW - 0.4) / 2, sz * (CZ - 0.35), CX - 1.5 - 0.02, YW + 0.4, 0.7, { uv: UV, t: SC });   // выступ центра
        }
        for (const s of [-1, 1]) {   // стена до ската под свесами крыльев и щёки центрального щипца (без них под крышей было видно небо)
            for (const sz of [-1, 1]) B.box(ST, s * (3.0 + HX - 0.02) / 2, 6.78, sz * (HZ - 0.16), HX - 0.02 - 3.0, 0.62, 0.3, { uv: UV, t: SC });
            B.box(ST, s * (CX - 0.17), 7.42, 0, 0.3, 1.9, 2 * CZ - 0.08, { uv: UV, t: SC });
        }
        B.box(ST, 0, 5.35, 0, 3.04, 2.4, 2 * CZ - 0.02, { uv: UV, bottom: true, t: SC });                                            // перемычка над проходом (потолок 4.15)
        B.box(PL, 0, -0.18, 0, 3.3, 0.42, 2 * CZ + 0.5, { uv: UP, t: 1.3 });                                                         // пол прохода (верх +3 см)
        for (const yaw of [0, Math.PI]) B.frame({ x: 0, z: 0, yaw }, () => {
            for (const s of [-1, 1]) {
                // контрфорсы и стойки
                foot(PL, s * (HX - 0.1), HZ - 0.1, 2.35, 1.5, 1.36, 0.82, 0.8, { uv: UP, t: 1.9 }); foot(PL, s * (CX - 0.06), CZ - 0.06, 2.35, 1.22, 1.1, 0.76, 0.72, { uv: UP, t: 1.9 });
                wood([s * (HX - 0.04), 2.2, HZ - 0.04], [s * (HX - 0.04), YW, HZ - 0.04], 0.5, 0.5); wood([s * (CX - 0.05), 2.2, CZ - 0.02], [s * (CX - 0.05), 8.0, CZ - 0.02], 0.48, 0.44);
                wood([s * CX, 4.26, HZ + 0.08], [s * (HX + 0.1), 4.26, HZ + 0.08], 0.3, 0.4, 1.14); wood([s * CX, YW - 0.12, HZ + 0.04], [s * (HX + 0.1), YW - 0.12, HZ + 0.04], 0.3, 0.32, 1.1);
                plate(s * (HX - 0.04), 4.26, HZ + 0.24, 0.62, 0.54); plate(s * (HX - 0.04), YW + 0.1, HZ + 0.27, 0.6, 0.48);
                wood([s * (HX - 0.04), 3.2, HZ + 0.2], [s * (HX - 0.04), 4.1, HZ + 0.36], 0.32, 0.26, 1.05); wood([s * (HX - 0.04), 5.7, HZ + 0.2], [s * (HX - 0.04), 6.5, HZ + 0.5], 0.32, 0.26, 1.05);   // кронштейны
                win('flat', s * 5.72, 5.52, HZ, 0.88, 0.8, 0.2);
                // портал: стойки, скос арки, накладки
                wood([s * 2.36, 0.4, CZ + 0.1], [s * 2.36, 4.1, CZ + 0.1], 0.44, 0.36); wood([s * 1.74, 0.4, CZ + 0.02], [s * 1.74, 4.1, CZ + 0.02], 0.4, 0.34, 1.05);
                frus(PL, s * 2.05, CZ + 0.1, -0.3, 0.76, 1.24, 0.7, 1.12, 0.6, { uv: UP, t: 2.1 });
                wood([s * 1.5, 3.3, CZ - 0.02], [s * 0.72, 4.1, CZ - 0.02], 0.26, 0.24, 1.0);
                wood([s * 2.88, 4.05, CZ + 0.22], [s * 1.36, 5.36, CZ + 0.22], 0.34, 0.42, 1.14);
                plate(s * 2.78, 4.12, CZ + 0.42, 0.46); plate(s * 1.36, 5.36, CZ + 0.42, 0.44); plate(s * 2.05, 6.2, CZ + 0.36, 0.48, 0.52); plate(s * 2.36, 1.9, CZ + 0.28, 0.4, 0.46);
                // щипец: стойки, окна
                wood([s * 1.62, 6.3, CZ + 0.1], [s * 1.62, 9.15, CZ + 0.1], 0.36, 0.26, 1.08); win('flat', s * 2.35, 7.55, CZ, 0.42, 0.86, 0.16);
                wood([s * 2.7, 8.1, CZ + 0.09], [s * 2.35, 8.5, CZ + 0.09 + s * 0.006], 0.16, 0.18, 1.05); wood([s * 2.0, 8.1, CZ + 0.09], [s * 2.35, 8.5, CZ + 0.09 - s * 0.006], 0.16, 0.18, 1.05);   // стрелка над окном
                flag(s * 3.75, 6.42, CZ + 0.6, 1.6, 3.8);
                wood([s * 3.2, 6.42, CZ - 0.02], [s * 3.2, 6.42, CZ + 0.62], 0.12, 0.12, 1.0); wood([s * 4.35, 6.42, HZ], [s * 4.35, 6.42, CZ + 0.62], 0.12, 0.12, 1.0);
            }
            wood([-1.42, 5.36, CZ + 0.18], [1.42, 5.36, CZ + 0.18], 0.32, 0.4, 1.14); wood([-2.6, 4.24, CZ + 0.08], [2.6, 4.24, CZ + 0.08], 0.36, 0.36, 1.12);
            wood([-3.62, 6.2, CZ + 0.12], [3.62, 6.2, CZ + 0.12], 0.34, 0.42, 1.14); wood([0, 5.5, CZ + 0.08], [0, 6.05, CZ + 0.08], 0.34, 0.2, 1.05);
            face(ST, [[-CX, YW - 0.05, CZ - 0.02], [CX, YW - 0.05, CZ - 0.02], [CX, 8.34, CZ - 0.02], [0, 11.32, CZ - 0.02], [-CX, 8.34, CZ - 0.02]], [0, 7, 0], { uv: UV, t: SC });
            for (const y of [7.0, 7.65, 8.3]) wood([-1.5, y, CZ + 0.05], [1.5, y, CZ + 0.05], 0.14, 0.2, 0.95);
            wood([-1.6, 9.05, CZ + 0.14], [1.6, 9.05, CZ + 0.14], 0.2, 0.24, 1.08); wood([0, 9.1, CZ + 0.1], [0, 10.9, CZ + 0.1], 0.36, 0.24, 1.1);
            for (const s of [-1, 1]) {
                wood([s * 4.42, 7.42, CZ + 0.78], [0, 11.42, CZ + 0.78 + s * 0.015], 0.34, 0.46, 1.14);
                for (const k of [0.1, 0.5]) { const L = Math.hypot(4.42, 4), px = s * 4.42 * (1 - k), py = 7.42 + 4 * k; bar('raw', [px + s * 0.27, py - 0.245, CZ + 0.8], [px - s * 0.27, py + 0.245, CZ + 0.8], 0.46, 0.6, { t: [0.17, 0.18, 0.2], ch: 0.05 }); }
                wood([s * 3.3, 7.4, CZ + 0.1], [s * 3.62, 8.05, CZ + 0.66], 0.26, 0.24, 1.05);                                                     // кронштейн щипца
            }
            bar('raw', [0, 10.86, CZ + 0.8], [0, 11.5, CZ + 0.8], 0.6, 0.48, { t: [0.17, 0.18, 0.2], ch: 0.06 });
            flag(0, 9.72, CZ + 0.42, 1.48, 3.25);
        });
        // торцы крыльев
        const RY = 10.0, EZ = 4.98, EY = 6.62;   // конёк крыльев, свес
        for (const s of [-1, 1]) B.frame({ x: 0, z: 0, yaw: s * Math.PI / 2 }, () => {
            const z = HX;
            face(ST, [[-HZ, YW, z], [HZ, YW, z], [HZ, 7.12, z], [0, 9.95, z], [-HZ, 7.12, z]], [0, 7, 0], { uv: UV, t: SC });
            wood([-HZ - 0.02, 4.26, z + 0.06], [HZ + 0.02, 4.26, z + 0.06], 0.32, 0.42, 1.14); wood([-HZ - 0.02, YW + 0.1, z + 0.08], [HZ + 0.02, YW + 0.1, z + 0.08], 0.34, 0.42, 1.12);
            for (const q of [-1, 1]) {
                plate(q * (HZ - 0.08), 4.26, z + 0.24, 0.6, 0.54); plate(q * (HZ - 0.02), YW + 0.12, z + 0.28, 0.7, 0.52);
                wood([q * 0.95, YW + 0.2, z + 0.06], [q * 0.95, 8.95, z + 0.06], 0.3, 0.2, 1.08);
                wood([q * (EZ + 0.02), EY + 0.02, z + 0.56], [0, RY + 0.08, z + 0.56 + q * 0.012], 0.32, 0.4, 1.12);
                wood([q * (HZ - 0.06), 5.6, z + 0.14], [q * (HZ - 0.06), 6.5, z + 0.42], 0.3, 0.26, 1.05); wood([q * (HZ - 0.06), 3.2, z + 0.14], [q * (HZ - 0.06), 4.1, z + 0.32], 0.3, 0.26, 1.05);
                wood([q * 0.34, 7.95, z + 0.09], [0, 8.42, z + 0.09 + q * 0.006], 0.18, 0.18, 1.05);
            }
            win('flat', 0, 5.4, z, 1.7, 0.86, 0.2); win('flat', 0, 7.55, z, 0.62, 0.72, 0.16);
            plate(0, RY - 0.02, z + 0.74, 0.5, 0.56);
        });
        // кровля крыльев: конёк вдоль X; у центра уходит под скаты щипца
        const RX = HX + 0.62, th = 0.16;
        for (const sz of [-1, 1]) for (const s of [-1, 1]) {
            face('slate', [[s * 0.4, EY + 0.1, sz * EZ], [s * RX, EY + 0.1, sz * EZ], [s * RX, RY + 0.12, 0], [s * 0.4, RY + 0.12, 0]].map((p, i) => i === 0 ? [s * 3.25, p[1], p[2]] : p), [0, 5, 0]);
            face('mbeam', [[s * CX, EY + 0.1 - th, sz * EZ], [s * RX, EY + 0.1 - th, sz * EZ], [s * RX, RY + 0.12 - th, 0], [s * CX, RY + 0.12 - th, 0]], [0, 30, 0], { t: 0.55, uv: 1.36 });
            wood([s * 3.55, EY + 0.02, sz * EZ], [s * (RX - 0.02), EY + 0.02, sz * EZ], 0.2, 0.24, 1.08);
        }
        for (const s of [-1, 1]) { wood([s * 1.0, RY + 0.14, 0], [s * (RX + 0.02), RY + 0.14, 0], 0.4, 0.22, 1.02); }
        // кровля щипца: конёк вдоль Z
        const GZ = CZ + 0.82;
        for (const s of [-1, 1]) {
            face('slate', [[s * 4.4, 7.52, -GZ], [s * 4.4, 7.52, GZ], [0, 11.52, GZ], [0, 11.52, -GZ]], [0, 6, 0]);
            for (const sz of [-1, 1]) face('mbeam', [[s * 4.4, 7.36, sz * (HZ - 0.4)], [s * 4.4, 7.36, sz * GZ], [0, 11.36, sz * GZ], [0, 11.36, sz * (HZ - 0.4)]], [0, 30, 0], { t: 0.55, uv: 1.36 });
            for (const sz of [-1, 1]) wood([s * 4.4, 7.44, sz * 3.3], [s * 4.4, 7.44, sz * (GZ - 0.02)], 0.22, 0.24, 1.05);
        }
        wood([0, 11.54, -GZ - 0.06], [0, 11.54, GZ + 0.06], 0.42, 0.24, 1.0);
        // труба
        frus(ST, 5.82, -2.2, 6.6, 4.7, 1.24, 1.24, 1.16, 1.16, { uv: UV, top: false, t: SC }); frus(PL, 5.82, -2.2, 11.24, 0.24, 1.3, 1.3, 1.46, 1.46, { uv: UP, t: 1.9, bottom: true, top: false }); frus(PL, 5.82, -2.2, 11.46, 0.36, 1.46, 1.46, 1.42, 1.42, { uv: UP, t: 2.1 });
        B.box('dark', 5.82, 11.84, -2.2, 0.8, 0.02, 0.8, { t: 0.2 });
        const rects = [-1, 1].map(s => ({ x0: Math.min(s * 1.56, s * 8.3), x1: Math.max(s * 1.56, s * 8.3), z0: -4.75, z1: 4.75 }));
        return { rects, platform: null, w: 17, d: 11, h: 12 };
    }

    // ------------------------------------------------------------------ конюшня и кузница (2026-12-23): замена Meshy blue_horseshoe_stable / ember_forge
    // Те же место, габарит и непроходимые зоны; без цветов. Каркас mbeam (дерево как у дома с террасой и таверны) по штукатурке, черепица slate, вывески — canvas.
    function makeCraftSignTex(kind) {   // вывеска 256×192: тёмная доска, кремовая рамка; 'shoe' — подкова, 'anvil' — молот и наковальня
        const W = 256, H = 192, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'), rnd = mulberry32(kind === 'shoe' ? 5 : 6), CR = '#e6d8b0';
        g.fillStyle = '#5b3415'; g.fillRect(0, 0, W, H);
        for (let y = 0; y < H; y += 2) { g.fillStyle = `rgba(${rnd() < 0.5 ? '20,8,0' : '190,120,60'},${(rnd() * 0.16).toFixed(3)})`; g.fillRect(0, y, W, 2); }
        g.fillStyle = 'rgba(15,6,0,0.55)'; for (const y of [63, 127]) g.fillRect(0, y, W, 3);
        g.strokeStyle = '#2c1707'; g.lineWidth = 14; g.strokeRect(7, 7, W - 14, H - 14); g.strokeStyle = CR; g.lineWidth = 4; g.strokeRect(18, 18, W - 36, H - 36);
        if (kind === 'shoe') {
            g.strokeStyle = CR; g.lineWidth = 21; g.lineCap = 'butt'; g.beginPath(); g.moveTo(99, 144); g.bezierCurveTo(62, 88, 86, 44, 128, 44); g.bezierCurveTo(170, 44, 194, 88, 157, 144); g.stroke();
            g.fillStyle = CR; g.fillRect(84, 138, 30, 13); g.fillRect(142, 138, 30, 13);
            g.fillStyle = '#4a2a10'; for (const [x, y] of [[90, 118], [82, 92], [92, 66], [166, 118], [174, 92], [164, 66]]) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
        } else if (kind === 'thread') {   // катушка с ниткой и ножницы
            g.fillStyle = CR; g.beginPath(); g.ellipse(84, 52, 34, 11, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(84, 142, 34, 11, 0, 0, 7); g.fill(); g.fillRect(62, 60, 44, 76);
            g.strokeStyle = '#4a2a10'; g.lineWidth = 3; for (let y = 72; y < 132; y += 9) { g.beginPath(); g.moveTo(62, y + 4); g.lineTo(106, y - 3); g.stroke(); } g.beginPath(); g.ellipse(84, 52, 9, 3.5, 0, 0, 7); g.stroke();
            g.strokeStyle = CR; g.lineWidth = 4; g.beginPath(); g.moveTo(106, 124); g.bezierCurveTo(134, 132, 118, 160, 146, 152); g.stroke();
            for (const s of [-1, 1]) { g.fillStyle = CR; g.beginPath(); g.moveTo(176 - s * 4, 96); g.lineTo(176 + s * 25, 36); g.lineTo(176 + s * 7, 98); g.closePath(); g.fill(); g.lineWidth = 8; g.beginPath(); g.moveTo(176 + s * 3, 90); g.lineTo(176 - s * 13, 118); g.stroke(); g.beginPath(); g.ellipse(176 - s * 19, 133, 12, 17, s * 0.35, 0, 7); g.stroke(); }
            g.fillStyle = '#4a2a10'; g.beginPath(); g.arc(176, 91, 3.5, 0, 7); g.fill();
        } else {
            g.fillStyle = CR; g.beginPath(); g.moveTo(58, 96); g.quadraticCurveTo(84, 98, 98, 88); g.lineTo(190, 88); g.lineTo(190, 104); g.quadraticCurveTo(160, 108, 156, 126); g.lineTo(178, 144); g.lineTo(178, 152); g.lineTo(92, 152); g.lineTo(92, 144); g.lineTo(114, 126); g.quadraticCurveTo(108, 110, 86, 110); g.quadraticCurveTo(66, 108, 58, 96); g.fill();
            g.save(); g.translate(136, 58); g.rotate(-0.42); g.fillRect(-6, -8, 78, 10); g.fillRect(-26, -20, 27, 34); g.restore();
        }
        return chapelTex(c);
    }
    /** Надстройка над fortKit для жилых построек: двускатная крыша, стена с каркасом, слуховое окно, навес, доски, вывеска. */
    function craftKit(B) {
        const K = fortKit(B), { face, frus, bar, wood, win } = K, SC = [0.8, 0.83, 0.9];
        const IR = [0.11, 0.12, 0.135];
        /** Крыша с коньком вдоль локальной X: ось z = c, скаты до c + run[1] (перед, +z) и c − run[0]; e0/e1 — фронтонные доски на торцах. */
        const roof = (o) => {
            const { c, x0, x1, yR } = o, run = [].concat(o.run, o.run), yE = [].concat(o.yE, o.yE), th = 0.18;
            [-1, 1].forEach((s, i) => {
                const z = c + s * run[i], y = yE[i], k = (yR - y) / run[i];
                face('slate', [[x0, y, z], [x1, y, z], [x1, yR, c], [x0, yR, c]], [(x0 + x1) / 2, y - 3, c]);
                face('mbeam', [[x0, y - th, z], [x1, y - th, z], [x1, yR - th, c], [x0, yR - th, c]], [(x0 + x1) / 2, yR + 9, c], { t: 0.5, uv: 1.36 });
                wood([x0 + 0.02, y - 0.09, z], [x1 - 0.02, y - 0.09, z], 0.14, 0.22, 1.05);
                if (o.tails !== false) { const n = Math.max(2, Math.round((x1 - x0) / 1.15)); for (let q = 1; q < n; q++) { const x = x0 + (x1 - x0) * q / n; wood([x, y - th - 0.1 + k * 0.6, z - s * 0.6], [x, y - th - 0.1 + k * 0.02, z - s * 0.02], 0.15, 0.17, 0.95); } }
                for (const [on, x, d] of [[o.e0, x0, -1], [o.e1, x1, 1]]) if (on) wood([x + d * (0.02 + i * 0.013), y - 0.12, z + s * 0.06], [x + d * (0.02 + i * 0.013), yR - 0.02, c], 0.24, 0.38, 1.1);
            });
            wood([x0 - (o.e0 ? 0.16 : 0), yR + 0.05, c], [x1 + (o.e1 ? 0.16 : 0), yR + 0.05, c], 0.3, 0.2, 1.0);
        };
        /** Каркас на грани +Z рамки: стойки xs от y0 до y1, горизонтали ys, раскосы [[x0,y0,x1,y1]…] — концы ставить в узлы (ось стойки / ось горизонтали), тогда торцы спрятаны. */
        const frame = (z, xs, y0, y1, xa, xb, ys, br) => {
            for (const x of xs) wood([x, y0, z + 0.04], [x, y1, z + 0.04], 0.28, 0.2, 1.08);
            for (const y of ys) wood([xa, y, z + 0.065], [xb, y, z + 0.065], 0.2, 0.26, 1.12);
            (br || []).forEach((b, i) => wood([b[0], b[1], z + 0.02 + (i % 2) * 0.013], [b[2], b[3], z + 0.02 + (i % 2) * 0.013], 0.18, 0.2, 1.02));
        };
        /** Доска атласа прилавков: брус целиком из одной строки; ax — ось длины. */
        const plank = (cx, cy, cz, sx, sy, sz, ax, row, o) => B.box('splank', cx, cy, cz, sx, sy, sz, Object.assign({ bottom: true, atlas: { ax, row: row % 6, beam: true, fu: row % 2 }, t: 0.86, jit: 0.14 }, o || {}));
        /** Окно со ставнями. */
        const swin = (x, y, z, w, h, sh) => {
            win('flatw', x, y, z, w, h, 0.12);
            wood([x, y - h / 2, z + 0.05], [x, y + h / 2, z + 0.05], 0.07, 0.07, 1.0);
            if (sh !== false) for (const s of [-1, 1]) {
                const a = x + s * (w / 2 + 0.12 + 0.2);
                for (let i = 0; i < 2; i++) plank(a + (i - 0.5) * 0.19, y, z + 0.06, 0.18, h + 0.16, 0.06, 1, i * 2 + (s > 0 ? 1 : 0), { t: 0.95 });
                for (const q of [-1, 1]) bar('raw', [a - 0.18, y + q * h * 0.3, z + 0.1], [a + 0.18, y + q * h * 0.3, z + 0.1], 0.03, 0.06, { t: IR, ch: 0.008 });
            }
        };
        /** Слуховое окно на фасадном скате рамки: x — ось, zF — лицо, до zB вглубь (под скат), hw — полуширина стен. */
        const dormer = (x, zF, zB, hw, yB, yE, yR, wy, ww, wh, fr) => {
            const run = hw + 0.42, k = (yR - yE) / run, yT = yR - hw * k - 0.2;
            B.box('plaster', x, (yB + yT) / 2, (zF + zB) / 2, 2 * hw, yT - yB, zF - zB, {});
            face('plaster', [[x - hw, yT, zF], [x + hw, yT, zF], [x, yR - 0.2, zF]], [x, yT, zB]);
            frame(zF, [x - hw + 0.12, x + hw - 0.12], yB, yT + 0.1, x - hw - 0.04, x + hw + 0.04, [yB + 0.12, yT + 0.04], [[x - 0.5, yT + 0.04, x, yR - 0.5], [x + 0.5, yT + 0.04, x, yR - 0.5]]);
            swin(x, wy, zF, ww, wh, hw > 1.1);
            const F = B.fr || {}, yw = F.yaw || 0, cs = Math.cos(yw), sn = Math.sin(yw);
            B.frame({ x: x * cs + (F.x || 0), z: -x * sn + (F.z || 0), yaw: yw + Math.PI / 2 }, () => roof({ c: 0, x0: -zF - 0.5, x1: -zB, run, yE, yR, e0: true, tails: false }));
        };
        /** Полосатый тент от стены (za, ya) до края (zb, yb) с подзором и стойками. */
        const awning = (x0, x1, za, ya, zb, yb, posts, y0, k) => {
            k = k === undefined ? 1 : k;   // раскраска тента рынка (awn0..3)
            face('awn' + k, [[x0, ya, za], [x1, ya, za], [x1, yb, zb], [x0, yb, zb]], [(x0 + x1) / 2, ya - 5, za], { uv: 0.5 });
            const b = B.buf('awv' + k), N = B.N(0, 0, 1), id = [[x0, yb - 0.36, x0 / 4, 0], [x1, yb - 0.36, x1 / 4, 0], [x1, yb + 0.01, x1 / 4, 1], [x0, yb + 0.01, x0 / 4, 1]].map(p => { const P = B.T(p[0], p[1], zb + 0.01); return b.vert(P[0], P[1], P[2], N[0], N[1], N[2], p[2], p[3], 1, 1, 1); });
            b.i.push(id[0], id[1], id[2], id[0], id[2], id[3]);
            wood([x0, yb - 0.08, zb - 0.09], [x1, yb - 0.08, zb - 0.09], 0.13, 0.13, 1.05); wood([x0, ya - 0.1, za + 0.05], [x1, ya - 0.1, za + 0.05], 0.13, 0.13, 1.05);
            for (const x of [x0 + 0.06, x1 - 0.06]) wood([x, ya - 0.09, za], [x, yb - 0.09, zb - 0.02], 0.1, 0.1, 1.0);
            for (const x of posts) { wood([x, y0, zb - 0.12], [x, yb - 0.14, zb - 0.12], 0.18, 0.18, 1.08); frus('mplinth', x, zb - 0.12, -0.3, y0 + 0.36, 0.46, 0.46, 0.36, 0.36, { uv: 0.303, t: 1.9 }); }
        };
        /** Прилавок/ограда из досок вдоль X на z. */
        const counter = (x0, x1, z, d, h) => {
            for (const x of [x0 + 0.1, x1 - 0.1]) for (const q of [-1, 1]) wood([x, 0, z + q * (d / 2 - 0.08)], [x, h - 0.05, z + q * (d / 2 - 0.08)], 0.14, 0.14, 1.0);
            for (let i = 0; i < 3; i++) { plank((x0 + x1) / 2, 0.24 + i * (h - 0.24) / 3, z + d / 2 - 0.02, x1 - x0, (h - 0.24) / 3 - 0.02, 0.06, 0, i); plank((x0 + x1) / 2, h, z + (i - 1) * (d + 0.12) / 3, x1 - x0 + 0.16, 0.07, (d + 0.12) / 3 - 0.012, 0, i + 3); }
        };
        /** Щит вывески на грани +Z рамки (доска с рамой); both — картинка с двух сторон. */
        const bsign = (mat, x, y, z, w, h) => mat === 'apSign' ? herbCard(B, 'sign', x, y - h / 2, z, w, h, 0, { one: true, n: [0, 0, 1] }) : B.sign(mat, x, y, z, w, h);   // вывеска лавки трав лежит в атласе herbAtlas
        const board = (mat, x, y, z, w, h, both) => {
            B.box('mbeam', x, y, z, w + 0.1, h + 0.1, 0.08, { bottom: true, uv: 1.36, t: 0.8 });
            bsign(mat, x, y, z + 0.055, w, h); if (both) { const F = B.fr || {}, yw = F.yaw || 0, P = [x * Math.cos(yw) + z * Math.sin(yw) + (F.x || 0), -x * Math.sin(yw) + z * Math.cos(yw) + (F.z || 0)]; B.frame({ x: P[0], z: P[1], yaw: yw + Math.PI }, () => bsign(mat, 0, y, 0.055, w, h)); }
        };
        /** Вывеска на кронштейне: от точки (x, z) вперёд по +Z рамки. */
        const hang = (mat, x, y, z, L) => {
            wood([x, y, z - 0.1], [x, y, z + L], 0.13, 0.15, 1.1); wood([x, y - 0.75, z], [x, y - 0.06, z + 0.62], 0.1, 0.11, 1.05);
            const F = B.fr || {}, yw = F.yaw || 0, zc = z + L * 0.6, P = [x * Math.cos(yw) + zc * Math.sin(yw) + (F.x || 0), -x * Math.sin(yw) + zc * Math.cos(yw) + (F.z || 0)];
            B.frame({ x: P[0], z: P[1], yaw: yw + Math.PI / 2 }, () => { board(mat, 0, y - 0.72, 0, 1.12, 0.84, true); for (const s of [-0.42, 0.42]) bar('raw', [s, y - 0.28, 0], [s, y - 0.05, 0], 0.035, 0.035, { t: IR, ch: 0.01 }); });
        };
        /** Каменный цоколь-коробка и труба. */
        const base = (x0, x1, z0, z1, h) => B.box('mstone', (x0 + x1) / 2, (h - 0.4) / 2, (z0 + z1) / 2, x1 - x0, h + 0.4, z1 - z0, { uv: 0.851, t: SC });
        const chimney = (x, z, y0, y1, w, d) => { frus('mstone', x, z, y0, y1 - y0 - 0.5, w, d, w * 0.94, d * 0.94, { uv: 0.851, t: SC, top: false }); frus('mplinth', x, z, y1 - 0.52, 0.2, w, d, w + 0.24, d + 0.24, { uv: 0.303, t: 1.8, top: false, bottom: true }); frus('mplinth', x, z, y1 - 0.32, 0.32, w + 0.24, d + 0.24, w + 0.18, d + 0.18, { uv: 0.303, t: 2.0 }); B.box('dark', x, y1 + 0.005, z, w * 0.6, 0.02, d * 0.6, { t: 0.15 }); };
        return Object.assign({ roof, frame, plank, swin, dormer, awning, counter, board, hang, base, chimney, SC, IR }, K);
    }

    /** stable: конюшня «Синяя подкова». Фасад +Z: ворота, слуховые окна, слева лавка под тентом, справа открытый навес со стойлами. */
    function buildStable(B, cfg) {
        const K = craftKit(B), { face, frus, bar, wood, plate, flag, roof, frame, plank, swin, dormer, awning, counter, board, hang, base, chimney, SC, IR } = K;
        const C = -0.8, H = 3.1, X0 = -6.0, X1 = 2.6, YT = 5.36, YR = 9.2;
        // ---------- главный дом
        base(X0 - 0.1, X1 + 0.1, C - H - 0.1, C + H + 0.1, 0.95);
        B.box('plaster', (X0 + X1) / 2, (0.9 + YT) / 2, C, X1 - X0, YT - 0.9, 2 * H, {});
        for (const x of [X0, X1]) face('plaster', [[x, YT, C - H], [x, YT, C + H], [x, YR - 0.2, C]], [(X0 + X1) / 2, 6, C]);
        roof({ c: C, x0: X0 - 0.35, x1: X1 + 0.3, run: 3.6, yE: 5.0, yR: YR, e0: true, e1: true });
        chimney(X0 + 0.1, C - 0.1, 5.5, 10.5, 1.2, 1.3);
        for (const yaw of [0, Math.PI]) B.frame({ x: 0, z: C, yaw }, () => {
            if (yaw === 0) {   // фасад: стойки симметрично воротам (центр −0.3)
                frame(H, [X0 + 0.12, -2.35, 1.75, X1 - 0.12], 0.95, YT, X0 - 0.05, X1 + 0.05, [YT - 0.12, 3.72], [[-2.35, 3.72, -1.25, YT - 0.12], [1.75, 3.72, 0.65, YT - 0.12]]);
                dormer(-0.3, H + 0.42, 0.25, 1.25, 5.3, 6.95, 8.75, 6.3, 0.95, 1.05);
            } else {           // тыл (рамка: x вправо = мир −x): дверь по центру, по окну в боковых пролётах, раскосы зеркально
                const DR = 1.8, P1 = 0.45, P2 = 3.15;
                frame(H, [P1, P2, -X0 - 0.12], 0.95, YT, -2.3, -X0 + 0.05, [3.72], [[P1, 3.72, P1 - 1.35, YT - 0.12], [P2, 3.72, P2 + 1.35, YT - 0.12]]);
                frame(H, [-X1 + 0.12], 4.2, YT, -X1 - 0.05, -X0 + 0.05, [YT - 0.12], []);   // верхняя обвязка и угол над навесом
                dormer(DR, H + 0.42, 0.25, 1.25, 5.3, 6.95, 8.75, 6.3, 0.95, 1.05);
                B.sign('mdoor', DR, 2.0, H + 0.06, 1.5, 2.5);
                for (const s of [-1, 1]) wood([DR + s * 0.86, 0.45, H + 0.08], [DR + s * 0.86, 3.32, H + 0.08], 0.22, 0.24);
                wood([DR - 1.08, 3.4, H + 0.1], [DR + 1.08, 3.4, H + 0.1], 0.28, 0.26, 1.12);
                base(DR - 1.0, DR + 1.0, H, H + 0.9, 0.42); base(DR - 1.2, DR + 1.2, H + 0.8, H + 1.35, 0.2);
                swin((P1 - 2.3) / 2, 2.4, H, 0.85, 1.05); swin((P2 - X0 - 0.12) / 2, 2.4, H, 0.85, 1.05);
            }
        });
        // ворота: две створки из досок, петли, кольца
        const zf = C + H, DX = -0.3;
        B.box('raw', DX, 1.9, zf + 0.01, 3.1, 3.0, 0.04, { t: [0.03, 0.02, 0.014] });
        for (const s of [-1, 1]) {
            for (let i = 0; i < 6; i++) plank(DX + s * (0.14 + i * 0.245), 1.93, zf + 0.09, 0.237, 2.94, 0.08, 1, i + (s > 0 ? 3 : 0), { t: 1.0 });
            for (const y of [0.85, 1.95, 3.05]) bar('raw', [DX + s * 0.06, y, zf + 0.15], [DX + s * 1.48, y, zf + 0.15], 0.045, 0.13, { t: IR, ch: 0.012 });
            wood([DX + s * 0.12, 0.9, zf + 0.15], [DX + s * 1.42, 2.98, zf + 0.15], 0.05, 0.15, 0.95);
            bar('raw', [DX + s * 0.2, 1.62, zf + 0.2], [DX + s * 0.2, 1.85, zf + 0.2], 0.05, 0.05, { t: [0.2, 0.21, 0.23], ch: 0.015 });
            wood([DX + s * 1.68, 0.4, zf + 0.12], [DX + s * 1.68, 3.62, zf + 0.12], 0.32, 0.3, 1.1); frus('mplinth', DX + s * 1.68, zf + 0.12, -0.3, 0.85, 0.5, 0.48, 0.42, 0.4, { uv: 0.303, t: 1.9 });
            plate(DX + s * 1.68, 3.62, zf + 0.32, 0.36);
        }
        wood([DX - 2.0, 3.62, zf + 0.16], [DX + 2.0, 3.62, zf + 0.16], 0.36, 0.36, 1.14);
        B.box('mplinth', DX, 0.0, zf + 0.45, 3.0, 0.76, 0.9, { uv: 0.303, t: 1.7 }); B.box('mplinth', DX, -0.1, zf + 1.05, 3.5, 0.6, 0.6, { uv: 0.303, t: 1.6 });
        board('stSign', DX, 4.42, zf + 0.22, 1.45, 1.06); bar('raw', [DX - 0.5, 4.95, zf + 0.2], [DX - 0.5, 5.1, zf + 0.2], 0.04, 0.04, { t: IR }); bar('raw', [DX + 0.5, 4.95, zf + 0.2], [DX + 0.5, 5.1, zf + 0.2], 0.04, 0.04, { t: IR });
        flag(2.12, 3.55, zf + 0.26, 0.74, 1.85);
        hang('stSign', -2.95, 4.62, zf, 1.9);
        // правый фронтон главного дома над навесом
        B.frame({ x: 0, z: C, yaw: Math.PI / 2 }, () => { frame(X1, [0], YT + 0.1, 8.4, -1.9, 1.9, [6.6], [[-1.3, 6.75, -0.1, 8.2], [1.3, 6.75, 0.1, 8.2]]); });
        // ---------- левое крыло
        const L0 = -8.3, LH = 2.95, LR = 7.1, LT = 4.7;
        base(L0 - 0.08, X0, C - LH - 0.08, C + LH + 0.08, 0.93);
        B.box('plaster', (L0 + X0) / 2, (0.9 + LT) / 2, C, X0 - L0, LT - 0.9, 2 * LH, {});
        face('plaster', [[L0, LT, C - LH], [L0, LT, C + LH], [L0, LR - 0.2, C]], [X0, 5, C]);
        roof({ c: C, x0: L0 - 0.35, x1: X0 + 0.05, run: 3.4, yE: 4.56, yR: LR, e0: true });
        B.frame({ x: 0, z: C, yaw: -Math.PI / 2 }, () => { frame(-L0, [-LH + 0.12, -1.0, 1.0, LH - 0.12], 0.93, LT, -LH - 0.05, LH + 0.05, [LT, 2.75], [[-LH + 0.12, 2.75, -1.0, LT], [LH - 0.12, 2.75, 1.0, LT]]); wood([0, LT + 0.1, -L0 + 0.04], [0, 6.6, -L0 + 0.04], 0.26, 0.2); swin(0, 3.72, -L0, 0.62, 0.95); });
        B.frame({ x: 0, z: C, yaw: Math.PI }, () => frame(LH, [8.18], 0.93, LT, 6.0, 8.35, [LT - 0.12, 2.75], [[6.08, 2.75, 8.18, LT - 0.12], [8.18, 2.75, 6.08, LT - 0.12]]));
        frame(C + LH, [L0 + 0.12], 0.95, LT, L0 - 0.05, X0, [LT - 0.12], []);
        swin(-4.12, 2.35, zf, 0.8, 0.95);
        B.sign('mdoor', -7.15, 1.95, C + LH + 0.07, 1.2, 2.2);
        // эркер над лавкой и тент
        dormer(-4.75, zf + 0.85, zf - 2.2, 1.12, 3.78, 5.25, 7.1, 4.72, 0.78, 0.9);
        for (const s of [-1, 1]) wood([-4.75 + s * 0.95, 3.0, zf + 0.06], [-4.75 + s * 0.95, 3.8, zf + 0.72], 0.18, 0.2, 1.0);
        face('mbeam', [[-5.87, 3.78, zf], [-3.63, 3.78, zf], [-3.63, 3.78, zf + 0.85], [-5.87, 3.78, zf + 0.85]], [-4.75, 5, zf], { t: 0.6, uv: 1.36 });
        awning(-8.25, -3.4, zf + 0.72, 3.66, zf + 2.75, 2.86, [-8.05, -3.6], 0.5);
        counter(-7.75, -5.1, zf + 2.3, 0.7, 1.02);
        // ---------- навес со стойлами
        const S1 = 8.3, ZB = -4.7, SR = 6.35;
        roof({ c: C, x0: X1 - 0.3, x1: S1 + 0.35, run: [4.45, 3.15], yE: [3.58, 4.42], yR: SR, e1: true });
        B.box('mplinth', (X1 + S1) / 2, -0.1, (ZB + 2.35) / 2, S1 - X1, 0.66, 2.35 - ZB, { uv: 0.303, t: 1.5 });              // каменный пол (верх 0.23)
        base(X1, S1 + 0.06, ZB - 0.14, ZB + 0.14, 1.15); B.box('plaster', (X1 + S1) / 2, 2.4, ZB, S1 - X1, 2.55, 0.2, {});
        B.frame({ x: 0, z: 0, yaw: Math.PI }, () => frame(-ZB + 0.1, [-5.33], 1.1, 3.62, -S1 - 0.03, -X1 + 0.33, [3.48, 1.24], [[-S1 + 0.1, 1.24, -5.33, 3.48], [-X1 + 0.16, 1.24, -5.33, 3.48]]));
        B.box('plaster', X1 - 0.12, 1.85, (ZB + C - H) / 2, 0.3, 3.7, C - H - ZB + 0.1, {}); base(X1 - 0.3, X1 + 0.06, ZB - 0.1, C - H, 1.12); for (const x of [X1 - 0.13, S1 - 0.1]) wood([x, 1.1, ZB - 0.02], [x, 3.66, ZB - 0.02], 0.34, 0.36, 1.08);
        for (const [x, i] of [[X1 + 0.045, 0], [X1 - 0.285, 20]]) face('plaster', [[x, 3.6, ZB - 0.05], [x, 3.6, C - H + 0.05], [x, 4.28, C - H + 0.05], [x, 3.72, ZB - 0.05]], [i, 4, -4.3]);   // торец между домом и задней стеной навеса
        for (let i = 0; i < 9; i++) plank(X1 + 0.32 + i * 0.63, 1.95, ZB + 0.15, 0.62, 3.3, 0.06, 1, i, { t: 0.72 });                  // дощатая обшивка изнутри
        base(S1 - 0.22, S1 + 0.1, ZB, 1.7, 1.25); plank(S1 - 0.06, 1.29, (ZB + 1.7) / 2, 0.44, 0.09, 1.7 - ZB, 2, 2, { t: 0.95 });
        wood([S1 - 0.06, 1.3, C], [S1 - 0.06, 4.1, C], 0.26, 0.26, 1.08);
        frus('mplinth', S1 - 0.16, 1.95, -0.3, 1.7, 0.86, 0.86, 0.7, 0.7, { uv: 0.303, t: 1.9 }); wood([S1 - 0.16, 1.35, 1.95], [S1 - 0.16, 4.5, 1.95], 0.34, 0.34, 1.1); wood([X1 + 0.2, 0.2, 1.95], [X1 + 0.2, 4.5, 1.95], 0.3, 0.3, 1.1);
        wood([X1, 4.38, 1.95], [S1 + 0.2, 4.38, 1.95], 0.28, 0.34, 1.14); wood([S1 - 0.05, 4.1, -4.05], [S1 - 0.05, 4.1, 2.1], 0.26, 0.26, 1.1);
        for (const [x, s] of [[S1 - 0.16, -1], [X1 + 0.2, 1]]) wood([x, 3.2, 1.95], [x + s * 1.1, 4.36, 1.95], 0.2, 0.22, 1.02);
        for (const x of [4.0, 5.5, 7.0]) wood([x, 4.15, ZB + 1.0], [x, 4.36, 1.9], 0.18, 0.2, 0.9);
        face('plaster', [[S1 - 0.06, 4.2, -3.7], [S1 - 0.06, 4.2, 1.75], [S1 - 0.06, SR - 0.22, C]], [0, 5, C]);                      // торец навеса
        face('plaster', [[S1 - 0.1, 4.2, -3.7], [S1 - 0.1, 4.2, 1.75], [S1 - 0.1, SR - 0.22, C]], [20, 5, C], { t: 0.8 });
        wood([S1 + 0.02, 4.1, C], [S1 + 0.02, 6.12, C], 0.2, 0.24); for (const q of [-1, 1]) wood([S1 - 0.01, 4.1, C + q * 1.75], [S1 - 0.01, 5.55, C], 0.17, 0.18, 1.0);
        // перегородка стойл, жерди, ясли
        for (const x of [5.45]) { for (let i = 0; i < 5; i++) plank(x, 0.45 + i * 0.27, -2.68, 0.07, 0.255, 3.7, 2, i, { t: 0.9 }); for (const z of [C, -4.4]) wood([x, 0.2, z], [x, z > -2 ? 4.9 : 3.6, z], 0.24, 0.24, 1.05); wood([x, 1.78, -4.5], [x, 1.78, C], 0.18, 0.14, 1.08); }
        for (const [a, b] of [[X1 + 0.1, 5.35], [5.55, S1 - 0.25]]) for (const y of [0.75, 1.25]) wood([a, y, C], [b, y, C], 0.1, 0.13, 1.0);
        for (const x of [4.05, 6.85]) { for (const q of [0, 1]) plank(x, 0.85, -4.42 + q * 0.62, 1.9, 0.42, 0.06, 0, 1 + q); plank(x, 0.68, -4.1, 1.9, 0.06, 0.6, 0, 4); frus('cloth', x, -4.1, 0.72, 0.36, 1.8, 0.56, 1.2, 0.3, { t: [0.42, 0.3, 0.1] }); for (const s of [-0.8, 0.8]) wood([x + s, 0.2, -4.1], [x + s, 0.7, -4.1], 0.14, 0.5, 1.0); }
        const R = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        return { rects: [R(-8.35, 2.6, -3.95, 2.3), R(-3.0, -0.6, -5.1, -3.9), R(2.3, 8.35, -4.8, 2.1), R(-8.2, -3.45, 2.2, 4.95), R(-3.6, 2.4, 2.2, 3.5)], platform: null, w: 18, d: 11, h: 10.5 };
    }

    /** forge: кузница «Синее пламя». Фасад +Z: дом с крыльцом и тентом, справа открытая мастерская с горном (живой огонь), сзади навес с дровами. */
    function buildForge(B, cfg) {
        const K = craftKit(B), { face, frus, bar, wood, plate, flag, roof, frame, plank, swin, dormer, awning, counter, board, hang, base, chimney, SC, IR } = K;
        const C = -0.9, H = 3.75, X0 = -7.8, X1 = 1.2, YB = 1.15, YT = 6.2, YR = 10.0, zf = C + H;
        base(X0 - 0.12, X1 + 0.1, C - H - 0.12, C + H + 0.12, YB);
        B.box('plaster', (X0 + X1) / 2, (YB - 0.05 + YT) / 2, C, X1 - X0, YT - YB + 0.05, 2 * H, {});
        for (const x of [X0, X1]) face('plaster', [[x, YT, C - H], [x, YT, C + H], [x, YR - 0.2, C]], [(X0 + X1) / 2, 7, C]);
        roof({ c: C, x0: X0 - 0.35, x1: X1 + 0.3, run: 4.3, yE: 5.9, yR: YR, e0: true, e1: true });
        chimney(0.2, C + 0.6, 7.5, 11.0, 1.15, 1.2);
        B.frame({ x: 0, z: C, yaw: 0 }, () => {
            frame(H, [X0 + 0.12, -4.2, -0.75, X1 - 0.12], YB, YT, X0 - 0.05, X1 + 0.05, [YT - 0.12, 4.62], [[X0 + 0.12, 4.62, -6.35, YT - 0.12], [-4.2, 4.62, -5.53, YT - 0.12]]);
            dormer(-2.3, H + 0.3, 0.35, 1.25, 6.1, 7.75, 9.5, 7.05, 0.95, 1.05); swin(0.165, 3.05, H, 0.85, 1.15, false); swin(-5.94, 3.0, H, 1.0, 1.0);
        });
        B.frame({ x: 0, z: C, yaw: Math.PI }, () => frame(H, [-X1 + 0.12, 1.75, 4.85, -X0 - 0.12], YB, YT, -X1 - 0.05, -X0 + 0.05, [YT - 0.12, 4.66, 1.28], [[-X1 + 0.12, 1.28, 1.75, 4.66], [-X0 - 0.12, 1.28, 4.85, 4.66], [1.75, 4.74, 0.4, YT - 0.12], [4.85, 4.74, 6.2, YT - 0.12]]));
        B.frame({ x: 0, z: C, yaw: -Math.PI / 2 }, () => {   // левый торец
            frame(-X0, [-H + 0.12, -1.3, 1.3, H - 0.12], YB, YT, -H - 0.05, H + 0.05, [YT, 3.9, 1.28], [[-H + 0.12, 1.28, -1.3, 3.9], [H - 0.12, 1.28, 1.3, 3.9], [-H + 0.12, YT, -1.3, 3.9], [H - 0.12, YT, 1.3, 3.9]]);
            wood([0, YT + 0.1, -X0 + 0.04], [0, 9.4, -X0 + 0.04], 0.26, 0.2); wood([-1.9, 7.75, -X0 + 0.07], [1.9, 7.75, -X0 + 0.07], 0.18, 0.22, 1.08); for (const s of [-1, 1]) wood([s * 2.7, YT, -X0 + 0.03 + s * 0.006], [0, 7.75, -X0 + 0.03 + s * 0.006], 0.18, 0.2, 1.0);
            swin(0, 2.75, -X0, 0.95, 1.05);
        });
        B.frame({ x: 0, z: C, yaw: Math.PI / 2 }, () => { frame(X1, [0], YT, 9.4, -2.1, 2.1, [7.35], [[-1.6, 7.35, 0, 9.0], [1.6, 7.35, 0, 9.0]]); frame(X1, [-H + 0.13, -1.25, 1.25, H - 0.13], YB, 4.05, -H + 0.02, H - 0.02, [3.3, 1.28], [[-H + 0.13, 1.28, -1.25, 3.3], [H - 0.13, 1.28, 1.25, 3.3]]); });
        // ---------- крыльцо
        const PX = -2.3, PZ = 5.0;
        base(PX - 1.5, PX + 1.5, zf, PZ, 1.12); B.box('mplinth', PX, 1.13, (zf + PZ) / 2, 3.1, 0.08, PZ - zf + 0.1, { uv: 0.303, t: 1.9, bottom: true });
        for (let i = 0; i < 4; i++) B.box('mplinth', PX, (0.92 - i * 0.23 - 0.4) / 2, PZ + 0.05 + (i + 0.5) * 0.5, 2.5 + i * 0.02, 0.92 - i * 0.23 + 0.4, 0.52, { uv: 0.303, t: 1.75 + (i % 2) * 0.15 });
        B.sign('mdoor', PX, 2.45, zf + 0.07, 1.5, 2.56);
        for (const s of [-1, 1]) { wood([PX + s * 0.88, 1.15, zf + 0.1], [PX + s * 0.88, 3.85, zf + 0.1], 0.24, 0.26); wood([PX + s * 1.36, 1.15, PZ - 0.2], [PX + s * 1.36, 4.2, PZ - 0.2], 0.24, 0.24, 1.1); wood([PX + s * 1.36, 4.12, zf], [PX + s * 1.36, 4.12, PZ + 0.1], 0.2, 0.24, 1.08); wood([PX + s * 1.3, 3.4, PZ - 0.2], [PX + s * 0.65, 4.05, PZ - 0.2], 0.15, 0.17, 1.0); for (const y of [1.55, 1.95]) wood([PX + s * 1.36, y, zf + 0.1], [PX + s * 1.36, y, PZ - 0.25], 0.09, 0.12, 1.0); }
        wood([PX - 1.05, 3.87, zf + 0.12], [PX + 1.05, 3.87, zf + 0.12], 0.28, 0.26, 1.12); wood([PX - 1.5, 4.12, PZ - 0.2], [PX + 1.5, 4.12, PZ - 0.2], 0.24, 0.26, 1.12);
        B.frame({ x: PX, z: 0, yaw: Math.PI / 2 }, () => roof({ c: 0, x0: -PZ - 0.25, x1: -zf + 0.05, run: 1.85, yE: 4.05, yR: 5.55, e0: true, tails: false }));
        face('plaster', [[PX - 1.45, 4.22, PZ - 0.2], [PX + 1.45, 4.22, PZ - 0.2], [PX, 5.35, PZ - 0.2]], [PX, 4.5, 0]); wood([PX, 4.2, PZ - 0.16], [PX, 5.2, PZ - 0.16], 0.18, 0.16);
        // тент и прилавок слева, вывеска
        awning(-7.95, -4.35, zf + 0.06, 4.3, PZ + 0.25, 3.35, [-7.75, -4.55], 0.5); counter(-7.5, -5.0, PZ - 0.35, 0.72, 1.0);
        hang('fgSign', -7.55, 5.62, zf, 1.9);
        // ---------- мастерская
        const M = 4.75, S1 = 7.95, ZB = -4.5, ZF = 2.85, FY = 0.3;
        B.frame({ x: M, z: 0, yaw: Math.PI / 2 }, () => roof({ c: 0, x0: -ZF - 0.55, x1: -ZB + 0.35, run: 3.6, yE: 4.3, yR: 6.3, e0: true, e1: true }));
        B.box('mplinth', (X1 + S1 + 0.2) / 2, FY / 2 - 0.2, (ZB + 4.2) / 2, S1 + 0.2 - X1, FY + 0.4, 4.2 - ZB, { uv: 0.303, t: 1.45 });
        for (const [x, z] of [[S1, ZF], [S1, -0.85], [S1, ZB], [X1 + 0.32, ZF]]) { wood([x, z === ZB ? 1.1 : FY, z], [x, 4.0, z], 0.32, 0.32, 1.1); if (z !== ZB) frus('mplinth', x, z, 0, FY + 0.38, 0.56, 0.56, 0.46, 0.46, { uv: 0.303, t: 1.9 }); }
        wood([S1, 4.12, ZB - 0.2], [S1, 4.12, ZF + 0.3], 0.28, 0.32, 1.12); wood([X1 + 0.32, 4.12, ZB], [X1 + 0.32, 4.12, ZF + 0.3], 0.26, 0.3, 1.1);
        for (const z of [ZF, -0.85, ZB]) {   // фермы
            wood([X1 + 0.2, 4.14, z], [S1 + 0.02, 4.14, z], 0.26, 0.3, 1.14); wood([M, 4.25, z], [M, 6.0, z], 0.22, 0.2, 1.05);
            for (const s of [-1, 1]) { wood([M + s * 1.9, 4.14, z + s * 0.006], [M, 5.72, z + s * 0.006], 0.16, 0.18, 1.0); if (s > 0 || z === ZF) wood([M + s * 3.2, 3.1, z], [M + s * 2.2, 4.14, z], 0.18, 0.2, 1.02); }
        }
        base(X1 + 0.02, S1 + 0.23, ZB - 0.24, ZB + 0.23, 1.25); B.box('plaster', (X1 + S1) / 2, 2.7, ZB - 0.03, S1 - X1, 3.04, 0.19, {});
        face('plaster', [[X1 + 0.1, 4.2, ZB - 0.12], [S1, 4.2, ZB - 0.12], [S1, 4.3, ZB - 0.12], [M, 6.08, ZB - 0.12], [X1 + 0.1, 4.2, ZB - 0.12]].slice(0, 4), [M, 5, 0]); face('plaster', [[X1 + 0.1, 4.2, ZB + 0.065], [S1, 4.2, ZB + 0.065], [S1, 4.3, ZB + 0.065], [M, 6.08, ZB + 0.065]], [M, 5, -20], { t: 0.8 });
        board('fgSign', M, 5.02, ZF + 0.17, 1.12, 0.84);
        B.frame({ x: 0, z: 0, yaw: Math.PI }, () => { frame(-ZB + 0.12, [-5.7, -3.45], 1.2, 4.1, -S1 - 0.14, -X1 - 0.02, [2.75, 1.36, 4.08], [[-S1, 1.36, -5.7, 2.75], [-X1 - 0.05, 1.36, -3.45, 2.75]]); frame(-ZB + 0.12, [-M], 4.08, 6.0, 0, 0, [], [[-M - 1.75, 4.08, -M, 5.55], [-M + 1.75, 4.08, -M, 5.55]]); });
        // ограда справа
        for (const z of [1.0, -2.6]) wood([S1 + 0.17, 0.1, z], [S1 + 0.17, 1.55, z], 0.22, 0.22, 1.0);
        for (let i = 0; i < 3; i++) plank(S1 + 0.17, 0.62 + i * 0.36, (ZB + ZF) / 2, 0.08, 0.26, ZF - ZB - 0.2, 2, i, { t: 0.95 });
        // горн: стол, устье с пилонами и аркой, кожух, труба сквозь крышу
        const GX = 5.75, GZ = -3.3;
        frus('mstone', GX, GZ, 0, 1.45, 2.9, 2.2, 2.7, 2.05, { uv: 0.851, t: SC }); B.box('mplinth', GX, 1.5, GZ, 2.86, 0.14, 2.2, { uv: 0.303, t: 1.8, bottom: true });
        for (const s of [-1, 1]) B.box('mstone', GX + s * 1.12, 2.1, GZ - 0.05, 0.44, 1.1, 1.9, { uv: 0.851, t: SC });
        B.box('raw', GX, 2.1, GZ - 0.86, 1.9, 1.15, 0.1, { t: [0.016, 0.012, 0.01] }); for (const s of [-1, 1]) B.box('raw', GX + s * 0.91, 2.1, GZ - 0.1, 0.03, 1.1, 1.7, { t: [0.03, 0.022, 0.018] });
        for (const s of [-1, 1]) bar('mplinth', [GX + s * 0.98, 2.42, GZ + 0.86], [GX + s * 0.38, 2.78, GZ + 0.86 + s * 0.006], 0.24, 0.26, { uv: 0.303, t: 1.9 }); bar('mplinth', [GX - 0.44, 2.8, GZ + 0.87], [GX + 0.44, 2.8, GZ + 0.87], 0.26, 0.26, { uv: 0.303, t: 2.0 });
        B.box('mstone', GX, 2.86, GZ - 0.05, 2.68, 0.42, 1.9, { uv: 0.851, t: SC, bottom: true });
        frus('mstone', GX, GZ - 0.05, 3.07, 2.1, 2.7, 1.96, 1.3, 1.2, { uv: 0.851, t: SC }); chimney(GX, GZ - 0.05, 5.1, 8.7, 1.2, 1.1);
        B.box('raw', GX, 1.6, GZ + 0.05, 1.7, 0.1, 1.4, { t: [0.02, 0.016, 0.014] });
        for (let i = 0; i < 16; i++) { const a = i * 2.4, r = 0.12 + (i % 5) * 0.12; bar(i % 3 ? 'raw' : 'flame', [GX + Math.cos(a) * r - 0.07, 1.68 + (i % 4) * 0.02, GZ + 0.05 + Math.sin(a) * r * 0.8], [GX + Math.cos(a) * r + 0.07, 1.69 + (i % 3) * 0.02, GZ + 0.08 + Math.sin(a) * r * 0.8], 0.15, 0.12, { t: i % 3 ? [0.05, 0.02, 0.012] : [0.9, 0.24, 0.04], ch: 0.04 }); }
        // меха слева от горна
        for (const s of [-1, 1]) plank(3.85, 1.35 + s * 0.2, GZ + 0.1, 1.0, 0.06, 0.8, 0, 2, { rz: s * 0.14 }); frus('cloth', 3.85, GZ + 0.1, 1.17, 0.36, 0.9, 0.7, 0.9, 0.7, { t: [0.09, 0.04, 0.02] }); bar('raw', [4.3, 1.4, GZ + 0.1], [4.75, 1.62, GZ + 0.1], 0.1, 0.1, { t: IR }); for (const s of [-1, 1]) wood([3.55 + (s > 0 ? 0.6 : 0), FY, GZ + 0.1], [3.55 + (s > 0 ? 0.6 : 0), 1.14, GZ + 0.1], 0.14, 0.5, 1.0);
        // наковальня на колоде
        const AX = 4.1, AZ = 1.6; B.cyl('mbeam', AX, FY - 0.05, AZ, 0.42, 0.38, 0.62, 12, { uv: 1.36, t: 0.85 }); B.cyl('mbeam', AX, FY + 0.565, AZ, 0.38, 0.0, 0.01, 12, { t: 0.7 });
        for (const y of [0.12, 0.44]) B.cyl('raw', AX, FY + y, AZ, 0.43 - y * 0.06, 0.43 - y * 0.06, 0.07, 12, { t: IR });
        const AY = FY + 0.57; frus('raw', AX, AZ, AY, 0.12, 0.56, 0.36, 0.5, 0.3, { t: IR }); frus('raw', AX, AZ, AY + 0.1, 0.2, 0.36, 0.2, 0.3, 0.17, { t: IR }); frus('raw', AX, AZ, AY + 0.28, 0.08, 0.3, 0.17, 0.66, 0.26, { t: IR }); B.box('raw', AX, AY + 0.42, AZ, 0.7, 0.14, 0.27, { t: [0.19, 0.2, 0.22], bottom: true });
        B.frame({ x: AX - 0.34, z: AZ, yaw: 0 }, () => { const n = 8, r = 0.12, y = AY + 0.42; for (let i = 0; i < n; i++) { const a = i / n * 6.2832, b = (i + 1) / n * 6.2832; face('raw', [[0, y + Math.sin(a) * r * 0.55, Math.cos(a) * r], [0, y + Math.sin(b) * r * 0.55, Math.cos(b) * r], [-0.42, y + 0.05, 0]], [-0.1, y, 0], { t: [0.17, 0.18, 0.2] }); } });
        wood([AX + 0.02, AY + 0.54, AZ - 0.05], [AX + 0.42, AY + 0.56, AZ + 0.2], 0.045, 0.045, 1.1, { ch: 0.012 }); bar('raw', [AX - 0.04, AY + 0.55, AZ + 0.02], [AX + 0.06, AY + 0.55, AZ - 0.13], 0.11, 0.11, { t: IR, ch: 0.02 });
        // верстак и инструменты у стены
        for (const [x, z] of [[1.75, -3.95], [3.0, -3.95], [1.75, -3.35], [3.0, -3.35]]) wood([x, FY, z], [x, 1.12, z], 0.13, 0.13, 1.0); for (let i = 0; i < 3; i++) plank(2.37, 1.16, -3.92 + i * 0.27, 1.6, 0.08, 0.262, 0, i + 1, { t: 0.95 });
        wood([1.55, 2.45, ZB + 0.14], [3.3, 2.45, ZB + 0.14], 0.08, 0.16, 1.05);
        for (let i = 0; i < 4; i++) { const x = 1.8 + i * 0.42, z = ZB + 0.24; wood([x, 1.75 + (i % 2) * 0.12, z], [x, 2.4, z], 0.05, 0.05, 1.1, { ch: 0.012 }); bar('raw', [x - 0.13, 2.38, z], [x + 0.13, 2.38, z], 0.1, 0.12, { t: IR, ch: 0.02 }); }
        // ---------- навес с дровами сзади
        const RZ = C - H, RE = -6.45;
        face('slate', [[X0 + 0.1, 4.45, RZ - 0.02], [0.9, 4.45, RZ - 0.02], [0.9, 3.4, RE], [X0 + 0.1, 3.4, RE]], [-3, 0, RZ]); face('mbeam', [[X0 + 0.1, 4.3, RZ - 0.02], [0.9, 4.3, RZ - 0.02], [0.9, 3.25, RE], [X0 + 0.1, 3.25, RE]], [-3, 20, RZ], { t: 0.5, uv: 1.36 });
        wood([X0 + 0.05, 3.32, RE], [0.95, 3.32, RE], 0.18, 0.24, 1.08); for (const x of [X0 + 0.12, 0.88]) wood([x, 4.38, RZ], [x, 3.32, RE], 0.16, 0.24, 1.05);
        for (const x of [X0 + 0.3, -3.4, 0.7]) { wood([x, 0.2, RE + 0.18], [x, 3.25, RE + 0.18], 0.22, 0.22, 1.08); frus('mplinth', x, RE + 0.18, -0.3, 0.66, 0.5, 0.5, 0.4, 0.4, { uv: 0.303, t: 1.9 }); }
        for (let r = 0; r < 4; r++) for (let i = 0; i < 9 - r; i++) { const x = -7.0 + r * 0.17 + i * 0.34; bar('mbeam', [x, 0.17 + r * 0.29, RZ - 0.3], [x, 0.17 + r * 0.29, RZ - 1.35 - ((i * 7 + r * 3) % 5) * 0.03], 0.32, 0.32, { ch: 0.1, uv: 1.36, t: 0.82, jit: 0.3 }); }
        const R = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        return { rects: [R(-7.9, 1.3, -4.75, 2.9), R(-7.7, 0.9, -6.45, -4.6), R(-7.95, -3.7, 2.8, 5.1), R(-3.85, -0.8, 2.8, 7.0), R(-0.9, 0.3, 2.8, 4.0), R(1.2, 8.1, -4.75, 4.15)], platform: null, w: 17, d: 13, h: 11, fires: [{ x: GX, y: 1.62, z: GZ + 0.05, size: 0.95, glow: 0.36 }] };
    }

    // ------------------------------------------------------------------ лавка травницы «Лунный лист» (2026-12-24): замена Meshy moonleaf_apothecary
    // Растения — атлас herbAtlas (temp_work/lib/town_tex/herb_atlas.webp, 1024²; сборка make_herb_atlas.py из моделей игры): карточки крест-накрест, как камыш.
    const HERB = {   // клетки атласа: x, y, w, h в пикселях
        dLav: [0, 0, 170, 256], dWhite: [170, 0, 170, 256], dGreen: [340, 0, 170, 256], dGold: [510, 0, 170, 256], dSage: [680, 0, 170, 256], dBlue: [850, 0, 170, 256],
        lav: [0, 256, 256, 256], white: [256, 256, 256, 256], leafy: [512, 256, 256, 256], violet: [768, 256, 256, 256],
        box: [0, 512, 512, 160], fern: [512, 512, 256, 160], heap: [768, 512, 256, 160], wicker: [0, 672, 320, 160], runner: [320, 672, 128, 160], cloth: [448, 672, 256, 160], clover: [704, 672, 160, 160], boxW: [864, 672, 160, 160],
        vine: [0, 832, 768, 192], sign: [768, 832, 256, 192]
    };
    /** Карточка из атласа: основание (низ, середина) в (x, y, z), поворот yaw; o.top — y задаёт верх (висит), o.lean — наклон верха вперёд (м), o.flip, o.u0/u1 — доля ширины клетки, o.one — одна сторона, o.n — нормаль. */
    function herbCard(B, cell, x, y, z, w, h, yaw, o) {
        o = o || {};
        const c = HERB[cell], b = B.buf('herb'), cs = Math.cos(yaw), sn = Math.sin(yaw), t = B.tint(o), e = 1.5, a0 = o.u0 || 0, a1 = o.u1 === undefined ? 1 : o.u1;
        let U0 = (c[0] + e + (c[2] - 2 * e) * a0) / 1024, U1 = (c[0] + e + (c[2] - 2 * e) * a1) / 1024; if (o.flip) { const q = U0; U0 = U1; U1 = q; }
        const V0 = 1 - (c[1] + c[3] - e) / 1024, V1 = 1 - (c[1] + e) / 1024, y0 = o.top ? y - h : y, L = o.lean || 0, n = o.n || [sn * 0.35, 0.9, cs * 0.35], N = B.N(n[0], n[1], n[2]);
        const P = [[-w / 2, 0, U0, V0], [w / 2, 0, U1, V0], [w / 2, 1, U1, V1], [-w / 2, 1, U0, V1]];
        for (const back of o.one ? [0] : [0, 1]) {   // обе стороны отдельными гранями с одной нормалью: изнанка листвы не чернеет
            const id = P.map(p => { const l = L * p[1], W = B.T(x + p[0] * cs + l * sn, y0 + p[1] * h, z - p[0] * sn + l * cs); return b.vert(W[0], W[1], W[2], N[0], N[1], N[2], p[2], p[3], t[0], t[1], t[2]); });
            if (back) b.i.push(id[0], id[2], id[1], id[0], id[3], id[2]); else b.i.push(id[0], id[1], id[2], id[0], id[2], id[3]);
        }
    }
    /** Мелочь для лавок (общая у лавки травницы и швеи): тело вращения, кусты, горшки, бутыли, корзины, бочки, цветочные ящики. K — craftKit. */
    function herbKit(B, K) {
        const { face, bar, wood, plank, IR } = K, rnd = () => B.rnd(), card = (...a) => herbCard(B, ...a);
        const CLAY = [[0.36, 0.15, 0.075], [0.3, 0.17, 0.1], [0.24, 0.2, 0.17], [0.42, 0.2, 0.1]];
        // ---------- мелочь: тело вращения, горшки, бутыли, корзины, бочки, пучки
        const lathe = (mat, x, z, y0, pr, seg, o) => {
            o = o || {}; const b = B.buf(mat), id = [], c = o.cell && HERB[o.cell], n = pr.length;
            for (let k = 0; k < n; k++) {
                const A = pr[Math.max(0, k - 1)], D = pr[Math.min(n - 1, k + 1)], dr = D[0] - A[0], dy = D[1] - A[1], l = Math.hypot(dr, dy) || 1, t = o.cols ? o.cols(k) : B.tint({ t: o.t === undefined ? 1 : o.t });
                for (let i = 0; i <= seg; i++) {
                    const a = i / seg * Math.PI * 2 + (o.a || 0), cs = Math.cos(a), sn = Math.sin(a), P = B.T(x + cs * pr[k][0], y0 + pr[k][1], z + sn * pr[k][0]), N = B.N(cs * dy / l, -dr / l, sn * dy / l);
                    id.push(b.vert(P[0], P[1], P[2], N[0], N[1], N[2], c ? (c[0] + 2 + (c[2] - 4) * (i / seg)) / 1024 : 0, c ? 1 - (c[1] + c[3] - 2 - (c[3] - 4) * k / (n - 1)) / 1024 : 0, t[0], t[1], t[2]));
                }
            }
            for (let k = 0; k < n - 1; k++) for (let i = 0; i < seg; i++) { const a = k * (seg + 1) + i, d = a + seg + 1; b.i.push(id[a], id[d], id[d + 1], id[a], id[d + 1], id[a + 1]); }
        };
        /** Куст: n скрещённых карточек. */
        const plant = (cell, x, y, z, w, h, n) => { const a0 = rnd() * 3.1; n = n || 3; for (let i = 0; i < n; i++) card(cell, x, y, z, w, h, a0 + i * Math.PI / n, { flip: rnd() < 0.5, jit: 0.16 }); };
        /** Глиняный горшок радиусом r с растением высотой h (w — ширина). */
        const pot = (x, y, z, r, cell, w, h, n) => {
            const ph = r * 1.5, t = CLAY[(rnd() * 4) | 0];
            lathe('raw', x, z, y, [[0, 0], [r * 0.68, 0], [r * 0.95, ph * 0.72], [r * 0.9, ph * 0.8], [r * 1.1, ph * 0.84], [r * 1.1, ph], [r * 0.9, ph], [r * 0.86, ph * 0.86], [0, ph * 0.86]], 10, { cols: k => k > 7 ? [0.05, 0.032, 0.02] : t });
            if (cell) plant(cell, x, y + ph * 0.8, z, w, h, n);
        };
        const GL = [[0.07, 0.3, 0.12], [0.2, 0.09, 0.42], [0.05, 0.18, 0.42], [0.4, 0.2, 0.03], [0.38, 0.05, 0.07], [0.12, 0.34, 0.32], [0.3, 0.34, 0.12]], EMP = [0.34, 0.42, 0.4];
        const BP = [[[0, 0], [0.085, 0], [0.115, 0.06], [0.1, 0.13], [0.035, 0.18], [0.032, 0.25], [0.045, 0.262], [0, 0.262]], [[0, 0], [0.07, 0], [0.075, 0.17], [0.06, 0.2], [0.03, 0.23], [0.03, 0.29], [0.042, 0.3], [0, 0.3]], [[0, 0], [0.12, 0], [0.09, 0.1], [0.04, 0.18], [0.032, 0.21], [0.032, 0.26], [0.045, 0.27], [0, 0.27]]];
        const bottle = (x, y, z, s, k) => {   // жидкость внизу, стекло горлышка, пробка
            const q = k === undefined ? (rnd() * 7) | 0 : k, c = GL[q], p = BP[(rnd() * 3) | 0], pr = p.map(v => [v[0] * s, v[1] * s]);
            lathe('potion', x, z, y, pr, 8, { cols: i => i < 4 ? c : EMP }); lathe('raw', x, z, y + pr[7][1] - 0.01, [[0.024 * s, 0], [0.028 * s, 0.045 * s], [0, 0.045 * s]], 6, { t: [0.3, 0.17, 0.08] });
        };
        const jar = (x, y, z, s) => { const t = CLAY[(rnd() * 4) | 0]; lathe('raw', x, z, y, [[0, 0], [0.09 * s, 0], [0.14 * s, 0.1 * s], [0.12 * s, 0.22 * s], [0.08 * s, 0.26 * s], [0.1 * s, 0.3 * s], [0.02 * s, 0.33 * s], [0, 0.33 * s]], 9, { cols: k => k > 4 ? [0.3, 0.24, 0.15] : t }); };
        const basket = (x, y, z, r, cell) => { lathe('herb', x, z, y, [[r * 0.74, 0], [r * 1.0, r * 0.85]], 12, { cell: 'wicker' }); lathe('raw', x, z, y + r * 0.8, [[r * 1.0, 0], [r * 1.08, 0.03], [r * 1.0, 0.07], [r * 0.9, 0.03], [0, 0.03]], 12, { cols: k => k > 3 ? [0.06, 0.05, 0.02] : [0.4, 0.24, 0.1] }); if (cell !== 'none') plant(cell || 'heap', x, y + r * 0.78, z, r * 2.3, r * 1.25, 3); };
        const barrel = (x, y, z, r, h) => {
            const q = 14, f = t => r * (0.86 + 0.2 * Math.sin(Math.PI * t)), a0 = rnd();
            for (let i = 0; i < q; i++) { const a = a0 + i / q * 6.2832, b2 = a0 + (i + 0.94) / q * 6.2832, g = 0.9 + rnd() * 0.3; for (let k = 0; k < 3; k++) { const t0 = k / 3, t1 = (k + 1) / 3, P = (an, t) => [x + Math.cos(an) * f(t), y + h * t, z + Math.sin(an) * f(t)]; face('raw', [P(a, t0), P(b2, t0), P(b2, t1), P(a, t1)], [x, y + h / 2, z], { t: [0.27 * g, 0.125 * g, 0.045 * g] }); } }
            lathe('raw', x, z, y, [[r * 0.84, 0.01], [r * 0.98, h * 0.5], [r * 0.84, h - 0.03], [0, h - 0.03]], q, { t: [0.06, 0.03, 0.014] });
            for (const t of [0.12, 0.34, 0.66, 0.88]) lathe('raw', x, z, y + h * t - 0.025, [[f(t) + 0.004, 0], [f(t) + 0.018, 0.004], [f(t) + 0.018, 0.046], [f(t) + 0.004, 0.05]], q, { t: IR });
        };
        /** Цветочный ящик под окном: верх ящика y, лицо стены z. */
        const winBox = (x, y, z, w) => {
            plank(x, y - 0.13, z + 0.32, w, 0.25, 0.05, 0, 1); for (const s of [-1, 1]) { plank(x + s * (w / 2 - 0.03), y - 0.13, z + 0.17, 0.05, 0.25, 0.28, 2, 3); wood([x + s * w * 0.32, y - 0.55, z + 0.02], [x + s * w * 0.32, y - 0.24, z + 0.26], 0.08, 0.09, 1.0); }
            B.box('raw', x, y - 0.16, z + 0.17, w - 0.06, 0.2, 0.27, { t: [0.05, 0.032, 0.02], bottom: true });
            const k = Math.min(1, w / 1.6), q = rnd() * (1 - k); card('box', x, y - 0.1, z + 0.26, w + 0.1, 0.44, 0, { u0: q, u1: q + k, lean: 0.12 }); card('box', x, y - 0.06, z + 0.12, w + 0.02, 0.46, 0, { u0: 1 - k, u1: 1, flip: true, lean: 0.03, t: 0.85 });
        };
        /** Подоконник под окном-картинкой mwinnf (центр окна y): тонкий брус поверх нарисованного. */
        const winSill = (y, d) => B.box('mbeam', 0, y - 0.41, (d || 0.11) / 2, 1.36, 0.165, d || 0.11, { bottom: true, uv: 1.36, ou: 0.5, t: 1.0 });
        /** Плоский ящик с белыми цветами строго между ставнями окна-картинки (проём 1.08 м), вынос 0.17 м. */
        const winBoxW = (y) => {
            const w = 1.06, d = 0.17, n = 3, c = (w - 0.03) / n; winSill(y, 0.05);
            B.box('mbeam', 0, y - 0.405, d / 2, w, 0.19, d, { bottom: true, uv: 1.36, ou: 0.5, ov: 0.11, t: 0.92 }); B.box('raw', 0, y - 0.307, d / 2, w - 0.05, 0.01, d - 0.05, { t: [0.04, 0.028, 0.018] });
            for (let i = 0; i < n; i++) { const q = (i - 1) * c; card('boxW', q, y - 0.33, d - 0.03, c, 0.3, 0, { flip: i % 2 > 0, lean: 0.03, t: 0.95 }); card('boxW', q, y - 0.32, 0.06, c, 0.33, 0, { flip: i % 2 < 1, t: 0.78 }); }
            for (const s of [-1, 1]) card('boxW', s * (w / 2 - 0.03), y - 0.33, 0.1, 0.13, 0.27, s * Math.PI / 2, { u0: 0.3, u1: 0.68, t: 0.88 });
        };
        /** Круглый валик от a до b радиусом r: гладкий бок и торцы (торец — свой цвет, на нём кружок сердцевины). */
        const tube = (mat, a, b, r, c, cap, n) => {
            const d = [0, 1, 2].map(i => b[i] - a[i]), L = Math.hypot(...d), e = d.map(v => v / L), p = Math.abs(e[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], X = (q, w) => [q[1] * w[2] - q[2] * w[1], q[2] * w[0] - q[0] * w[2], q[0] * w[1] - q[1] * w[0]];
            let u = X(p, e); const ul = Math.hypot(...u); u = u.map(v => v / ul); const v = X(e, u), bf = B.buf(mat), id = [], P = (o, k) => { const t = k / n * 6.28319, q = [0, 1, 2].map(i => u[i] * Math.cos(t) + v[i] * Math.sin(t)); return [q, o.map((w, i) => w + q[i] * r)]; };
            for (const o of [a, b]) for (let k = 0; k <= n; k++) { const [q, w] = P(o, k), W = B.T(...w), N = B.N(...q); id.push(bf.vert(W[0], W[1], W[2], N[0], N[1], N[2], k / n, 0, c[0], c[1], c[2])); }
            for (let k = 0; k < n; k++) { const g = n + 1; bf.i.push(id[k], id[k + 1], id[k + 1 + g], id[k], id[k + 1 + g], id[k + g]); }
            for (const [o, s] of [[a, -1], [b, 1]]) { const N = B.N(e[0] * s, e[1] * s, e[2] * s), q = []; for (let k = 0; k < n; k++) { const W = B.T(...P(o, k)[1]); q.push(bf.vert(W[0], W[1], W[2], N[0], N[1], N[2], 0, 0, cap[0], cap[1], cap[2])); } for (let k = 1; k < n - 1; k++) if (s > 0) bf.i.push(q[0], q[k], q[k + 1]); else bf.i.push(q[0], q[k + 1], q[k]); }
        };
        return { lathe, plant, pot, bottle, jar, basket, barrel, winBox, winBoxW, winSill, tube };
    }
    /** apothecary: лавка травницы. Фасад +Z: крыльцо, слева прилавок под тентом, справа открытая мастерская с котлом (живой огонь), сзади грядка. */
    function buildApothecary(B, cfg) {
        const K = craftKit(B), { face, frus, bar, wood, plate, roof, frame, plank, swin, dormer, awning, counter, board, hang, base, chimney, SC, IR } = K, { lathe, plant, pot, bottle, jar, basket, barrel, winBox } = herbKit(B, K);
        const C = -0.4, H = 3.5, X0 = -6.9, X1 = 2.9, YB = 1.0, YT = 6.3, YM = 3.95, YR = 11.1, zf = C + H, PX = -0.6, rnd = () => B.rnd(), card = (...a) => herbCard(B, ...a);
        const DR = ['dLav', 'dWhite', 'dGreen', 'dGold', 'dSage', 'dBlue'];
        /** Верёвка с пучками вдоль X рамки (провисает на sag); k0 — с какого пучка начинать. */
        const string = (x0, x1, y, z, n, h, k0) => {
            const f = t => y - 0.1 * Math.sin(Math.PI * t), P = t => [x0 + (x1 - x0) * t, f(t), z];
            for (let i = 0; i < 6; i++) bar('raw', P(i / 6), P((i + 1) / 6), 0.022, 0.022, { t: [0.42, 0.31, 0.17], ch: 0.005, caps: false });
            for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, p = P(t), c = DR[(i * 5 + (k0 || 0)) % 6], q = h * (0.9 + rnd() * 0.22), a = rnd() * 0.7 - 0.35; for (const s of [0, 1]) card(c, p[0], p[1] + 0.03, z, q * 0.664, q, a + s * Math.PI / 2, { top: true, flip: rnd() < 0.5, jit: 0.14 }); }
        };
        // ---------- дом
        base(X0 - 0.12, X1 + 0.1, C - H - 0.12, C + H + 0.12, YB);
        B.box('plaster', (X0 + X1) / 2, (YB - 0.05 + YT) / 2, C, X1 - X0, YT - YB + 0.05, 2 * H, {});
        for (const x of [X0, X1]) face('plaster', [[x, YT, C - H], [x, YT, C + H], [x, YR - 0.2, C]], [(X0 + X1) / 2, 7, C]);
        roof({ c: C, x0: X0 - 0.35, x1: X1 + 0.35, run: 4.1, yE: 5.95, yR: YR, e0: true, e1: true });
        const TOP = YT - 0.12, A0 = X0 + 0.12, A1 = X1 - 0.12, P0 = PX - 1.75, P1 = PX + 1.75;
        B.frame({ x: 0, z: C, yaw: 0 }, () => {
            frame(H, [A0, P0, P1, A1], YB, YT, X0 - 0.05, X1 + 0.05, [TOP, YM], [[A0, YM, A0 + 0.85, TOP], [P0, YM, P0 - 0.85, TOP]]);
            const wl = (A0 + P0) / 2, wr = (P1 + A1) / 2;
            swin(wl, 5.12, H, 0.95, 0.95); winBox(wl, 4.62, H, 1.25); swin(wr, 5.12, H, 0.72, 0.95, false); winBox(wr, 4.62, H, 1.02);
            swin(wl, 2.45, H, 0.95, 0.95);
            dormer(PX, H + 0.3, 0.35, 1.25, 6.35, 8.0, 9.75, 7.38, 0.95, 1.0); winBox(PX, 6.84, H + 0.3, 1.5);
        });
        B.frame({ x: 0, z: C, yaw: Math.PI }, () => {   // тыл: пролёты зеркальны относительно середины дома (x = 2 в рамке)
            const M = 2, a = -A1, b = -A0, q = 1.55;
            frame(H, [a, M - q, M + q, b], YB, YT, -X1 - 0.05, -X0 + 0.05, [TOP, YM], [[a, YM, M - q, TOP], [b, YM, M + q, TOP]]);
            swin(M, 5.1, H, 0.95, 0.95); swin((a + M - q) / 2, 2.55, H, 0.85, 0.95); swin((b + M + q) / 2, 2.55, H, 0.85, 0.95);
        });
        B.frame({ x: 0, z: C, yaw: -Math.PI / 2 }, () => {   // левый торец: труба по середине
            frame(-X0, [-H + 0.12, H - 0.12], YB, YT, -H - 0.05, H + 0.05, [YT, YM], [[-H + 0.12, YM, -1.4, YT], [H - 0.12, YM, 1.4, YT], [-H + 0.12, YM, -1.4, YB + 0.1], [H - 0.12, YM, 1.4, YB + 0.1]]);
        });
        frus('mstone', X0 - 0.4, C, -0.4, 5.2, 1.5, 2.7, 1.4, 2.5, { uv: 0.851, t: SC }); frus('mstone', X0 - 0.4, C, 4.8, 1.2, 1.4, 2.5, 1.25, 1.5, { uv: 0.851, t: SC }); chimney(X0 - 0.4, C, 6.0, 12.4, 1.25, 1.5);
        B.frame({ x: 0, z: C, yaw: Math.PI / 2 }, () => {   // правый фронтон
            frame(X1, [0], YT, 10.5, -2.08, 2.08, [8.2], [[-1.7, 8.2, 0, 10.0], [1.7, 8.2, 0, 10.0]]); wood([-H - 0.05, YT, X1 + 0.065], [H + 0.05, YT, X1 + 0.065], 0.2, 0.26, 1.12);
            for (const s of [-1, 1]) wood([s * 1.75, YT, X1 + 0.04], [s * 1.75, 8.2, X1 + 0.04], 0.2, 0.18, 1.0);
        });
        // ---------- крыльцо
        const PZ = zf + 1.35;
        base(PX - 1.5, PX + 1.5, zf, PZ, 0.97); B.box('mplinth', PX, 0.98, (zf + PZ) / 2, 3.1, 0.08, PZ - zf + 0.1, { uv: 0.303, t: 1.9, bottom: true });
        for (let i = 0; i < 4; i++) B.box('mplinth', PX, (0.8 - i * 0.2 - 0.4) / 2, PZ + 0.05 + (i + 0.5) * 0.44, 2.5 + i * 0.02, 0.8 - i * 0.2 + 0.4, 0.46, { uv: 0.303, t: 1.75 + (i % 2) * 0.15 });
        B.sign('mdoor', PX, 2.24, zf + 0.07, 1.45, 2.44);
        for (const s of [-1, 1]) {
            wood([PX + s * 0.85, 1.0, zf + 0.1], [PX + s * 0.85, 3.55, zf + 0.1], 0.24, 0.26); wood([PX + s * 1.36, 1.0, PZ - 0.2], [PX + s * 1.36, 3.75, PZ - 0.2], 0.24, 0.24, 1.1);
            wood([PX + s * 1.36, 3.67, zf], [PX + s * 1.36, 3.67, PZ + 0.1], 0.2, 0.24, 1.08); wood([PX + s * 1.3, 2.95, PZ - 0.2], [PX + s * 0.65, 3.6, PZ - 0.2], 0.15, 0.17, 1.0);
            for (const y of [1.4, 1.8]) wood([PX + s * 1.36, y, zf + 0.1], [PX + s * 1.36, y, PZ - 0.25], 0.09, 0.12, 1.0);
        }
        wood([PX - 1.02, 3.57, zf + 0.12], [PX + 1.02, 3.57, zf + 0.12], 0.28, 0.26, 1.12); wood([PX - 1.5, 3.67, PZ - 0.2], [PX + 1.5, 3.67, PZ - 0.2], 0.28, 0.26, 1.12);
        B.frame({ x: PX, z: 0, yaw: Math.PI / 2 }, () => roof({ c: 0, x0: -PZ - 0.25, x1: -zf + 0.05, run: 1.85, yE: 3.6, yR: 5.1, e0: true, tails: false }));
        face('plaster', [[PX - 1.45, 3.77, PZ - 0.2], [PX + 1.45, 3.77, PZ - 0.2], [PX, 4.9, PZ - 0.2]], [PX, 4.0, 0]); wood([PX, 3.75, PZ - 0.16], [PX, 4.75, PZ - 0.16], 0.18, 0.16);
        // ---------- прилавок под тентом
        const TX = (A0 + P0) / 2 - 0.02, TZ = 5.0;
        awning(-6.85, -2.42, zf + 0.06, 3.76, 5.75, 3.0, [-6.65, -2.62], 0.5, 2);
        counter(TX - 1.65, TX + 1.65, TZ, 0.8, 1.0);
        card('runner', TX, 0.42, TZ + 0.52, 0.52, 0.64, 0, { one: true, n: [0, 0.2, 0.98] }); face('raw', [[TX - 0.26, 1.045, TZ - 0.1], [TX + 0.26, 1.045, TZ - 0.1], [TX + 0.26, 1.045, TZ + 0.52], [TX - 0.26, 1.045, TZ + 0.52]], [TX, 0, TZ], { t: [0.004, 0.078, 0.287] });
        for (let i = 0; i < 12; i++) { const x = TX - 1.45 + i * 0.262; if (Math.abs(x - TX) > 0.24) bottle(x, 1.04, TZ - 0.2 + (i % 2) * 0.22, 0.95 + rnd() * 0.45); }
        plant('heap', TX - 1.1, 1.03, TZ + 0.24, 0.62, 0.26, 2); plant('heap', TX + 0.95, 1.03, TZ + 0.26, 0.7, 0.28, 2); jar(TX + 1.45, 1.04, TZ + 0.2, 1.1); pot(TX, 1.045, TZ - 0.18, 0.12, 'clover', 0.42, 0.4, 2);
        string(-6.55, -2.72, 2.86, 5.62, 8, 0.72, 0); string(-6.6, -2.5, 3.5, zf + 0.75, 7, 0.78, 3);
        hang('apSign', -6.62, 5.62, zf, 1.9);
        basket(-7.35, 0, 5.35, 0.42); basket(-7.3, 0, 4.35, 0.34, 'lav'); pot(TX + 0.4, 0, zf + 0.5, 0.22, 'fern', 0.9, 0.6); pot(TX - 1.3, 0, zf + 0.5, 0.24, 'leafy', 0.8, 0.85);
        // ---------- у крыльца
        barrel(1.72, 0, zf + 0.6, 0.36, 0.92); pot(1.72, 0.9, zf + 0.6, 0.24, 'white', 1.05, 1.0);
        pot(1.3, 0, zf + 1.35, 0.22, 'lav', 0.85, 0.85); pot(2.1, 0, zf + 1.3, 0.2, 'fern', 0.85, 0.55); pot(2.45, 0, zf + 0.55, 0.21, 'violet', 0.7, 0.75);
        pot(PX + 1.12, 1.02, zf + 0.45, 0.14, 'clover', 0.45, 0.45, 2); pot(PX - 1.12, 1.02, zf + 0.45, 0.14, 'lav', 0.45, 0.5, 2); barrel(-2.32, 0, PZ + 0.9, 0.26, 0.6); plant('violet', -2.32, 0.52, PZ + 0.9, 0.7, 0.68);
        // ---------- мастерская: односкатный навес у правого торца
        const S1 = 8.2, ZB = C - H + 0.05, ZF = 2.55, FY = 0.28, YH = 5.72, YL = 4.1, SX = S1 + 0.42, sl = (YH - YL) / (SX - X1), ry = x => YH - (x - X1) * sl, z0 = ZB - 0.3, z1 = ZF + 0.4;
        B.box('mplinth', (X1 + S1 + 0.25) / 2, FY / 2 - 0.2, (ZB - 0.1 + ZF + 0.45) / 2, S1 + 0.25 - X1, FY + 0.4, ZF + 0.55 - ZB, { uv: 0.303, t: 1.45 });
        B.box('mplinth', 4.5, -0.13, ZF + 0.75, 2.2, 0.54, 0.6, { uv: 0.303, t: 1.7 });
        face('slate', [[X1, YH, z0], [X1, YH, z1], [SX, YL, z1], [SX, YL, z0]], [5, 0, 0]); face('mbeam', [[X1, YH - 0.17, z0], [X1, YH - 0.17, z1], [SX, YL - 0.17, z1], [SX, YL - 0.17, z0]], [5, 20, 0], { t: 0.5, uv: 1.36 });
        wood([SX, YL - 0.08, z0 + 0.02], [SX, YL - 0.08, z1 - 0.02], 0.14, 0.22, 1.05); for (const z of [z0, z1]) wood([X1 + 0.05, YH - 0.08, z], [SX + 0.05, YL - 0.08 - 0.02, z], 0.2, 0.32, 1.1); wood([X1 + 0.1, YH + 0.04, z0 - 0.06], [X1 + 0.1, YH + 0.04, z1 + 0.06], 0.2, 0.18, 1.05);
        const BY = 3.72, IX = X1 + 0.24;
        for (const [x, z] of [[S1, ZF], [S1, (ZF + ZB) / 2], [S1, ZB], [IX, ZF], [IX, ZB]]) { wood([x, z === ZB ? 1.0 : FY, z], [x, BY, z], 0.32, 0.32, 1.1); if (z !== ZB) frus('mplinth', x, z, 0, FY + 0.38, 0.56, 0.56, 0.46, 0.46, { uv: 0.303, t: 1.9 }); }
        wood([S1, BY, z0 + 0.1], [S1, BY, z1 - 0.1], 0.28, 0.3, 1.12);
        for (const z of [ZF, (ZF + ZB) / 2, ZB]) {
            wood([X1 + 0.02, BY + 0.02, z], [S1 + 0.02, BY + 0.02, z], 0.24, 0.28, 1.14); wood([IX, BY, z], [IX, ry(IX) - 0.2, z], 0.22, 0.2, 1.05); wood([5.6, BY, z], [5.6, ry(5.6) - 0.2, z], 0.18, 0.2, 1.05);
            if (z !== ZB) { wood([S1, 2.85, z], [S1 - 0.85, BY, z], 0.17, 0.19, 1.02); if (z === ZF) wood([IX, 2.85, z], [IX + 0.85, BY, z], 0.17, 0.19, 1.02); }
        }
        for (const [z, a, b] of [[ZF, 2.85, ZF - 0.85], [ZB, 2.85, ZB + 0.85]]) wood([S1 + 0.004, a, z], [S1 + 0.004, BY, b], 0.17, 0.19, 1.02);
        // задняя стенка: снаружи цоколь и каркас, внутри доски и полки с зельями
        base(X1 + 0.02, S1 + 0.2, ZB - 0.2, ZB + 0.18, 1.12); B.box('plaster', (X1 + S1) / 2, 2.4, ZB, S1 - X1, 2.64, 0.18, {});
        face('plaster', [[X1 + 0.05, BY, ZB - 0.02], [S1, BY, ZB - 0.02], [S1, ry(S1) - 0.16, ZB - 0.02], [X1 + 0.05, ry(X1) - 0.16, ZB - 0.02]], [5, 4, 0]); face('plaster', [[X1 + 0.05, BY, ZB + 0.02], [S1, BY, ZB + 0.02], [S1, ry(S1) - 0.16, ZB + 0.02], [X1 + 0.05, ry(X1) - 0.16, ZB + 0.02]], [5, 4, -20], { t: 0.8 });
        const XM = (S1 + IX) / 2;
        B.frame({ x: 0, z: 0, yaw: Math.PI }, () => frame(-ZB + 0.08, [-XM], 1.1, BY, -S1 - 0.12, -X1 - 0.12, [1.24], [[-S1, 1.24, -XM, BY], [-IX, 1.24, -XM, BY]]));
        for (let i = 0; i < 8; i++) plank(IX + 0.47 + i * 0.584, 1.97, ZB + 0.12, 0.575, 3.36, 0.05, 1, i, { t: 0.7 });
        for (let r = 0; r < 4; r++) {
            const y = 1.2 + r * 0.58; plank(XM, y, ZB + 0.32, S1 - IX - 0.34, 0.06, 0.36, 0, r + 1, { t: 0.95 }); for (const x of [IX + 0.5, XM, S1 - 0.5]) wood([x, y - 0.24, ZB + 0.16], [x, y - 0.04, ZB + 0.4], 0.07, 0.08, 1.0);
            for (let i = 0; i < 15; i++) { const x = IX + 0.42 + i * 0.295, q = (i * 7 + r * 5) % 11; if (q === 3) continue; if (q === 6 || q === 1) jar(x, y + 0.03, ZB + 0.32, 1.0 + rnd() * 0.25); else if (q === 9 && r < 3) pot(x, y + 0.03, ZB + 0.33, 0.09, ['fern', 'clover', 'leafy'][r], 0.34, 0.3, 2); else bottle(x, y + 0.03, ZB + 0.3 + rnd() * 0.08, 1.0 + rnd() * 0.4); }
        }
        // рабочий стол
        const WX = 5.0, WZ = -0.75;
        for (const s of [-1, 1]) { for (const q of [-1, 1]) wood([WX + s * 1.0, FY, WZ + q * 0.36], [WX + s * 1.0, FY + 0.86, WZ + q * 0.36], 0.15, 0.15, 1.0); wood([WX + s * 1.0, FY + 0.3, WZ - 0.36], [WX + s * 1.0, FY + 0.3, WZ + 0.36], 0.1, 0.12, 1.0); }
        wood([WX - 1.0, FY + 0.3, WZ], [WX + 1.0, FY + 0.3, WZ], 0.12, 0.12, 1.0); for (let i = 0; i < 3; i++) plank(WX, FY + 0.9, WZ + (i - 1) * 0.33, 2.5, 0.08, 0.32, 0, i + 2, { t: 0.95 });
        const TY = FY + 0.945;
        for (const s of [-1, 1]) B.box('raw', WX - 0.1 + s * 0.16, TY + 0.035, WZ + 0.12, 0.32, 0.03, 0.42, { t: [0.62, 0.52, 0.34], rz: s * 0.1 }); B.box('raw', WX - 0.1, TY + 0.008, WZ + 0.12, 0.7, 0.02, 0.48, { t: [0.16, 0.05, 0.03] });   // раскрытая книга
        for (const s of [-1, 1]) for (let i = 0; i < 6; i++) B.box('raw', WX - 0.1 + s * 0.16, TY + 0.054, WZ - 0.03 + i * 0.055, 0.22, 0.004, 0.012, { t: [0.16, 0.1, 0.06], rz: s * 0.1 });
        lathe('raw', WX + 0.72, WZ + 0.12, TY, [[0, 0], [0.09, 0], [0.07, 0.04], [0.13, 0.12], [0.15, 0.2], [0.125, 0.2], [0.08, 0.1], [0, 0.09]], 12, { t: [0.4, 0.4, 0.38] }); bar('raw', [WX + 0.72, TY + 0.1, WZ + 0.12], [WX + 0.9, TY + 0.36, WZ + 0.02], 0.045, 0.045, { t: [0.46, 0.45, 0.42], ch: 0.012 });   // ступка с пестиком
        bottle(WX - 0.75, TY, WZ + 0.2, 1.5, 0); bottle(WX - 0.98, TY, WZ - 0.05, 1.2, 1); bottle(WX - 0.55, TY, WZ - 0.25, 1.1, 5); plant('heap', WX + 0.25, TY - 0.01, WZ - 0.24, 0.75, 0.3, 2); jar(WX + 1.05, TY, WZ - 0.2, 1.1);
        basket(WX - 0.4, FY, WZ - 0.05, 0.27); basket(WX + 0.45, FY, WZ + 0.05, 0.25, 'lav');
        // очаг с котлом
        const GX = 7.15, GZ = 1.35, GY = FY + 0.72;
        frus('mstone', GX, GZ, 0, GY - 0.08, 1.62, 1.62, 1.5, 1.5, { uv: 0.851, t: SC }); B.box('mplinth', GX, GY - 0.03, GZ, 1.66, 0.14, 1.66, { uv: 0.303, t: 1.8, bottom: true });
        for (let i = 0; i < 10; i++) { const a = i / 10 * 6.2832; frus('mplinth', GX + Math.cos(a) * 0.62, GZ + Math.sin(a) * 0.62, GY + 0.03, 0.15 + (i % 3) * 0.03, 0.26, 0.22, 0.2, 0.16, { uv: 0.303, t: 1.3 + (i % 2) * 0.3 }); }
        for (let i = 0; i < 12; i++) { const a = i * 2.4, r = 0.1 + (i % 4) * 0.09, x = GX + Math.cos(a) * r, z = GZ + Math.sin(a) * r; bar(i % 3 ? 'raw' : 'flame', [x - 0.06, GY + 0.08, z], [x + 0.06, GY + 0.09, z + 0.03], 0.13, 0.1, { t: i % 3 ? [0.05, 0.02, 0.012] : [0.9, 0.24, 0.04], ch: 0.03 }); }
        const KY = GY + 0.3, BLK = [0.05, 0.053, 0.06];
        lathe('iron', GX, GZ, KY, [[0, 0], [0.24, 0.02], [0.46, 0.14], [0.56, 0.34], [0.54, 0.55], [0.45, 0.68], [0.5, 0.75], [0.53, 0.79], [0.47, 0.8], [0.42, 0.7], [0.42, 0.62]], 20, { t: BLK });
        lathe('potion', GX, GZ, KY + 0.66, [[0.44, 0], [0.2, 0.012], [0, 0.015]], 20, { t: [0.1, 0.5, 0.12] }); for (let i = 0; i < 7; i++) { const a = i * 2.4, r = 0.06 + i * 0.045, q = 0.035 + (i % 3) * 0.018; lathe('potion', GX + Math.cos(a) * r, GZ + Math.sin(a) * r, KY + 0.665, [[q, 0], [q * 0.72, q * 0.7], [0, q]], 7, { t: [0.22, 0.72, 0.2] }); }
        for (let i = 0; i < 3; i++) { const a = i * 2.094 + 0.5; bar('iron', [GX + Math.cos(a) * 0.4, KY + 0.12, GZ + Math.sin(a) * 0.4], [GX + Math.cos(a) * 0.5, GY + 0.04, GZ + Math.sin(a) * 0.5], 0.08, 0.08, { t: BLK, ch: 0.02 }); }
        for (const s of [-1, 1]) { const x = GX + s * 0.56; bar('iron', [x, KY + 0.56, GZ - 0.12], [x + s * 0.1, KY + 0.62, GZ - 0.1], 0.04, 0.04, { t: BLK }); bar('iron', [x + s * 0.1, KY + 0.62, GZ - 0.12], [x + s * 0.1, KY + 0.62, GZ + 0.12], 0.04, 0.04, { t: BLK }); bar('iron', [x, KY + 0.56, GZ + 0.12], [x + s * 0.1, KY + 0.62, GZ + 0.1], 0.04, 0.04, { t: BLK }); }
        wood([GX - 0.1, KY + 0.6, GZ + 0.05], [GX - 0.62, KY + 1.28, GZ - 0.3], 0.05, 0.05, 1.1, { ch: 0.014 });   // мешалка
        // ограда справа, пучки, полотно, растения
        for (let i = 0; i < 3; i++) wood([S1, FY + 0.32 + i * 0.36, ZB + 0.1], [S1, FY + 0.32 + i * 0.36, GZ - 0.75], 0.09, 0.14, 1.0); for (const z of [-2.2, 0.55]) wood([S1 + 0.004, FY, z], [S1 + 0.004, FY + 1.16, z], 0.18, 0.18, 1.02);
        string(IX + 0.35, S1 - 0.35, 3.52, ZF, 8, 0.78, 1); B.frame({ x: S1, z: 0, yaw: Math.PI / 2 }, () => string(-0.35, 3.6, 3.5, 0, 7, 0.74, 4)); string(IX + 0.35, S1 - 0.35, 3.54, (ZF + ZB) / 2, 7, 0.7, 2);
        B.frame({ x: S1 + 0.17, z: 0, yaw: Math.PI / 2 }, () => card('cloth', -1.35, BY - 0.02, 0, 1.7, 1.06, 0, { top: true, n: [0, 0.35, 0.93], lean: -0.03 }));
        barrel(IX + 0.35, FY, ZF - 0.75, 0.3, 0.72); plant('leafy', IX + 0.35, FY + 0.64, ZF - 0.75, 0.95, 0.85); barrel(S1 - 0.55, FY, -2.9, 0.32, 0.8); pot(S1 - 0.55, FY + 0.78, -2.9, 0.19, 'fern', 0.75, 0.5);
        pot(6.05, FY, ZF - 0.1, 0.2, 'white', 0.75, 0.75); pot(IX + 0.35, FY, -2.75, 0.26, 'violet', 0.85, 0.85);
        // ---------- сзади: грядка с травами и вьюнок на стенке мастерской
        const Q0 = -6.6, Q1 = 2.6, QZ = C - H - 0.75, QH = 0.42;
        for (const s of [-1, 1]) for (const k of [0, 1]) plank((Q0 + Q1) / 2, 0.12 + k * 0.2, QZ + s * 0.52, Q1 - Q0, 0.19, 0.07, 0, k + (s > 0 ? 2 : 0)); for (const x of [Q0, Q1]) for (const k of [0, 1]) plank(x, 0.12 + k * 0.2, QZ, 0.07, 0.19, 1.04, 2, k + 1);
        for (const x of [Q0, -3.53, -0.47, Q1]) for (const s of [-1, 1]) wood([x, -0.1, QZ + s * 0.54], [x, 0.5, QZ + s * 0.54], 0.13, 0.13, 1.0);
        B.box('raw', (Q0 + Q1) / 2, QH / 2 - 0.12, QZ, Q1 - Q0 - 0.06, QH, 0.98, { t: [0.05, 0.032, 0.02] });
        const BED = ['lav', 'lav', 'fern', 'white', 'violet', 'leafy', 'lav', 'white', 'fern', 'violet', 'leafy', 'lav'];
        BED.forEach((c, i) => { const x = Q0 + 0.5 + i * (Q1 - Q0 - 1.0) / 11, f = c === 'fern'; plant(c, x, 0.28, QZ + (i % 2 ? 0.2 : -0.18), f ? 0.95 : 0.85, f ? 0.6 : 0.8 + rnd() * 0.12); });
        B.frame({ x: XM, z: ZB - 0.24, yaw: Math.PI }, () => { card('vine', 0, BY - 0.05, 0.04, 5.2, 1.3, 0, { top: true, n: [0, 0.5, 0.86], lean: -0.02 }); });
        const R = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        return { rects: [R(-7.0, 3.0, -4.05, 3.25), R(-8.05, -6.9, -1.8, 1.0), R(-6.7, 2.7, -5.25, -4.0), R(2.9, 8.45, -4.1, 3.1), R(-7.75, -2.5, 3.1, 5.75), R(-2.6, 0.95, 3.1, 6.3), R(0.9, 2.7, 3.1, 4.75)], platform: null, w: 18, d: 12, h: 12.5, fires: [{ x: GX, y: GY + 0.06, z: GZ, size: 0.6, glow: 0.4 }] };
    }

    // ------------------------------------------------------------------ лавка портного «Лунная нить» (2026-12-24): замена Meshy moonlit_tailor
    /** tailor: лавка швеи. Фасад +Z: дверь со ступенями, слева прилавок под сине-кремовым тентом и манекен, справа навес с ткацким станком и красильными чанами, сзади сушка тканей. */
    function buildTailor(B, cfg) {
        const K = craftKit(B), { face, frus, bar, wood, plate, roof, frame, plank, swin, dormer, awning, counter, board, hang, base, chimney, SC, IR } = K, { lathe, plant, pot, barrel, basket, winBox, tube } = herbKit(B, K);
        const C = -0.3, H = 2.95, X0 = -4.5, X1 = 2.9, YB = 0.8, YT = 4.1, YR = 7.9, zf = C + H, PX = -0.1, rnd = () => B.rnd();
        // цвета тканей (линейные): синий знамён, кремовый, фиолетовый, бордо, бирюза, охра, светло-синий
        const BLUE = [0.012, 0.1, 0.36], CREAM = [0.62, 0.52, 0.34], VIO = [0.12, 0.05, 0.27], RED = [0.33, 0.035, 0.035], TEAL = [0.02, 0.2, 0.2], OCH = [0.42, 0.22, 0.035], SKY = [0.12, 0.28, 0.5], CL = [BLUE, CREAM, VIO, RED, TEAL, OCH, SKY];
        /** Рулон ткани от a до b диаметром d: ткань с тёмным торцом, внутри деревянная сердцевина. */
        const roll = (a, b, d, c) => {
            const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), e = [0, 1, 2].map(i => (b[i] - a[i]) / L), q = (p, k) => p.map((v, i) => v + e[i] * k), g = 0.92 + rnd() * 0.16;
            tube('cloth', a, b, d / 2, c.map(v => v * g), c.map(v => v * 0.6), 14); tube('raw', q(a, -0.02), q(b, 0.02), d * 0.17, [0.4, 0.26, 0.13], [0.5, 0.36, 0.2], 8);
        };
        /** Свисающее полотно на грани +Z рамки: верх y, складки, обе стороны; c2 — цвет каймы снизу. */
        const sheet = (x, y, z, w, h, c, o) => {
            o = o || {}; const nx = Math.max(4, Math.round(w * 7)), VS = [0, 0.25, 0.5, 0.75].concat(o.c2 ? [0.9, 0.9, 1] : [1]), ny = VS.length - 1, b = B.buf('cloth'), f = o.f || 9, ph = x * 3 + z, amp = o.amp || 0.075, g = 0.85 + rnd() * 0.3;
            for (const s of [1, -1]) {
                const id = [];
                for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
                    const u = i / nx, v = VS[j], k = amp * (0.25 + 0.75 * v), a = u * w * f + ph + v * 0.6, dd = Math.cos(a) * k * f, l = Math.hypot(1, dd), P = B.T(x + (u - 0.5) * w * (1 - 0.05 * v), y - v * h - (j === ny ? 0.02 * Math.sin(a * 0.5) : 0), z + Math.sin(a) * k + s * 0.004), N = B.N(-dd / l * s, 0, s / l), t = o.c2 && j > 4 ? o.c2 : c, m = g * (0.8 + 0.24 * Math.sin(a));
                    id.push(b.vert(P[0], P[1], P[2], N[0], N[1], N[2], u * w * 0.5, v * h * 0.5, t[0] * m, t[1] * m, t[2] * m));
                }
                for (let j = 0; j < ny; j++) if (VS[j] !== VS[j + 1]) for (let i = 0; i < nx; i++) { const a = id[j * (nx + 1) + i], q = a + 1, d = a + nx + 1, e = d + 1; if (s > 0) b.i.push(a, d, e, a, e, q); else b.i.push(a, e, d, a, q, e); }
            }
        };
        /** Стопка сложенной ткани. */
        const stack = (x, y, z, w, d, n, k) => { for (let i = 0; i < n; i++) { const c = CL[(k + i * 3) % 7], h = 0.055 + (i % 2) * 0.012, s = 1 - rnd() * 0.12; bar('cloth', [x - w * s / 2, y + h / 2 + i * 0.062, z], [x + w * s / 2, y + h / 2 + i * 0.062, z], d * s, h, { t: c, ch: 0.022 }); } };
        const spool = (x, y, z, c, s) => { lathe('raw', x, z, y, [[0, 0], [0.05 * s, 0], [0.05 * s, 0.015 * s], [0.03 * s, 0.02 * s]], 9, { t: [0.4, 0.22, 0.09] }); lathe('cloth', x, z, y + 0.02 * s, [[0.032 * s, 0], [0.047 * s, 0.02 * s], [0.047 * s, 0.09 * s], [0.032 * s, 0.11 * s]], 9, { t: c }); lathe('raw', x, z, y + 0.13 * s, [[0.03 * s, 0], [0.05 * s, 0.004 * s], [0.05 * s, 0.018 * s], [0, 0.018 * s]], 9, { t: [0.4, 0.22, 0.09] }); };
        // ---------- дом
        base(X0 - 0.12, X1 + 0.1, C - H - 0.12, C + H + 0.12, YB);
        B.box('plaster', (X0 + X1) / 2, (YB - 0.05 + YT) / 2, C, X1 - X0, YT - YB + 0.05, 2 * H, {});
        for (const x of [X0, X1]) face('plaster', [[x, YT, C - H], [x, YT, C + H], [x, YR - 0.2, C]], [(X0 + X1) / 2, 5, C]);
        roof({ c: C, x0: X0 - 0.35, x1: X1 + 0.35, run: 3.5, yE: 3.8, yR: YR, e0: true, e1: true });
        chimney(X1 - 0.75, C, 6.4, 9.2, 1.0, 1.1);
        const TOP = YT - 0.12, A0 = X0 + 0.12, A1 = X1 - 0.12, P0 = PX - 0.95, P1 = PX + 0.95, WL = (A0 + P0) / 2, WR = (P1 + A1) / 2;
        B.frame({ x: 0, z: C, yaw: 0 }, () => {
            frame(H, [A0, P0, P1, A1], YB, YT, X0 - 0.05, X1 + 0.05, [TOP], [[A0, 3.2, A0 + 0.75, TOP], [P0, 3.2, P0 - 0.75, TOP]]);
            wood([X0 - 0.05, 1.42, H + 0.065], [P0, 1.42, H + 0.065], 0.2, 0.2, 1.1); wood([P1, 1.42, H + 0.065], [X1 + 0.05, 1.42, H + 0.065], 0.2, 0.2, 1.1);
            swin(WL, 2.42, H, 1.0, 1.05); swin(WR, 2.5, H, 0.8, 1.1, false); winBox(WR, 1.92, H, 1.15);
            dormer(PX, H + 0.2, 0.3, 1.15, 4.15, 5.35, 6.9, 5.0, 0.8, 0.85); winBox(PX, 4.52, H + 0.2, 1.4);
        });
        B.frame({ x: 0, z: C, yaw: Math.PI }, () => {   // тыл: зеркально относительно середины дома
            const M = -(X0 + X1) / 2, a = -A1, b = -A0;
            frame(H, [a, M, b], YB, YT, -X1 - 0.05, -X0 + 0.05, [TOP, 1.42], [[a, 3.2, a + 0.75, TOP], [b, 3.2, b - 0.75, TOP], [M, 3.2, M - 0.75, TOP], [M, 3.2, M + 0.75, TOP]]);
            for (const x of [(a + M) / 2, (b + M) / 2]) { swin(x, 2.42, H, 0.95, 1.0); winBox(x, 1.86, H, 1.3); }
            dormer(M, H + 0.2, 0.3, 1.15, 4.15, 5.35, 6.9, 5.0, 0.8, 0.85); winBox(M, 4.52, H + 0.2, 1.4);
        });
        B.frame({ x: 0, z: C, yaw: -Math.PI / 2 }, () => {   // левый торец
            frame(-X0, [-H + 0.12, H - 0.12], YB, YT, -H - 0.05, H + 0.05, [YT, 1.42], [[-H + 0.12, 3.1, -H + 1.0, YT], [H - 0.12, 3.1, H - 1.0, YT]]); wood([0, YT, -X0 + 0.04], [0, 7.3, -X0 + 0.04], 0.24, 0.2);
            wood([-1.5, 5.75, -X0 + 0.07], [1.5, 5.75, -X0 + 0.07], 0.18, 0.22, 1.08); for (const s of [-1, 1]) wood([s * 2.0, YT, -X0 + 0.03 + s * 0.006], [0, 5.75, -X0 + 0.03 + s * 0.006], 0.17, 0.18, 1.0); swin(0, 2.45, -X0, 0.85, 1.05);
            wood([1.6, 2.8, -X0 + 0.05], [1.6, 4.0, -X0 + 0.05], 0.2, 0.16, 1.05); hang('tlSign', 1.6, 3.82, -X0 + 0.1, 1.9);   // вывеска сбоку от дома: спереди её резали свес крыши и тент
        });
        B.frame({ x: 0, z: C, yaw: Math.PI / 2 }, () => {    // правый торец над навесом
            frame(X1, [-H + 0.12, 0, H - 0.12], YB, YT, -H - 0.05, H + 0.05, [YT, 1.42], []); wood([0, YT, X1 + 0.04], [0, 7.3, X1 + 0.04], 0.24, 0.2);
            wood([-1.5, 5.75, X1 + 0.07], [1.5, 5.75, X1 + 0.07], 0.18, 0.22, 1.08); for (const s of [-1, 1]) { wood([s * 2.0, YT, X1 + 0.03 + s * 0.006], [0, 5.75, X1 + 0.03 + s * 0.006], 0.17, 0.18, 1.0); swin(s * 1.42, 2.2, X1, 0.7, 0.85); }
        });
        // ---------- дверь и ступени
        const PZ = zf + 0.95;
        base(PX - 1.05, PX + 1.05, zf, PZ, YB - 0.05); B.box('mplinth', PX, YB - 0.03, (zf + PZ) / 2, 2.2, 0.08, PZ - zf + 0.1, { uv: 0.303, t: 1.9, bottom: true });
        for (let i = 0; i < 3; i++) B.box('mplinth', PX, (0.6 - i * 0.2 - 0.4) / 2, PZ + 0.05 + (i + 0.5) * 0.4, 2.0 + i * 0.02, 0.6 - i * 0.2 + 0.4, 0.42, { uv: 0.303, t: 1.75 + (i % 2) * 0.15 });
        B.sign('mdoor', PX, YB + 1.18, zf + 0.07, 1.36, 2.3); wood([P0 - 0.18, 3.18, zf + 0.12], [P1 + 0.18, 3.18, zf + 0.12], 0.28, 0.26, 1.12);
        // ---------- прилавок под тентом
        const TX = -2.95, TZ = 4.05, TY = 0.965;
        awning(-4.55, -1.28, zf + 0.06, 3.44, 4.75, 2.62, [-4.35, -1.48], 0.45, 1);
        counter(TX - 1.3, TX + 1.3, TZ, 0.85, 0.92);
        [[-0.98, BLUE], [-0.7, RED], [-0.42, TEAL]].forEach(([x, c], i) => roll([TX + x, TY + 0.1, TZ - 0.36], [TX + x + 0.03, TY + 0.1, TZ + 0.42 - i * 0.05], 0.2, c)); roll([TX - 0.84, TY + 0.27, TZ - 0.32], [TX - 0.82, TY + 0.27, TZ + 0.36], 0.2, CREAM); roll([TX - 0.56, TY + 0.27, TZ - 0.34], [TX - 0.58, TY + 0.27, TZ + 0.4], 0.19, VIO);
        stack(TX + 1.02, TY, TZ - 0.12, 0.42, 0.5, 5, 0); stack(TX + 0.5, TY, TZ - 0.22, 0.4, 0.34, 3, 4); [CREAM, BLUE, RED, OCH, VIO].forEach((c, i) => spool(TX - 0.12 + i * 0.125, TY, TZ + 0.02 + (i % 2) * 0.13, c, 1.0));
        sheet(TX + 0.18, TY + 0.012, TZ + 0.565, 0.62, 0.6, BLUE, { c2: CREAM, f: 14, amp: 0.03 }); face('cloth', [[TX - 0.13, TY + 0.01, TZ + 0.18], [TX + 0.49, TY + 0.01, TZ + 0.24], [TX + 0.49, TY + 0.012, TZ + 0.57], [TX - 0.13, TY + 0.012, TZ + 0.57]], [TX, 0, TZ], { t: BLUE });   // отрез, свисающий со стола
        // ножницы на столе
        for (const s of [-1, 1]) { bar('iron', [TX + 0.62 - s * 0.05, TY + 0.02 + (s > 0 ? 0.012 : 0), TZ + 0.12], [TX + 0.62 + s * 0.045, TY + 0.02 + (s > 0 ? 0.012 : 0), TZ + 0.42], 0.03, 0.012, { t: [0.3, 0.32, 0.35], ch: 0.003 }); lathe('iron', TX + 0.62 - s * 0.075, TZ + 0.09, TY + 0.008, [[0.028, 0], [0.05, 0.008], [0.028, 0.018]], 10, { t: [0.05, 0.05, 0.06] }); }
        // ящик с рулонами слева от прилавка
        const crate = (x, z, s, h) => { for (const q of [-1, 1]) for (let i = 0; i < 3; i++) { plank(x, h * (i + 0.5) / 3, z + q * s / 2, s, h / 3 - 0.015, 0.05, 0, i); plank(x + q * s / 2, h * (i + 0.5) / 3, z, 0.05, h / 3 - 0.015, s, 2, i + 2); } for (const a of [-1, 1]) for (const b of [-1, 1]) wood([x + a * s / 2, 0, z + b * s / 2], [x + a * s / 2, h + 0.03, z + b * s / 2], 0.09, 0.09, 1.0); B.box('raw', x, h * 0.4, z, s - 0.06, h * 0.8, s - 0.06, { t: [0.03, 0.02, 0.012] }); };
        crate(-5.25, 2.95, 0.95, 0.8);
        [[-0.27, -0.24, BLUE], [0.02, -0.28, RED], [0.29, -0.2, CREAM], [-0.3, 0.08, OCH], [0.0, 0.05, TEAL], [0.27, 0.12, VIO], [-0.12, 0.32, SKY], [0.2, 0.34, RED]].forEach(([x, z, c], i) => roll([-5.25 + x, 0.3, 2.95 + z], [-5.25 + x * 1.35 + (i % 3 - 1) * 0.06, 1.45 + (i * 5 % 4) * 0.09, 2.95 + z * 1.5], 0.21, c));
        // манекен в платье
        const MX = -5.35, MZ = 4.35;
        for (let i = 0; i < 3; i++) { const a = i * 2.094 + 0.5; wood([MX, 0.17, MZ], [MX + Math.cos(a) * 0.32, 0.03, MZ + Math.sin(a) * 0.32], 0.06, 0.06, 1.0, { ch: 0.015 }); } wood([MX, 0.12, MZ], [MX, 0.9, MZ], 0.06, 0.06, 1.0, { ch: 0.015 });
        const gown = (pr, seg, cf) => {   // юбка/лиф: радиусы по ширине и глубине, складки
            const b = B.buf('cloth'), id = [], n = pr.length, R = (k, a) => { const p = pr[k], w = 1 + p[3] * Math.sin(a * 9 + k * 0.5); return [Math.cos(a) * p[1] * w, Math.sin(a) * p[2] * w]; };
            for (let k = 0; k < n; k++) for (let i = 0; i <= seg; i++) {
                const a = i / seg * 6.28319, p = R(k, a), q = R(k, a + 0.05), o = R(k, a - 0.05), tx = q[0] - o[0], tz = q[1] - o[1], l = Math.hypot(tx, tz) || 1, dk = pr[Math.min(n - 1, k + 1)], uk = pr[Math.max(0, k - 1)], sl = (uk[1] - dk[1]) / Math.max(0.05, dk[0] - uk[0]), m = Math.hypot(1, sl), P = B.T(MX + p[0], pr[k][0], MZ + p[1]), N = B.N(tz / l / m, sl / m, -tx / l / m), c = cf(k, a), g = 0.82 + 0.25 * Math.sin(a * 9 + k * 0.5) * (pr[k][3] > 0.02 ? 1 : 0) + 0.1;
                id.push(b.vert(P[0], P[1], P[2], N[0], N[1], N[2], i / seg, pr[k][0] * 0.5, c[0] * g, c[1] * g, c[2] * g));
            }
            for (let k = 0; k < n - 1; k++) for (let i = 0; i < seg; i++) { const a = k * (seg + 1) + i, d = a + seg + 1; b.i.push(id[a], id[d], id[d + 1], id[a], id[d + 1], id[a + 1]); }
        };
        gown([[0.07, 0.37, 0.36, 0.1], [0.11, 0.363, 0.353, 0.1], [0.11, 0.363, 0.353, 0.1], [0.45, 0.295, 0.275, 0.09], [0.78, 0.225, 0.195, 0.05], [1.0, 0.15, 0.12, 0.012]], 45, k => k < 2 ? CREAM : VIO); gown([[0.4, 0.33, 0.31, 0.09], [0.44, 0.322, 0.302, 0.09], [0.44, 0.322, 0.302, 0.09], [0.78, 0.24, 0.21, 0.05], [1.005, 0.155, 0.125, 0.012]], 45, k => k < 2 ? CREAM : BLUE);
        gown([[0.985, 0.158, 0.128, 0], [1.05, 0.158, 0.128, 0]], 20, () => CREAM);
        gown([[1.04, 0.148, 0.118, 0], [1.16, 0.168, 0.135, 0], [1.29, 0.19, 0.155, 0], [1.36, 0.185, 0.14, 0]], 60, (k, a) => Math.abs(a - 1.57) < 0.36 ? CREAM : BLUE);
        lathe('raw', MX, MZ, 1.35, [[0.17, 0], [0.16, 0.06], [0.1, 0.12], [0.055, 0.16], [0.05, 0.24], [0, 0.25]], 14, { t: [0.55, 0.42, 0.26] }); lathe('raw', MX, MZ, 1.59, [[0.05, 0], [0.055, 0.02], [0.03, 0.05], [0.035, 0.08], [0, 0.11]], 10, { t: [0.2, 0.09, 0.035] });
        for (const s of [-1, 1]) lathe('raw', MX + s * 0.165, MZ, 1.31, [[0, 0], [0.05, 0.02], [0.06, 0.07], [0.03, 0.115], [0, 0.12]], 9, { t: [0.55, 0.42, 0.26] });
        // бочонок с рулонами и горшки у крыльца
        barrel(1.32, 0, zf + 0.42, 0.27, 0.62); [[-0.09, 0.02, SKY], [0.09, 0.05, CREAM], [0.01, -0.1, VIO]].forEach(([x, z, c]) => roll([1.32 + x, 0.35, zf + 0.42 + z], [1.32 + x * 2.2, 1.02, zf + 0.42 + z * 2], 0.15, c));
        pot(2.0, 0, zf + 0.5, 0.22, 'white', 0.8, 0.8); pot(2.55, 0, zf + 0.42, 0.2, 'violet', 0.62, 0.66); pot(PX + 0.86, YB + 0.01, zf + 0.6, 0.13, 'lav', 0.42, 0.45, 2); pot(PX - 0.86, YB + 0.01, zf + 0.6, 0.13, 'lav', 0.42, 0.45, 2);
        // ---------- навес: станок, чаны, верёвка с тканями
        const S1 = 5.65, ZB = C - H + 0.1, ZF = 2.35, FY = 0.24, YH = 3.72, YL = 2.78, SX = S1 + 0.4, sl = (YH - YL) / (SX - X1), ry = x => YH - (x - X1) * sl, z0 = ZB - 0.3, z1 = ZF + 0.35, BY = 2.46, ZM = (ZF + ZB) / 2;
        B.box('mplinth', (X1 + S1 + 0.22) / 2, FY / 2 - 0.2, (ZB - 0.1 + ZF + 0.35) / 2, S1 + 0.22 - X1, FY + 0.4, ZF + 0.45 - ZB, { uv: 0.303, t: 1.45 });
        face('slate', [[X1, YH, z0], [X1, YH, z1], [SX, YL, z1], [SX, YL, z0]], [4, 0, 0]); face('mbeam', [[X1, YH - 0.17, z0], [X1, YH - 0.17, z1], [SX, YL - 0.17, z1], [SX, YL - 0.17, z0]], [4, 20, 0], { t: 0.5, uv: 1.36 });
        wood([SX, YL - 0.08, z0 + 0.02], [SX, YL - 0.08, z1 - 0.02], 0.14, 0.22, 1.05); for (const z of [z0, z1]) wood([X1 + 0.05, YH - 0.08, z], [SX + 0.05, YL - 0.1, z], 0.18, 0.28, 1.1); wood([X1 + 0.12, YH + 0.03, z0 - 0.05], [X1 + 0.12, YH + 0.03, z1 + 0.05], 0.18, 0.16, 1.05);
        for (const z of [ZF, ZM, ZB]) {
            wood([S1, FY, z], [S1, BY, z], 0.28, 0.28, 1.1); frus('mplinth', S1, z, 0, FY + 0.3, 0.48, 0.48, 0.4, 0.4, { uv: 0.303, t: 1.9 });
            wood([X1 + 0.02, BY + 0.02, z], [S1 + 0.02, BY + 0.02, z], 0.22, 0.24, 1.14); wood([4.3, BY, z], [4.3, ry(4.3) - 0.18, z], 0.16, 0.18, 1.05); wood([S1, 1.8, z], [S1 - 0.66, BY, z], 0.15, 0.17, 1.02);
        }
        wood([S1, BY, z0 + 0.1], [S1, BY, z1 - 0.08], 0.25, 0.26, 1.12); for (const [z, b] of [[ZF, ZF - 0.66], [ZB, ZB + 0.66], [ZM, ZM - 0.66], [ZM, ZM + 0.66]]) wood([S1 + 0.004, 1.8, z], [S1 + 0.004, BY, b], 0.15, 0.17, 1.02);
        for (let i = 0; i < 2; i++) wood([S1, FY + 0.34 + i * 0.4, ZB + 0.08], [S1, FY + 0.34 + i * 0.4, ZM - 0.08], 0.09, 0.13, 1.0); wood([S1 + 0.004, FY, (ZB + ZM) / 2], [S1 + 0.004, FY + 0.9, (ZB + ZM) / 2], 0.15, 0.15, 1.02);
        for (let i = 0; i < 2; i++) wood([X1 + 0.12, FY + 0.34 + i * 0.4, ZB], [S1 - 0.08, FY + 0.34 + i * 0.4, ZB], 0.09, 0.13, 1.0);
        // ткацкий станок лицом на улицу: рама, навои, основа, готовое полотно
        const LX = 4.35, LZ = -0.95, LW = 0.78;
        for (const s of [-1, 1]) { wood([LX + s * LW, FY, LZ + 0.5], [LX + s * LW, FY + 1.02, LZ + 0.5], 0.13, 0.13, 1.05); wood([LX + s * LW, FY, LZ - 0.55], [LX + s * LW, FY + 1.95, LZ - 0.55], 0.13, 0.13, 1.05); for (const y of [0.32, 0.9]) wood([LX + s * LW, FY + y, LZ - 0.55], [LX + s * LW, FY + y, LZ + 0.5], 0.09, 0.12, 1.0); wood([LX + s * LW, FY + 1.92, LZ - 0.6], [LX + s * LW, FY + 1.92, LZ + 0.05], 0.09, 0.12, 1.0); }
        wood([LX - LW - 0.1, FY + 1.92, LZ - 0.55], [LX + LW + 0.1, FY + 1.92, LZ - 0.55], 0.12, 0.12, 1.08); wood([LX - LW - 0.06, FY + 1.92, LZ + 0.02], [LX + LW + 0.06, FY + 1.92, LZ + 0.02], 0.1, 0.1, 1.08);
        roll([LX - LW + 0.07, FY + 0.98, LZ + 0.52], [LX + LW - 0.07, FY + 0.98, LZ + 0.52], 0.17, BLUE); roll([LX - LW + 0.07, FY + 0.98, LZ - 0.6], [LX + LW - 0.07, FY + 0.98, LZ - 0.6], 0.19, CREAM);
        for (let i = 0; i < 5; i++) face('cloth', [[LX - 0.62, FY + 1.07, LZ + 0.5 - i * 0.09], [LX + 0.62, FY + 1.07, LZ + 0.5 - i * 0.09], [LX + 0.62, FY + 1.07, LZ + 0.5 - (i + 1) * 0.09], [LX - 0.62, FY + 1.07, LZ + 0.5 - (i + 1) * 0.09]], [LX, 0, LZ], { t: [BLUE, CREAM, BLUE, VIO, CREAM][i] });
        for (let i = 0; i < 25; i++) { const x = LX - 0.6 + i * 0.05; bar('raw', [x, FY + 1.068, LZ + 0.06], [x, FY + 1.068 + (i % 2 ? 0.06 : -0.03), LZ - 0.2], 0.012, 0.008, { t: [0.6, 0.52, 0.36], ch: 0.002, caps: false }); bar('raw', [x, FY + 1.068 + (i % 2 ? 0.06 : -0.03), LZ - 0.2], [x, FY + 1.05, LZ - 0.56], 0.012, 0.008, { t: [0.6, 0.52, 0.36], ch: 0.002, caps: false }); }
        wood([LX - 0.68, FY + 1.18, LZ + 0.03], [LX + 0.68, FY + 1.18, LZ + 0.03], 0.05, 0.1, 1.05, { ch: 0.012 }); wood([LX - 0.68, FY + 1.02, LZ + 0.03], [LX + 0.68, FY + 1.02, LZ + 0.03], 0.05, 0.05, 1.05, { ch: 0.012 }); for (const s of [-1, 1]) wood([LX + s * 0.66, FY + 1.0, LZ + 0.03], [LX + s * 0.66, FY + 1.9, LZ + 0.02], 0.04, 0.05, 1.0, { ch: 0.01 });
        for (const y of [1.3, 0.84]) wood([LX - 0.66, FY + y, LZ - 0.2], [LX + 0.66, FY + y, LZ - 0.2], 0.03, 0.04, 1.0, { ch: 0.008 });
        plank(LX, FY + 0.52, LZ + 1.02, 1.1, 0.06, 0.3, 0, 2); for (const s of [-1, 1]) wood([LX + s * 0.42, FY, LZ + 1.02], [LX + s * 0.42, FY + 0.49, LZ + 1.02], 0.07, 0.22, 1.0);
        basket(LX + 1.0 - 0.02, FY, LZ + 0.55, 0.2, 'none'); [RED, SKY, CREAM, OCH].forEach((c, i) => { const a = i * 1.6; lathe('cloth', LX + 0.98 + Math.cos(a) * 0.09, LZ + 0.55 + Math.sin(a) * 0.09, FY + 0.12, [[0, 0], [0.07, 0.03], [0.09, 0.09], [0.07, 0.15], [0, 0.18]], 9, { t: c }); });   // клубки
        // красильные чаны спереди и у задней ограды
        const vat = (x, z, r, h, c) => { barrel(x, FY, z, r, h); lathe('potion', x, z, FY + h - 0.022, [[r * 0.845, 0], [0, 0.004]], 16, { t: c }); };
        vat(5.02, 1.72, 0.34, 0.62, [0.015, 0.1, 0.42]); vat(3.5, ZB + 0.5, 0.33, 0.62, [0.2, 0.03, 0.34]); vat(4.5, ZB + 0.45, 0.33, 0.62, [0.42, 0.03, 0.05]); wood([5.02, FY + 0.35, 1.72], [5.2, FY + 1.35, 1.5], 0.045, 0.045, 1.1, { ch: 0.012 });
        // верёвки: под навесом вдоль ограды и сзади дома
        const line = (x0, x1, y, z, L) => { for (let i = 0; i < 6; i++) { const f = t => y - 0.07 * Math.sin(Math.PI * t), p = t => [x0 + (x1 - x0) * t, f(t), z]; bar('raw', p(i / 6), p((i + 1) / 6), 0.02, 0.02, { t: [0.42, 0.31, 0.17], ch: 0.004, caps: false }); } L.forEach(([t, w, h, c, o]) => { const x = x0 + (x1 - x0) * t, y1 = y - 0.07 * Math.sin(Math.PI * t) + 0.012; sheet(x, y1, z, w, h, c, o); for (const s of [-1, 1]) wood([x + s * w * 0.42, y1 - 0.05, z], [x + s * w * 0.42, y1 + 0.05, z], 0.025, 0.05, 1.2, { ch: 0.006 }); }); };
        B.frame({ x: S1 - 0.22, z: 0, yaw: Math.PI / 2 }, () => line(-ZM + 0.1, -ZB - 0.1, 2.24, 0, [[0.2, 0.62, 0.92, BLUE], [0.5, 0.6, 1.1, CREAM], [0.79, 0.6, 0.85, VIO]]));
        const DZ = C - H - 1.35;
        for (const x of [-4.3, -0.8, 2.7]) { wood([x, -0.2, DZ], [x, 2.25, DZ], 0.16, 0.16, 1.08); wood([x, 2.12, DZ - 0.32], [x, 2.12, DZ + 0.32], 0.11, 0.12, 1.05); frus('mplinth', x, DZ, -0.2, 0.42, 0.42, 0.42, 0.34, 0.34, { uv: 0.303, t: 1.8 }); }
        line(-4.3, -0.8, 2.16, DZ - 0.24, [[0.2, 0.95, 1.35, BLUE], [0.5, 0.8, 1.15, CREAM], [0.79, 0.95, 1.3, RED]]); line(-0.8, 2.7, 2.16, DZ - 0.24, [[0.22, 1.0, 1.3, VIO], [0.53, 0.8, 1.15, SKY], [0.81, 0.9, 1.35, OCH]]);
        line(-4.3, -0.8, 2.16, DZ + 0.24, [[0.34, 1.1, 1.2, TEAL], [0.7, 1.0, 1.3, CREAM]]); line(-0.8, 2.7, 2.16, DZ + 0.24, [[0.3, 1.05, 1.25, BLUE], [0.7, 0.95, 1.1, CREAM]]);
        basket(2.0, 0, DZ + 0.75, 0.3, 'none'); stack(2.0, 0.27, DZ + 0.75, 0.36, 0.36, 3, 1);
        // слева: бочка и сундук у стены
        barrel(-5.05, 0, -0.55 + C, 0.32, 0.8); plant('violet', -5.05, 0.7, -0.55 + C, 0.8, 0.8); pot(-5.0, 0, 0.35 + C, 0.24, 'leafy', 0.8, 0.8); pot(-5.0, 0, -1.35 + C, 0.22, 'fern', 0.85, 0.55);
        const R = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        return { rects: [R(-4.65, 3.0, -3.35, 2.75), R(-5.4, -4.5, -1.95, 0.35), R(2.9, 5.9, -3.35, 2.75), R(-5.75, -1.15, 2.4, 4.75), R(-1.25, 1.05, 2.7, 4.85), R(1.0, 2.8, 2.7, 3.4), R(-4.5, 2.9, DZ - 0.35, DZ + 0.35)], platform: null, w: 12.5, d: 11, h: 9.3 };
    }

    // ------------------------------------------------------------------ часовня над лестницей в подвал (2026-12-24): замена Meshy rune_chapel
    /**
     * cellarGate: оболочка над траншеей подвала (cellar.js). Начало — верх лестницы, фасад +Z; вниз герой идёт в −Z.
     * ПОДВАЛ НЕ ЗНАЕТ о здании, кроме объёмов cellars[].gate в world_data.js (камера): здание обязано оставаться внутри них.
     *   свободно внутри: |x| ≤ 2.7, y ≤ 3.6, z от +1.4 до −9.4 (камера ходит до |x| 2.3, y 3.1, z −8.9); проём |x| ≤ 1.75, y ≤ 3.6 (высокий — через него смотрит камера, пока герой входит);
     *   снаружи не дальше: |x| ≤ 4.1, z от +2.4 до −10.4, y ≤ 7.2; колокольня x −0.5…3.95, z −10.2…−5.3, y ≤ 13.3.
     * Пола у здания нет: лестницу, стенки траншеи и перемычку туннеля строит cellar.js, пол у входа — мостовая.
     */
    function buildCellarGate(B, cfg) {
        const K = craftKit(B), { face, frus, bar, wood, plate, flag, foot, hip, roof, frame, SC } = K;
        const XI = 2.9, XO = 3.5, ZF = 2.0, ZI = 1.4, ZBI = -9.45, ZBO = -10.0, Y0 = -0.3, YT = 4.05, YR = 6.95, RUN = 3.95, YE = 3.95, DW = 1.8, DT = 3.74, DB = DT + 0.04, UV = { uv: 0.851, t: SC };
        const wall = (x0, x1, y0, y1, z0, z1, o) => B.box('mstone', (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, Object.assign({}, UV, o || {}));
        const LEN = ZF - ZBO, ZC = (ZF + ZBO) / 2;
        // ---------- стены: боковые во всю длину, фасад с проёмом, задняя
        for (const s of [-1, 1]) wall(s > 0 ? XI : -XO, s > 0 ? XO : -XI, Y0, YT, ZBO, ZF);
        for (const s of [-1, 1]) wall(s > 0 ? DW : -XI, s > 0 ? XI : -DW, Y0, YT, ZI, ZF); wall(-DW, DW, DT, YT, ZI, ZF, { bottom: true });
        wall(-XI, XI, Y0, YT, ZBO, ZBI);
        // цоколь снаружи (внутрь не выступает)
        const PH = 0.55, PO = 0.12, pl = (x0, x1, z0, z1) => B.box('mplinth', (x0 + x1) / 2, (PH + Y0) / 2, (z0 + z1) / 2, x1 - x0, PH - Y0, z1 - z0, { uv: 0.303, t: 1.7 });
        for (const s of [-1, 1]) { pl(s > 0 ? XO - 0.05 : -XO - PO, s > 0 ? XO + PO : -XO + 0.05, ZBO - PO, ZF + PO); pl(s > 0 ? DW + 0.36 : -XO + 0.05, s > 0 ? XO - 0.05 : -DW - 0.36, ZF - 0.05, ZF + PO); }
        pl(-XO + 0.05, XO - 0.05, ZBO - PO, ZBO + 0.05);
        // ---------- крыша (конёк вдоль Z) и фронтоны из камня
        B.frame({ x: 0, z: 0, yaw: Math.PI / 2 }, () => roof({ c: 0, x0: -ZF - 0.33, x1: -ZBO + 0.22, run: RUN, yE: YE, yR: YR, e0: true, e1: true }));
        for (const [z, d] of [[ZF, -1], [ZBO, 1]]) for (const q of [0, 1]) face('mstone', [[-XO, YT, z + d * q * 0.5], [XO, YT, z + d * q * 0.5], [0, YR - 0.22, z + d * q * 0.5]], [0, YT + 0.5, z + d * (q ? -0.1 : 0.25)], UV);
        // ---------- потолок внутри: доски и балки (низ балок 3.62 — выше предела камеры)
        face('mbeam', [[-XI, 3.98, ZBI], [XI, 3.98, ZBI], [XI, 3.98, ZI], [-XI, 3.98, ZI]], [0, 9, -4], { t: 0.62, uv: 1.36 });
        for (let i = 0; i < 7; i++) wood([-XI - 0.1, 3.8, 0.75 - i * 1.56], [XI + 0.1, 3.8, 0.75 - i * 1.56], 0.26, 0.32, 0.92);
        for (const s of [-1, 1]) wood([s * (XI - 0.02), 3.52, ZBI + 0.02], [s * (XI - 0.02), 3.52, ZI - 0.02], 0.22, 0.24, 0.98);
        // ---------- окна-витражи: одинаковые снаружи и внутри
        const pane = (yaw, x, z, w, yb, h, out) => B.frame({ x, z, yaw }, () => {
            B.sign('chGlass', 0, yb + h / 2, 0.045, w, h); const j = 0.15, p = out ? 0.15 : 0.1, o = { uv: 0.303, t: out ? 1.75 : 1.5 }, ys = yb + h - 0.62;
            for (const s of [-1, 1]) B.box('mplinth', s * (w / 2 + j / 2), (yb + ys) / 2, p / 2, j, ys - yb, p, o);
            B.box('mplinth', 0, yb - 0.08, p / 2 + 0.03, w + 0.5, 0.16, p + 0.06, Object.assign({ bottom: true }, o));
            const dx = w / 2 + j / 2, dy = 0.7, L = Math.hypot(dx, dy) + 0.06, a = Math.atan2(dy, dx); for (const s of [-1, 1]) B.box('mplinth', s * dx / 2, ys + dy / 2, p / 2 + 0.025 + s * 0.01, L, j, p, Object.assign({ rz: -s * a, bottom: true }, o));
            B.box('mplinth', 0, ys + dy - 0.03, p / 2 + 0.035, 0.18, 0.26, p + 0.05, Object.assign({ bottom: true }, o));
        });
        const WIN = [-0.55, -3.0, -5.45];
        for (const z of WIN) for (const s of [-1, 1]) { pane(s * Math.PI / 2, s * XO, z, 0.82, 1.35, 1.95, true); pane(-s * Math.PI / 2, s * XI, z, 0.82, 1.35, 1.95, false); }
        // ---------- каркас боков: стойки между окнами, обвязка под свесом
        const side = [ZF - 0.09, 0.675, -1.775, -4.225, -6.675, ZBO + 0.09];
        for (const s of [-1, 1]) B.frame({ x: 0, z: 0, yaw: s * Math.PI / 2 }, () => {
            for (const z of side) wood([-s * z, PH - 0.02, XO + 0.03], [-s * z, YT - 0.1, XO + 0.03], 0.28, 0.2, 1.08);
            wood([-s * (ZF + 0.02), YT - 0.14, XO + 0.05], [-s * (ZBO - 0.02), YT - 0.14, XO + 0.05], 0.2, 0.26, 1.12);
            const a = side[4], b = side[5]; wood([-s * a, PH + 0.1, XO + 0.02], [-s * b, YT - 0.14, XO + 0.02], 0.18, 0.18, 1.0); wood([-s * b, PH + 0.1, XO + 0.033], [-s * a, YT - 0.14, XO + 0.033], 0.18, 0.18, 1.0);
        });
        // ---------- фасад: деревянный портал, затяжка, фронтон
        for (const s of [-1, 1]) {
            wood([s * (DW + 0.16), 0.38, ZF - 0.02], [s * (DW + 0.16), DB, ZF - 0.02], 0.34, 0.36, 1.1); frus('mplinth', s * (DW + 0.18), ZF - 0.02, Y0, 0.4 - Y0, 0.5, 0.5, 0.42, 0.44, { uv: 0.303, t: 1.9 });
            wood([s * (DW + 0.16), DB - 0.85, ZF - 0.02], [s * (DW - 0.66), DB, ZF - 0.02 + s * 0.006], 0.2, 0.2, 1.04);
            wood([s * (XO - 0.1), PH - 0.02, ZF + 0.03], [s * (XO - 0.1), YT, ZF + 0.03], 0.28, 0.2, 1.08);
            wood([s * (DW + 0.16), DB - 0.95, ZF + 0.012], [s * (XO - 0.12), YT, ZF + 0.012], 0.18, 0.18, 1.0);
            plate(s * (DW + 0.16), DB, ZF + 0.16, 0.28); plate(s * (XO - 0.1), YT + 0.08, ZF + 0.17, 0.28);
            wood([s * 2.3, YT + 0.08, ZF + 0.02 + s * 0.006], [0, YR - 0.62, ZF + 0.02 + s * 0.006], 0.2, 0.18, 1.0);
        }
        wood([-DW - 0.42, DB, ZF], [DW + 0.42, DB, ZF], 0.38, 0.32, 1.12);   // балка портала закрывает нижний край стены над проёмом
        wood([-XO + 0.02, YT + 0.08, ZF + 0.05], [XO - 0.02, YT + 0.08, ZF + 0.05], 0.22, 0.3, 1.14);
        wood([0, YT + 0.1, ZF + 0.035], [0, YR - 0.4, ZF + 0.035], 0.26, 0.2, 1.06);
        flag(0, YR - 0.95, ZF + 0.24, 0.8, 1.6);
        // изнутри над проёмом — перемычка
        wood([-DW - 0.3, DT + 0.1, ZI - 0.02], [DW + 0.3, DT + 0.1, ZI - 0.02], 0.2, 0.24, 0.98); for (const s of [-1, 1]) wood([s * (DW + 0.15), -0.05, ZI - 0.02], [s * (DW + 0.15), DT, ZI - 0.02], 0.24, 0.16, 0.98);
        // ---------- тыл: зеркальный каркас
        B.frame({ x: 0, z: 0, yaw: Math.PI }, () => {
            const zf = -ZBO; frame(zf, [-XO + 0.1, -1.2, 1.2, XO - 0.1], PH, YT, -XO + 0.02, XO - 0.02, [YT + 0.08], [[-XO + 0.1, PH + 0.1, -1.2, YT], [XO - 0.1, PH + 0.1, 1.2, YT]]);
            wood([0, YT + 0.1, zf + 0.035], [0, YR - 0.4, zf + 0.035], 0.26, 0.2, 1.06); for (const s of [-1, 1]) wood([s * 2.3, YT + 0.08, zf + 0.02 + s * 0.006], [0, YR - 0.62, zf + 0.02 + s * 0.006], 0.2, 0.18, 1.0);
        });
        // ---------- колокольня: растёт из крыши (ниже потолка её нет), открытая звонница, шатёр
        const TX = 1.9, TZ = -8.1, TH = 1.6, TB = 4.12, TY = 7.75, BY = 9.55;
        wall(TX - TH, TX + TH, TB, TY, TZ - TH, TZ + TH);
        for (const a of [-1, 1]) for (const b of [-1, 1]) wood([TX + a * (TH - 0.06), a > 0 ? 4.35 : 5.2, TZ + b * (TH - 0.06)], [TX + a * (TH - 0.06), BY, TZ + b * (TH - 0.06)], 0.32, 0.32, 1.08);
        B.box('mplinth', TX, TY + 0.1, TZ, 2 * TH + 0.3, 0.2, 2 * TH + 0.3, { uv: 0.303, t: 1.8, bottom: true });
        for (const s of [-1, 1]) {
            wood([TX - TH - 0.04, TY - 0.22, TZ + s * (TH + 0.05)], [TX + TH + 0.04, TY - 0.22, TZ + s * (TH + 0.05)], 0.16, 0.22, 1.1); wood([TX + s * (TH + 0.045), TY - 0.23, TZ - TH - 0.04], [TX + s * (TH + 0.045), TY - 0.23, TZ + TH + 0.04], 0.16, 0.22, 1.1);
            for (const y of [TY + 0.62]) { wood([TX - TH + 0.05, y, TZ + s * (TH - 0.06)], [TX + TH - 0.05, y, TZ + s * (TH - 0.06)], 0.12, 0.14, 1.0); wood([TX + s * (TH - 0.06), y, TZ - TH + 0.05], [TX + s * (TH - 0.06), y, TZ + TH - 0.05], 0.12, 0.14, 1.0); }
            for (const q of [-1, 1]) { wood([TX + s * (TH - 0.06), BY - 0.62, TZ + q * (TH - 0.06)], [TX + s * (TH - 0.6), BY - 0.05, TZ + q * (TH - 0.06)], 0.14, 0.16, 1.0); wood([TX + s * (TH - 0.066), BY - 0.62, TZ + q * (TH - 0.06)], [TX + s * (TH - 0.066), BY - 0.05, TZ + q * (TH - 0.6)], 0.14, 0.16, 1.0); }
            wood([TX - TH - 0.1, BY + 0.035, TZ + s * (TH - 0.06)], [TX + TH + 0.1, BY + 0.035, TZ + s * (TH - 0.06)], 0.29, 0.26, 1.12); wood([TX + s * (TH - 0.06), BY + 0.01, TZ - TH - 0.1], [TX + s * (TH - 0.06), BY + 0.01, TZ + TH + 0.1], 0.28, 0.24, 1.12);
        }
        hip(TX, TZ, TH + 0.36, TH + 0.36, BY + 0.16, 12.7, 0.04);
        B.frame({ x: 0, z: 0, yaw: Math.PI / 2 }, () => flag(-TZ, 7.25, TX + TH + 0.2, 0.9, 2.3)); // знамя колокольни над улицей
        const R = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        return { rects: [R(3.05, XO + 0.1, ZBO - 0.1, ZF + 0.1), R(-XO - 0.1, -3.05, ZBO - 0.1, ZF + 0.1), R(DW + 0.05, XO, ZI + 0.05, ZF + 0.1), R(-XO, -DW - 0.05, ZI + 0.05, ZF + 0.1), R(-XO, XO, ZBO - 0.1, -9.6)], platform: null, w: 8, d: 12.5, h: 12.9 };
    }

    // ------------------------------------------------------------------ деревянный кран на крыше портового склада (2026-12-24, cfg.crane)
    /**
     * roofCrane: рама на переднем скате, площадка, мачта, стрела вперёд (+Z), барабан с колесом, трос и крюк. x — ось (середина крыши);
     * roofY(z) — высота ската, zE — линия карниза. Брус пишется в отдельный буфер mbeam_c: кран не участвует в упоре камеры.
     */
    function roofCrane(B, x, roofY, zE) {
        const K = craftKit(B), { plate, plank, IR } = K, { tube, lathe } = herbKit(B, K);
        const w = (a, b, sx, sy, k, o) => K.bar('mbeam_c', [x + a[0], a[1], a[2]], [x + b[0], b[1], b[2]], sx, sy, Object.assign({ t: (k === undefined ? 1.08 : k) * 0.92, jit: 0.1 }, o || {}));
        const Z0 = zE - 4.6, Z1 = zE - 1.7, HX = 1.15, YD = roofY(Z0) + 0.62, ROPE = [0.46, 0.33, 0.17];
        // рама: четыре стойки из-под черепицы, два пояса, раскосы
        for (const s of [-1, 1]) {
            for (const z of [Z0, Z1]) { w([s * HX, roofY(z) - 0.4, z], [s * HX, YD + 0.12, z], 0.3, 0.3, 1.1); plate(x + s * HX, YD - 0.02, z + 0.15, 0.26); }
            w([s * HX, YD, Z0 - 0.3], [s * HX, YD, Z1 + 0.35], 0.26, 0.28, 1.12); w([s * HX, roofY(Z1) + 0.5, Z1], [s * HX, YD - 0.1, Z1 - 1.05], 0.16, 0.18, 1.0); w([s * HX, roofY(Z1) + 0.42, Z1], [s * HX, roofY(Z1) + 0.42, Z1 - 0.75], 0.2, 0.2, 1.04);
            w([s * HX, roofY(Z1) + 0.5, Z1], [s * 0.35, YD - 0.1, Z1 + s * 0.006], 0.16, 0.18, 1.0);
        }
        w([-HX - 0.3, roofY(Z1) + 0.42, Z1 + 0.012], [HX + 0.3, roofY(Z1) + 0.42, Z1 + 0.012], 0.2, 0.22, 1.08);
        for (const z of [Z0, (Z0 + Z1) / 2, Z1]) w([-HX - 0.32, YD + 0.01, z + 0.01], [HX + 0.32, YD + 0.01, z + 0.01], 0.24, 0.24, 1.08);
        const n = 9, L = Z1 + 0.3 - (Z0 - 0.25); for (let i = 0; i < n; i++) plank(x, YD + 0.165, Z0 - 0.25 + (i + 0.5) * L / n, 2 * HX + 0.5, 0.07, L / n - 0.015, 0, i, { t: 0.9 });
        const Y = YD + 0.2;
        // мачта с подкосами
        const MZ = Z1 - 0.12, YM = Y + 3.0; w([0, YD, MZ], [0, YM, MZ], 0.4, 0.4, 1.1); plate(x, Y + 1.55, MZ + 0.2, 0.44); plate(x, YM - 0.35, MZ + 0.2, 0.44); w([0, YM, MZ], [0, YM + 0.14, MZ], 0.5, 0.5, 1.0);
        for (const s of [-1, 1]) w([s * (HX - 0.12), Y - 0.02, MZ + 0.005 * s], [0, Y + 1.3, MZ + 0.005 * s], 0.18, 0.2, 1.02); w([0, Y - 0.02, Z0 + 0.25], [0, Y + 2.0, MZ], 0.2, 0.22, 1.02);
        // стрела с подкосом, оголовок
        const TIP = [0, YM + 0.75, zE + 2.5], RT = [0, YM - 0.35, MZ]; w(RT, TIP, 0.3, 0.34, 1.12); const at = k => [0, RT[1] + (TIP[1] - RT[1]) * k, RT[2] + (TIP[2] - RT[2]) * k];
        w([0, Y + 1.5, MZ], at(0.5), 0.22, 0.24, 1.04); w(at(0.955), at(1.03), 0.4, 0.44, 1.05); for (const s of [-1, 1]) K.bar('raw', [x + s * 0.18, at(0.93)[1], at(0.93)[2]], [x + s * 0.18, at(0.9)[1], at(0.9)[2]], 0.05, 0.4, { t: IR, ch: 0.01 });
        // шкивы: на верху мачты и под концом стрелы
        const PT = [0, YM + 0.36, MZ], PE = [0, at(0.985)[1] - 0.32, at(0.985)[2]]; for (const p of [PT, PE]) { tube('raw', [x - 0.07, p[1], p[2]], [x + 0.07, p[1], p[2]], 0.16, IR, IR.map(v => v * 1.5), 14); for (const s of [-1, 1]) K.bar('raw', [x + s * 0.1, p[1] - 0.06, p[2]], [x + s * 0.1, p[1] + 0.3 * (p === PT ? -1 : 1), p[2]], 0.04, 0.12, { t: IR, ch: 0.01 }); }
        // барабан с канатом на двух стойках, колесо со спицами слева от него
        const DZ = (Z0 + MZ) / 2 - 0.15, DY = Y + 0.78; for (const s of [-1, 1]) { for (const q of [-1, 1]) w([s * 0.62, Y - 0.02, DZ + q * 0.34], [s * 0.62, DY + 0.06, DZ + q * 0.02], 0.13, 0.15, 1.02); tube('raw', [x + s * 0.4, DY, DZ], [x + s * 0.46, DY, DZ], 0.33, [0.2, 0.09, 0.035], [0.27, 0.125, 0.05], 16); }
        tube('raw', [x - 1.12, DY, DZ], [x + 0.8, DY, DZ], 0.07, IR, IR, 10); for (let i = 0; i < 9; i++) tube('raw', [x - 0.4 + i * 0.0889, DY, DZ], [x - 0.4 + (i + 1) * 0.0889 - 0.008, DY, DZ], 0.225 + (i % 2) * 0.012, ROPE.map(v => v * (0.85 + (i % 3) * 0.12)), ROPE, 14);
        const WX = -1.0, R = 0.72, S = 14; for (let i = 0; i < S; i++) { const a = i / S * 6.28319, b = (i + 1) / S * 6.28319; w([WX, DY + Math.sin(a) * R, DZ + Math.cos(a) * R], [WX, DY + Math.sin(b) * R, DZ + Math.cos(b) * R], 0.1, 0.13, 1.05, { ch: 0.02 }); if (i % 2 === 0) w([WX + 0.004 * (i % 4 - 1), DY, DZ], [WX + 0.004 * (i % 4 - 1), DY + Math.sin(a) * (R + 0.2), DZ + Math.cos(a) * (R + 0.2)], 0.07, 0.07, 1.0, { ch: 0.014 }); }
        tube('raw', [x + WX - 0.1, DY, DZ], [x + WX + 0.1, DY, DZ], 0.14, IR, IR.map(v => v * 1.4), 12);
        // трос: барабан → верх мачты → конец стрелы → блок с крюком
        const rope = (a, b, d) => tube('raw', [x + (d || 0), a[1], a[2]], [x + (d || 0), b[1], b[2]], 0.026, ROPE, ROPE, 7); rope([0, DY + 0.2, DZ + 0.1], [0, PT[1] + 0.14, PT[2] - 0.08]); rope([0, PT[1] + 0.16, PT[2]], [0, PE[1] + 0.52, PE[2] - 0.1]);
        const HY = PE[1] - 5.2; for (const s of [-1, 1]) rope([0, PE[1], PE[2]], [0, HY + 0.3, PE[2]], s * 0.09);
        w([0, HY + 0.42, PE[2]], [0, HY - 0.02, PE[2]], 0.34, 0.24, 1.0); for (const s of [-1, 1]) K.bar('raw', [x + s * 0.18, HY + 0.46, PE[2]], [x + s * 0.18, HY - 0.06, PE[2]], 0.035, 0.12, { t: IR, ch: 0.008 });
        tube('raw', [x, HY, PE[2]], [x, HY - 0.26, PE[2]], 0.045, IR, IR, 8); let p = null; for (let i = 0; i <= 11; i++) { const a = 1.57 - i / 11 * 4.4, r = 0.2, q = [x + Math.cos(a) * r, HY - 0.45 + Math.sin(a) * r, PE[2]]; if (p) K.bar('raw', p, q, 0.075, 0.085 - i * 0.004, { t: IR, ch: 0.02 }); p = q; }
        return YM + 1.2;
    }

    // ------------------------------------------------------------------ старинный дом с синими крышами (2026-12-24): замена Meshy hearth_cottage. Стоит над залом подвала
    /** oldHouse: двухэтажный дом с нависающим верхом. Фасад +Z: крыльцо по центру корпуса, слева пристройка щипцом вперёд, справа крытая веранда. Без цветов и фонарей. */
    function buildOldHouse(B, cfg) {
        const K = craftKit(B), { face, frus, wood, plate, roof, frame, plank, swin, dormer, base, chimney } = K, { barrel } = herbKit(B, K);
        const C = -1.2, H = 3.4, HU = 3.62, X0 = -3.5, X1 = 6.3, PX = 1.4, YB = 1.2, YJ = 4.4, YT = 6.9, YR = 10.05, zf = C + H, zu = C + HU, YAW = Math.PI / 2;
        const A0 = X0 + 0.12, A1 = X1 - 0.12, P0 = PX - 1.6, P1 = PX + 1.6, WL = (A0 + P0) / 2, WR = (A1 + P1) / 2;
        // ---------- главный корпус
        base(X0 - 0.05, X1 + 0.1, C - H - 0.12, zf + 0.12, YB);
        B.box('plaster', (X0 + X1) / 2, (YB - 0.05 + YJ) / 2, C, X1 - X0, YJ - YB + 0.05, 2 * H, {});
        B.box('plaster', (X0 + X1) / 2, (YJ + YT) / 2, C, X1 - X0, YT - YJ, 2 * HU, { bottom: true });
        for (const x of [X0, X1]) face('plaster', [[x, YT, C - HU], [x, YT, C + HU], [x, YR - 0.2, C]], [(X0 + X1) / 2, 7, C]);
        roof({ c: C, x0: X0 - 0.4, x1: X1 + 0.4, run: 4.1, yE: 6.72, yR: YR, e0: true, e1: true });
        chimney(4.75, C - 0.1, 8.6, 11.2, 1.15, 1.15);
        for (const yaw of [0, Math.PI]) B.frame({ x: PX, z: C, yaw }, () => {   // фасад и тыл: одинаковая сетка стоек относительно двери
            const a = A1 - PX, p = P1 - PX, w = (a + p) / 2, e = X1 - PX + 0.05;
            frame(H, [-a, -p, p, a], YB, YJ - 0.1, -e, e, yaw ? [1.36] : [], [[-a, 3.3, -a + 1.1, YJ + 0.12], [a, 3.3, a - 1.1, YJ + 0.12]]);
            if (!yaw) for (const s of [-1, 1]) wood([s * (p - 0.1), 1.365, H + 0.068], [s * e, 1.365, H + 0.068], 0.2, 0.26, 1.12);
            wood([-e, YJ - 0.02, HU + 0.02], [e, YJ - 0.02, HU + 0.02], 0.3, 0.34, 1.12);
            for (const x of [-a, -p, p, a]) wood([x, 3.72, H + 0.1], [x, YJ - 0.14, H + 0.34], 0.22, 0.2, 1.05);   // кронштейны под нависающим этажом
            frame(HU, [-a, -p, p, a], YJ + 0.1, YT, -e, e, [YT - 0.14], [[-p, YJ + 0.1, 0, YT - 0.14], [p, YJ + 0.1, 0, YT - 0.14]]);
            for (const s of [-1, 1]) { swin(s * w, 5.66, HU, 0.95, 1.12); swin(s * w, 2.7, H, 0.95, 1.12); }
            if (yaw) swin(0, 2.7, H, 0.95, 1.12);
        });
        B.frame({ x: 0, z: C, yaw: 0 }, () => dormer(PX, 2.95, 0.3, 1.2, 7.4, 8.72, 9.92, 8.18, 0.85, 0.95));
        for (const s of [-1, 1]) B.frame({ x: 0, z: C, yaw: s * YAW }, () => {   // торцы: верхний этаж и щипец; правый — ещё и стена под верандой
            const z = s > 0 ? X1 : -X0;
            wood([-HU - 0.05, YJ, z + 0.05], [HU + 0.05, YJ, z + 0.05], 0.24, 0.32, 1.12);
            frame(z, [-HU + 0.12, HU - 0.12], YJ + 0.1, YT, -HU - 0.05, HU + 0.05, [YT], [[-HU + 0.12, YJ + 0.05, -1.5, YT], [HU - 0.12, YJ + 0.05, 1.5, YT]]);
            wood([0, YT, z + 0.04], [0, YR - 0.55, z + 0.04], 0.26, 0.2); wood([-1.95, 8.15, z + 0.07], [1.95, 8.15, z + 0.07], 0.18, 0.22, 1.08);
            for (const q of [-1, 1]) wood([q * 2.6, YT, z + 0.03 + q * 0.006], [0, 8.15, z + 0.03 + q * 0.006], 0.18, 0.18, 1.0);
            swin(0, 5.62, z, 0.9, 1.05);
            if (s > 0) { frame(z, [-H + 0.12, 0, H - 0.12], YB - 0.1, YJ - 0.15, -H, H, [1.36], []); for (const q of [-1, 1]) swin(q * 1.68, 2.62, z, 0.8, 1.0); }
        });
        // ---------- крыльцо
        const PF = 3.75, PW = 1.42;
        base(PX - 1.68, PX + 1.68, zf, PF, YB - 0.08); B.box('mplinth', PX, YB - 0.03, (zf + PF) / 2, 3.48, 0.1, PF - zf + 0.1, { uv: 0.303, t: 1.9, bottom: true });
        for (let i = 0; i < 4; i++) { const h = 0.96 - i * 0.24; B.box('mplinth', PX, (h - 0.4) / 2, PF + 0.04 + (i + 0.5) * 0.29, 2.36 + i * 0.02, h + 0.4, 0.3, { uv: 0.303, t: 1.75 + (i % 2) * 0.15 }); }
        B.sign('mdoor', PX, YB + 1.24, zf + 0.07, 1.42, 2.44);
        for (const s of [-1, 1]) {
            const x = PX + s * PW; wood([PX + s * 0.86, YB, zf + 0.1], [PX + s * 0.86, 3.72, zf + 0.1], 0.24, 0.24, 1.08);
            wood([x, YB, PF - 0.22], [x, 3.72, PF - 0.22], 0.28, 0.28, 1.1); wood([x, 3.72, zf], [x, 3.72, PF - 0.02], 0.22, 0.24, 1.08);
            wood([x, 3.0, PF - 0.22], [x - s * 0.66, 3.66, PF - 0.22], 0.16, 0.18, 1.02);
            for (const y of [1.62, 2.06]) wood([x, y, zf + 0.05], [x, y, PF - 0.3], 0.09, 0.13, 1.0);
            const E = PF + 1.08; wood([x, -0.15, E], [x, 0.98, E], 0.24, 0.24, 1.08); wood([x, 0.92, E], [x, 1.1, E], 0.3, 0.3, 1.15);   // столбик и перила лестницы
            wood([x, 2.06, PF - 0.2], [x, 0.82, E], 0.1, 0.14, 1.05); wood([x, 1.55, PF - 0.2], [x, 0.36, E], 0.1, 0.14, 1.0);
        }
        wood([PX - 1.02, 3.72, zf + 0.12], [PX + 1.02, 3.72, zf + 0.12], 0.28, 0.24, 1.12); wood([PX - PW - 0.2, 3.74, PF - 0.22], [PX + PW + 0.2, 3.74, PF - 0.22], 0.26, 0.28, 1.14);
        wood([PX, 3.8, PF - 0.22], [PX, 5.05, PF - 0.22], 0.18, 0.2, 1.05); for (const s of [-1, 1]) wood([PX + s * 0.95, 3.8, PF - 0.22 + s * 0.006], [PX, 4.65, PF - 0.22 + s * 0.006], 0.14, 0.16, 1.02);
        B.frame({ x: 0, z: 0, yaw: -YAW }, () => roof({ c: -PX, x0: zf + 0.1, x1: PF + 0.2, run: 1.95, yE: 3.66, yR: 5.22, e1: true, tails: false }));
        // ---------- пристройка щипцом вперёд
        const AX = -6.1, AW = 2.6, Z0 = -5.1, Z1 = 4.8, AT = 3.85, AR = 6.75, AC = (Z0 + Z1) / 2, L0 = AX - AW;
        base(L0 - 0.12, AX + AW + 0.12, Z0 - 0.12, Z1 + 0.12, YB - 0.015);
        B.box('plaster', AX, (YB - 0.05 + AT) / 2, AC, 2 * AW, AT - YB + 0.05, Z1 - Z0, {});
        for (const z of [Z0, Z1]) face('plaster', [[AX - AW, AT, z], [AX + AW, AT, z], [AX, AR - 0.2, z]], [AX, 4, AC]);
        B.frame({ x: 0, z: 0, yaw: -YAW }, () => roof({ c: -AX, x0: Z0 - 0.4, x1: Z1 + 0.4, run: 3.02, yE: 3.62, yR: AR, e0: true, e1: true }));
        chimney(AX - 1.35, -2.2, 4.9, 7.35, 0.95, 0.95);
        for (const yaw of [0, Math.PI]) B.frame({ x: AX, z: AC, yaw }, () => {
            const z = (Z1 - Z0) / 2, a = AW - 0.12;
            frame(z, [-a, a], YB, AT, -AW - 0.05, AW + 0.05, [AT, 1.36], [[-a, 2.95, -a + 0.8, AT], [a, 2.95, a - 0.8, AT]]);
            wood([0, 5.45, z + 0.04], [0, AR - 0.55, z + 0.04], 0.22, 0.18); wood([-1.15, 5.45, z + 0.07], [1.15, 5.45, z + 0.07], 0.18, 0.2, 1.08);
            for (const q of [-1, 1]) wood([q * 2.0, AT, z + 0.03 + q * 0.006], [q * 0.98, 5.45, z + 0.03 + q * 0.006], 0.17, 0.18, 1.0);
            swin(0, 4.7, z, 0.72, 0.85); swin(0, 2.42, z, 1.1, 1.0);
            // черепичный козырёк над окном
            face('slate', [[-1.2, 3.55, z + 0.02], [1.2, 3.55, z + 0.02], [1.2, 3.2, z + 0.62], [-1.2, 3.2, z + 0.62]], [0, 0, z]); face('mbeam', [[-1.2, 3.45, z + 0.02], [1.2, 3.45, z + 0.02], [1.2, 3.1, z + 0.62], [-1.2, 3.1, z + 0.62]], [0, 9, z], { t: 0.6, uv: 1.36 });
            wood([-1.24, 3.15, z + 0.62], [1.24, 3.15, z + 0.62], 0.09, 0.14, 1.08); for (const q of [-1, 1]) { wood([q * 1.21, 3.5, z], [q * 1.21, 3.15, z + 0.63], 0.08, 0.16, 1.08); wood([q * 1.05, 2.78, z + 0.02], [q * 1.05, 3.14, z + 0.52], 0.1, 0.12, 1.02); }
        });
        B.frame({ x: AX, z: AC, yaw: -YAW }, () => {   // глухая длинная сторона: три одинаковых пролёта
            const e = (Z1 - Z0) / 2, a = e - 0.12, p = a / 3;
            frame(AW, [-a, -p, p, a], YB, AT, -e - 0.05, e + 0.05, [AT - 0.2, 1.36], [[-p, 1.36, 0, AT - 0.2], [p, 1.36, 0, AT - 0.2]]);
            for (const s of [-1, 1]) swin(s * (a + p) / 2, 2.55, AW, 0.95, 1.1);
        });
        B.frame({ x: AX, z: AC, yaw: YAW }, () => {   // короткие куски стены пристройки перед корпусом (к крыльцу) и за ним
            const e = (Z1 - Z0) / 2, q = zf - AC;     // локальная X = −мировая Z
            frame(AW, [-e + 0.12], YB, AT, -e - 0.05, -q, [AT - 0.2, 1.36], []); swin(-(e + q + 0.12) / 2, 2.55, AW, 0.8, 1.05);
        });
        // ---------- крытая веранда
        const S1 = 8.95, ZB = C - H + 0.1, ZF = zf - 0.1, ZM = (ZB + ZF) / 2, FY = 0.9, YH = 4.24, YL = 3.12, SX = S1 + 0.35, z0 = ZB - 0.3, z1 = ZF + 0.3, BY = 2.92, PO = S1 - 0.22, k = (YH - YL) / (SX - X1), ry = x => YH - (x - X1) * k;
        base(X1, S1, ZB - 0.18, ZF + 0.18, FY - 0.1); B.box('mplinth', (X1 + S1) / 2 + 0.03, FY - 0.05, ZM, S1 - X1 + 0.06, 0.12, ZF - ZB + 0.46, { uv: 0.303, t: 1.75, bottom: true });
        face('slate', [[X1, YH, z0], [X1, YH, z1], [SX, YL, z1], [SX, YL, z0]], [7, 0, 0]); face('mbeam', [[X1, YH - 0.17, z0], [X1, YH - 0.17, z1], [SX, YL - 0.17, z1], [SX, YL - 0.17, z0]], [7, 20, 0], { t: 0.5, uv: 1.36 });
        wood([SX, YL - 0.08, z0 + 0.02], [SX, YL - 0.08, z1 - 0.02], 0.14, 0.22, 1.05); for (const z of [z0, z1]) wood([X1 + 0.05, YH - 0.08, z], [SX + 0.05, YL - 0.1, z], 0.18, 0.28, 1.1);
        for (const z of [ZF, ZM, ZB]) {
            wood([PO, FY, z], [PO, BY, z], 0.28, 0.28, 1.1); wood([X1 + 0.02, BY + 0.02, z], [PO + 0.02, BY + 0.02, z], 0.2, 0.22, 1.12); wood([7.4, BY, z], [7.4, ry(7.4) - 0.18, z], 0.15, 0.17, 1.05); wood([PO, 2.25, z], [PO - 0.66, BY, z], 0.14, 0.16, 1.02);
        }
        wood([PO, BY, z0 + 0.1], [PO, BY, z1 - 0.1], 0.24, 0.26, 1.12); for (const [z, b] of [[ZF, ZF - 0.66], [ZB, ZB + 0.66], [ZM, ZM - 0.66], [ZM, ZM + 0.66]]) wood([PO + 0.004, 2.25, z], [PO + 0.004, BY, b], 0.14, 0.16, 1.02);
        for (const y of [1.28, 1.72]) { for (const [a, b] of [[ZB, ZM], [ZM, ZF]]) wood([PO, y, a + 0.1], [PO, y, b - 0.1], 0.1, 0.14, 1.0); for (const z of [ZB, ZF]) wood([X1 + 0.08, y, z], [PO - 0.1, y, z], 0.1, 0.14, 1.0); }
        for (const z of [(ZB + ZM) / 2, (ZM + ZF) / 2]) wood([PO, FY, z], [PO, 1.84, z], 0.16, 0.16, 1.05); for (const z of [ZB, ZF]) wood([7.5, FY, z], [7.5, 1.84, z], 0.16, 0.16, 1.05);
        const crate = (x, y, z, s, h) => { for (const q of [-1, 1]) for (let i = 0; i < 3; i++) { plank(x, y + h * (i + 0.5) / 3, z + q * s / 2, s, h / 3 - 0.012, 0.05, 0, i); plank(x + q * s / 2, y + h * (i + 0.5) / 3, z, 0.05, h / 3 - 0.012, s, 2, i + 2); } for (const a of [-1, 1]) for (const b of [-1, 1]) wood([x + a * s / 2, y, z + b * s / 2], [x + a * s / 2, y + h + 0.02, z + b * s / 2], 0.08, 0.08, 1.0); for (let i = 0; i < 3; i++) plank(x + (i - 1) * s / 3, y + h - 0.02, z, s / 3 - 0.012, 0.05, s - 0.06, 2, i + 1); };
        crate(7.05, FY, -3.75, 0.78, 0.72); crate(7.0, FY + 0.74, -3.78, 0.52, 0.46); crate(7.95, FY, -3.85, 0.62, 0.56); barrel(7.0, FY, -2.8, 0.31, 0.8); barrel(7.1, FY, 1.45, 0.31, 0.8); barrel(7.8, FY, 1.5, 0.27, 0.66);
        for (const x of [-2.95, -2.2]) barrel(x, 0, zf + 0.5, 0.29, 0.74);   // бочки у стены между пристройкой и крыльцом
        const R = (x0, x1, za, zb) => ({ x0, x1, z0: za, z1: zb });
        return { rects: [R(-9.3, -3.4, -5.45, 5.15), R(-3.6, 9.3, -5.15, 2.6), R(-3.5, -1.7, 2.4, 3.15), R(-0.45, 3.25, 2.4, 4.95)], platform: null, w: 18.6, d: 11.4, h: 11.2 };
    }

    // ------------------------------------------------------------------ академия магии (2026-12-24): замена Meshy sapphire_academy
    /** Витраж академии: стрельчатое окно, вне арки прозрачно. n — число створок (2 — обычное, 3 — большое над балконом); ромбы в свинце, сверху синее стекло, снизу тёплый свет. */
    function makeAcademyGlassTex(n) {
        const k = n > 2 ? 2 : 1, W = 256 * k, H = 512 * k, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'), rnd = mulberry32(20 + n);
        const arch = (i) => { const x0 = i, x1 = W - i, ys = i + 0.75 * (x1 - x0), q = 0.55 * (ys - i); g.beginPath(); g.moveTo(x0, H - i); g.lineTo(x0, ys); g.quadraticCurveTo(x0, ys - q, W / 2, i); g.quadraticCurveTo(x1, ys - q, x1, ys); g.lineTo(x1, H - i); g.closePath(); };
        arch(4 * k); g.fillStyle = '#3a2412'; g.fill(); g.save(); arch(13 * k); g.clip();
        const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#2b5fd6'); gr.addColorStop(0.3, '#4f82e6'); gr.addColorStop(0.5, '#a9b4dc'); gr.addColorStop(0.68, '#f0c878'); gr.addColorStop(1, '#d9983c'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
        const d = 32, dh = 44; g.lineWidth = 2.2; g.strokeStyle = 'rgba(30,24,30,0.85)';
        for (let y = -dh, j = 0; y < H + dh; y += dh / 2, j++) for (let x = (j % 2) * d / 2 - d; x < W + d; x += d) { g.beginPath(); g.moveTo(x, y - dh / 2); g.lineTo(x + d / 2, y); g.lineTo(x, y + dh / 2); g.lineTo(x - d / 2, y); g.closePath(); const q = rnd(); g.fillStyle = q < 0.12 ? 'rgba(150,120,220,0.35)' : q < 0.24 ? 'rgba(255,240,200,0.3)' : `rgba(20,40,110,${(rnd() * 0.2).toFixed(2)})`; g.fill(); g.stroke(); }
        const ys = 0.75 * W, lw = W / n, bar = (w, col) => {   // переплёт: средники, малые стрельчатые арки, поперечина, ромб в вершине
            g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round';
            for (let i = 1; i < n; i++) { g.beginPath(); g.moveTo(i * lw, ys * 0.98); g.lineTo(i * lw, H); g.stroke(); }
            for (let i = 0; i < n; i++) { const a = i * lw, m = a + lw / 2, t = ys - lw * (n > 2 && i === 1 ? 1.05 : 0.8); g.beginPath(); g.moveTo(a, ys); g.quadraticCurveTo(a, t + (ys - t) * 0.45, m, t); g.quadraticCurveTo(a + lw, t + (ys - t) * 0.45, a + lw, ys); g.stroke(); }
            const y = ys + (H - ys) * 0.52; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
            const cy = ys * (n > 2 ? 0.3 : 0.36), q = W * 0.085; g.beginPath(); g.moveTo(W / 2, cy - q * 1.5); g.lineTo(W / 2 + q, cy); g.lineTo(W / 2, cy + q * 1.5); g.lineTo(W / 2 - q, cy); g.closePath(); if (w > 9 * k) { g.save(); g.fillStyle = '#ffe3a0'; g.fill(); g.restore(); } g.stroke();
        };
        bar(11 * k, '#3a2412'); bar(5 * k, '#7a5128'); g.restore();
        return chapelTex(c);
    }
    /**
     * academy: двухэтажная академия с синими крышами. Фасад +Z: по центру (x = PX) двери, балкон, большой витраж в щипце; по бокам от него башенки со знамёнами,
     * слева арочная галерея, справа на углу восьмигранная башня. Нижний этаж шире верхнего — между ними пояс черепицы. Без цветов, фонарей и золотых шпилей.
     * PX = 1.3 — середина ступеней: перед ними стоит магистр Элисандра (npc_academy_mage). Габарит держать внутри camBoxes подвала (|z| ≤ 6.4, |x| ≤ 9.5, y ≤ 12).
     */
    function buildAcademy(B, cfg) {
        const K = craftKit(B), { face, frus, bar, wood, plate, flag, roof, plank, hip, IR } = K;
        const ST = 'mstone', S1 = { uv: 0.851, t: [0.86, 0.87, 0.9] }, S2 = { uv: 0.851, t: [1.04, 1.02, 0.98] }, SD = { uv: 0.851, t: [0.7, 0.71, 0.75] }, PL = 'mplinth', P1 = { uv: 0.303, t: 1.75 }, P2 = { uv: 0.303, t: 2.05 };
        const PX = 1.3, YB = 0.9, YL = 4.3, YT = 7.35, YR = 9.75, U = Math.PI / 2;
        const L = { x0: -8.2, x1: 8.0, z0: -5.3, z1: 2.3 }, H = { x0: -7.6, x1: 7.4, z0: -4.7, z1: 1.7 }, CZ = (H.z0 + H.z1) / 2;
        const box = (x0, x1, y0, y1, z0, z1, o, m) => B.box(m || ST, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, Object.assign({}, o || S1));
        // ---------- инструменты: стрельчатая дуга (та же кривая, что на стекле chGlass), окно, восьмигранник
        const arc = (hw, r, n) => { const p = []; for (let i = -n; i <= n; i++) { const t = 1 - Math.abs(i) / n; p.push([Math.sign(i) * hw * (1 - t * t), r * (1.1 * t * (1 - t) + t * t)]); } return p; };
        const arcBars = (mat, x, ys, z, hw, r, n, w, t, o) => { const p = arc(hw, r, n); for (let i = 0; i < 2 * n; i++) { const a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]), e = 0.035 / l, q = z + (i % 2) * 0.006 + (i < n ? 0 : 0.003), A = [x + a[0] - (b[0] - a[0]) * e, ys + a[1] - (b[1] - a[1]) * e, q], C = [x + b[0] + (b[0] - a[0]) * e, ys + b[1] + (b[1] - a[1]) * e, q]; mat === 'mbeam' ? wood(A, C, w, t, 1.05) : bar(mat, A, C, w, t, Object.assign({ ch: 0.03 }, o)); } };
        /** Стрельчатое окно на грани +Z рамки: yb — низ стекла. */
        const gwin = (x, yb, z, w, h, f, mat) => {
            f = f || 0.15; const r = h * 0.371, ys = yb + h - r;
            B.sign(mat || 'acGlass', x, yb + h / 2, z + 0.045, w, h);
            for (const s of [-1, 1]) wood([x + s * (w / 2 + f / 2 - 0.02), yb - 0.05, z + 0.06], [x + s * (w / 2 + f / 2 - 0.02), ys + 0.04, z + 0.06], f, 0.17, 1.05);
            arcBars('mbeam', x, ys, z + 0.058, w / 2 + f / 2 - 0.02, r + f * 0.55, 3, 0.17, f);
            wood([x - w / 2 - f - 0.1, yb - 0.08, z + 0.09], [x + w / 2 + f + 0.1, yb - 0.08, z + 0.09], 0.24, 0.16, 1.12);
        };
        const RT = 1 / Math.cos(Math.PI / 8), V8 = (x, z, a, k) => { const q = (k + 0.5) * Math.PI / 4; return [x + Math.sin(q) * a * RT, z + Math.cos(q) * a * RT]; };   // грань k смотрит на угол k·45° от +Z к +X, вершины k−1 и k
        const oct = (mat, x, z, y0, h, a0, a1, o, cap) => { const lo = [], hi = []; for (let k = 0; k < 8; k++) { const p = V8(x, z, a0, k), q = V8(x, z, a1, k); lo.push([p[0], y0, p[1]]); hi.push([q[0], y0 + h, q[1]]); } for (let k = 0; k < 8; k++) { const j = (k + 7) % 8; face(mat, [lo[j], lo[k], hi[k], hi[j]], [x, y0 + h / 2, z], o); } if (cap & 1) face(mat, hi, [x, y0, z], o); if (cap & 2) face(mat, lo, [x, y0 + h, z], o); };
        const ring8 = (x, z, a, y, w, t, k, ks) => { for (const i of ks || [0, 1, 2, 3, 4, 5, 6, 7]) { const p = V8(x, z, a, (i + 7) % 8), q = V8(x, z, a, i); wood([p[0], y + (i % 2) * 0.008, p[1]], [q[0], y + (i % 2) * 0.008, q[1]], w, t, k); } };
        /** Восьмигранный шатёр с вогнутыми скатами и деревянной маковкой. */
        const spire = (x, z, a, yE, yA) => {
            const ym = yE + (yA - yE) * 0.4; oct('slate', x, z, yE, ym - yE, a, a * 0.55, {}); oct('slate', x, z, ym, yA - ym, a * 0.55, 0.07, {});
            for (let k = 0; k < 8; k++) { const p = V8(x, z, a, k), q = V8(x, z, a * 0.55, k), r = V8(x, z, 0.08, k); wood([p[0], yE + 0.02, p[1]], [q[0], ym + 0.02, q[1]], 0.13, 0.12, 1.0); wood([q[0], ym + 0.02, q[1]], [r[0], yA + 0.02, r[1]], 0.13, 0.12, 1.0); }
            ring8(x, z, a - 0.02, yE - 0.05, 0.16, 0.2, 1.08); const u = []; for (let k = 0; k < 8; k++) { const p = V8(x, z, a - 0.04, k); u.push([p[0], yE - 0.1, p[1]]); } face('mbeam', u, [x, yE + 2, z], { t: 0.55, uv: 1.36 });
            oct('mbeam', x, z, yA - 0.16, 0.2, 0.2, 0.17, { t: 1.1, uv: 1.36 }, 3); oct('mbeam', x, z, yA + 0.04, 0.42, 0.13, 0.03, { t: 1.0, uv: 1.36 }, 1);
        };
        /** Стена этажа: стойки xs, обвязки, окна в пролётах, кронштейны; всё на грани +Z рамки. */
        const wall = (z, xs, y0, y1, xa, xb, W, o) => {
            o = o || {}; for (const x of xs) { wood([x, y0, z + 0.05], [x, y1, z + 0.05], 0.26, 0.22, 1.08); if (o.br) { wood([x, y1 - 0.75, z + 0.1], [x, y1 - 0.06, z + o.br], 0.18, 0.18, 1.05); } }
            wood([xa, y1 - 0.12, z + 0.075], [xb, y1 - 0.12, z + 0.075], 0.22, 0.26, 1.12); wood([xa, y0 + 0.12, z + 0.075], [xb, y0 + 0.12, z + 0.075], 0.22, 0.24, 1.12);
            if (o.band) { wood([xa, y0 + 0.62, z + 0.06], [xb, y0 + 0.62, z + 0.06], 0.18, 0.16, 1.08); for (let i = 0; i < xs.length - 1; i++) { const a = xs[i], b = xs[i + 1], m = (a + b) / 2; for (const [p, q] of [[a, (a + m) / 2], [m, (a + m) / 2], [m, (m + b) / 2], [b, (m + b) / 2]]) wood([p, y0 + 0.18, z + 0.03], [q, y0 + 0.6, z + 0.03 + (p > q ? 0.006 : 0)], 0.12, 0.1, 1.0); } }
            if (W) for (let i = 0; i < xs.length - 1; i++) gwin((xs[i] + xs[i + 1]) / 2, W.y, z, W.w, W.h);
        };
        const split = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
        // ---------- корпус: цоколь, нижний этаж (слева впереди — галерея), верхний этаж
        const TX = 6.45, TZ = 0.9, TL = 1.95, TU = 1.72, GX = -1.9, GZ = 0.7;   // галерея: x до GX, стена в глубине на GZ
        for (const [xb, zb] of [[TX, L.z1], [L.x1, TZ]]) { box(xb === TX ? L.x0 - 0.14 : TX, xb + (xb === TX ? 0 : 0.14), -0.4, YB, L.z0 - 0.14, zb + (xb === TX ? 0.14 : 0), SD); box(xb === TX ? L.x0 - 0.2 : TX, xb + (xb === TX ? 0 : 0.2), YB - 0.14, YB + 0.02, L.z0 - 0.2, zb + (xb === TX ? 0.2 : 0), Object.assign({ bottom: true }, P1), PL); }
        box(L.x0, L.x1, YB, YL, L.z0, GZ); box(GX, TX, YB, YL, GZ, L.z1); box(H.x0, H.x1, YL - 0.1, YT, H.z0, H.z1, Object.assign({ bottom: true }, S2));
        // пояс нижних крыш вокруг корпуса
        const SO = 0.55, yW = 4.98, yO = 4.08, IN = H, OU = { x0: L.x0 - SO, x1: L.x1 + SO, z0: L.z0 - SO, z1: L.z1 + SO };
        const ringRoof = () => {
            const c = (r, y) => [[r.x0, y, r.z1], [r.x1, y, r.z1], [r.x1, y, r.z0], [r.x0, y, r.z0]], a = c(IN, yW), b = c(OU, yO), e = c(OU, yO - 0.1);
            // передняя полоса кончается под башней (x = TX), правая начинается за ней (z = TZ): угол пояса не выходит из восьмигранника
            const cut = (p, i, j) => { const q = p.slice(); if (i === 0 && j === 1) q[0] = TX; if (i === 1 && j === 0) q[2] = TZ; return q; };
            for (let i = 0; i < 4; i++) {
                const j = (i + 1) % 4, P = r => [cut(r[i], i, 0), cut(r[j], i, 1)], A = P(a), Bo = P(b), Eo = P(e), up = p => [p[0], p[1] - 0.16, p[2]], w = i % 2 * 0.012;
                face('slate', [Bo[0], Bo[1], A[1], A[0]], [0, 0, CZ]); face('mbeam', [Eo[0], Eo[1], up(A[1]), up(A[0])], [0, 20, CZ], { t: 0.5, uv: 1.36 }); if (i !== 1) wood(b[i], a[i], 0.2, 0.16, 1.05);
                wood([Bo[0][0], yO - 0.07, Bo[0][2]], [Bo[1][0], yO - 0.07, Bo[1][2]], 0.15, 0.2 + w, 1.08); wood([A[0][0], yW + 0.02, A[0][2]], [A[1][0], yW + 0.02, A[1][2]], 0.2, 0.17 + w, 1.08);
            }
        }; ringRoof();
        // главная крыша: вальмовая, конёк вдоль X
        const EO = 0.62, yE = 7.3, E = { x0: H.x0 - EO, x1: H.x1 + EO, z0: H.z0 - EO, z1: H.z1 + EO }, r0 = E.x0 + 2.9, r1 = E.x1 - 2.9;
        {
            const c = [[E.x0, yE, E.z1], [E.x1, yE, E.z1], [E.x1, yE, E.z0], [E.x0, yE, E.z0]], P = [r0, YR, CZ], Q = [r1, YR, CZ], ins = [0, 5, CZ];
            face('slate', [c[0], c[1], Q, P], ins); face('slate', [c[2], c[3], P, Q], ins); face('slate', [c[1], c[2], Q], ins); face('slate', [c[3], c[0], P], ins);
            face('mbeam', c.map(p => [p[0], yE - 0.12, p[2]]), [0, 20, CZ], { t: 0.5, uv: 1.36 });
            [[c[0], P], [c[1], Q], [c[2], Q], [c[3], P]].forEach(([a, b]) => wood([a[0], a[1] + 0.02, a[2]], [b[0], b[1] + 0.02, b[2]], 0.22, 0.16, 1.05)); wood([r0 - 0.1, YR + 0.04, CZ], [r1 + 0.1, YR + 0.04, CZ], 0.3, 0.2, 1.02);
            for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4]; wood([a[0], yE - 0.07, a[2]], [b[0], yE - 0.07, b[2]], 0.16, 0.22 + (i % 2) * 0.012, 1.08); }
            for (const x of [r0, r1]) { oct('mbeam', x, CZ, YR - 0.08, 0.26, 0.24, 0.2, { t: 1.1, uv: 1.36 }, 3); oct('mbeam', x, CZ, YR + 0.18, 0.42, 0.15, 0.03, { t: 1.0, uv: 1.36 }, 1); }
        }
        // ---------- каркас и окна: тыл, торцы, фасад слева
        const W1 = { y: 1.5, w: 0.92, h: 1.95 }, W2 = { y: 5.35, w: 0.88, h: 1.6 };
        B.frame({ x: 0, z: 0, yaw: Math.PI }, () => {
            wall(-L.z0, split(-L.x1 + 0.13, -L.x0 - 0.13, 6), YB, YL - 0.2, -L.x1 - 0.06, -L.x0 + 0.06, W1); wall(-H.z0, split(-H.x1 + 0.13, -H.x0 - 0.13, 6), YL + 0.6, YT, -H.x1 - 0.06, -H.x0 + 0.06, Object.assign({}, W2, { y: 5.62, h: 1.42 }), { band: false, br: 0.5 });
        });
        B.frame({ x: 0, z: 0, yaw: -U }, () => {   // левый торец: локальная X = мировая Z
            wall(-L.x0, split(L.z0 + 0.13, GZ - 0.13, 2), YB, YL - 0.2, L.z0 - 0.06, GZ + 0.06, W1); wall(-H.x0, split(H.z0 + 0.13, H.z1 - 0.13, 3), YL + 0.6, YT, H.z0 - 0.06, H.z1 + 0.06, { y: 5.62, w: 0.88, h: 1.42 }, { br: 0.5 });
        });
        B.frame({ x: 0, z: 0, yaw: U }, () => {    // правый торец до башни: локальная X = −мировая Z
            wall(L.x1, split(1.12, -L.z0 - 0.13, 2), YB, YL - 0.2, 0.9, -L.z0 + 0.06, W1); wall(H.x1, split(0.95, -H.z0 - 0.13, 2), YL + 0.6, YT, 0.8, -H.z0 + 0.06, { y: 5.62, w: 0.88, h: 1.42 }, { br: 0.5 });
        });
        B.frame({ x: 0, z: 0, yaw: 0 }, () => {
            wall(H.z1, split(H.x0 + 0.13, -2.55, 2), YL + 0.6, YT, H.x0 - 0.06, -2.3, { y: 5.62, w: 1.0, h: 1.42 }, { br: 0.5 });
            wall(GZ, split(L.x0 + 0.13, GX - 0.2, 3), YB, YL - 0.2, L.x0 - 0.02, GX, W1);   // стена в глубине галереи
        });
        // ---------- арочная галерея: колонны на тумбах, арки из камня с деревянной дугой, перила
        const GF = 2.12, xs = split(L.x0 + 0.2, -2.4, 3), gy = 2.55, gr = 0.95, gt = YL - 0.18;
        const pier = (x, z) => { frus(PL, x, z, YB - 0.05, 0.62, 0.46, 0.46, 0.42, 0.42, P2); oct(ST, x, z, YB + 0.55, gy - YB - 0.75, 0.155, 0.135, S2); frus(PL, x, z, gy - 0.22, 0.24, 0.3, 0.3, 0.46, 0.46, Object.assign({ bottom: true }, P2)); };
        const arcade = (xa, xb, z) => {   // арка в стенке толщиной 0.3 между осями колонн
            const xc = (xa + xb) / 2, hw = (xb - xa) / 2 - 0.2, p = arc(hw, gr, 4), d = 0.15, ins = [xc, gy + 0.2, z];
            for (const s of [-1, 1]) {
                for (let i = 0; i < 8; i++) face(ST, [[xc + p[i][0], gy + p[i][1], z + s * d], [xc + p[i + 1][0], gy + p[i + 1][1], z + s * d], [xc + p[i + 1][0], gt, z + s * d], [xc + p[i][0], gt, z + s * d]], ins, S2);
                for (const q of [-1, 1]) face(ST, [[xc + q * hw, gy, z + s * d], [xc + q * (hw + 0.2), gy, z + s * d], [xc + q * (hw + 0.2), gt, z + s * d], [xc + q * hw, gt, z + s * d]], ins, S2);
            }
            for (let i = 0; i < 8; i++) face(ST, [[xc + p[i][0], gy + p[i][1], z - d], [xc + p[i][0], gy + p[i][1], z + d], [xc + p[i + 1][0], gy + p[i + 1][1], z + d], [xc + p[i + 1][0], gy + p[i + 1][1], z - d]], [xc, gy + 5, z], SD);
            arcBars('mbeam', xc, gy, z + d + 0.03, hw + 0.06, gr + 0.07, 4, 0.12, 0.15);
            for (const y of [1.18, 1.72]) wood([xa + 0.18, y, z], [xb - 0.18, y, z], 0.14, 0.12, 1.08); const n = Math.max(2, Math.round((xb - xa - 0.4) / 0.27)); for (let i = 0; i < n; i++) { const x = xa + 0.2 + (xb - xa - 0.4) * (i + 0.5) / n; wood([x, 1.2, z], [x, 1.7, z], 0.085, 0.085, 1.0); }
        };
        for (const x of xs) pier(x, GF);
        for (let i = 0; i < 3; i++) arcade(xs[i], xs[i + 1], GF);
        wood([L.x0 - 0.06, gt - 0.02, GF + 0.02], [GX, gt - 0.02, GF + 0.02], 0.36, 0.26, 1.12); for (const x of xs) { wood([x, gy + 0.05, GF + 0.17], [x, gt, GF + 0.17], 0.24, 0.12, 1.08); }
        B.frame({ x: 0, z: 0, yaw: -U }, () => { arcade(GZ + 0.05, GF, -xs[0]); wood([GZ - 0.02, gt - 0.03, -xs[0] + 0.02], [GF + 0.16, gt - 0.03, -xs[0] + 0.02], 0.36, 0.24, 1.1); });
        face('mbeam', [[L.x0, YL - 0.12, GZ], [GX, YL - 0.12, GZ], [GX, YL - 0.12, L.z1 + 0.1], [L.x0, YL - 0.12, L.z1 + 0.1]], [-5, 20, 1], { t: 0.6, uv: 1.36 });   // потолок галереи
        // ---------- восьмигранная башня на правом углу
        oct(ST, TX, TZ, -0.4, YB + 0.4, TL + 0.14, TL + 0.14, SD); oct(PL, TX, TZ, YB - 0.14, 0.17, TL + 0.21, TL + 0.21, P1, 3); oct(ST, TX, TZ, YB, YL + 0.2 - YB, TL, TL, S1); oct(ST, TX, TZ, YL, YT + 0.1 - YL, TU, TU, S2);
        const FK = [0, 1, 2, 3, 7];   // видимые грани: перед, право, диагонали
        const so = TL + 0.5; oct('slate', TX, TZ, yO + 0.02, yW - yO + 0.03, so, TU, {}); { const u = []; for (let k = 0; k < 8; k++) { const p = V8(TX, TZ, so - 0.03, k); u.push([p[0], yO - 0.06, p[1]]); } face('mbeam', u, [TX, 20, TZ], { t: 0.5, uv: 1.36 }); }
        ring8(TX, TZ, so - 0.02, yO - 0.05, 0.15, 0.19, 1.08, FK); ring8(TX, TZ, TU + 0.05, yW + 0.09, 0.2, 0.2, 1.1, FK);
        for (let k = 0; k < 8; k++) {
            const p = V8(TX, TZ, so, k), q = V8(TX, TZ, TU, k), c = V8(TX, TZ, TL + 0.01, k), u = V8(TX, TZ, TU + 0.01, k); if (k > 3 && k < 6) continue;
            wood([p[0], yO + 0.04, p[1]], [q[0], yW + 0.07, q[1]], 0.13, 0.12, 1.02); wood([c[0], YB, c[1]], [c[0], YL - 0.15, c[1]], 0.27, 0.27, 1.08); wood([u[0], yW, u[1]], [u[0], YT, u[1]], 0.25, 0.25, 1.08);
        }
        for (const k of FK) B.frame({ x: TX, z: TZ, yaw: k * Math.PI / 4 }, () => {
            const h1 = TL * Math.tan(Math.PI / 8), h2 = TU * Math.tan(Math.PI / 8), e = (k % 2) * 0.008;
            wood([-h1 - 0.03, YB + 0.13 + e, TL + 0.06], [h1 + 0.03, YB + 0.13 + e, TL + 0.06], 0.2, 0.22, 1.12); wood([-h1 - 0.03, YL - 0.33 + e, TL + 0.06], [h1 + 0.03, YL - 0.33 + e, TL + 0.06], 0.2, 0.24, 1.12); gwin(0, 1.5, TL, 0.8, 1.95, 0.14);
            wood([-h2 - 0.03, YT - 0.14 + e, TU + 0.06], [h2 + 0.03, YT - 0.14 + e, TU + 0.06], 0.2, 0.26, 1.12); gwin(0, 5.5, TU, 0.72, 1.45, 0.13);
            for (const s of [-1, 1]) wood([s * (h2 - 0.02), YT - 0.7, TU + 0.1], [s * (h2 + 0.12), YT + 0.02, TU + 0.42], 0.14, 0.16, 1.05);
        });
        spire(TX, TZ, TU + 0.58, YT + 0.12, 10.6);
        // ---------- средняя часть: выступ с дверями, щипец с большим витражом
        const CW = 1.95, ZF = 3.0, GE = 7.4, GR = 9.86, GRUN = 2.35;
        box(PX - CW, PX + CW, -0.4, YL + 0.3, 1.5, ZF, S1); box(PX - CW, PX + CW, YL + 0.3, GE + 0.1, 0.5, ZF, S2);
        const sl = (GR - GE) / GRUN; face(ST, [[PX - CW, GE + 0.1, ZF], [PX + CW, GE + 0.1, ZF], [PX + CW, GR - 0.22 - CW * sl + 0.1, ZF], [PX, GR - 0.22, ZF], [PX - CW, GR - 0.22 - CW * sl + 0.1, ZF]], [PX, 7, 0], S2);
        B.frame({ x: 0, z: 0, yaw: -U }, () => roof({ c: -PX, x0: CZ, x1: ZF + 0.72, run: GRUN, yE: GE, yR: GR, e1: true, tails: false }));
        gwin(PX, 5.3, ZF, 1.9, 3.3, 0.2, 'acGlassB'); arcBars(ST, PX, 5.3 + 3.3 * 0.629, ZF + 0.03, 1.24, 1.5, 5, 0.16, 0.24, Object.assign({}, S2, { t: 1.2 }));
        for (const s of [-1, 1]) { bar(ST, [PX + s * 1.24, 4.7, ZF + 0.03], [PX + s * 1.24, 7.42, ZF + 0.03], 0.24, 0.16, Object.assign({}, S2, { t: 1.2, ch: 0.03 })); wood([PX + s * 1.5, 7.1, ZF + 0.12], [PX + s * 1.5, 7.75, ZF + 0.62], 0.16, 0.18, 1.05); }
        wood([PX - 0.78, 9.1, ZF + 0.46], [PX + 0.78, 9.1, ZF + 0.46], 0.18, 0.2, 1.1); wood([PX, 9.12, ZF + 0.46], [PX, GR - 0.3, ZF + 0.46], 0.2, 0.18, 1.06);
        plate(PX, GR - 0.12, ZF + 0.92, 0.34, 0.4);
        // башенка-фонарь на коньке
        box(PX - 0.55, PX + 0.55, 9.2, 10.75, 0.0, 1.1, S1); box(PX - 0.64, PX + 0.64, 10.62, 10.78, -0.09, 1.19, Object.assign({ bottom: true }, P2), PL); hip(PX, 0.55, 0.78, 0.78, 10.86, 11.5, 0.05);
        // боковые башенки со знамёнами
        const TT = 0.92, TC = 2.42;
        for (const s of [-1, 1]) {
            const x = PX + s * 2.72;
            box(x - TT - 0.02, x + TT + 0.02, -0.4, YL + 0.12, 1.2, TC + TT, S1); box(x - TT - 0.14, x + TT + 0.14, -0.4, YB, 1.2, TC + TT + 0.12, SD); box(x - TT - 0.2, x + TT + 0.2, YB - 0.14, YB + 0.035, 1.2, TC + TT + 0.18, Object.assign({ bottom: true }, P1), PL);
            oct(ST, x, TC, YL + 0.1, YT + 0.1 - YL, TT, TT, S2); oct(PL, x, TC, YL - 0.02, 0.2, TT + 0.16, TT + 0.16, P2, 3); ring8(x, TC, TT + 0.05, YL + 0.36, 0.16, 0.2, 1.1);
            for (let k = 0; k < 8; k++) { const u = V8(x, TC, TT + 0.005, k); wood([u[0], YL + 0.2, u[1]], [u[0], YT + 0.05, u[1]], 0.15, 0.15, 1.08); }
            ring8(x, TC, TT + 0.05, YT - 0.1, 0.16, 0.22, 1.12); gwin(x, 5.25, TC + TT, 0.42, 1.7, 0.11);
            B.frame({ x, z: TC, yaw: s * U / 2 }, () => gwin(0, 5.25, TT, 0.42, 1.7, 0.11));
            spire(x, TC, TT + 0.42, YT + 0.12, 9.5);
            flag(x, YL - 0.14, TC + TT + 0.22, 1.05, 2.6); for (const q of [-1, 1]) wood([x + q * 0.5, YL - 0.14, TC + TT - 0.05], [x + q * 0.5, YL - 0.14, TC + TT + 0.26], 0.08, 0.08, 1.0);
        }
        // ---------- двери: каменная арка, две створки из досок с коваными полосами
        const DH = 1.02, DS = 2.5, DR = 1.22;
        for (let i = 0; i < 10; i++) { const w = 2 * DH / 10, x = -DH + (i + 0.5) * w, t = Math.sqrt(Math.max(0, 1 - (Math.abs(x) + w / 2) / DH)), t2 = Math.sqrt(1 - Math.max(0, Math.abs(x) - w / 2) / DH), f = q => DS + DR * (1.1 * q * (1 - q) + q * q), a = f(x < 0 ? t : t2), b = f(x < 0 ? t2 : t), z = ZF + 0.05 + (i % 2) * 0.012; wood([PX + x, YB, z], [PX + x, Math.max(a, b), z], w - 0.008, 0.1, 0.82 + (i % 3) * 0.08, { ch: 0.012 }); }
        wood([PX, YB, ZF + 0.12], [PX, DS + DR - 0.08, ZF + 0.12], 0.09, 0.08, 0.95);
        for (const s of [-1, 1]) { for (const y of [1.35, 2.25, 2.95]) bar('raw', [PX + s * (y > 2.9 ? 0.86 : 0.98), y, ZF + 0.125], [PX + s * 0.2, y, ZF + 0.125], 0.05, 0.1, { t: IR, ch: 0.012 }); bar('raw', [PX + s * 0.16, 1.75, ZF + 0.16], [PX + s * 0.16, 2.1, ZF + 0.16], 0.05, 0.06, { t: IR, ch: 0.015 }); }
        for (const [w, z, d, k] of [[0.17, ZF + 0.12, 0.26, 1.25], [0.42, ZF + 0.05, 0.16, 1.05]]) { for (const s of [-1, 1]) bar(ST, [PX + s * (DH + w - 0.07), YB, z], [PX + s * (DH + w - 0.07), DS + 0.03, z], 0.24, d, { uv: 0.851, t: k, ch: 0.03 }); arcBars(ST, PX, DS, z, DH + w - 0.07, DR + w - 0.03, 5, d, 0.24, { uv: 0.851, t: k }); }
        // ---------- крыльцо, колонны и балкон
        const PF = 4.5, BW = 1.86, SW = 1.5;
        box(PX - BW - 0.1, PX + BW + 0.1, -0.4, YB - 0.1, ZF, PF, SD); box(PX - BW - 0.16, PX + BW + 0.16, YB - 0.14, YB + 0.05, ZF, PF + 0.05, Object.assign({ bottom: true }, P1), PL);
        for (let i = 0; i < 5; i++) { const h = 0.79 - i * 0.158; box(PX - SW - 0.01 * i, PX + SW + 0.01 * i, -0.4, h, PF + 0.03 + i * 0.27, PF + 0.31 + i * 0.27, { uv: 0.303, t: 1.65 + (i % 2) * 0.15 }, PL); }
        for (const s of [-1, 1]) {
            const x = PX + s * 1.55, z = 4.02;
            frus(PL, x, z, YB, 0.5, 0.66, 0.66, 0.56, 0.56, P2); oct(ST, x, z, YB + 0.48, 2.1, 0.24, 0.21, S2); oct(PL, x, z, 3.44, 0.14, 0.27, 0.27, P2, 3); frus(ST, x, z, 3.56, 0.66, 0.44, 0.44, 0.7, 0.7, Object.assign({ bottom: true }, S2));
            wood([x, 3.45, z - 0.1], [x, 4.2, ZF + 0.1], 0.18, 0.2, 1.05); wood([x - s * 0.1, 3.6, z], [x - s * 0.72, 4.2, z], 0.18, 0.2, 1.05);
            box(x - 0.31, x + 0.31, 4.5, 5.48, 3.97, 4.55, S2); box(x - 0.37, x + 0.37, 5.44, 5.58, 3.91, 4.61, Object.assign({ bottom: true }, P2), PL); oct(PL, x, 4.26, 5.57, 0.12, 0.17, 0.12, P2, 1); frus(PL, x, 4.26, 5.68, 0.34, 0.24, 0.24, 0.03, 0.03, Object.assign({ bottom: true }, P2));
            // тумбы у ступеней с кристаллами
            const qx = PX + s * 1.95, qz = 5.2;
            box(qx - 0.45, qx + 0.45, -0.4, 0.32, qz - 0.55, qz + 0.55, SD); box(qx - 0.39, qx + 0.39, 0.3, 1.32, qz - 0.49, qz + 0.49, S1); box(qx - 0.47, qx + 0.47, 1.28, 1.44, qz - 0.57, qz + 0.57, Object.assign({ bottom: true }, P2), PL);
            const CR = [0.008, 0.07, 0.34], C2 = [0.02, 0.15, 0.58]; oct('mbeam', qx, qz, 1.43, 0.1, 0.2, 0.15, { t: 0.9, uv: 1.36 }, 1);
            B.frame({ x: qx, z: qz, yaw: Math.PI / 4 }, () => { frus('potion', 0, 0, 1.5, 0.24, 0.12, 0.12, 0.34, 0.34, { t: CR }); frus('potion', 0, 0, 1.74, 0.5, 0.34, 0.34, 0.01, 0.01, { t: C2 }); });
        }
        box(PX - BW - 0.06, PX + BW + 0.06, 4.24, 4.5, ZF - 0.1, 4.56, Object.assign({ bottom: true }, P2), PL); wood([PX - BW - 0.12, 4.3, 4.6], [PX + BW + 0.12, 4.3, 4.6], 0.2, 0.26, 1.12); for (const s of [-1, 1]) wood([PX + s * (BW + 0.08), 4.295, ZF], [PX + s * (BW + 0.08), 4.295, 4.62], 0.18, 0.24, 1.1);
        for (let i = 0; i < 4; i++) wood([PX - 0.9 + i * 0.6, 4.16, ZF], [PX - 0.9 + i * 0.6, 4.16, 4.5], 0.15, 0.18, 1.0);
        for (const y of [4.62, 5.34]) wood([PX - 1.3, y, 4.3], [PX + 1.3, y, 4.3], 0.17, 0.14, 1.1); for (let i = 0; i < 9; i++) { const x = PX - 1.08 + i * 0.27; oct('mbeam', x, 4.3, 4.68, 0.3, 0.035, 0.07, { t: 1.05, uv: 1.36 }); oct('mbeam', x, 4.3, 4.98, 0.3, 0.07, 0.035, { t: 1.05, uv: 1.36 }); }
        for (const s of [-1, 1]) { for (const y of [4.62, 5.34]) wood([PX + s * 1.55, y, 3.98], [PX + s * 1.55, y, ZF + 0.1], 0.17, 0.14, 1.1); for (let i = 0; i < 3; i++) { const z = 3.32 + i * 0.26; oct('mbeam', PX + s * 1.55, z, 4.68, 0.3, 0.035, 0.07, { t: 1.05, uv: 1.36 }); oct('mbeam', PX + s * 1.55, z, 4.98, 0.3, 0.07, 0.035, { t: 1.05, uv: 1.36 }); } }
        const R = (x0, x1, za, zb) => ({ x0, x1, z0: za, z1: zb });
        return { rects: [R(-8.75, 8.55, -5.75, 2.75), R(4.9, 8.0, 2.6, 3.2), R(PX - 3.95, PX + 3.95, 2.6, 3.65), R(PX - 2.65, PX + 2.65, 3.5, 4.75), R(PX - 2.6, PX + 2.6, 4.6, 5.95)], platform: null, w: 18.4, d: 12, h: 11.9 };
    }

    // ------------------------------------------------------------------ вход в Храм Стихий (саванна): врата-пилоны с печатью
    // Фасад — локальный +Z. Два пилона с рунами четырёх стихий, архитрав с карнизом, между ними — светящаяся печать-портал.
    function buildTempleGate(B, cfg) {
        const rect = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        const SA = [0.8, 0.66, 0.5], SB = [0.7, 0.58, 0.45], SD = [0.52, 0.43, 0.33];       // тёплый древний песчаник
        const GLY = [[-4.55, 2.3, [1.0, 0.36, 0.1]], [-4.55, 4.7, [0.25, 0.6, 1.0]], [4.55, 2.3, [0.88, 0.97, 1.0]], [4.55, 4.7, [0.95, 0.68, 0.28]]];   // огонь, вода | воздух, камень
        for (const s of [-1, 1]) {
            const cx = s * 4.55;
            B.box('stone', cx, -0.35, 0, 4.6, 1.7, 3.2, { t: SD, uv: 0.3 });            // цоколь (уходит под землю)
            B.box('stone', cx, 3.85, 0, 3.8, 6.7, 2.6, { t: SA, uv: 0.3 });             // ствол пилона
            B.box('stone', cx, 7.6, 0, 4.2, 0.8, 3.0, { t: SB, uv: 0.4 });              // капитель
            B.box('stone', cx, 0.62, 1.4, 3.1, 0.24, 0.3, { t: SB });                   // карниз у основания (рельеф фасада)
            B.box('stone', cx, 6.55, 1.4, 3.1, 0.24, 0.3, { t: SB });
            // рамка-панель на фасаде
            B.box('dark', cx, 3.5, 1.33, 2.5, 5.2, 0.06, { t: [0.55, 0.47, 0.38] });
            { const pw = 2.5, ph = 5.2, y0 = 0.9, us = 1 / pw, sc = TEX_M / pw, x0 = cx - pw / 2, z = 1.366;      // резная панель поверх (uv: 1 текстура = панель)
              B.poly('gatePanel', [[x0, y0, z], [x0 + pw, y0, z], [x0 + pw, y0 + ph, z], [x0, y0 + ph, z]], [0, 0, 1], { uv: sc, vs: 1 / ph, ou: -x0 * us, ov: -y0 / ph }); }
            for (const q of [-1, 1]) B.box('stone', cx + q * 1.62, 3.7, 1.34, 0.34, 5.6, 0.2, { t: SB, uv: 0.3 });   // пилястры по краям фасада
        }
        B.box('stone', 0, 6.7, 0, 5.8, 1.0, 2.7, { t: SB, uv: 0.4 });                    // архитрав между пилонами
        { const sw = 5.8, sh = 0.9, x0 = -sw / 2, y0 = 6.25, z = 1.38, sc = TEX_M / sw;                                 // резной фриз знаков стихий над проёмом
          B.poly('gateSign', [[x0, y0, z], [x0 + sw, y0, z], [x0 + sw, y0 + sh, z], [x0, y0 + sh, z]], [0, 0, 1], { uv: sc, vs: 1 / sh, ou: -x0 / sw, ov: -y0 / sh, t: 0.62 }); }
        for (const s2 of [-1, 1]) {                                                       // поясные тяги и зубчики на пилонах
            const cx = s2 * 4.55;
            for (let k = 0; k < 7; k++) B.box('stone', cx - 1.5 + k * 0.5, 7.0, 1.56, 0.28, 0.22, 0.2, { t: SB, uv: 0.3 });   // зубчики под карнизом
        }
        for (let k = 0; k < 11; k++) B.box('stone', -2.75 + k * 0.55, 7.12, 1.56, 0.3, 0.2, 0.2, { t: SB, uv: 0.3 });
        B.box('stone', 0, 7.6, 0, 13.6, 0.8, 3.0, { t: SB, uv: 0.4 });                  // общий карниз
        B.box('stone', 0, 8.3, 0, 8.6, 0.6, 2.2, { t: SA, uv: 0.4 });                   // ступенчатый гребень
        B.box('stone', 0, 8.85, 0, 4.6, 0.5, 1.8, { t: SB, uv: 0.4 });
        // портал между пилонами: светящееся поле на весь проём (без рамы)
        const arch = (w, y1, y2, z, tint, mat) => B.poly(mat, [[-w, -0.1, z], [w, -0.1, z], [w, y1, z], [w * 0.68, y2 - 0.55, z], [0, y2, z], [-w * 0.68, y2 - 0.55, z], [-w, y1, z]], [0, 0, 1], { t: tint });
        B.poly('gatePortal', [[-2.9, -0.1, -0.4], [2.9, -0.1, -0.4], [2.9, 7.3, -0.4], [-2.9, 7.3, -0.4]], [0, 0, 1], { uv: TEX_M });   // uv = метры от оси врат (u: -2.9…2.9, v: высота) — для шейдера   // портал (фиолетовый, как свет главного зала храма): один слой на весь проём до архитрава, без каймы
        // массив скалы позади врат: закрывает «дыру» в горах и край локации (ворота вмурованы в гору)
        // массив разбит вокруг проёма: за завесой — тёмный тоннель глубиной ~4 м с мягко светящейся глухой стенкой (вид прохода)
        const RK = { t: [1.12, 0.76, 0.5], uv: 0.16 };
        for (const q of [-1, 1]) B.box('stone', q * 6.95, 5.25, -7.6, 8.1, 13.5, 12.8, RK);                // слева и справа от проёма (x 2.9…11)
        B.box('stone', 0, 9.65, -7.6, 5.8, 4.7, 12.8, RK);                                                     // над проёмом (y от 6.4)
        B.box('stone', 0, -0.75, -7.6, 5.8, 1.5, 12.8, RK);                                                   // под проёмом (до земли)
        B.box('dark', 0, 2.9, -9.5, 5.8, 10.0, 9.0, { t: [0.14, 0.1, 0.2] });                                  // заглушка тоннеля: z -14…-5
        for (const q of [-1, 1]) B.box('dark', q * 2.85, 3.7, -3.075, 0.1, 7.3, 3.85, { t: [0.16, 0.11, 0.24] });   // боковые стенки тоннеля
        B.box('dark', 0, 7.3, -3.075, 5.8, 0.1, 3.85, { t: [0.12, 0.09, 0.18] });                            // потолок
        B.box('dark', 0, 0.05, -3.075, 5.8, 0.1, 3.85, { t: [0.2, 0.15, 0.3] });                              // пол
        B.poly('runeW', [[-2.8, 0.1, -4.95], [2.8, 0.1, -4.95], [2.8, 7.25, -4.95], [-2.8, 7.25, -4.95]], [0, 0, 1], { t: [0.32, 0.18, 0.62] });   // глухая стенка в конце прохода
        for (const q of [-1, 1]) B.box('stone', q * 8.95, 3.0, 0.2, 3.9, 9.0, 2.8, { t: [1.1, 0.75, 0.5], uv: 0.16 });   // заполнение у боков пилонов
        // тропа камней перед вратами
        for (let k = 0; k < 5; k++) B.box('stone', (k % 2 - 0.5) * 0.9, 0.0, 2.2 + k * 1.2, 2.2, 0.08, 1.0, { t: SD, jit: 0.2 });
        return { rects: [rect(-6.95, -2.55, -1.75, 1.75), rect(2.55, 6.95, -1.75, 1.75), rect(-2.6, 2.6, -3.0, -0.75), rect(-11.0, 11.0, -14.0, -1.0), rect(-10.9, -7.0, -1.4, 1.6), rect(7.0, 10.9, -1.4, 1.6)], platform: null, w: 13.9, d: 3.5, h: 9.1 };
    }

    /** Только светящееся фиолетовое полотно портала (врата — отдельный проп-модель). cfg: W — ширина проёма, H — высота, ox — смещение по X в локальных осях. */
    function buildPortalVeil(B, cfg) {
        const hw = (cfg.W || 3.5) / 2, h = cfg.H || 5.3, ox = cfg.ox || 0, k = 2.9 / hw;   // шейдер рассчитан на полуширину 2.9 м: растягиваем uv
        B.poly('gatePortal', [[ox - hw, -0.1, 0], [ox + hw, -0.1, 0], [ox + hw, h, 0], [ox - hw, h, 0]], [0, 0, 1], { uv: TEX_M * k, ou: -ox * k });
        return { rects: [] };
    }

    // ------------------------------------------------------------------ порт: каменная набережная и дощатые пирсы над глубокой водой
    // seaQuay: ровная каменная стенка вдоль локальной оси X (море — локальный −Z, суша — +Z), верх на уровне земли (B.y), стенка уходит под дно.
    // gaps: [[xc, w], …] в локальных X — разрывы под пирсы (там нет кромки и не закрыт проход). Узкая полоса у края не проходима.
    function buildSeaQuay(B, cfg) {
        const L = cfg.L || 40, DEEP = cfg.deep || 5.6, FACE = -0.85, TH = 1.6;   // стенка lz −0.85…+0.75: перекрывает склон одной клетки рельефа (1 м) у берега — за стенкой нет «канавы»; лицо глубже ватерлинии рельефа (нет мерцания на линии воды)
        const WE = cfg.wallExtra || [0, 0];   // wallExtra [a, b]: стенка длиннее на a (у −X) и b (у +X) — перекрытие с соседней набережной в углу (парапеты не перекрываются)
        const gs = (cfg.gaps || []).map(g => [g[0] - g[1] / 2, g[0] + g[1] / 2]).sort((a, b) => a[0] - b[0]);
        const segs = []; let cur = -L / 2;
        for (const g of gs) { if (g[0] > cur) segs.push([cur, Math.min(g[0], L / 2)]); cur = Math.max(cur, g[1]); }
        if (cur < L / 2) segs.push([cur, L / 2]);
        // сплошная стенка: лицо на lz = −TH/2−0.3 … кладка уходит под дно
        B.box('mstone', (WE[1] - WE[0]) / 2, -DEEP / 2, FACE + TH / 2, L + WE[0] + WE[1], DEEP, TH, { uv: 0.45, t: [0.82, 0.82, 0.84] });
        const rects = [];
        for (const [a, b] of segs) {
            B.box('mplinth', (a + b) / 2, 0.08, -0.05, b - a, 0.16, 1.9, { uv: 0.5 });            // каменная кромка (парапет) над стенкой
            rects.push({ x0: a, x1: b, z0: -1.4, z1: 0.55 });   // верховой зверь ~2.2 м: центр не ближе ~1.4 м к кромке
        }   // швартовые тумбы и утки — модели content/props (post_*, cleat_*), расставлены в world_data.js
        return { rects, platform: null, w: L, d: 1.2, h: 0.7 };
    }

    // beachStair (2026-12-18): лестница с набережной вниз на пляж. Начало — на линии стенки seaQuay (в той же точке, что ось набережной),
    // локальный +Z — к морю (r = π для северной набережной). Стенка набережной: lz −0.75…+0.85 (лицо на +0.85), в её парапете — проём шириной W + 2·0.45.
    // Ступени из камня цоколя (mplinth) от лица стенки до песка (высота спуска drop — по рельефу у подножия, B.groundAt), по бокам щёки из кладки стенки
    // с наклонным парапетом и тумбами внизу. Ходимо: площадка на стенке + пандус до песка (terrain.addPlatform), навигация открыта между щеками (navOpen).
    function buildBeachStair(B, cfg) {
        const W = cfg.W || 3.2, hw = W / 2, F = 0.85, BK = -0.75, T = cfg.tread || 0.36, CW = 0.45, PH = 0.16, LT = 0.03;   // LT — верх плиты площадки
        let drop = cfg.drop;
        if (drop === undefined) drop = B.groundAt ? -B.groundAt(0, F + 2.4) : 1.2;
        drop = Math.max(0.4, drop);
        const N = Math.max(2, Math.round(drop / 0.175)), rise = drop / N;
        const E = F + (N - 1) * T, EE = E + 0.4, yb = -drop - 0.5, yTE = -drop + 0.5;   // E — край последней ступени, EE — конец щеки с тумбой
        // ступени: каждая — блок от песка до своей проступи, чуть нависает над нижней (0.03)
        for (let k = 1; k < N; k++) {
            const z0 = F + (k - 1) * T, top = -k * rise;
            B.box('mplinth', 0, (top + yb) / 2, z0 + T / 2 + 0.015, W, top - yb, T + 0.03, { uv: 0.5, t: 0.93 + B.rnd() * 0.12 });
        }
        B.box('mplinth', 0, -drop - 0.06, E + 0.35, W, 0.2, 0.7, { uv: 0.5, t: 0.9 });   // плита у подножия (наполовину в песке)
        // площадка в проёме парапета: плита на 3 см выше верха стенки и мостовой (верх стенки совпадает с рельефом — мерцал), от края мостовой до лица стенки
        B.box('mplinth', 0, LT - 0.1, (BK - 0.3 + F) / 2 + 0.01, W + 0.02, 0.2, F - BK + 0.3 + 0.02, { uv: 0.5, t: 0.97 });
        const slopeL = Math.hypot(E - F, PH - yTE), ang = Math.atan2(PH - yTE, E - F);
        for (const sx of [-1, 1]) {
            const xc = sx * (hw + CW / 2);
            for (const X of [xc - CW / 2, xc + CW / 2]) {   // боковые грани щеки: выпуклый пятиугольник (откос)
                const nx = Math.sign(X - xc);
                B.poly('mstone', [[X, yb, BK], [X, yb, E], [X, yTE, E], [X, PH, F], [X, PH, BK]], [nx, 0, 0], { uv: 0.45, t: [0.82, 0.82, 0.84] });
            }
            const xa = xc - CW / 2, xb = xc + CW / 2;
            B.poly('mstone', [[xa, yb, BK], [xb, yb, BK], [xb, PH, BK], [xa, PH, BK]], [0, 0, -1], { uv: 0.45, t: [0.82, 0.82, 0.84] });
            // парапет щеки: ровный участок на стенке (продолжение кромки набережной) и наклонный вдоль ступеней
            B.box('mplinth', xc, PH - 0.04, (BK + F) / 2 - 0.12, CW + 0.12, 0.16, F - BK + 0.24, { uv: 0.5 });
            B.box('mplinth', xc, (PH + yTE) / 2 - 0.045, (F + E) / 2, CW + 0.09, 0.16, slopeL + 0.1, { uv: 0.5, rx: ang });   // уже ровного участка на 3 см и на 5 мм ниже: в углу у верха не совпадают боковые грани (мерцали)
            // тумба внизу: кладка с плитой-шапкой
            B.box('mstone', xc, (yb + yTE + 0.2) / 2, (E + EE) / 2, CW + 0.14, yTE + 0.2 - yb, EE - E + 0.14, { uv: 0.45, t: [0.8, 0.8, 0.82] });
            B.box('mplinth', xc, yTE + 0.27, (E + EE) / 2, CW + 0.3, 0.14, EE - E + 0.3, { uv: 0.5, bottom: true });
            B.box('mplinth', xc, yTE + 0.38, (E + EE) / 2, CW - 0.02, 0.08, EE - E - 0.02, { uv: 0.5 });
        }
        const rects = [-1, 1].map(sx => sx > 0 ? { x0: hw - 0.02, x1: hw + CW + 0.15, z0: BK, z1: EE + 0.15 } : { x0: -hw - CW - 0.15, x1: -hw + 0.02, z0: BK, z1: EE + 0.15 });
        const platforms = [{ cx: 0, cz: (BK - 0.3 + F) / 2, hx: hw, hz: (F - BK + 0.3) / 2, y: LT, rampLen: (N - 0.5) * T, rampHx: hw - 0.05, endY: -drop }];
        return { rects, platforms, platform: null, navOpen: { x0: -hw + 0.35, x1: hw - 0.35, z0: BK - 0.3, z1: EE + 0.6 }, w: W + 2 * CW, d: EE - BK, h: 1.0 };
    }

    // seaWarehouse: портовый склад в стиле городских домов (2026-11-27, переделан): каменный первый этаж, фахверк со штукатуркой на втором,
    // синяя черепица (конёк вдоль X), фронтоны с накладными брусьями. Фасад +Z: двое дощатых ворот (рама из бруса, железные полосы),
    // перед каждыми — площадка и ступень (две ступени по ~0.27). Створки — дверь-картинка домов (mdoor), окна — Meshy-окна домов (mwinnf).
    // cfg: W (вдоль x, 16), D (9), roofAng?, seed. Пролёты, окна, высоты этажей и ворота растут с W (ступени — нет): W 23 × D 13 ≈ габарит Meshy-склада ×1.533.
    function buildSeaWarehouse(B, cfg) {
        const W = cfg.W || 16, D = cfg.D || 9, FR = D / 2, HX = W / 2;
        const rect = (x0, x1, z0, z1) => ({ x0, x1, z0, z1 });
        const ST = 'mstone', PL = 'mplinth', UVS = 0.851, UVP = 0.303;
        // размеры растут с W: hs — множитель высот этажей, ворот и окон (W 16 → 1.0, W 23 → 1.2); ступени не растут
        const hs = Math.max(1, Math.sqrt(W / 16)), big = W > 18;
        const yP = 0.55, yJ = 3.75 * hs, yTop = 6.0 * hs, OV = 0.25, xU = HX + OV, zU = FR + OV;   // цоколь, перекрытие, верх второго этажа; вынос второго этажа
        const nB = Math.max(4, 2 * Math.round(W / 8)), bayX = 2 * xU / nB, nS = Math.max(2, Math.round(D / 4.5)), bayZ = 2 * zU / nS;   // пролёты фахверка: фасад/тыл, бока
        const kW = Math.min(1, 0.85 * hs), yWin2 = yJ + 0.22 + 0.605 * kW;   // низ окна на 8 см выше балки перекрытия (ниже — мерцание с балкой)                                                            // окна второго этажа
        const beam = (x, y, z, sx, sy, sz, tint, o) => B.box('mbeam', x, y, z, sx, sy, sz, Object.assign({ t: tint === undefined ? 1.0 : Math.min(1.15, 0.45 + tint * 0.7), uv: 1.36, vert: !(o && (o.rx || o.ry || o.rz)) && sy > sx && sy > sz }, o || {}));
        const window = (x, z, yaw, y, k) => B.frame({ x, z, yaw }, () => B.sign('mwinnf', 0, y + 0.14 * k, 0.06, 2.3 * k, 1.49 * k));
        const rects = [rect(-HX - 0.3, HX + 0.3, -FR - 0.3, FR + 0.3), rect(-HX + 1.0, HX - 1.0, FR, FR + 1.5)];

        // ---------- первый этаж: цоколь и камень
        B.box(PL, 0, (yP - 0.6) / 2, 0, W + 0.4, yP + 0.6, D + 0.4, { uv: UVP });
        B.box(ST, 0, (yP + yJ) / 2, 0, W, yJ - yP, D, { uv: UVS });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(sx * (HX - 0.06), (yP + yJ - 0.14) / 2, sz * (FR - 0.06), 0.26, yJ - 0.14 - yP, 0.26, 0.8);   // угловые стойки (верх под балкой перекрытия)
        beam(0, yJ + 0.02, 0, W + 0.65, 0.24, D + 0.65, 0.7, { bottom: true });                                         // балка перекрытия (вынос)

        // ---------- второй этаж: штукатурка, фахверк
        B.box('plaster', 0, (yJ + 0.14 + yTop) / 2, 0, 2 * xU, yTop - yJ - 0.14, 2 * zU, { uv: 1.0, t: [1.03, 1.0, 0.93] });
        beam(0, yTop - 0.06, 0, 2 * xU + 0.2, 0.22, 2 * zU + 0.2, 0.7);                                               // верхняя обвязка (верх на 5 см выше стены)
        const yM = (yJ + 0.14 + yTop - 0.17) / 2, hM = yTop - 0.17 - yJ - 0.14;                                          // стойки между перекрытием и обвязкой
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(sx * (xU - 0.02), yM, sz * (zU - 0.02), 0.2, hM, 0.2, 0.8);   // угловые стойки верха
        for (const sz of [-1, 1]) for (let i = 1; i < nB; i++) beam(-xU + i * bayX, yM, sz * (zU + 0.05), 0.16, hM, 0.1, 0.78);
        for (const sx of [-1, 1]) for (let i = 1; i < nS; i++) beam(sx * (xU + 0.05), yM, -zU + i * bayZ, 0.1, hM, 0.16, 0.78);
        // раскосы в крайних пролётах фасада и тыла
        for (const sz of [-1, 1]) for (const sx of [-1, 1]) {
            const x0 = sx * (xU - 0.14), x1 = sx * (xU - bayX + 0.1), dx = x1 - x0, L = Math.hypot(dx, hM) - 0.1, a = Math.atan2(hM, Math.abs(dx));
            beam((x0 + x1) / 2, yM, sz * (zU + 0.04), L, 0.14, 0.08, 0.74, { rz: dx > 0 ? a : -a });   // от нижнего угла к верху средней стойки
        }
        // окна второго этажа: по одному во внутренних пролётах фасада и тыла (крайние — с раскосами), по одному в пролётах боков
        for (const sz of [-1, 1]) for (let i = 1; i < nB - 1; i++) window(-xU + (i + 0.5) * bayX, sz * zU, sz > 0 ? 0 : Math.PI, yWin2, kW);
        for (const sx of [-1, 1]) for (let i = 0; i < nS; i++) window(sx * xU, -zU + (i + 0.5) * bayZ, sx > 0 ? Math.PI / 2 : -Math.PI / 2, yWin2, kW);

        // ---------- крыша (конёк вдоль X) и фронтоны
        const ANG = cfg.roofAng || (big ? 0.51 : 0.58), tan = Math.tan(ANG), ov = 0.55, run = zU + ov, yE = yTop - ov * tan, yR = yTop + zU * tan;
        const slope = run / Math.cos(ANG) + 0.12, yc = (yE + yR) / 2 + 0.1, lenR = 2 * xU + 1.0;
        for (const s of [-1, 1]) B.box('slate', 0, yc, s * run / 2, lenR + (s > 0 ? 0.08 : 0), 0.22, slope, { rx: s * ANG, bottom: true });
        beam(0, yR + 0.17, 0, lenR + 0.3, 0.16, 0.38, 0.72);
        for (const s of [-1, 1]) beam(0, yE, s * run, lenR + 0.2, 0.18, 0.18, 0.72);
        for (const sx of [-1, 1]) {
            B.prism('plaster', 'x', sx * (xU - 0.08), yTop, zU, yR - yTop, 0.16, { uv: 1.2, t: [1.08, 1.03, 0.96] });
            for (const sz of [-1, 1]) beam(sx * (xU + 0.06 + (sz > 0 ? 0.015 : 0)), (yTop + yR) / 2 - 0.04, sz * zU / 2, 0.14, 0.2, zU / Math.cos(ANG) + 0.15, 1.0, { rx: sz * ANG });
            window(sx * (xU + 0.0), 0, sx > 0 ? Math.PI / 2 : -Math.PI / 2, yTop + 0.55 * hs, 0.6 * hs);                       // чердачное окошко
        }

        // ---------- кран посередине крыши (cfg.crane): стоит на переднем скате, стрела над набережной
        if (cfg.crane) roofCrane(B, 0, z => yR + 0.2 - z * tan, run);

        // ---------- ворота: рама из бруса, створки из досок, полосы; площадка и ступень перед каждыми
        const DW = 3.4 * hs, DH = 2.85 * hs;
        for (const dx of [-W * 0.25, W * 0.25]) B.frame({ x: dx, z: FR, yaw: 0 }, () => {
            // две створки: из картинки двери (384×440) берётся только полотно, без рамы и каменных тумб по нижним углам; вторая — зеркально
            for (const sx of [-1, 1]) {
                const b = B.buf('mdoor'), N = B.N(0, 0, 1), u0 = 73 / 384, u1 = 311 / 384, v0 = 1 - 427 / 440, v1 = 1 - 15 / 440, id = [];
                for (const [a, c] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const P = B.T(sx < 0 ? (a - 1) * DW / 2 : a * DW / 2, yP + c * (DH + 0.07), 0.08), k = sx < 0 ? a : 1 - a; id.push(b.vert(P[0], P[1], P[2], N[0], N[1], N[2], u0 + (u1 - u0) * k, v0 + (v1 - v0) * c, 1, 1, 1)); }
                b.i.push(id[0], id[1], id[2], id[0], id[2], id[3]);
            }
            beam(0, yP + DH / 2 + 0.03, 0.11, 0.12, DH + 0.06, 0.08, 0.72);                                                       // планка на стыке створок
            for (const sx of [-1, 1]) beam(sx * (DW / 2 + 0.15), (yP + yP + DH + 0.05) / 2, 0.12, 0.3, DH + 0.05, 0.24, 0.82);
            beam(0, yP + DH + 0.22, 0.14, DW + 0.9, 0.34, 0.26, 0.8);                                             // перемычка
            // площадка (верх 0.55, вровень с порогом) и ступень (0.27): нижние части уходят в землю
            B.box(PL, 0, (yP - 0.6) / 2, 0.2 + 0.4, DW + 0.6, yP + 0.6, 0.8, { uv: UVP, t: 1.04 });
            B.box(PL, 0, (0.27 - 0.6) / 2, 1.0 + 0.2, DW + 0.6, 0.87, 0.4, { uv: UVP, t: 1.0 });                  // нижняя ступень той же ширины, что площадка
        });
        // окна первого этажа: между воротами (и в крайних пролётах у большого склада), тыл, бока
        const yWin1 = 1.75 * hs - 0.1, k1 = 0.9 * Math.min(hs, 1.1), xEnd = (W * 0.25 + DW / 2 + 0.3 + HX) / 2;
        window(0, FR, 0, yWin1, k1);
        if (big) for (const sx of [-1, 1]) window(sx * xEnd, FR, 0, yWin1, k1);
        for (const x of big ? [-W * 0.25, 0, W * 0.25] : [0]) window(x, -FR, Math.PI, yWin1, k1);
        for (const sx of [-1, 1]) for (const z of big ? [-D / 4, D / 4] : [0]) window(sx * HX, z, sx > 0 ? Math.PI / 2 : -Math.PI / 2, yWin1, k1);

        return { rects, platform: null, w: W, d: D, h: yR + 1.2 };
    }

    // seaPier: дощатый пирс на сваях над глубокой водой. Начало — на линии набережной (локальный −Z — в море), настил заходит на сушу на ROOT м.
    // W — ширина, D — длина в море; headW/headD — поперечная «головка» на конце (Т-образный пирс). Ходимый настил (terrain.addPlatform);
    // у краёв (1.5 м) клетки навигации закрыты (поле nav) — упасть в воду нельзя, у берега проход открыт. Тумбы по краям — только вид.
    function buildSeaPier(B, cfg) {
        const W = cfg.W || 8, D = cfg.D || 20, ROOT = cfg.root !== undefined ? cfg.root : 1.6, TOP = 0.08, DEEP = cfg.deep || 5.5;
        const HEAD = cfg.headW ? { W: cfg.headW, D: cfg.headD || 6 } : null;
        const rs = [{ cx: 0, cz: (ROOT - D) / 2, hx: W / 2, hz: (D + ROOT) / 2, stem: true }];
        if (HEAD) rs.push({ cx: 0, cz: -D + HEAD.D / 2, hx: HEAD.W / 2, hz: HEAD.D / 2, stem: false });
        for (const R of rs) {
            const zMin = R.cz - R.hz, zMax = R.cz + R.hz;
            // настил: доски ПОПЕРЁК пирса на всю ширину (текстура с лавочки таверны), щели тёмные, снизу продольные брусья (текстура бруса таверны)
            const len = zMax - zMin, GAP = 0.03;
            B.box('raw', R.cx, TOP - 0.12, R.cz, 2 * R.hx - 0.02, 0.04, len - 0.02, { t: [0.06, 0.04, 0.02] });             // тёмная подложка: щели между досками
            for (let z = zMin; z < zMax - 0.05;) {
                const w = Math.min(0.94 + B.rnd() * 0.12, zMax - z);
                const row = Math.floor(B.rnd() * DECK_ATLAS.rows) % DECK_ATLAS.rows;   // одна из 6 досок референса, случайно развёрнута
                B.box('dplank', R.cx, TOP - 0.05, z + w / 2, 2 * R.hx, 0.1, w - GAP, { atlas: { row, fu: B.rnd() < 0.5, fv: B.rnd() < 0.5 }, t: 0.9 + B.rnd() * 0.18 });
                z += w;
            }
            const AR = () => Math.floor(B.rnd() * DECK_ATLAS.rows) % DECK_ATLAS.rows;   // брусья/обвязка/сваи — то же выветренное дерево (атлас досок), темнее настила
            for (const fx of [-0.34, 0, 0.34]) B.box('dplank', R.cx + fx * 2 * R.hx, TOP - 0.26, R.cz, 0.26, 0.18, len - 0.1, { atlas: { row: AR(), ax: 2 }, t: 0.55 });   // верх на 7 см ниже подложки (ближе — мерцал в щелях)   // продольные брусья под настилом (верх ниже верха подложки)
            for (const sx of [-1, 1]) B.box('dplank', R.cx + sx * (R.hx + 0.04), TOP - 0.2, R.cz, 0.3, 0.34, 2 * R.hz + 0.02, { atlas: { row: AR(), ax: 2, fu: B.rnd() < 0.5 }, t: 0.72 + B.rnd() * 0.08 });   // боковая обвязка
            if (!(R.stem && HEAD)) B.box('dplank', R.cx, TOP - 0.23, zMin - 0.04, 2 * R.hx + 0.6, 0.34, 0.3, { atlas: { row: AR() }, t: 0.75 });                 // торцевая обвязка
            // сваи: два ряда по длинным сторонам, шаг ~3.5 м, от дна до настила
            const nz = Math.max(1, Math.round((Math.min(zMax, -0.8) - zMin) / 3.5));
            for (let i = 0; i <= nz; i++) {
                const z = zMin + 0.4 + (Math.min(zMax, -0.8) - zMin - 0.8) * i / nz;
                for (const sx of [-1, 1]) B.cyl('dplank', R.cx + sx * (R.hx - 0.35), -DEEP, z, 0.27, 0.24, DEEP + TOP - 0.3, 8, { jit: 0.12, atlas: { row: AR() }, rings: 1, t: 0.6 });
                if (R.hx > 5) B.cyl('dplank', R.cx, -DEEP, z, 0.27, 0.24, DEEP + TOP - 0.3, 8, { jit: 0.12, atlas: { row: AR() }, rings: 1, t: 0.6 });
            }
        }
        const platforms = rs.map(R => ({ cx: R.cx, cz: R.cz, hx: R.hx, hz: R.hz, y: TOP, rampLen: 0, rampHx: R.hx, endY: TOP, nav: true, openPlus: R.stem }));
        return { rects: [], platform: null, platforms, w: W, d: D, h: 0.7 };
    }

    // ------------------------------------------------------------------ рынок: торговый лоток (2026-12-03)
    // Фасад (покупатель) — локальный +Z. Четыре столба из дубового бруса (cbeam), наклонный полосатый тент (awn0..3, cfg.v)
    // с фестончатым подзором спереди, тканевая задняя стенка, дощатый прилавок (верх 0.95 м) и полки сзади с мелким товаром.
    // Товар на прилавке — пропы в world_data (dy 0.95). rects: весь лоток; покупатель стоит перед прилавком.
    function buildMarketStall(B, cfg) {
        const W = cfg.W || 4.4, D = cfg.D || 2.6, V = ((cfg.v || 0) % 4 + 4) % 4, AW = 'awn' + V, AV = 'awv' + V;
        const hw = W / 2, hd = D / 2, HF = cfg.HF || 2.9, HB = cfg.HB || 2.35, TOP = 0.95, OV = 0.75;
        const P = 0.16, zF = hd - 0.1, zB = -hd + 0.1, run = zF - zB, ang = Math.atan2(HB - HF, run), Lr = Math.hypot(run, HB - HF);
        const bm = (cx, cy, cz, sx, sy, sz, o) => B.box('cbeam', cx, cy, cz, sx, sy, sz, Object.assign({ atlas: { row: o && o.row !== undefined ? o.row : 2, ax: sy > sx && sy > sz ? 1 : (sz > sx ? 2 : 0), beam: true }, t: 1.0, bottom: true }, o || {}));
        // столбы (на 0.12 м в землю — без стыка граней на уровне земли)
        for (const sx of [-1, 1]) {
            bm(sx * (hw - 0.1), (HF - 0.12) / 2, zF, P, HF + 0.12, P, { jit: 0.12, rz: (B.rnd() - 0.5) * 0.02 });
            bm(sx * (hw - 0.1), (HB - 0.12) / 2, zB, P, HB + 0.12, P, { jit: 0.12, rz: (B.rnd() - 0.5) * 0.02 });
        }
        // обвязка: передняя и задняя перекладины, боковые — по уклону тента
        bm(0, HF - 0.07, zF, W - 0.04, 0.13, 0.12, { t: 0.92 });
        bm(0, HB - 0.07, zB, W - 0.04, 0.13, 0.12, { t: 0.92 });
        for (const sx of [-1, 1]) bm(sx * (hw - 0.1), (HF + HB) / 2 - 0.07, (zF + zB) / 2, 0.11, 0.12, Lr, { rx: ang, t: 0.9 });
        // тент: от задней перекладины до выноса OV перед прилавком, чуть шире лотка
        const yAt = (z) => HB + (HF - HB) * (z - zB) / run + 0.015;
        const z0 = zB - 0.18, z1 = zF + OV, zc = (z0 + z1) / 2;
        B.box(AW, 0, yAt(zc), zc, W + 0.3, 0.03, (z1 - z0) / Math.cos(ang), { rx: ang, bottom: true });
        // подзор с фестонами спереди и по бокам выноса: прямоугольники с текстурой awvN (u — вдоль, по 2 м на текстуру, как полосы тента)
        const buf = B.buf(AV);
        const quad = (pts, n, u0, u1) => {   // pts: 4 угла (низ-лево, низ-право, верх-право, верх-лево) в локальных координатах
            const Nn = B.N(n[0], n[1], n[2]), uv = [[u0, 0], [u1, 0], [u1, 1], [u0, 1]], idx = [];
            pts.forEach((p, i) => { const w = B.T(p[0], p[1], p[2]); idx.push(buf.vert(w[0], w[1], w[2], Nn[0], Nn[1], Nn[2], uv[i][0], uv[i][1], 1, 1, 1)); });
            buf.i.push(idx[0], idx[1], idx[2], idx[0], idx[2], idx[3]);
        };
        const VH = 0.34, yf = yAt(z1) - 0.01, xe = (W + 0.3) / 2 - 0.01;
        quad([[-xe, yf - VH, z1], [xe, yf - VH, z1], [xe, yf, z1], [-xe, yf, z1]], [0, 0, 1], -xe / TEX_M, xe / TEX_M);
        for (const sx of [-1, 1]) {   // боковые подзоры вдоль выноса: верх идёт по уклону тента
            const za = zF + 0.02, ya = yAt(za) - 0.01;
            quad([[sx * xe, ya - VH, za], [sx * xe, yf - VH, z1], [sx * xe, yf, z1], [sx * xe, ya, za]], [sx, 0, 0], 0, (z1 - za) / TEX_M);
        }
        // задняя стенка из той же ткани (вертикальные полосы), низ на 0.9 м — ниже полки
        if (cfg.back !== false) B.box(AW, 0, (0.55 + HB - 0.14) / 2, zB - 0.1, W - 0.2, HB - 0.14 - 0.55, 0.03, { bottom: true });
        // прилавок: короб из горизонтальных досок (атлас stallPlanks, splank) — спереди, сзади, по бокам по 3 доски, столешница из 3 досок
        const cz = zF - 0.42, cd = 0.72, cw = W - 2 * 0.1 - P;
        const pl = (cx, cy, cz2, sx, sy, sz, ax, t) => B.box('splank', cx, cy, cz2, sx, sy, sz, { atlas: { row: Math.floor(B.rnd() * 6), ax, beam: true, fu: B.rnd() < 0.5, fv: B.rnd() < 0.5 }, t: (t || 1) * (0.74 + B.rnd() * 0.12), bottom: true });
        const NP = 3, ph = (TOP - 0.06 + 0.04) / NP, PT = 0.045;
        for (let k = 0; k < NP; k++) {
            const y = -0.04 + ph * (k + 0.5);
            pl(0, y, cz + cd / 2 - PT / 2, cw, ph - 0.012, PT, 0);                     // перед (к покупателю)
            pl(0, y, cz - cd / 2 + PT / 2, cw, ph - 0.012, PT, 0, 0.85);               // зад (сторона продавца)
            for (const sx of [-1, 1]) pl(sx * (cw / 2 - PT / 2), y, cz, PT, ph - 0.012, cd - 2 * PT - 0.004, 2, 0.95);   // бока
        }
        const tw = (cd + 0.12) / 3;
        for (let k = 0; k < 3; k++) pl(0, TOP - 0.03, cz - (cd + 0.12) / 2 + tw * (k + 0.5), cw + 0.14, 0.06, tw - 0.01, 0);   // столешница
        // полки у задней стенки: две доски на кронштейнах, мелкий товар (банки, свёртки, коробочки) — по варианту
        const sz = zB + 0.32, SD = 0.42;
        for (const y of [0.78, 1.38]) {
            B.box('splank', 0, y, sz, W - 0.5, 0.05, SD, { atlas: { row: Math.floor(B.rnd() * 6), beam: true, fu: B.rnd() < 0.5 }, t: 0.76, bottom: true });
            for (const sx of [-1, 1]) bm(sx * (hw - 0.45), y - 0.11, sz, 0.08, 0.17, SD - 0.06, { t: 0.8 });
        }
        for (const sx of [-1, 1]) bm(sx * (hw - 0.45), 0.36, sz + SD / 2 - 0.06, 0.08, 0.84, 0.08, { t: 0.8 });   // ножки полок
        const pick = (a) => a[Math.floor(B.rnd() * a.length)];
        const GOODS = [   // sRGB-цвета товара (в вершины — линейные)
            [[0.58, 0.62, 0.64], [0.72, 0.73, 0.72], [0.45, 0.5, 0.52]],          // рыбник: бочонки соли, серебро
            [[0.6, 0.38, 0.25], [0.7, 0.5, 0.32], [0.3, 0.42, 0.58]],            // гончар: глина, глазурь
            [[0.45, 0.58, 0.22], [0.82, 0.55, 0.16], [0.66, 0.16, 0.12]],        // зеленщик: зелень, тыквы, яблоки
            [[0.85, 0.78, 0.55], [0.48, 0.34, 0.2], [0.75, 0.56, 0.28]]          // свечник/канатчик: воск, пенька
        ][V].map(c => c.map(v => Math.pow(v, 2.2)));
        for (const y of [0.805, 1.405]) {
            let x = -(W - 0.5) / 2 + 0.16;
            while (x < (W - 0.5) / 2 - 0.16) {
                const k = B.rnd(), col = pick(GOODS);
                if (k < 0.55) { const r = 0.06 + B.rnd() * 0.05, h = 0.12 + B.rnd() * 0.16; B.cyl('cloth_p', x, y, sz + (B.rnd() - 0.5) * 0.12, r, r * 0.8, h, 8, { t: col }); B.cyl('cloth_p', x, y + h, sz, r * 0.8, r * 0.35, 0.04, 8, { t: [col[0] * 0.8, col[1] * 0.8, col[2] * 0.8] }); x += 2 * r + 0.06; }
                else { const s = 0.14 + B.rnd() * 0.12; B.box('cloth_p', x + s / 2 - 0.07, y + s * 0.35, sz, s, s * 0.7, 0.22, { t: col, ry: (B.rnd() - 0.5) * 0.3 }); x += s + 0.06; }
            }
        }
        const rects = [{ x0: -hw - 0.05, x1: hw + 0.05, z0: -hd - 0.15, z1: hd + 0.05 }];
        return { rects, platform: null, w: W, d: D, h: HB };
    }

    // ------------------------------------------------------------------ площадь: фонтан (2026-12-03)
    // Круглая чаша из камня домов (mstone, кромка mplinth) на низкой плите; в центре столб с двумя чашами и рунным кристаллом,
    // переливы — полупрозрачные «юбки» воды (fwfall). Профили вращения (lathe): обход профиля так, чтобы снаружи было справа.
    function buildFountain(B, cfg) {
        const R = cfg.R || 3.2, SEG = 40;
        const lathe = (mat, prof, segs, o) => {
            const b = B.buf(mat), col = B.tint(o), us = 1 / TEX_M;
            let acc = 0, total = 0;
            for (let k = 0; k < prof.length - 1; k++) total += Math.hypot(prof[k + 1][0] - prof[k][0], prof[k + 1][1] - prof[k][1]);
            for (let k = 0; k < prof.length - 1; k++) {
                const [r0, y0] = prof[k], [r1, y1] = prof[k + 1], dr = r1 - r0, dy = y1 - y0, L = Math.hypot(dr, dy);
                if (L < 1e-6) continue;
                const nr = dy / L, ny = -dr / L, base = [];
                for (let i = 0; i <= segs; i++) {
                    const th = i / segs * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
                    for (const [rr, yy, vv] of [[r0, y0, acc], [r1, y1, acc + L]]) {
                        const P = B.T(c * rr, yy, s * rr), Nn = B.N(c * nr, ny, s * nr);
                        const cc = o && o.cf ? o.cf(c * rr, s * rr, vv / total) : col;   // cf: свой «цвет» вершины (данные для шейдера воды)
                        base.push(b.vert(P[0], P[1], P[2], Nn[0], Nn[1], Nn[2], th * Math.max(r0, r1, 0.3) * us, vv * us, cc[0], cc[1], cc[2]));
                    }
                }
                for (let i = 0; i < segs; i++) { const a = 2 * i, bb = a + 1, c2 = a + 2, d = a + 3; b.i.push(base[a], base[d], base[c2], base[a], base[bb], base[d]); }
                acc += L;
            }
        };
        // плита-основание (верх +0.05) и ступень-бордюр
        lathe('mplinth', [[R + 0.95, -0.25], [R + 0.95, 0.05], [0.01, 0.05]], SEG, { t: 0.92 });
        // чаша: наружная стенка, кромка, внутренняя стенка, дно (под водой)
        lathe('mstone', [[R, -0.1], [R, 0.52]], SEG, { t: 1.0 });
        lathe('mplinth', [[R, 0.52], [R + 0.06, 0.56], [R + 0.06, 0.66], [R - 0.02, 0.7], [R - 0.38, 0.7], [R - 0.42, 0.64]], SEG, { t: 1.05 });
        lathe('mstone', [[R - 0.42, 0.64], [R - 0.42, 0.12], [0.62, 0.12]], SEG, { t: 0.7 });
        lathe('fwater', [[R - 0.42, 0.46], [0.6, 0.46]], SEG, { cf: (x, z) => [x, z, 1.76] });
        // центральный столб, нижняя чаша, ножка, верхняя чаша, кристалл
        lathe('mplinth', [[0.62, 0.12], [0.62, 0.4], [0.5, 0.5], [0.34, 0.56], [0.3, 0.75], [0.27, 1.25], [0.34, 1.32]], 20, { t: 1.0 });
        lathe('mplinth', [[0.34, 1.32], [0.9, 1.45], [1.32, 1.62], [1.44, 1.72], [1.44, 1.8], [1.36, 1.82], [1.0, 1.66], [0.4, 1.6]], 28, { t: 1.08 });
        lathe('fwater', [[1.3, 1.74], [0.3, 1.74]], 28, { cf: (x, z) => [x, z, 0.98] });
        lathe('mplinth', [[0.24, 1.6], [0.2, 2.0], [0.18, 2.35], [0.26, 2.42]], 16, { t: 1.0 });
        lathe('mplinth', [[0.26, 2.42], [0.6, 2.58], [0.8, 2.7], [0.8, 2.76], [0.72, 2.78], [0.5, 2.68], [0.2, 2.65]], 20, { t: 1.08 });
        lathe('fwater', [[0.7, 2.73], [0.2, 2.73]], 20, { cf: (x, z) => [x, z, 0.15] });
        lathe('rune', [[0.01, 2.72], [0.17, 2.98], [0.13, 3.32], [0.01, 3.55]], 6);
        // переливы: из верхней чаши в нижнюю и из нижней в бассейн
        lathe('fwfall', [[0.81, 2.74], [0.9, 2.45], [0.96, 2.1], [0.98, 1.74]], 28, { cf: (x, z, t) => [t, 0, 0] });
        lathe('fwfall', [[1.45, 1.78], [1.6, 1.45], [1.72, 1.0], [1.76, 0.46]], 32, { cf: (x, z, t) => [t, 0, 0] });
        // брызги у мест падения струй: точки (мир), всё движение в шейдере fspray
        const pos = [], vel = [], ph = [], life = [], size = [], floor = [];
        const ring = (n, rr, y, up, sz) => { for (let i = 0; i < n; i++) {
            const th = B.rnd() * Math.PI * 2, c = Math.cos(th), s = Math.sin(th), r1 = rr + (B.rnd() - 0.5) * 0.12;
            const P = B.T(c * r1, y + 0.02, s * r1), out = (B.rnd() - 0.35) * 0.9, V = B.N(c * out, 0, s * out);
            pos.push(P[0], P[1], P[2]); vel.push(V[0] + (B.rnd() - 0.5) * 0.3, up * (0.55 + B.rnd() * 0.6), V[2] + (B.rnd() - 0.5) * 0.3);
            ph.push(B.rnd()); life.push(0.35 + B.rnd() * 0.4); size.push(sz * (0.6 + B.rnd() * 0.8)); floor.push(P[1] - 0.02);
        } };
        ring(cfg.spray === undefined ? 110 : cfg.spray, 1.76, 0.46, 1.6, 0.11);
        ring(cfg.spray === undefined ? 55 : Math.round(cfg.spray / 2), 0.98, 1.74, 1.2, 0.08);
        const objects = [];
        if (pos.length) {
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
            g.setAttribute('aVel', new THREE.Float32BufferAttribute(vel, 3));
            g.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1));
            g.setAttribute('aLife', new THREE.Float32BufferAttribute(life, 1));
            g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
            g.setAttribute('aFloor', new THREE.Float32BufferAttribute(floor, 1));
            const C = B.T(0, 1.4, 0); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(C[0], C[1], C[2]), 3.5);
            const mat = SHARED.mats.fspray, pts = new THREE.Points(g, mat);
            pts.name = 'fspray'; pts.renderOrder = 5;
            pts.onBeforeRender = (renderer, scene, camera) => {   // размер точки в пикселях — по высоте холста и fov
                const h = renderer.getDrawingBufferSize(_v2).y;
                mat.uniforms.uPixelScale.value = h / (2 * Math.tan((camera.fov || 45) * Math.PI / 360));
            };
            objects.push(pts);
        }
        const r = R + 0.1, q = R * 0.62;
        const rects = [{ x0: -r, x1: r, z0: -q, z1: q }, { x0: -q, x1: q, z0: -r, z1: r }];
        return { rects, platform: null, w: 2 * R, d: 2 * R, h: 3.6, objects };
    }
    const _v2 = new THREE.Vector2();

    const TYPES = { seaWarehouse: buildSeaWarehouse, seaQuay: buildSeaQuay, beachStair: buildBeachStair, seaPier: buildSeaPier, templeGate: buildTempleGate, portalVeil: buildPortalVeil, stoneHouse: buildStoneHouse, hearthCottage: buildHearthCottage, lodge: buildTimberLodge, marbleTemple: buildMarbleTemple, chapel: buildChapel, harbourOffice: buildHarbourOffice, tavern: buildTavern, villageTavern: buildVillageTavern, runeGate: buildRuneGate, corral: buildCorral, royalCorral: buildRoyalCorral, castleWall: buildCastleWall, fortGate: buildFortGate, fortTower: buildFortTower, barracks: buildBarracks, stable: buildStable, forge: buildForge, apothecary: buildApothecary, tailor: buildTailor, cellarGate: buildCellarGate, oldHouse: buildOldHouse, academy: buildAcademy, marketStall: buildMarketStall, fountain: buildFountain, buildTempleGate };
    const CAMERA_BLOCK = { academy: ['mstone', 'mplinth', 'slate', 'mbeam', 'fbanner', 'potion', 'raw', 'gold'], oldHouse: ['mstone', 'mplinth', 'plaster', 'slate', 'mbeam', 'raw', 'splank'], tailor: ['mstone', 'mplinth', 'plaster', 'slate', 'mbeam'], apothecary: ['mstone', 'mplinth', 'plaster', 'slate', 'mbeam'], stable: ['mstone', 'mplinth', 'plaster', 'slate', 'mbeam'], forge: ['mstone', 'mplinth', 'plaster', 'slate', 'mbeam'], fortGate: ['fstone', 'mstone', 'mbeam', 'slate'], fortTower: ['fstone', 'mstone', 'mbeam', 'slate'], barracks: ['mstone', 'mplinth', 'mbeam', 'slate', 'fbanner'], seaWarehouse: ['mplinth', 'mstone', 'plaster', 'slate', 'mbeam'], templeGate: ['stone'], stoneHouse: ['stone', 'slate', 'wood', 'mstone', 'mplinth', 'mbeam'], hearthCottage: ['stone', 'slate', 'wood', 'plaster', 'deck', 'mstone', 'mplinth', 'mbeam'], lodge: ['slate', 'deck', 'mstone', 'mplinth', 'mbeam'], marbleTemple: ['marble', 'mgrey', 'slate'], chapel: ['mstone', 'mplinth', 'slate', 'mbeam'], harbourOffice: ['mstone', 'mplinth', 'plaster', 'slate', 'mbeam'], tavern: ['stone', 'plaster', 'slate', 'wood', 'mstone', 'mplinth', 'mbeam'], runeGate: ['stone', 'slate', 'wood'], villageTavern: ['vplaster', 'vbeam', 'vshingle', 'mplinth'], corral: [], royalCorral: [], castleWall: ['wallstone', 'wallcap'], marketStall: [], fountain: [], beachStair: [] };

    // ------------------------------------------------------------------ менеджер локации
    class AveloraTown {
        constructor(game, cfg) {
            this.game = game; this.cfg = cfg; this.disposed = false;
            this.root = new THREE.Group(); this.root.name = 'town';
            game.locationRoot.add(this.root);
            this.shared = sharedMaterials();
            this.items = []; this.platformIds = []; this.fires = [];
            this.stats = { buildings: 0, meshes: 0, triangles: 0 };
            for (const b of (cfg.buildings || [])) { try { this.add(b); } catch (e) { console.error('[Avelora] town building failed', b, e); } }
            AveloraTown.lastStats = this.stats;
        }

        /** До создания рельефа: ровная площадка (по высоте level) и чистая от травы поляна под каждым зданием. */
        static prepareLocation(loc) {
            const cfg = loc && loc.town;
            if (!cfg || cfg._prepared) return;
            cfg._prepared = true;
            const t = loc.terrain = loc.terrain || {};
            t.flatSpots = t.flatSpots || []; loc.clearings = loc.clearings || []; loc.noFerns = loc.noFerns || [];
            for (const b of (cfg.buildings || [])) {
                if (b.prep === false) continue;   // площадку и расчистку задаёт world_data (flatSpots/removeZones): clearings пересобрали бы лес локации
                let dims, cx = b.x, cz = b.z;
                if (b.type === 'tavern') { dims = 13.6; cx += 0.7 * Math.sin(b.r || 0); cz += 0.7 * Math.cos(b.r || 0); }   // терраса смещена вперёд от начала здания
                else if (b.type === 'castleWall') {
                    const N = b.sections || 1;
                    const wLen = N * 5.0;
                    if (b.align !== 'center') {
                        cx += (wLen / 2) * Math.sin(b.r || 0);
                        cz += (wLen / 2) * Math.cos(b.r || 0);
                    }
                    dims = wLen / 2 + 1.5;
                }
                else if (b.type === 'chapel') { dims = Math.hypot(6.8, 6.2); cx += 2 * Math.cos(b.r || 0); cz -= 2 * Math.sin(b.r || 0); }   // неф смещён на +2 м по локальному x
                else dims = b.type === 'marbleTemple' ? Math.hypot((b.HX || 3.9) + 0.8, (b.HZ || 5.0) + 0.8) : Math.hypot((b.W || 8.2) / 2 + 1, (b.D || 6.2) / 2 + 1);
                if (b.type === 'corral' || b.type === 'royalCorral') dims = Math.hypot((b.W || 14) / 2 + 1, (b.D || 11) / 2 + 1);
                if (b.type === 'portalVeil') dims = 3;     // площадку и горы вокруг врат задаёт world_data (flatSpots), здесь только чистим траву
                else if (b.type === 'runeGate') dims = 12;     // площадку выравнивает плаза подвала (cellar.js), здесь только чистим траву
                else {
                    const fs = { x: cx, z: cz, radius: dims + 0.5, blend: 5.0 };
                    if (cfg.level) fs.hFrom = cfg.level;
                    t.flatSpots.push(fs);
                }
                loc.clearings.push({ x: cx, z: cz, radius: dims + 1.5 });
                loc.noFerns.push({ x: cx, z: cz, rx: dims + 2, rz: dims + 2 });
            }
        }

        add(b) {
            const game = this.game, terrain = game.terrain, build = TYPES[b.type];
            if (!build) return;
            // gy / gyAt: уровень постройки задаётся явно (порт: настил над морем, под зданием глубокое дно)
            const gy = (b.gy !== undefined) ? b.gy : (b.gyAt ? terrain.getRawHeightAt(b.gyAt[0], b.gyAt[1]) : terrain.getRawHeightAt(b.x, b.z)), r = b.r || 0;
            const B = new Builder(b.x, gy, b.z, r, b.seed || 11);
            B.groundAt = (lx, lz) => { const P = B.T(lx, 0, lz); return terrain.getRawHeightAt(P[0], P[2]) - gy; };   // высота рельефа относительно уровня постройки (лестница на пляж)
            const info = build(B, b), blockers = CAMERA_BLOCK[b.type] || [];
            const group = new THREE.Group(); group.name = 'town:' + (b.id || b.type);
            const meshes = [];
            for (const name of Object.keys(B.bufs)) {
                const buf = B.bufs[name];
                if (!buf.i.length) continue;
                const m = buf.mesh(this.shared.mats[name] || this.shared.mats[name.split('_')[0]]);
                m.name = name; group.add(m); meshes.push(m);
                if (name.startsWith('cloth')) m.receiveShadow = false;       // тонкая ткань: муар от теневой карты не нужен
                if (name === 'flame' || name === 'rune' || name === 'herb') m.castShadow = false;
                if (name.startsWith('fw')) { m.castShadow = false; m.receiveShadow = false; m.renderOrder = name === 'fwfall' ? 4 : 3; }   // вода фонтана: прозрачная, без теней
                this.stats.triangles += buf.tris();
            }
            if (info.objects) for (const o of info.objects) group.add(o);   // готовые объекты (брызги фонтана)
            if (info.fires && window.AveloraFire) for (const f of info.fires) {   // живой огонь (горн кузницы): локальные координаты здания
                const P = B.T(f.x, f.y, f.z);
                this.fires.push(new window.AveloraFire(this.root, { x: P[0], y: P[1], z: P[2], size: f.size || 1, seed: 41 }));
                if (f.glow) this.fires[this.fires.length - 1].glow.scale.setScalar(f.glow);   // отсвет не шире устья горна
            }
            this.root.add(group);
            this.stats.meshes += meshes.length; this.stats.buildings++;
            if (game.addCameraBlocker) for (const m of meshes) if (blockers.includes(m.name)) game.addCameraBlocker(m);

            const rec = { id: b.id, x: b.x, z: b.z, r, y: gy, cos: Math.cos(r), sin: Math.sin(r), group, meshes, info };
            if (info.platforms) {      // несколько настилов со смещением от начала здания (таверна: терраса, ступени, сцена)
                info.platforms.forEach((p, i) => {
                    const id = 'town:' + (b.id || b.type) + ':' + i;
                    terrain.addPlatform({ id, x: b.x + p.cx * rec.cos + p.cz * rec.sin, z: b.z - p.cx * rec.sin + p.cz * rec.cos, cos: rec.cos, sin: rec.sin, hx: p.hx, hz: p.hz, y: gy + p.y, rampLen: p.rampLen, rampHx: p.rampHx, endY: gy + p.endY, reach2: Math.pow(Math.hypot(p.hx, p.hz) + p.rampLen + 1.5, 2), nav: !!p.nav });
                    this.platformIds.push(id);
                });
            }
            if (info.platform) {
                const p = info.platform, id = 'town:' + (b.id || b.type);
                const plat = { id, x: b.x, z: b.z, cos: rec.cos, sin: rec.sin, hx: p.hx, hz: p.hz, y: gy + p.y, rampLen: p.rampLen, rampHx: p.hx, endY: gy, reach2: Math.pow(Math.hypot(p.hx, p.hz) + p.rampLen + 1.5, 2), nav: !!p.nav };
                terrain.addPlatform(plat); this.platformIds.push(id);
            }
            const pf = game.pathfinder;
            if (pf) for (const R of info.rects) this.blockRect(pf, rec, R);
            if (pf && info.platforms && info.platforms.some(p => p.nav)) this.openDeckNav(pf, rec, info.platforms.filter(p => p.nav));
            if (pf && info.navOpen) {   // лестница: клетки над крутым откосом под ступенями открываются в полосе между щеками (локальный прямоугольник)
                const R = info.navOpen, xs = [], zs = [];
                for (const lx of [R.x0, R.x1]) for (const lz of [R.z0, R.z1]) { xs.push(b.x + lx * rec.cos + lz * rec.sin); zs.push(b.z - lx * rec.sin + lz * rec.cos); }
                pf.refreshSurfaceCells(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), (wx, wz) => {
                    const dx = wx - b.x, dz = wz - b.z, lx = dx * rec.cos - dz * rec.sin, lz = dx * rec.sin + dz * rec.cos;
                    return lx >= R.x0 && lx <= R.x1 && lz >= R.z0 && lz <= R.z1;
                });
            }
            this.items.push(rec);
        }

        /**
         * Настил над глубокой водой (platform.nav): клетки навигации под настилом открываются, кроме полосы 0.6 м у края
         * (клетка 0.75 м, герой доходит до её края; 1.5 м — чтобы верховой зверь ~2.2 м целиком оставался на настиле). openPlus — сторона +Z (суша) без края.
         */
        openDeckNav(pf, b, plats) {
            const M = 1.5, items = plats.map(p => ({ p, cx: b.x + p.cx * b.cos + p.cz * b.sin, cz: b.z - p.cx * b.sin + p.cz * b.cos }));
            let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
            for (const it of items) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
                const lx = sx * it.p.hx, lz = sz * it.p.hz;
                const wx = it.cx + lx * b.cos + lz * b.sin, wz = it.cz - lx * b.sin + lz * b.cos;
                x0 = Math.min(x0, wx); x1 = Math.max(x1, wx); z0 = Math.min(z0, wz); z1 = Math.max(z1, wz);
            }
            const allow = (wx, wz) => {
                for (const it of items) {
                    const dx = wx - it.cx, dz = wz - it.cz, lx = dx * b.cos - dz * b.sin, lz = dx * b.sin + dz * b.cos;
                    if (Math.abs(lx) <= it.p.hx - M && lz >= -it.p.hz + M && lz <= it.p.hz - (it.p.openPlus ? 0 : M)) return true;
                }
                return false;
            };
            pf.refreshSurfaceCells(x0 - 1, z0 - 1, x1 + 1, z1 + 1, allow);
        }

        blockRect(pf, b, R) {
            const reach = Math.hypot(Math.max(Math.abs(R.x0), Math.abs(R.x1)), Math.max(Math.abs(R.z0), Math.abs(R.z1))) + 1.2;
            const g0 = pf.worldToGrid(b.x - reach, b.z - reach), g1 = pf.worldToGrid(b.x + reach, b.z + reach);
            const ext = 0.5 * pf.cellWidth * (Math.abs(b.cos) + Math.abs(b.sin));
            const grid = pf._gridS || pf.grid;   // здания стоят на поверхности: блокируем сетку поверхности, даже если сейчас активна сетка подвала
            for (let gz = g0.z; gz <= g1.z; gz++) for (let gx = g0.x; gx <= g1.x; gx++) {
                const w = pf.gridToWorld(gx, gz), dx = w.x - b.x, dz = w.z - b.z;
                const lx = dx * b.cos - dz * b.sin, lz = dx * b.sin + dz * b.cos;
                if (lx + ext > R.x0 && lx - ext < R.x1 && lz + ext > R.z0 && lz - ext < R.z1) {
                    const idx = pf.getIndex(gx, gz);
                    if (idx >= 0 && idx < grid.length) grid[idx] = 1;
                }
            }
        }

        /** Время для анимированных материалов (вода фонтана); вызывается из main.js каждый кадр. */
        update(delta) { if (this.shared && this.shared.time) this.shared.time.value += delta; for (let i = 0; i < this.fires.length; i++) this.fires[i].update(delta || 0); }

        /** пластина портала врат: тёмная и «мёртвая», пока вход закрыт (низкий уровень / откат) */
        setGateLocked(lock) { const m = this.shared && this.shared.mats.gatePortal; if (m && m.uniforms) m.uniforms.uLock.value = lock ? 1 : 0; }

        dispose() {
            if (this.disposed) return;
            this.disposed = true;
            this.fires.forEach(f => f.dispose()); this.fires.length = 0;
            const terrain = this.game.terrain;
            if (terrain && terrain.removePlatform) for (const id of this.platformIds) terrain.removePlatform(id);
            this.root.traverse(o => { if (o.geometry) o.geometry.dispose(); });
            if (this.root.parent) this.root.parent.remove(this.root);
            releaseMaterials();
        }
    }

    // для headless-теста без игры
    AveloraTown._internals = { Builder, TYPES, sharedMaterials, buildStoneHouse, buildHearthCottage, buildMarbleTemple, buildTavern, buildVillageTavern, buildRuneGate, buildCastleWall };
    window.AveloraTown = AveloraTown;
})();
