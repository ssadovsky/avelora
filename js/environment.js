/**
 * Lakeside Environment: Modular Scene Population from world_data.js
 * Renders Trees, Boulders, Shrubs, Ferns, Dandelions, Reeds and Grass.
 *
 * - Objects come from `expandLocationObjects()` (location_groups.js): hand-placed
 *   `decorations` + generated `groups` (forest, reeds, rocks, meadow).
 * - Every object has its own id -> `this.objects.get(id)` (for future interaction).
 * - All kinds are drawn with THREE.InstancedMesh, split into ~20 m spatial chunks so
 *   that off-screen chunks are frustum-culled. three.js r128 creates InstancedMesh with
 *   frustumCulled = false (its bounding sphere ignores instances), so every chunk gets its
 *   own bounding sphere covering all its instances and culling is switched back on.
 * - Everything is added to `root` (a THREE.Group owned by the current location) and is
 *   released with `dispose()` on location change.
 */
const ENV_CHUNK_SIZE = 20; // meters
// Дальше этого расстояния (м) деревья рисуются третьей, самой лёгкой ступенью (veryFarGeometry)
const TREE_VFAR_R = 85;
const VFAR_CACHE = new WeakMap();
/**
 * Самая дальняя ступень дерева из дальней модели (<ключ>_far), файлов не нужно: листва (много отдельных карточек) —
 * остаётся ~40% карточек, каждая крупнее (крона не лысеет);
 * ствол с ветками не прореживается, только огрубляется целиком (AveloraFarGeometry), иначе кроны повисают в воздухе.
 * Листва узнаётся по форме: кусков много и в каждом не больше 4 треугольников. По материалу нельзя: у tree_evergreen ствол тоже MASK.
 */
function veryFarGeometry(geo) {
    if (VFAR_CACHE.has(geo)) return VFAR_CACHE.get(geo);
    let out = null;
    const P = geo.attributes.position, I = geo.index;
    if (P && I && I.count > 1500 && !geo.groups.length) {
        const n = P.count, up = new Uint32Array(n);
        for (let i = 0; i < n; i++) up[i] = i;
        const root = i => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
        for (let i = 0; i < I.count; i += 3) { const a = root(I.getX(i)); up[root(I.getX(i + 1))] = a; up[root(I.getX(i + 2))] = root(a); }
        const comp = new Map();
        for (let i = 0; i < I.count; i += 3) { const r = root(I.getX(i)); let c = comp.get(r); if (!c) comp.set(r, c = []); c.push(i); }
        const list = Array.from(comp.values());
        if (list.length >= 40 && list.every(t => t.length <= 4)) {
            const KEEP = 0.4, GROW = 1.5;
            const map = new Map(), src = [], idx = [], cen = [];
            let k = 0;
            for (const tris of list) {
                k++;
                if (((k * 0.618034) % 1) >= KEEP) continue;
                const own = new Set(); let x = 0, y = 0, z = 0;
                for (const t of tris) for (let j = 0; j < 3; j++) { const v = I.getX(t + j); if (!own.has(v)) { own.add(v); x += P.getX(v); y += P.getY(v); z += P.getZ(v); } }
                x /= own.size; y /= own.size; z /= own.size;
                for (const v of own) { map.set(v, src.length); src.push(v); cen.push(x, y, z); }
                for (const t of tris) for (let j = 0; j < 3; j++) idx.push(map.get(I.getX(t + j)));
            }
            out = new THREE.BufferGeometry();
            for (const name in geo.attributes) {
                const A = geo.attributes[name], z = A.itemSize, arr = new Float32Array(src.length * z);
                for (let i = 0; i < src.length; i++) {
                    const v = src[i];
                    arr[i * z] = A.getX(v); if (z > 1) arr[i * z + 1] = A.getY(v); if (z > 2) arr[i * z + 2] = A.getZ(v); if (z > 3) arr[i * z + 3] = A.getW(v);
                    if (name === 'position') for (let j = 0; j < 3; j++) arr[i * z + j] = cen[i * 3 + j] + (arr[i * z + j] - cen[i * 3 + j]) * GROW;
                }
                out.setAttribute(name, new THREE.BufferAttribute(arr, z));
            }
            out.setIndex(idx);
        } else if (window.AveloraFarGeometry) out = window.AveloraFarGeometry(geo, 60, 500);
    }
    VFAR_CACHE.set(geo, out);
    return out;
}
// Дальше этого расстояния (м) кусты рисуются лёгкой моделью <ключ>_far
const SHRUB_LOD_R = 12;
// V0.3: множители радиуса куллинга чанков (GFX.grassRadius * mul)
const CULL_INNER_MUL = { dandelions_lod: 0.45 };
const CULL_RADIUS_MUL = { grass: 1.0, dandelions: 0.45, dandelions_lod: 1.0, flowers: 1.2, branches: 1.0, ferns: 1.3, flowerbeds: 2.4, reeds: 1.5, shrubs: 2.4 };
const CULL_CHUNK_HALF_DIAG = ENV_CHUNK_SIZE * 0.7071; // расстояние от центра до угла чанка

// Decoded GLB buffers are cached between locations (atob of multi-MB strings is slow)
const GLB_BUFFER_CACHE = {};

// Readable names for the hover tooltip (main.js). Only kinds listed in
// HOVER_KINDS are actually raycast-able — dandelions/grass are dense
// filler and would make hovering noisy, so they're left out on purpose.
// Ferns ARE included: in this asset set they're large multi-frond clusters
// (not small ground filler), placed sparsely enough to be a real object.
const KIND_LABELS = {
    trees: 'Дерево', boulders: 'Камень', shrubs: 'Куст', reeds: 'Камыш',
    ferns: 'Папоротник', flowerbeds: 'Фиалки', dandelions: 'Одуванчик', grass: 'Трава',
    ores: 'Валун'
};
// Кусты, камыш и декоративные камни являются фоновыми декорациями (без всплывающих подсказок и перехвата кликов)
const HOVER_KINDS = new Set(['trees', 'boulders', 'ferns', 'flowerbeds', 'ores']);
const PROXY_HOVER_KINDS = new Set(['trees', 'ferns', 'flowerbeds', 'ores']);
// Плодовые деревья: не лес (нет лесной подстилки), свои подписи, часть модели с плодами (по имени материала GLB),
// которую harvest.js прячет у сорванного дерева. Яблоки у tree_apple(.glb/_far.glb) — материал Material_2.
const FRUIT_TREE_TYPES = {
    apple: { label: 'Яблоня', fruitMaterials: ['Material_2'] }
};

// object.visible stays true so the raycaster tests it; material.visible=false
// keeps it out of the render list. Sizes are in local/unscaled units — the
// object's own `s` scale is applied on top via the normal placement matrix.
const HOVER_PROXY_SIZE = {
    trees: { radiusBottom: 0.7, radiusTop: 1.35, height: 3.4 },
    ferns: { radiusBottom: 0.45, radiusTop: 0.4, height: 0.55 },
    flowerbeds: { radiusBottom: 0.75, radiusTop: 0.75, height: 1.2 },   // модель грядки ~1.1 × 1.1 м при s = 1
    ores:  { radiusBottom: 0.42, radiusTop: 0.36, height: 0.48 } // базовый компактный хитбокс, масштабируется на p.s
};


class LakesideEnvironment {
    constructor(root, terrain, pathfinder, location, spawnPos) {
        this.root = root;
        this.scene = root; // backwards-compatible name
        this.terrain = terrain;
        this.pathfinder = pathfinder;
        this.location = location || window.CURRENT_LOCATION || {};
        this.spawnPos = spawnPos || (this.location.spawns && this.location.spawns.default) || this.location.playerSpawn || { x: 0, z: 0 };

        this.loader = new THREE.GLTFLoader();
        this.texLoader = new THREE.TextureLoader();
        this.windUniform = { value: 0 };

        // id -> { id, kind, group, x, z, s, r, label, parts: [{ mesh, index, matrix }] }
        this.objects = new Map();
        this.oreNodes = [];
        this.pending = [];
        this.bgTasks = [];
        // Bumped whenever an object is hidden/shown (skills.js re-reads its
        // projectile blocker cache; felled trees stop blocking Spark).
        this.version = 0;

        // InstancedMeshes whose kind is in HOVER_KINDS — main.js raycasts only
        // against these for the hover tooltip (not grass/ferns/dandelions).
        // These are invisible generous proxy meshes, not the visible foliage
        // meshes (see HOVER_PROXY_SIZE above). Cached per-kind for this location
        // only (a fresh LakesideEnvironment is created per location, so this
        // never outlives the geometries' owning location / risks a stale
        // reference after teardownLocation() disposes them).
        this.hoverMeshes = [];
        this.cullMeshes = [];      // V0.3: чанки мелкой растительности (GFX.grassRadius)
        this.shadowMeshes = [];    // V4.5: тени деревьев по радиусу (GFX.treeShadowR)
        this.lodMeshes = [];       // 2026-10-18: дальние чанки деревьев рисуются лёгкой моделью <key>_far (GFX.treeLodR)
        this._cullT = 1;
        this._hoverProxyGeoCache = {};

        this.lists = window.expandLocationObjects
            ? window.expandLocationObjects(this.location, this.terrain)
            : (this.location.decorations || {});

        this.init();

        // Resolves when near models/textures of this location are parsed and in the scene
        this.ready = Promise.all(this.pending).then(() => undefined);
        // Resolves when distant background models (>105m from spawn) have also finished streaming in
        this.allReady = this.ready.then(() => this._drainBgTasks());
    }

    async _drainBgTasks() {
        const tasks = this.bgTasks.slice();
        this.bgTasks.length = 0;
        for (let i = 0; i < tasks.length; i += 2) {
            if (this.disposed) return;
            await new Promise(r => setTimeout(r, 16));
            if (this.disposed) return;
            await Promise.all(tasks.slice(i, i + 2).map(fn => fn()));
        }
    }

    // ---------------------------------------------------------------
    // Asset helpers
    // ---------------------------------------------------------------
    static getModelBuffer(key) {
        if (GLB_BUFFER_CACHE[key]) return GLB_BUFFER_CACHE[key];
        const b64 = (window.GAME_ASSETS && window.GAME_ASSETS.models && window.GAME_ASSETS.models[key])
            || (window.GAME_CONTENT && window.GAME_CONTENT.models && window.GAME_CONTENT.models[key]);
        if (!b64) return null;
        const binaryString = window.atob(b64);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) bytes[i] = binaryString.charCodeAt(i);
        GLB_BUFFER_CACHE[key] = bytes.buffer;
        return bytes.buffer;
    }

    // Kept for compatibility with older code
    base64ToArrayBuffer(base64) {
        const binaryString = window.atob(base64);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
        return bytes.buffer;
    }

    // Освобождает раскодированный буфер модели (asset_loader.js выгружает модели, не нужные текущей локации)
    static dropModelBuffer(key) { delete GLB_BUFFER_CACHE[key]; }
    // После загрузки локации раскодированные буферы не нужны (модели уже разобраны); при новой надобности —
    // заново из base64 (дёшево). Экономит память на размер всех моделей локации.
    static clearModelBuffers() { Object.keys(GLB_BUFFER_CACHE).forEach(k => { delete GLB_BUFFER_CACHE[k]; }); }

    _runLoadModel(key, onLoaded) {
        if (this.disposed) return Promise.resolve();
        return (window.AveloraAssets ? window.AveloraAssets.ensure(key) : Promise.resolve(true)).then(() => new Promise((resolve) => {
            if (this.disposed) { resolve(); return; }
            const buffer = LakesideEnvironment.getModelBuffer(key);
            if (!buffer) { resolve(); return; }
            this.loader.parse(buffer, '', (gltf) => {
                if (this.disposed) { resolve(); return; }
                try { onLoaded(gltf); } catch (err) { console.error(`[Avelora] model "${key}"`, err); }
                resolve();
            }, (err) => {
                console.error(`[Avelora] failed to parse model "${key}"`, err);
                resolve();
            });
        }));
    }

    loadModel(key, onLoaded, isBackground) {
        if (window.AveloraAssets && window.AveloraAssets.markUsed) window.AveloraAssets.markUsed(key);
        if (isBackground) {
            this.bgTasks.push(() => this._runLoadModel(key, onLoaded));
            return;
        }
        // модель подгружается своим файлом js/assets/m/<key>.js (asset_loader.js); промис входит в this.ready
        this.pending.push(this._runLoadModel(key, onLoaded));
    }

    loadTexture(key) {
        let resolveFn;
        this.pending.push(new Promise(r => { resolveFn = r; }));
        return this.texLoader.load(window.GAME_ASSETS.textures[key], () => resolveFn(), undefined, () => resolveFn());
    }

    getDecorations(key) {
        return (this.lists && this.lists[key]) || [];
    }

    // ---------------------------------------------------------------
    // Chunked instancing
    // ---------------------------------------------------------------
    /**
     * @param kind   'trees' | 'boulders' | ...
     * @param parts  [{ geometry, material, nodeMatrix? }] — one InstancedMesh per part per chunk
     * @param items  objects with {id, x, z, ...}
     * @param placeFn (item, idx, dummy:Object3D) => void — sets world transform of the item
     * @param opts   { castShadow, receiveShadow }
     */
    buildInstanced(kind, parts, items, placeFn, opts = {}) {
        if (!items.length || !parts.length) return;

        // Group items by chunk
        const chunks = new Map();
        items.forEach((item, idx) => {
            const cx = Math.floor(item.x / ENV_CHUNK_SIZE);
            const cz = Math.floor(item.z / ENV_CHUNK_SIZE);
            const key = `${cx}:${cz}`;
            if (!chunks.has(key)) {
                chunks.set(key, { ox: (cx + 0.5) * ENV_CHUNK_SIZE, oz: (cz + 0.5) * ENV_CHUNK_SIZE, list: [] });
            }
            chunks.get(key).list.push({ item, idx });
        });

        const dummy = new THREE.Object3D();
        const placeMatrix = new THREE.Matrix4();
        const offset = new THREE.Matrix4();
        const m = new THREE.Matrix4();
        const sphere = new THREE.Sphere();
        const box = new THREE.Box3();

        parts.forEach(part => {
            if (!part.geometry.boundingSphere) part.geometry.computeBoundingSphere();
        });

        chunks.forEach(chunk => {
            offset.makeTranslation(-chunk.ox, 0, -chunk.oz);

            parts.forEach((part, partIdx) => {
                // Lightweight geometry wrapper: shares GPU buffers, own bounding sphere per chunk
                const geo = new THREE.BufferGeometry();
                geo.setIndex(part.geometry.index);
                Object.keys(part.geometry.attributes).forEach(k => geo.setAttribute(k, part.geometry.attributes[k]));
                geo.groups = part.geometry.groups;

                const mesh = new THREE.InstancedMesh(geo, part.material, chunk.list.length);
                mesh.frustumCulled = true; // r128 default is false for InstancedMesh
                mesh.castShadow = opts.castShadow !== false;
                mesh.receiveShadow = opts.receiveShadow !== false;
                // opts.reflect === false: keep this kind OFF the water reflection
                // render. Water.js's mirror camera (lib_js/Water.js) is a bare
                // THREE.PerspectiveCamera with the THREE.Layers default (layer 0
                // only) and we never touch it — so moving a mesh onto layer 1
                // ONLY (not 0) makes the reflection pass skip it for free,
                // without editing vendor code. The main game camera and the
                // hover raycaster both explicitly enable layer 1 too (see
                // main.js), so normal viewing/hovering is unaffected — only the
                // mirror camera doesn't see it. Used for dense, low-value-in-a-
                // wavy-reflection foliage (reeds/grass/ferns/dandelions): it's
                // most of the instance count in a water-heavy location like
                // lakeLand, and doubling that many alpha-cutout draws just for a
                // barely-visible distorted reflection isn't worth the cost.
                if (opts.reflect === false) {
                    mesh.layers.set(1);
                }
                mesh.position.set(chunk.ox, 0, chunk.oz);
                mesh.userData.kind = kind;
                mesh.userData.instanceIds = [];
                if ((kind === 'trees' || kind === 'boulders' || kind === 'ores') && mesh.castShadow) this.shadowMeshes.push({ mesh, x: chunk.ox, z: chunk.oz });
                const cullKey = CULL_RADIUS_MUL[kind] !== undefined ? kind : kind.split('_')[0];
                if (CULL_RADIUS_MUL[cullKey]) this.cullMeshes.push({ mesh, x: chunk.ox, z: chunk.oz, mul: CULL_RADIUS_MUL[cullKey], inner: CULL_INNER_MUL[cullKey] || 0 });
                if (HOVER_KINDS.has(kind) && !PROXY_HOVER_KINDS.has(kind) && !opts.noHover) {
                    mesh.userData.hoverable = true;
                    this.hoverMeshes.push(mesh);
                }

                box.makeEmpty();
                chunk.list.forEach(({ item, idx }, i) => {
                    dummy.position.set(0, 0, 0);
                    dummy.rotation.set(0, 0, 0);
                    dummy.scale.set(1, 1, 1);
                    placeFn(item, idx, dummy);
                    dummy.updateMatrix();

                    placeMatrix.copy(dummy.matrix);
                    if (part.nodeMatrix) placeMatrix.multiply(part.nodeMatrix);
                    m.multiplyMatrices(offset, placeMatrix);
                    mesh.setMatrixAt(i, m);

                    sphere.copy(part.geometry.boundingSphere).applyMatrix4(m);
                    box.expandByPoint(sphere.center.clone().addScalar(sphere.radius));
                    box.expandByPoint(sphere.center.clone().subScalar(sphere.radius));

                    mesh.userData.instanceIds.push(item.id);
                    this.registerPart(kind, item, mesh, i, m, !!part.fruit);
                });

                geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
                geo.boundingBox = box.clone();
                mesh.instanceMatrix.needsUpdate = true;
                this.root.add(mesh);

                // Дальняя версия (opts.farParts — та же модель, облегчённая, с той же структурой мешей):
                // общий instanceMatrix, поэтому срубленное/качающееся дерево меняется и в дальней версии.
                const farPart = opts.farParts && opts.farParts[partIdx];
                if (farPart) {
                    const fgeo = new THREE.BufferGeometry();
                    fgeo.setIndex(farPart.geometry.index);
                    Object.keys(farPart.geometry.attributes).forEach(k => fgeo.setAttribute(k, farPart.geometry.attributes[k]));
                    fgeo.groups = farPart.geometry.groups;
                    fgeo.boundingSphere = geo.boundingSphere.clone();
                    fgeo.boundingBox = geo.boundingBox.clone();
                    const far = new THREE.InstancedMesh(fgeo, farPart.material, chunk.list.length);
                    far.instanceMatrix = mesh.instanceMatrix;
                    far.frustumCulled = true;
                    far.castShadow = false;            // тени деревьев всё равно только вблизи (GFX.treeShadowR)
                    far.receiveShadow = mesh.receiveShadow;
                    far.layers.mask = mesh.layers.mask;
                    far.position.copy(mesh.position);
                    far.userData.kind = kind;
                    far.userData.instanceIds = mesh.userData.instanceIds;
                    far.visible = false;
                    this.root.add(far);
                    let vfar = null;
                    const vg = kind === 'trees' ? veryFarGeometry(farPart.geometry) : null;
                    if (vg) {
                        const g3 = new THREE.BufferGeometry();
                        g3.setIndex(vg.index);
                        Object.keys(vg.attributes).forEach(k => g3.setAttribute(k, vg.attributes[k]));
                        g3.boundingSphere = geo.boundingSphere.clone(); g3.boundingBox = geo.boundingBox.clone();
                        vfar = new THREE.InstancedMesh(g3, farPart.material, chunk.list.length);
                        vfar.instanceMatrix = mesh.instanceMatrix;
                        vfar.frustumCulled = true; vfar.castShadow = false; vfar.receiveShadow = false;
                        vfar.layers.mask = mesh.layers.mask;
                        vfar.position.copy(mesh.position);
                        vfar.userData.kind = kind; vfar.userData.instanceIds = mesh.userData.instanceIds;
                        vfar.visible = false;
                        this.root.add(vfar);
                    }
                    this.lodMeshes.push({ near: mesh, far, vfar, x: chunk.ox, z: chunk.oz, r: opts.lodR || 0 });
                }
            });

            // Invisible generous hit-proxy for the hover tooltip (main.js) — see
            // HOVER_PROXY_SIZE above for why this doesn't reuse the visible mesh.
            if (PROXY_HOVER_KINDS.has(kind) && !opts.noHover) {
                const proxyGeo = this.getHoverProxyGeometry(kind);
                const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
                const proxyMesh = new THREE.InstancedMesh(proxyGeo, proxyMat, chunk.list.length);
                proxyMesh.visible = true; // stays raycast-able; proxyMat.visible=false keeps it out of the render list
                proxyMesh.frustumCulled = false; // never rendered, so no culling bookkeeping needed
                proxyMesh.position.set(chunk.ox, 0, chunk.oz);
                proxyMesh.userData.kind = kind;
                proxyMesh.userData.instanceIds = [];
                proxyMesh.userData.hoverProxy = true;

                chunk.list.forEach(({ item, idx }, i) => {
                    dummy.position.set(0, 0, 0);
                    dummy.rotation.set(0, 0, 0);
                    dummy.scale.set(1, 1, 1);
                    placeFn(item, idx, dummy);
                    dummy.updateMatrix();

                    m.multiplyMatrices(offset, dummy.matrix);
                    proxyMesh.setMatrixAt(i, m);
                    proxyMesh.userData.instanceIds.push(item.id);
                    this.registerPart(kind, item, proxyMesh, i, m);
                });

                proxyMesh.instanceMatrix.needsUpdate = true;
                this.hoverMeshes.push(proxyMesh);
                this.root.add(proxyMesh);
                if (window.AveloraHitDebug) window.AveloraHitDebug.attachInstanced(proxyMesh, kind === 'trees' ? 'tree' : kind === 'ferns' ? 'fern' : 'ore', this.root);
            }
        });
        this._cullT = 1;
        this.version++;
    }

    /** Cached per-location (see this._hoverProxyGeoCache in the constructor). */
    getHoverProxyGeometry(kind) {
        if (this._hoverProxyGeoCache[kind]) return this._hoverProxyGeoCache[kind];
        const H = window.AVELORA_HIT || {};
        const cfg = (kind === 'trees' && H.tree) || (kind === 'ferns' && H.fern) || (kind === 'ores' && H.ore) || HOVER_PROXY_SIZE[kind] || { radiusBottom: 0.6, radiusTop: 0.6, height: 0.8 };
        const geo = new THREE.CylinderGeometry(cfg.radiusTop, cfg.radiusBottom, cfg.height, 8, 1);
        geo.translate(0, cfg.height / 2, 0); // base at local y=0, matching item placement (ground point)
        geo.computeBoundingSphere();
        this._hoverProxyGeoCache[kind] = geo;
        return geo;
    }

    registerPart(kind, item, mesh, index, matrix, fruit) {
        let entry = this.objects.get(item.id);
        if (!entry) {
            entry = {
                id: item.id, kind, group: item.group || null,
                x: item.x, z: item.z, s: item.s, r: item.r,
                label: KIND_LABELS[kind] || kind,
                visible: true, parts: []
            };
            if (kind === 'trees' && item.treeType) entry.treeType = item.treeType;
            this.objects.set(item.id, entry);
        }
        entry.parts.push({ mesh, index, matrix: matrix.clone(), fruit: !!fruit });
        if (!entry.visible || (fruit && entry.fruitHidden)) {
            mesh.setMatrixAt(index, new THREE.Matrix4().makeScale(0, 0, 0));
            mesh.instanceMatrix.needsUpdate = true;
        }
    }

    /** Hide/show a single object (e.g. a chopped tree) without touching its neighbours. */
    setObjectVisible(id, visible) {
        const entry = this.objects.get(id);
        if (!entry || entry.visible === visible) return;
        const zero = new THREE.Matrix4().makeScale(0, 0, 0);
        entry.parts.forEach(p => {
            p.mesh.setMatrixAt(p.index, (visible && !(p.fruit && entry.fruitHidden)) ? p.matrix : zero);
            p.mesh.instanceMatrix.needsUpdate = true;
        });
        entry.visible = visible;
        this.version++;
    }

    /**
     * Fruit tree (apple): hide/show only the fruit part of one tree (the apples), the tree itself stays.
     * entry.fruitHidden = true → nothing to pick (harvest.js isHarvestable). Far LOD shares the instanceMatrix.
     */
    setObjectFruitVisible(id, visible) {
        const entry = this.objects.get(id);
        if (!entry || !entry.parts.some(p => p.fruit)) return;
        const hidden = !visible;
        if (!!entry.fruitHidden === hidden) return;
        entry.fruitHidden = hidden;
        if (entry.visible) {
            const zero = new THREE.Matrix4().makeScale(0, 0, 0);
            entry.parts.forEach(p => {
                if (!p.fruit) return;
                p.mesh.setMatrixAt(p.index, hidden ? zero : p.matrix);
                p.mesh.instanceMatrix.needsUpdate = true;
            });
        }
        this.version++;
    }

    /**
     * Temporarily transforms one (visible) object: `worldPre` is a WORLD-space
     * matrix applied on top of its placement (e.g. a small rotation about the
     * trunk base for a hit shake, or a scale about the base while regrowing);
     * null restores the original placement. Allocation-free (harvest.js calls
     * it every frame of a shake).
     */
    setObjectTransform(id, worldPre) {
        const entry = this.objects.get(id);
        if (!entry || !entry.visible) return;
        const m = LakesideEnvironment._m1, t = LakesideEnvironment._m2;
        entry.parts.forEach(p => {
            if (p.fruit && entry.fruitHidden) return;   // picked apples stay hidden while the tree shakes
            if (!worldPre) {
                p.mesh.setMatrixAt(p.index, p.matrix);
            } else {
                // chunk-local = T(-chunk) * pre * T(chunk) * placement
                const o = p.mesh.position;
                t.makeTranslation(o.x, o.y, o.z);
                m.multiplyMatrices(t, p.matrix);
                m.premultiply(worldPre);
                t.makeTranslation(-o.x, -o.y, -o.z);
                m.premultiply(t);
                p.mesh.setMatrixAt(p.index, m);
            }
            p.mesh.instanceMatrix.needsUpdate = true;
        });
    }

    getObjectsByGroup(groupId) {
        return Array.from(this.objects.values()).filter(o => o.group === groupId);
    }

    // ---------------------------------------------------------------
    // Population
    // ---------------------------------------------------------------
    init() {
        this.loadBoulders();
        this.loadRealisticTrees();
        this.loadOres();
        this.loadShrubs();
        this.loadBranches();
        this.loadFerns();
        this.loadFlowerbeds();
        this.loadFlowers();
        this.loadGrass();
        this.createAlphaCutoutReeds();
        this.loadScatter();
    }

    /**
     * Россыпь мелких моделей одним мешем (2026-12-18, камни пляжа): location.scatter = [{ id, model, items: [[x, z, v, s, r], ...], sink?, chunk? }].
     * model — GLB, в котором каждый узел — отдельный вариант (общий материал/атлас); v — номер варианта, s — масштаб, r — поворот по Y.
     * Наклон (±7°), сплющивание по высоте (0.85…1) и утопление в грунт (sink — доля высоты) — из хеша позиции.
     * Все экземпляры склеиваются в несколько мешей по участкам x (chunk м) — 1–3 вызова отрисовки вместо сотни пропов.
     * Крупные камни (радиус ≥ 0.42 м) блокируют навигацию.
     */
    loadScatter() {
        const list = (this.location && this.location.scatter) || [];
        list.forEach(sc => {
            if (!sc.items || !sc.items.length) return;
            this.loadModel(sc.model, (gltf) => {
                const out = LakesideEnvironment.buildScatter(gltf.scene, sc, (x, z) => this.terrain.getHeightAt(x, z, null));
                out.meshes.forEach(m => { if (window.AveloraColor) window.AveloraColor.srgb(m); m.userData.kind = 'scatter'; this.root.add(m); });
                if (this.pathfinder) out.obstacles.forEach(o => this.pathfinder.addObstacle(o.x, o.z, o.r));
                this.version++;
            });
        });
    }

    /** Склейка россыпи: {meshes, obstacles}. Без игры (превью в headless Chrome) — тот же код. */
    static buildScatter(scene, sc, heightAt) {
        const vars = [];
        scene.updateMatrixWorld(true);
        scene.traverse(o => { if (o.isMesh && o.geometry) { const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); g.computeBoundingBox(); vars.push({ g, mat: o.material, size: g.boundingBox.getSize(new THREE.Vector3()), minY: g.boundingBox.min.y }); } });
        const res = { meshes: [], obstacles: [] };
        if (!vars.length) return res;
        const hash = (a, b) => { const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return h - Math.floor(h); };
        const CH = sc.chunk || 30, chunks = new Map(), sink = sc.sink !== undefined ? sc.sink : 0.28;
        const M = new THREE.Matrix4(), Nm = new THREE.Matrix3(), q = new THREE.Quaternion(), e = new THREE.Euler(), pv = new THREE.Vector3(), sv = new THREE.Vector3(), v3 = new THREE.Vector3();
        sc.items.forEach(it => {
            const [x, z, vi, s0, r] = it, V = vars[((vi | 0) % vars.length + vars.length) % vars.length], s = s0 || 1;
            const h1 = hash(x, z), h2 = hash(z + 3.3, x - 1.7), h3 = hash(x * 0.7 + 5.1, z * 1.3);
            const sy = 0.85 + 0.15 * h3, H = V.size.y * s * sy;
            const y = heightAt(x, z) - V.minY * s * sy - sink * H;
            e.set((h1 - 0.5) * 0.24, r || 0, (h2 - 0.5) * 0.24, 'YXZ'); q.setFromEuler(e);
            const key = Math.floor(x / CH);
            if (!chunks.has(key)) chunks.set(key, []);
            chunks.get(key).push({ V, m: new THREE.Matrix4().compose(pv.set(x, y, z), q, sv.set(s, s * sy, s)) });
            const rad = 0.5 * Math.max(V.size.x, V.size.z) * s;
            if (rad >= 0.42) res.obstacles.push({ x, z, r: Math.max(0.55, rad * 0.9) });
        });
        chunks.forEach(arr => {
            let nv = 0, ni = 0;
            arr.forEach(a => { nv += a.V.g.attributes.position.count; ni += a.V.g.index ? a.V.g.index.count : a.V.g.attributes.position.count; });
            const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = new Float32Array(nv * 2), I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
            let ov = 0, oi = 0;
            arr.forEach(a => {
                const g = a.V.g, pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv, n = pa.count;
                Nm.getNormalMatrix(a.m);
                for (let i = 0; i < n; i++) {
                    v3.fromBufferAttribute(pa, i).applyMatrix4(a.m); P[(ov + i) * 3] = v3.x; P[(ov + i) * 3 + 1] = v3.y; P[(ov + i) * 3 + 2] = v3.z;
                    if (na) { v3.fromBufferAttribute(na, i).applyMatrix3(Nm).normalize(); N[(ov + i) * 3] = v3.x; N[(ov + i) * 3 + 1] = v3.y; N[(ov + i) * 3 + 2] = v3.z; }
                    if (ua) { U[(ov + i) * 2] = ua.getX(i); U[(ov + i) * 2 + 1] = ua.getY(i); }
                }
                if (g.index) { const ia = g.index.array; for (let k = 0; k < ia.length; k++) I[oi + k] = ia[k] + ov; oi += ia.length; }
                else { for (let k = 0; k < n; k++) I[oi + k] = ov + k; oi += n; }
                ov += n;
            });
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
            geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
            geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
            geo.setIndex(new THREE.BufferAttribute(I, 1));
            geo.computeBoundingSphere();
            const mesh = new THREE.Mesh(geo, vars[0].mat);
            mesh.castShadow = true; mesh.receiveShadow = true;
            mesh.name = 'scatter:' + (sc.id || sc.model);
            res.meshes.push(mesh);
        });
        return res;
    }

    loadRealisticTrees() {
        // Отладка нагрузки GPU: ?notrees — деревья не создаются (маска леса под ними тоже). Только для замеров.
        if (/[?&]notrees\b/.test(location.search)) { console.warn('[Avelora] ?notrees: деревья отключены (отладка)'); return; }
        const treePositions = this.getDecorations('trees');
        // маска леса для groundSet 'baseForest'. Плодовые деревья (яблоня) лесом не считаются: под ними остаётся та земля, что есть
        if (this.terrain && this.terrain.setForestMask) this.terrain.setForestMask(treePositions.filter(p => !FRUIT_TREE_TYPES[p.treeType]));
        if (treePositions.length === 0) return;

        // Group placements by treeType: 'tree', 'fir'..., 'birch', 'willow', 'sentinel', etc.
        const treeGroups = {};
        treePositions.forEach(p => {
            const t = p.treeType || 'tree';
            if (!treeGroups[t]) treeGroups[t] = [];
            treeGroups[t].push(p);
        });

        const typeModelMap = {
            tree: 'tree',
            fir: 'fir_tree',
            fir_a: 'fir_tree_a',
            fir_b: 'fir_tree_b',
            fir_c: 'fir_tree_c',
            small: 'tree_small',
            quiver: 'quiver_tree',
            sentinel: 'tree_sentinel',
            twisted: 'tree_twisted',      // колючая кривая акация саванны
            palm_fan: 'tree_palm_fan',            // веерная пальма (Meshy Emerald Fan Palm), ~7.9 м
            palm_majesty: 'tree_palm_majesty',    // пальма-величие (Meshy Fan Palm Majesty), ~7.9 м
            oak_wide: 'tree_oak_wide',
            oak_tall: 'tree_oak_tall',
            elm: 'tree_elm',
            poplar: 'tree_poplar',
            sakura: 'tree_sakura',
            apple: 'tree_apple',
            evergreen: 'tree_evergreen'
        };

        const defaultScales = {
            tree: 3.0,      // буков 3
            fir: 0.9,
            fir_a: 0.9,
            fir_b: 0.9,
            fir_c: 0.9,
            small: 2.0,    // молодых деревьев до 2
            quiver: 4.8,
            sentinel: 1.0,
            twisted: 0.8,
            palm_fan: 1.0,
            palm_majesty: 1.0,
            oak_wide: 1.0,
            oak_tall: 1.0,
            elm: 1.0,
            poplar: 1.0,
            sakura: 1.0,
            apple: 1.0,
            evergreen: 1.0
        };

        const sx = (this.spawnPos && this.spawnPos.x) || 0;
        const sz = (this.spawnPos && this.spawnPos.z) || 0;

        Object.keys(treeGroups).forEach(typeKey => {
            const list = treeGroups[typeKey];
            if (!list.length) return;
            const modelKey = typeModelMap[typeKey] || 'tree';
            const baseScale = defaultScales[typeKey] || 1.0;

            let minD2 = Infinity;
            list.forEach(p => {
                // Trunk obstacle centered strictly at (p.x, p.z) with comfortable walking clearance
                const r = p.obstacle || (typeKey === 'quiver' ? 0.75 : (typeKey.startsWith('fir') ? 0.6 : (typeKey === 'tree' ? 0.22 : 0.35)));
                // Навигационная сетка 0.75 м: радиус < ~0.4 м может не накрыть ни одной клетки, и дерево превращается в «камыш» (проходимо). Минимум 0.55.
                this.pathfinder.addObstacle(p.x, p.z, Math.max(0.55, r * (p.s || 1.0)));
                if (p.id && !this.objects.has(p.id)) {
                    this.objects.set(p.id, {
                        id: p.id, kind: 'trees', group: p.group || null,
                        x: p.x, z: p.z, s: p.s, r: p.r, treeType: typeKey,
                        label: (FRUIT_TREE_TYPES[typeKey] && FRUIT_TREE_TYPES[typeKey].label) || KIND_LABELS.trees || 'trees',
                        visible: true, parts: []
                    });
                }
                const dx = p.x - sx, dz = p.z - sz;
                const d2 = dx * dx + dz * dz;
                if (d2 < minD2) minD2 = d2;
            });
            const isFar = minD2 > 105 * 105;

            // Дальняя версия модели (<key>_far, листва крупнее и реже) — если она есть в сборке
            const al = window.AVELORA_ASSET_ALIASES || {};
            const farKey = (al[modelKey] || modelKey) + '_far';
            const hasFar = !!(window.AveloraAssets && window.AveloraAssets.known(farKey));
            const isSnowLoc = !!(this.location && this.location.terrain && this.location.terrain.groundSet === 'snow');
            const extractParts = (gltf) => {
                const treeScene = gltf.scene;
                treeScene.updateMatrixWorld(true);
                const parts = [];
                treeScene.traverse(c => {
                    if (!c.isMesh) return;
                    if (c.material) {
                        c.material.side = THREE.DoubleSide;
                        const mName = (c.material.name || '').toLowerCase();
                        if (mName.includes('tree_1') || mName.includes('twig') || mName.includes('leaves') || mName.includes('needle') || mName.includes('leaf') || (c.material.alphaTest > 0) || (c.material.map && c.material.map.format === THREE.RGBAFormat)) {
                            c.material.transparent = false;
                            c.material.alphaTest = 0.22;
                            c.material.alphaToCoverage = true;   // MSAA-сглаживание краёв листвы (на телефоне нужно против ряби; у GFX нет поля `low`)
                            c.material.depthWrite = true;
                        }
                        if (isSnowLoc && c.material.isMeshStandardMaterial) {
                            const cm = c.material.clone();
                            cm.onBeforeCompile = (sh) => {
                                sh.uniforms.uSnowK = { value: 1.0 };
                                sh.vertexShader = sh.vertexShader
                                    .replace('#include <common>', '#include <common>\nvarying float vSnowUp;')
                                    .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvSnowUp = normalize(objectNormal).y;');
                                sh.fragmentShader = sh.fragmentShader
                                    .replace('#include <common>', '#include <common>\nvarying float vSnowUp;\nuniform float uSnowK;')
                                    .replace('#include <color_fragment>', '#include <color_fragment>\n{ float sn = smoothstep(0.35, 0.78, vSnowUp) * uSnowK; vec3 cold = diffuseColor.rgb * vec3(0.84, 0.90, 1.0); diffuseColor.rgb = mix(cold, vec3(0.93, 0.96, 1.0), sn * 0.92); }');
                            };
                            cm.customProgramCacheKey = () => 'avSnowTree_' + (c.material.name || 'tree');
                            cm.needsUpdate = true;
                            c.material = cm;
                        }
                    }
                    const fruitMats = FRUIT_TREE_TYPES[typeKey] && FRUIT_TREE_TYPES[typeKey].fruitMaterials;
                    const fruit = !!(fruitMats && c.material && fruitMats.indexOf(c.material.name) >= 0);
                    parts.push({ geometry: c.geometry, material: c.material, nodeMatrix: c.matrixWorld.clone(), fruit });
                });
                return parts;
            };
            let nearGltf = null, farGltf = hasFar ? undefined : null;
            const tryBuild = () => {
                if (!nearGltf || farGltf === undefined) return;
                const parts = extractParts(nearGltf);
                let farParts = farGltf ? extractParts(farGltf) : null;
                if (farParts && farParts.length !== parts.length) {
                    console.warn(`[Avelora] "${farKey}": другая структура мешей (${farParts.length} vs ${parts.length}) — дальняя версия не используется`);
                    farParts = null;
                }
                if (farParts) farParts.forEach((fp, i) => { fp.nodeMatrix = parts[i].nodeMatrix; fp.material = parts[i].material; });   // материалы/текстуры — общие с ближней версией

                // Некоторые старые GLB (fir_tree, fir_tree_b, fir_tree_c) имели ствол не в начале координат (смещение 5–10 ед.).
                // ВАЖНО: применяем автосдвиг ТОЛЬКО для старых елей (fir*), у которых ствол — отдельный меш (parts.length > 1).
                // Для всех новых деревьев (дубы, вяз, зимние) ствол уже точно отцентрирован в (0, 0) в Blender,
                // а попытка центрировать одномешевую модель по bbox сдвигает ствол на 2–3 метра из-за асимметричной кроны!
                if (typeKey.startsWith('fir') && parts.length > 1) {
                    let base = null, baseTop = Infinity;
                    const bb = new THREE.Box3();
                    parts.forEach(pt => {
                        if (!pt.geometry.boundingBox) pt.geometry.computeBoundingBox();
                        bb.copy(pt.geometry.boundingBox).applyMatrix4(pt.nodeMatrix);
                        if (bb.max.y < baseTop) { baseTop = bb.max.y; base = bb.clone(); }
                    });
                    if (base) {
                        const cx = (base.min.x + base.max.x) / 2, cz = (base.min.z + base.max.z) / 2;
                        if (Math.abs(cx) > 0.3 || Math.abs(cz) > 0.3) {
                            const shift = new THREE.Matrix4().makeTranslation(-cx, 0, -cz);
                            parts.forEach(pt => { pt.nodeMatrix = shift.clone().multiply(pt.nodeMatrix); });
                            if (farParts) farParts.forEach((fp, i) => { fp.nodeMatrix = parts[i].nodeMatrix; });
                        }
                    }
                }

                this.buildInstanced('trees', parts, list, (p, idx, d) => {
                    const gy = this.terrain.getHeightAt(p.x, p.z);
                    const scale = (p.s || 1.0) * baseScale;
                    // У quiver_tree нижний срез ствола косой (одна сторона на ~0.03 ед. выше): утапливаем пропорционально масштабу, иначе ствол «висит»
                    d.position.set(p.x, gy - (typeKey === 'quiver' ? 0.04 * scale : 0.05), p.z);
                    d.rotation.y = (p.r !== undefined) ? p.r : 0;
                    d.scale.set(scale, scale, scale);
                }, Object.assign({ farParts }, (window.AVELORA_WOPT && window.AVELORA_WOPT.trees === 'none') ? { reflect: false } : {}));
            };
            this.loadModel(modelKey, (g) => { nearGltf = g; tryBuild(); }, isFar);
            if (hasFar) this.loadModel(farKey, (g) => { farGltf = g; tryBuild(); }, isFar);
        });
    }

    loadOres() {
        const orePlacements = this.getDecorations('ores');
        if (orePlacements.length === 0) return;
        this.oreNodes = orePlacements;

        // Group placements by modelKey (default 'ore_boulder_a')
        const byModel = new Map();
        orePlacements.forEach(p => {
            const mKey = p.modelKey || 'ore_boulder_a';
            if (!byModel.has(mKey)) byModel.set(mKey, []);
            byModel.get(mKey).push(p);
        });

        byModel.forEach((placements, modelKey) => {
            this.loadModel(modelKey, (gltf) => {
                const meshes = [];
                gltf.scene.traverse(o => {
                    if (o.isMesh) meshes.push(o);
                });
                if (meshes.length === 0) return;
                meshes.sort((a, b) => a.name.localeCompare(b.name));

                // Group placements by rock model index
                const groups = new Map();
                placements.forEach((p, idx) => {
                    const mIdx = (p.modelIndex !== undefined ? p.modelIndex : idx) % meshes.length;
                    if (!groups.has(mIdx)) groups.set(mIdx, []);
                    groups.get(mIdx).push(p);
                });

                groups.forEach((all, mIdx) => {
                    const sourceMesh = meshes[mIdx] || meshes[0];
                    const place = (p, idx, d) => {
                        const groundY = this.terrain.getHeightAt(p.x, p.z);
                        const scale = p.s || 1.5;
                        const dy = p.dy !== undefined ? p.dy : 0.08;
                        d.position.set(p.x, groundY - dy * scale, p.z);
                        d.rotation.set(0, p.r !== undefined ? p.r : 0, 0);
                        d.scale.set(scale, scale, scale);
                    };
                    const part = [{ geometry: sourceMesh.geometry, material: sourceMesh.material }];
                    const mineable = all.filter(p => !p.decor), decor = all.filter(p => p.decor);
                    if (mineable.length) this.buildInstanced('ores', part, mineable, place);
                    if (decor.length) this.buildInstanced('ores', part, decor, place, { noHover: true });
                });

                // Валуны не блокируют проход в pathfinder (персонаж поднимается на них как на пень)
                placements.forEach(p => {
                    if (p.obstacle) {
                        const obsR = 0.75 * (p.s || 1.5);
                        this.pathfinder.addObstacle(p.x, p.z, obsR);
                    }
                });
            });
        });
    }

    loadBoulders() {
        const boulderPlacements = this.getDecorations('boulders');
        if (boulderPlacements.length === 0) return;

        // Все скальные валуны (включая группы rocks на новых локациях с масштабом 0.7..2.2) блокируют проход сразу
        boulderPlacements.forEach(p => {
            if (!p.noObstacle) {
                const s = p.s || 1.8;
                this.pathfinder.addObstacle(p.x, p.z, Math.max(0.6, s * 0.86));
            }
        });

        this.loadModel('boulder', (gltf) => {
            const boulderMesh = gltf.scene.children[0];
            if (!boulderMesh) return;

            let bMat = boulderMesh.material;
            const isSnowLoc = !!(this.location && this.location.terrain && this.location.terrain.groundSet === 'snow');
            if (isSnowLoc && bMat && bMat.isMeshStandardMaterial) {
                bMat = bMat.clone();
                bMat.onBeforeCompile = (sh) => {
                    sh.uniforms.uSnowK = { value: 1.0 };
                    sh.vertexShader = sh.vertexShader
                        .replace('#include <common>', '#include <common>\nvarying float vSnowUp;')
                        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvSnowUp = normalize(objectNormal).y;');
                    sh.fragmentShader = sh.fragmentShader
                        .replace('#include <common>', '#include <common>\nvarying float vSnowUp;\nuniform float uSnowK;')
                        .replace('#include <color_fragment>', '#include <color_fragment>\n{ float sn = smoothstep(0.35, 0.78, vSnowUp) * uSnowK; vec3 cold = diffuseColor.rgb * vec3(0.84, 0.90, 1.0); diffuseColor.rgb = mix(cold, vec3(0.93, 0.96, 1.0), sn * 0.92); }');
                };
                bMat.customProgramCacheKey = () => 'avSnowBoulder';
                bMat.needsUpdate = true;
            }

            this.buildInstanced('boulders', [{ geometry: boulderMesh.geometry, material: bMat }],
                boulderPlacements, (p, idx, d) => {
                    const groundY = this.terrain.getHeightAt(p.x, p.z);
                    const scale = p.s || 1.8;
                    d.position.set(p.x, groundY - 0.25 * scale, p.z);
                    d.rotation.set(0.08 * Math.sin(idx), (p.r !== undefined) ? p.r : 0, 0.08 * Math.cos(idx));
                    d.scale.set(scale, scale * 0.9, scale);
                });
        });
    }

    loadShrubs() {
        const shrubSpots = this.getDecorations('shrubs');
        if (shrubSpots.length === 0) return;

        // 4 одиночных естественных куста из shrub_01 (первые 2 густые, последние 2 легкие/компактные)
        const shrubTypes = ['shrub_a', 'shrub_b', 'shrub_c', 'shrub_d'];
        const shrubGroups = {
            shrub_a: [],
            shrub_b: [],
            shrub_c: [],
            shrub_d: [],
            shrub_desert_crown: [],
            shrub_golden_green: [],
            shrub_scarlet_hibiscus: [],
            shrub_scarlet_hibiscus_blue: [],
            shrub_golden_yucca: []
        };

        const defaultScales = {
            shrub_a: 1.9,
            shrub_b: 1.85,
            shrub_c: 1.95,
            shrub_d: 1.9,
            shrub_desert_crown: 1.0,
            shrub_golden_green: 0.65,
            shrub_scarlet_hibiscus: 1.0,
            shrub_scarlet_hibiscus_blue: 1.0,
            shrub_golden_yucca: 1.0
        };

        shrubSpots.forEach((sp, idx) => {
            let t = sp.shrubType || shrubTypes[idx % shrubTypes.length];
            if (t === 'shrub' || !shrubGroups[t]) t = 'shrub_a';
            shrubGroups[t].push(sp);
        });

        Object.keys(shrubGroups).forEach(typeKey => {
            const list = shrubGroups[typeKey];
            if (!list.length) return;
            const baseScale = defaultScales[typeKey] || 1.9;

            // Дальняя версия куста (<ключ>_far): листьев втрое меньше, но крупнее; ближе SHRUB_LOD_R — обычная
            const farKey = typeKey + '_far';
            const hasFar = !!(window.AveloraAssets && window.AveloraAssets.known(farKey));
            let nearGltf = null, farGltf = hasFar ? undefined : null;
            const firstMesh = (gltf) => {
                let m = null;
                if (gltf) gltf.scene.traverse(c => { if (c.isMesh && !m) m = c; });
                return m;
            };
            const tryBuild = () => {
                if (!nearGltf || farGltf === undefined) return;
                const shrubMesh = firstMesh(nearGltf), farMesh = firstMesh(farGltf);
                if (!shrubMesh) return;

                if (shrubMesh.material) {
                    shrubMesh.material.side = THREE.DoubleSide;
                    shrubMesh.material.alphaTest = 0.38;
                    shrubMesh.material.depthWrite = true;
                }

                this.buildInstanced(`shrubs_${typeKey}`, [{ geometry: shrubMesh.geometry, material: shrubMesh.material }],
                    list, (sp, idx, d) => {
                        const gy = this.terrain.getHeightAt(sp.x, sp.z);
                        const scale = (sp.s && sp.s >= 1.5) ? sp.s : baseScale;
                        d.position.set(sp.x, gy - 0.02, sp.z);
                        const rotY = (sp.r !== undefined) ? sp.r : ((idx * 1.618) % (Math.PI * 2));
                        d.rotation.set(0, rotY, 0);
                        d.scale.set(scale, scale, scale);
                    }, {
                        castShadow: false, reflect: false, lodR: SHRUB_LOD_R,
                        farParts: farMesh ? [{ geometry: farMesh.geometry, material: shrubMesh.material }] : null
                    });
            };
            this.loadModel(typeKey, (g) => { nearGltf = g; tryBuild(); });
            if (hasFar) this.loadModel(farKey, (g) => { farGltf = g; tryBuild(); });
        });
    }

    loadBranches() {
        const branchSpots = this.getDecorations('branches');
        if (!branchSpots || branchSpots.length === 0) return;

        this.loadModel('items/branch', (gltf) => {
            const variants = [];
            gltf.scene.traverse(c => {
                if (c.isMesh) {
                    if (c.material) {
                        c.material.roughness = 0.92;
                        c.material.metalness = 0.0;
                    }
                    const geo = c.geometry.clone();
                    geo.computeBoundingBox();
                    const bb = geo.boundingBox;
                    const cx = (bb.min.x + bb.max.x) * 0.5;
                    const cz = (bb.min.z + bb.max.z) * 0.5;
                    const minY = bb.min.y;
                    geo.translate(-cx, -minY, -cz);
                    variants.push({ geometry: geo, material: c.material });
                }
            });
            if (!variants.length) return;

            variants.forEach((v, vIdx) => {
                const subList = branchSpots.filter((_, idx) => (idx % variants.length) === vIdx);
                if (!subList.length) return;

                this.buildInstanced(`branches_v${vIdx}`, [v], subList, (sp, idx, d) => {
                    const gy = this.terrain.getHeightAt(sp.x, sp.z);
                    const scale = (sp.s || 1.0) * 2.2;
                    d.position.set(sp.x, gy + 0.03, sp.z);
                    const rotY = (sp.r !== undefined) ? sp.r : (idx * 1.73);
                    d.rotation.set(0, rotY, 0);
                    d.scale.set(scale, scale, scale);
                }, { castShadow: false, reflect: false });
            });
        });
    }

    loadFerns() {
        const fernPlacements = this.getDecorations('ferns');
        if (fernPlacements.length === 0) return;

        this.loadModel('fern', (gltf) => {
            let fernMesh = null;
            gltf.scene.traverse(c => {
                if (c.isMesh && (!fernMesh || c.geometry.attributes.position.count > fernMesh.geometry.attributes.position.count)) {
                    fernMesh = c;
                }
            });
            if (!fernMesh) return;

            const fernMat = fernMesh.material.clone();
            fernMat.transparent = true;
            fernMat.alphaTest = 0.45;
            fernMat.side = THREE.DoubleSide;

            this.buildInstanced('ferns', [{ geometry: fernMesh.geometry, material: fernMat }],
                fernPlacements, (p, idx, d) => {
                    const gy = this.terrain.getHeightAt(p.x, p.z);
                    const scale = p.s || 3.0;
                    d.position.set(p.x, gy - 0.05, p.z);
                    d.rotation.set(0, (p.r !== undefined) ? p.r : 0, 0);
                    d.scale.set(scale, scale, scale);
                }, { castShadow: false, reflect: false });
        });
    }

    /** Грядки цветов (фиалки): собираемое растение (content/nodes/violet_bed), модель — проп violet_flowerbed. */
    loadFlowerbeds() {
        const list = this.getDecorations('flowerbeds');
        if (list.length === 0) return;
        this.loadModel('props/violet_flowerbed', (gltf) => {
            gltf.scene.updateMatrixWorld(true);
            const parts = [];
            gltf.scene.traverse(c => {
                if (c.isMesh) parts.push({ geometry: c.geometry, material: c.material, nodeMatrix: c.matrixWorld.clone() });
            });
            if (!parts.length) return;
            this.buildInstanced('flowerbeds', parts, list, (p, idx, d) => {
                const gy = this.terrain.getHeightAt(p.x, p.z);
                const scale = p.s || 0.5;
                d.position.set(p.x, gy - 0.02, p.z);
                d.rotation.set(0, (p.r !== undefined) ? p.r : 0, 0);
                d.scale.set(scale, scale, scale);
            }, { reflect: false });   // тень как у прежнего пропа (непрозрачный материал, 6 штук — дёшево)
        });
    }

    loadFlowers() {
        const flowerPlacements = this.getDecorations('flowers');
        if (!flowerPlacements || flowerPlacements.length === 0) return;

        const redList = [];
        const cloverList = [];
        const yellowList = [];
        flowerPlacements.forEach((p, idx) => {
            if (p.flowerType === 'yellow') {
                yellowList.push(p);
            } else if (p.flowerType === 'clover') {
                cloverList.push(p);
            } else if (p.flowerType === 'red') {
                redList.push(p);
            } else {
                const mod = idx % 3;
                if (mod === 0) redList.push(p);
                else if (mod === 1) cloverList.push(p);
                else yellowList.push(p);
            }
        });

        const loadFlowerType = (modelKey, list, baseScale) => {
            if (!list.length) return;
            this.loadModel(modelKey, (gltf) => {
                let mesh = null;
                gltf.scene.traverse(c => { if (c.isMesh && !mesh) mesh = c; });
                if (!mesh) return;

                if (mesh.material) {
                    mesh.material.side = THREE.DoubleSide;
                    mesh.material.alphaTest = 0.40;
                    mesh.material.depthWrite = true;
                }

                this.buildInstanced(`flowers_${modelKey}`, [{ geometry: mesh.geometry, material: mesh.material }],
                    list, (p, idx, d) => {
                        const gy = this.terrain.getHeightAt(p.x, p.z);
                        const scale = (p.s || 1.0) * baseScale;
                        d.position.set(p.x, gy, p.z);
                        d.rotation.set(0, (p.r !== undefined) ? p.r : ((idx * 1.618) % (Math.PI * 2)), 0);
                        d.scale.set(scale, scale, scale);
                    }, { castShadow: false, reflect: false });
            });
        };

        loadFlowerType('flower_red', redList, 1.15);
        loadFlowerType('flower_clover', cloverList, 1.15);
        loadFlowerType('flower_yellow', yellowList, 1.15);
    }

    loadGrass() {
        const grassPlacements = this.getDecorations('grass');
        if (!grassPlacements || grassPlacements.length === 0) return;

        // Новая трава (grassType a/b/c/d из группы 'grassland') — отдельный слой из модели grass_set;
        // прежние пучки без grassType продолжают рисоваться моделью grass_tuft.
        const setPlacements = grassPlacements.filter(p => p.grassType);
        const tuftPlacements = grassPlacements.filter(p => !p.grassType);
        if (setPlacements.length) this.loadGrassSet(setPlacements);
        // Старые пучки grass_tuft (чёрные цветы сверху) убраны везде по просьбе: рисуем их только если включено явно.
        if (!window.AVELORA_LEGACY_TUFT || !tuftPlacements.length) return;

        this.loadModel('grass_tuft', (gltf) => {
            let mesh = null;
            gltf.scene.traverse(c => { if (c.isMesh && !mesh) mesh = c; });
            if (!mesh) return;

            if (mesh.material) {
                mesh.material.side = THREE.DoubleSide;
                mesh.material.alphaTest = 0.42;
                mesh.material.depthWrite = true;
            }

            this.buildInstanced('grass', [{ geometry: mesh.geometry, material: mesh.material }],
                tuftPlacements, (p, idx, d) => {
                    const gy = this.terrain.getHeightAt(p.x, p.z);
                    const scale = (p.s || 1.0) * 1.85;
                    d.position.set(p.x, gy - 0.02, p.z);
                    d.rotation.set(0, (p.r !== undefined) ? p.r : ((idx * 1.618) % (Math.PI * 2)), 0);
                    d.scale.set(scale, scale, scale);
                }, { castShadow: false, reflect: false });
        });
    }

    /**
     * Лесная трава отдельным слоем (models/environment/grass_set.glb, сборка: temp_work/grass_build/bake_grass_set.py).
     * Четыре вида кустиков: a, b (жёлтые цветки), c, d (синие цветки). Один общий материал на атласе с альфой;
     * лёгкое покачивание на ветру, мягкое освещение (нормаль не переворачивается у задней стороны лезвий).
     */
    loadGrassSet(placements) {
        const NODE = { a: 'grass_a', b: 'grass_b', c: 'grass_c', d: 'grass_d' };
        const GRASS_TINT = 0xa6b886;   // оттенок травы (множитель цвета атласа): приглушённый, не «неоновый»
        this.loadModel('grass_set', (gltf) => {
            const meshes = {};
            gltf.scene.traverse(c => { if (c.isMesh) meshes[c.name] = c; });
            const first = meshes[NODE.a] || Object.values(meshes)[0];
            if (!first) return;

            const mat = first.material;
            mat.side = THREE.DoubleSide;
            mat.alphaTest = 0.5;
            mat.transparent = false;
            mat.depthWrite = true;
            mat.roughness = 1.0;
            mat.metalness = 0.0;
            mat.color.setHex(GRASS_TINT);
            const windUniform = this.windUniform;
            mat.onBeforeCompile = (shader) => {
                shader.uniforms.uWindTime = windUniform;
                shader.vertexShader = 'uniform float uWindTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
                    #include <begin_vertex>
                    {
                        float hN = clamp(position.y / 0.55, 0.0, 1.0);
                        vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
                        float ph = ip.x * 0.7 + ip.z * 0.9;
                        float sw = sin(uWindTime * 1.7 + ph) * 0.045 * hN * hN;
                        transformed.x += sw;
                        transformed.z += sw * 0.6;
                    }`);
                // нормаль берём как есть и для задней стороны (в геометрии она «почти вверх») — без тёмных/светлых полос
                shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
                    '#include <normal_fragment_begin>\n    normal = normalize(vNormal);');
            };
            mat.customProgramCacheKey = () => 'avelora_grass_set_v2';
            // V3: сухая трава (солома): тот же атлас/ветер, но цвет смещён в жёлто-бежевый
            const matDry = mat.clone();
            matDry.color.setHex(0xe2cf8c);
            matDry.side = THREE.DoubleSide; matDry.alphaTest = 0.5; matDry.transparent = false; matDry.depthWrite = true;
            matDry.roughness = 1.0; matDry.metalness = 0.0;
            const baseCompile = mat.onBeforeCompile;
            matDry.onBeforeCompile = (shader) => {
                baseCompile(shader);
                shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>',
                    '#include <map_fragment>\n    { float gl = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(gl * 1.55, gl * 1.30, gl * 0.62), 0.85); }');
            };
            matDry.customProgramCacheKey = () => 'avelora_grass_set_dry_v1';

            const shaped = this.shapeUndergrowth(placements);
            Object.keys(NODE).forEach((type) => {
                const src = meshes[NODE[type]];
                if (!src) return;
                [[false, mat], [true, matDry]].forEach(([dry, material]) => {
                const list = shaped.filter(p => p.grassType === type && !!p.dry === dry);
                if (!list.length) return;
                this.buildInstanced('grass', [{ geometry: src.geometry, material }], list, (p, idx, d) => {
                    const gy = this.terrain.getHeightAt(p.x, p.z);
                    const scale = p.s || 1.0;
                    d.position.set(p.x, gy - 0.01, p.z);
                    d.rotation.set(0, (p.r !== undefined) ? p.r : ((idx * 1.618) % (Math.PI * 2)), 0);
                    d.scale.set(scale, scale, scale);
                }, { castShadow: false, reflect: false });
                });
            });
        });
    }

    /**
     * V3: подлесок. Траву из группы стягиваем островками к деревьям, камням, рудам и валежнику,
     * в открытых местах разрежаем (остаются просветы земли), часть кустиков делаем сухими (соломенными).
     * Детерминировано (хэш от id/координат) — при каждом заходе в локацию картина одна и та же.
     */
    shapeUndergrowth(placements) {
        const hash = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
        const anchors = [];
        (this.getDecorations('trees') || []).forEach(p => { const sc = p.s || 1; anchors.push({ x: p.x, z: p.z, r0: 0.45 + 0.3 * sc, r1: 1.6 + 0.9 * sc }); });
        (this.getDecorations('boulders') || []).forEach(p => { const sc = p.s || 1.8; anchors.push({ x: p.x, z: p.z, r0: 0.35 * sc + 0.4, r1: 1.1 * sc + 1.2 }); });
        (this.getDecorations('ores') || []).forEach(p => { const sc = p.s || 1; anchors.push({ x: p.x, z: p.z, r0: 0.6, r1: 0.9 + sc * 3 }); });
        (this.getDecorations('branches') || []).forEach(p => anchors.push({ x: p.x, z: p.z, r0: 0.3, r1: 1.2 }));
        if (!anchors.length) return placements;

        const CELL = 6;
        const grid = new Map();
        anchors.forEach(a => {
            const key = Math.floor(a.x / CELL) + ':' + Math.floor(a.z / CELL);
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key).push(a);
        });
        const nearest = (x, z) => {
            let best = null, bd = 1e9;
            const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
            for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
                const arr = grid.get((cx + i) + ':' + (cz + j));
                if (!arr) continue;
                for (const a of arr) { const d = Math.hypot(a.x - x, a.z - z); if (d < bd) { bd = d; best = a; } }
            }
            return best ? { a: best, d: bd } : null;
        };

        // location.foliage: { dryGrass: доля соломенных кустиков (0..1), openGap: доля травы, убираемая в открытых местах }
        const fol = (this.location && this.location.foliage) || {};
        const dryCut = (fol.dryGrass !== undefined) ? 1 - fol.dryGrass : 0.80;
        const openGap = (fol.openGap !== undefined) ? fol.openGap : 0.20;
        const out = [];
        placements.forEach((p, i) => {
            const h1 = hash(p.x, p.z), h2 = hash(p.z + 3.7, p.x - 1.3), h3 = hash(p.x * 1.7 + i, p.z * 0.9);
            const near = nearest(p.x, p.z);
            const q = Object.assign({}, p);
            if (near && near.d < 6) {
                if (h1 < 0.55) {
                    // стянуть к якорю: кольцо r0..r1 вокруг него
                    const ang = h2 * Math.PI * 2;
                    const rad = near.a.r0 + (near.a.r1 - near.a.r0) * Math.pow(h3, 1.4);
                    const nx = near.a.x + Math.cos(ang) * rad, nz = near.a.z + Math.sin(ang) * rad;
                    if (this.terrain.getHeightAt(nx, nz) > 0.35) { q.x = nx; q.z = nz; }
                    q.s = (p.s || 1) * (0.85 + h3 * 0.45);
                }
            } else if (h1 < openGap) {
                return;   // открытое место: убираем часть травы, остаётся голая подстилка
            }
            q.dry = h3 > dryCut;
            out.push(q);
        });
        // дополнительные островки подлеска у основания деревьев, камней и валежника
        const types = ['a', 'b', 'c', 'd'];
        let extra = 0;
        anchors.forEach((a, ai) => {
            if (extra > 3000) return;
            const g = hash(a.x * 0.37 + 5.1, a.z * 0.61 - 2.2);
            if (g < 0.30) return;
            const n = 2 + Math.floor(hash(a.z + 9.3, a.x) * 3);
            for (let k = 0; k < n; k++) {
                const ang = hash(a.x + k * 7.1, a.z + k * 3.3) * Math.PI * 2;
                const rad = a.r0 + (a.r1 - a.r0) * Math.pow(hash(a.z - k * 2.9, a.x + k), 1.3);
                const nx = a.x + Math.cos(ang) * rad, nz = a.z + Math.sin(ang) * rad;
                if (this.terrain.getHeightAt(nx, nz) <= 0.35) continue;
                const hh = hash(nx, nz);
                out.push({ id: `ug:${ai}:${k}`, x: nx, z: nz, s: 0.8 + hh * 0.7, r: hh * 6.28,
                           grassType: types[Math.floor(hash(nz, nx + 1.1) * 4) % 4], dry: hash(nx * 2.3, nz) > (fol.dryGrass !== undefined ? 1 - fol.dryGrass : 0.78) });
                extra++;
            }
        });
        return out;
    }


    // Merge N copies of a vertical plane rotated around Y into one cross/star geometry
    static makeCrossQuad(width, height, planes) {
        const src = [];
        for (let i = 0; i < planes; i++) {
            const p = new THREE.PlaneGeometry(width, height);
            p.translate(0, height * 0.5, 0);
            if (i > 0) p.rotateY((Math.PI / planes) * i);
            src.push(p);
        }
        const vCount = src[0].attributes.position.count;
        const iCount = src[0].index.count;
        const pos = new Float32Array(vCount * 3 * planes);
        const uv = new Float32Array(vCount * 2 * planes);
        const index = new Uint16Array(iCount * planes);
        src.forEach((p, n) => {
            pos.set(p.attributes.position.array, n * vCount * 3);
            uv.set(p.attributes.uv.array, n * vCount * 2);
            for (let i = 0; i < iCount; i++) index[n * iCount + i] = p.index.array[i] + n * vCount;
            p.dispose();
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geo.setIndex(new THREE.BufferAttribute(index, 1));
        geo.computeVertexNormals();
        return geo;
    }

    addWindSway(material, speed, amount, heightNorm, minY) {
        material.onBeforeCompile = (shader) => {
            shader.uniforms.uWindTime = this.windUniform;
            shader.vertexShader = `
                uniform float uWindTime;
                ${shader.vertexShader}
            `;
            shader.vertexShader = shader.vertexShader.replace(
                '#include <begin_vertex>',
                `
                #include <begin_vertex>
                if (position.y > ${minY.toFixed(2)}) {
                    float sway = sin(uWindTime * ${speed.toFixed(2)} + position.x * 1.5 + position.z * 1.2) * ${amount.toFixed(3)} * (position.y / ${heightNorm.toFixed(2)});
                    transformed.x += sway;
                    transformed.z += sway * 0.6;
                }
                `
            );
        };
    }

    createAlphaCutoutReeds() {
        if (!window.GAME_ASSETS.textures.reedSprite) return;
        const reedPlacements = this.getDecorations('reeds');
        if (reedPlacements.length === 0) return;

        // Cross-quad geometry: 2 vertical intersecting planes (+)
        const reedGeo = LakesideEnvironment.makeCrossQuad(0.85, 2.3, 2);
        const reedTex = this.loadTexture('reedSprite');
        reedTex.anisotropy = 4;

        const reedMat = new THREE.MeshStandardMaterial({
            map: reedTex,
            alphaTest: 0.45,
            side: THREE.DoubleSide,
            roughness: 0.75,
            metalness: 0.05
        });
        this.addWindSway(reedMat, 2.2, 0.14, 2.3, 0.1);

        // castShadow: false — thin alpha-cutout cross-quads (2026-09-24): the
        // shadow depth pass can't skip the fragment shader on alpha-tested
        // material (early-z doesn't apply), so every reed blade was paying
        // full per-fragment shadow cost for a shadow that's barely visible on
        // thin geometry anyway. Same treatment grass/dandelions already had;
        // reeds and ferns were the two kinds still missing it. lakeLand alone
        // has ~290 reed instances across its 7 reed groups (vs. forestEdge's
        // single 60-instance group) — likely the main reason lakeLand ran
        // noticeably heavier than other locations.
        // reflect: false — same reasoning, one level up: even with shadows
        // off, the water reflection pass (water.js/lib_js/Water.js) still
        // re-renders every visible instance a second time from the mirror
        // camera. A distorted, wave-rippled reflection of individual reed
        // blades reads as noise anyway, so it's not worth doubling ~290
        // draws for. See the `reflect` opt / layers note in buildInstanced().
        this.buildInstanced('reeds', [{ geometry: reedGeo, material: reedMat }], reedPlacements, (p, idx, d) => {
            const gy = this.terrain.getHeightAt(p.x, p.z);
            const scale = p.s || 1.0;
            d.position.set(p.x, gy - 0.05, p.z);
            d.rotation.set(0, (p.r !== undefined) ? p.r : 0, 0);
            d.scale.set(scale, scale, scale);
        }, { castShadow: false, reflect: false });
    }

    createAlphaCutoutGrass() {
        return; // Star-quad / cutout grass removed per user direction
    }

    createAtmosphericParticles() {
        const mapSize = (this.location.terrain && this.location.terrain.size) || 120;
        const spread = mapSize * 0.65;
        const count = Math.min(220, Math.round(120 * (spread / 75) * (spread / 75)));
        const rng = window.aveloraSeededRandom ? window.aveloraSeededRandom(1234) : Math.random;

        const geo = new THREE.BufferGeometry();
        const positions = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            positions[i * 3] = (rng() - 0.5) * spread;
            positions[i * 3 + 1] = 0.5 + rng() * 4.0;
            positions[i * 3 + 2] = (rng() - 0.5) * spread;
        }
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

        const mat = new THREE.PointsMaterial({
            color: 0xfffae8,
            size: 0.12,
            transparent: true,
            opacity: 0.65,
            blending: THREE.AdditiveBlending
        });

        this.particles = new THREE.Points(geo, mat);
        this.particles.frustumCulled = false;
        this.root.add(this.particles);
    }

    update(delta, playerPos) {
        this.windUniform.value += delta;
        this.updateCulling(delta, playerPos);
        this.updateContactAO(delta, playerPos);

        if (this.particles) {
            const pos = this.particles.geometry.attributes.position.array;
            for (let i = 0; i < pos.length; i += 3) {
                pos[i] += Math.sin(this.windUniform.value * 0.8 + pos[i + 2] * 0.1) * 0.015;
                pos[i + 1] += Math.cos(this.windUniform.value * 1.2 + pos[i] * 0.1) * 0.008;
                if (pos[i + 1] > 5.0) pos[i + 1] = 0.4;
                if (pos[i + 1] < 0.2) pos[i + 1] = 4.8;
            }
            this.particles.geometry.attributes.position.needsUpdate = true;
        }
    }

    /**
     * V2: мягкое затемнение земли у оснований деревьев, камней и руды рисуется шейдером земли (следует рельефу, без резких краёв).
     * Берём ближайшие к игроку якоря (сколько вмещает terrain.contactAO, TERRAIN_AO_N = 16) раз в 0.3 c и отдаём в terrain.contactAO.
     */
    updateContactAO(delta, playerPos) {
        const T = this.terrain;
        if (!playerPos || !T || !T.contactAO) return;
        this._aoT = (this._aoT || 0) + delta;
        if (this._aoT < 0.3) return;
        this._aoT = 0;
        if (!this._aoAnchors) {
            const list = [];
            (this.getDecorations('trees') || []).forEach(p => { const sc = p.s || 1; list.push([p.x, p.z, 0.9 + 0.55 * sc, 0.70]); });
            (this.getDecorations('boulders') || []).forEach(p => { const sc = p.s || 1.8; list.push([p.x, p.z, 0.8 * sc + 0.4, 0.60]); });
            (this.getDecorations('ores') || []).forEach(p => { const sc = p.s || 1; list.push([p.x, p.z, 0.7 + sc * 2.2, 0.55]); });
            this._aoAnchors = list;
        }
        const px = playerPos.x, pz = playerPos.z;
        const cand = [];
        for (const a of this._aoAnchors) {
            const dx = a[0] - px, dz = a[1] - pz;
            const d2 = dx * dx + dz * dz;
            if (d2 < 2500) cand.push([d2, a]);
        }
        cand.sort((u, v) => u[0] - v[0]);
        const arr = T.contactAO;
        for (let i = 0; i < arr.length; i++) {
            if (i < cand.length) { const a = cand[i][1]; arr[i].set(a[0], a[1], a[2], a[3]); }
            else arr[i].set(0, 0, 0, 0);
        }
    }

    /** V0.3: видимость чанков мелкой растительности и тени деревьев по расстоянию (раз в 0.25 c). */
    updateCulling(delta, playerPos) {
        if (!playerPos || !(this.cullMeshes.length || this.shadowMeshes.length || this.lodMeshes.length)) return;
        this._cullT += delta;
        if (this._cullT < 0.25) return;
        this._cullT = 0;
        // V4.5: деревья отбрасывают тень только в радиусе GFX.treeShadowR (чанк целиком дальше — без тени)
        const SR = (window.GFX && window.GFX.treeShadowR) || 1e9;
        const SRloc = this.location && this.location.gfx && this.location.gfx.treeShadowR;   // локация может только уменьшить дальность (тяжёлый лес опушки)
        const SRe = SRloc ? Math.min(SR, SRloc) : SR;
        for (const c of this.shadowMeshes) {
            const dx = c.x - playerPos.x, dz = c.z - playerPos.z;
            const lim = SRe + CULL_CHUNK_HALF_DIAG;
            const cast = SRe >= 1e8 || (dx * dx + dz * dz) <= lim * lim;
            if (c.mesh.castShadow !== cast) c.mesh.castShadow = cast;
        }
        // Дальние чанки деревьев — лёгкая модель с листвой (<key>_far): ближе GFX.treeLodR — обычная
        const LR = (window.GFX && window.GFX.treeLodR) || 50;
        const LRloc = this.location && this.location.gfx && this.location.gfx.treeLodR;   // локация может только уменьшить дальность (тяжёлый лес опушки)
        const LRe = LRloc ? Math.min(LR, LRloc) : LR;
        const R = window.GFX ? window.GFX.grassRadius : 1e9;
        const px = playerPos.x, pz = playerPos.z;
        for (const c of this.cullMeshes) {
            const lim = R * c.mul + CULL_CHUNK_HALF_DIAG;
            const dx = c.x - px, dz = c.z - pz;
            const d2 = dx * dx + dz * dz;
            if (R >= 1e8) { c.mesh.visible = !c.inner; continue; } if (R <= 0.01) { c.mesh.visible = false; continue; }   // ?nograss (отладка)
            let vis = d2 <= lim * lim;
            if (vis && c.inner) {
                const inLim = R * c.inner - CULL_CHUNK_HALF_DIAG;
                vis = inLim <= 0 || d2 >= inLim * inLim;
            }
            c.mesh.visible = vis;
        }
        for (const c of this.lodMeshes) {
            const dx = c.x - playerPos.x, dz = c.z - playerPos.z;
            const lim = (c.r ? Math.min(LRe, c.r) : LRe) + CULL_CHUNK_HALF_DIAG;
            const near = (dx * dx + dz * dz) <= lim * lim;
            const vlim = TREE_VFAR_R + CULL_CHUNK_HALF_DIAG, very = !!c.vfar && !near && (dx * dx + dz * dz) > vlim * vlim;
            const inR = c.r ? c.near.visible : true;   // кусты: цикл выше только что решил, видны ли они вообще
            if (c.near.visible !== (inR && near)) c.near.visible = inR && near;
            if (c.far.visible !== (inR && !near && !very)) c.far.visible = inR && !near && !very;
            if (c.vfar && c.vfar.visible !== very) c.vfar.visible = very;
        }
    }

    dispose() {
        this.disposed = true;
        this.objects.clear();
        this.oreNodes = null;
        this.hoverMeshes.length = 0;
        this.cullMeshes.length = 0;
        this.shadowMeshes.length = 0;
        this.lodMeshes.length = 0;
    }
}

LakesideEnvironment._m1 = new THREE.Matrix4();
LakesideEnvironment._m2 = new THREE.Matrix4();

window.LakesideEnvironment = LakesideEnvironment;
