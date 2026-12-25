/**
 * Avelora - Diablo-style Medieval RPG Core Engine
 *
 * PAUSE & GAME TIME (важно для будущих систем: бои, баффы, кулдауны, спавн):
 * - Вся игровая логика двигается ТОЛЬКО через `delta` из animate() или через
 *   `this.gameTime` (секунды игрового времени, не идут во время паузы).
 * - НЕ используйте Date.now()/performance.now()/setTimeout/setInterval для игровых
 *   таймеров — они продолжат тикать на паузе. Вместо этого:
 *     const id = game.setGameTimeout(() => {...}, 2.5); // секунды игрового времени
 *     game.clearGameTimeout(id);
 * - Состояние паузы: game.isPaused; события window 'game:pause' / 'game:resume'.
 *
 * LOCATIONS (world_data.js):
 * - Всё, что относится к локации (рельеф, объекты, маркеры проходов), добавляется в
 *   `this.locationRoot` и полностью освобождается при переходе (teardownLocation).
 * - Персонаж, камера, свет и вода живут всю сессию.
 * - Переход: game.changeLocation('savanna', 'fromForest') или вход в зону `exits`.
 * - Стартовая локация: window.START_LOCATION, для теста — index.html#savanna
 *
 * ITEMS / HOTBAR / SKILLS (CLAUDE.md §7b): per-character state — game_state.js
 * (`this.gameState`), pickups & props — world_objects.js (`this.worldObjects`,
 * per location), skills & VFX — skills.js (`this.skills`), hotbar/inventory/
 * skills panels — ui_hotbar.js (`this.ui`). main.js only wires them in.
 *
 * COMBAT / CREATURES / HARVEST (CLAUDE.md §7c): player HP, death & melee —
 * combat.js (`this.combat`, session-wide); creatures of the location —
 * creatures.js (`this.creatures`); tree chopping & regrow — harvest.js
 * (`this.harvest`). Click priority: HUD > creature > item pile > tree > ground.
 * `gameState.playTime` (played seconds, the respawn/regrow clock) advances here.
 */

// HUD elements that must not trigger ground clicks / camera gestures
const UI_SELECTOR = '#fps-counter, #player-frame, #player-frame *, #target-frame, #target-frame *, #player-portrait-btn, #player-portrait-btn *, .player-portrait-wrap, .player-portrait-wrap *, #hud-top-left, #compass-btn, #cam-btn, #menu-btn, #joy-zone, #skill-bar, #auto-actions-dock, #auto-actions-dock *, .auto-action-btn, .auto-action-btn *, .auto-action-group, .auto-action-group *, .auto-action-chevron, .auto-action-chevron *, .auto-action-popup, .auto-action-popup *, #inventory-panel, #chest-panel, #build-panel, #build-bar, #dialog-panel, #skills-panel, #crafting-panel, #hero-panel, #quests-panel, #quest-tracker, #quest-tracker *, #potion-modal, .micromenu-dock, .micromenu-container, #item-tooltip, #quantity-modal, #pause-overlay, #character-select-overlay, #hp-bar, #mana-bar, #xp-bar, #death-overlay, #map-overlay, #orientation-warning';
window.AVELORA_UI_SELECTOR = UI_SELECTOR; // ui_hotbar.js: "released over the world?" (drop from the bag)

// Real-time (not game-time) interval for the save-progress heartbeat. This is
// persistence bookkeeping, not gameplay simulation, so it's exempt from the
// "never use setInterval for gameplay timing" rule (CLAUDE.md §Pause Rule) —
// saving is harmless whether or not the game happens to be paused.
const AUTOSAVE_INTERVAL_MS = 20000;
const PORTAL_LABEL_DIST = 30;   // portal captions are shown only this close (m) — читаемо издалека, но не на всю локацию

// Sun offset relative to the camera target (keeps shadow direction stable anywhere on the map)
const SUN_OFFSET = new THREE.Vector3(38, 48, 32);

// Pathfinding grid resolution (meters per cell)
const NAV_CELL_SIZE = 0.75;

function nextFrame() {
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

class AveloraGame {
    constructor() {
        this.container = document.getElementById('game-container');
        this.loadingEl = document.getElementById('loading-overlay');
        this.coordsEl = document.getElementById('hud-coords');

        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.sunLight = null;

        this.terrain = null;
        this.water = null;
        this.environment = null;
        this.pathfinder = null;
        this.character = null;
        this.currentCharacterConfig = null; // CHARACTER_CATALOG entry of whoever is currently playing
        this.autosaveTimer = null;
        this.gameState = null;     // game_state.js CharacterState of the current character (inventory, hotbar, ...)
        this.worldObjects = null;  // world_objects.js: pickups/props of the current location
        this.skills = null;        // skills.js: skill casting + VFX (session-wide)
        this.ui = null;            // ui_hotbar.js: hotbar, inventory & skills panels
        this.combat = null;        // combat.js: player HP / death / melee (session-wide)
        this.creatures = null;     // creatures.js: creatures of the current location
        this.harvest = null;       // harvest.js: tree chopping / regrow of the current location
        this.map = null;           // map.js: location mini-map (M key)
        // Last pointer position over the WORLD (not over HUD) — skills aim here.
        // type 'touch' -> skills fire straight ahead instead (see skills.js).
        this.lastPointer = { x: 0, y: 0, type: 'none', valid: false, overUI: false };   // overUI: cursor is on a HUD element right now (hotbar click) -> no cursor aiming

        // Current location
        this.location = null;
        this.locationRoot = null;
        this.exits = [];
        this.isTransitioning = false;
        this.labelsEl = document.getElementById('world-labels');
        this.bannerEl = document.getElementById('location-banner');
        this.tooltipEl = document.getElementById('object-tooltip');

        this.raycaster = new THREE.Raycaster();
        // Layer 1 is where environment.js puts dense/cheap-to-skip foliage
        // (reeds/grass/ferns/dandelions, via the `reflect: false` opt) so the
        // water reflection's mirror camera — a bare THREE.PerspectiveCamera in
        // lib_js/Water.js, default layer-0-only, never touched — skips them for
        // free. The raycaster needs layer 1 enabled too, or hover/interaction
        // with reeds/ferns (they're in HOVER_KINDS) would silently stop working.
        this.raycaster.layers.enable(1);
        this.mouse = new THREE.Vector2();

        // Diablo Camera Settings
        this.minDistance = 4.0; // closest zoom in the main mode
        this.maxDistance = 42.0;
        // Camera modes: 'main' (0%..25%) | 'topdown' (25%..100%) | 'first' (1st person)
        this.camMode = 'main';
        this.cameraDistance = this.minDistance + (this.maxDistance - this.minDistance) * 0.14; // Default ~8.5m
        this.savedMainDist = this.cameraDistance;
        this.savedTopdownDist = this.minDistance + (this.maxDistance - this.minDistance) * 0.50;
        // View mode: 'third' (classic) | 'first' (1st person).
        this.viewMode = 'third';
        this.camPitchOffset = 0;     // third person: extra camera elevation set by RMB / finger drag (rad)
        this.fpPitch = 0;            // look up/down in first person (rad)
        this.fpEyeHeight = 1.65;     // eye level above the hero's feet
        this.fpFov = 72;
        this.thirdFov = 45;
        this.moveKeys = {};          // held keys (e.code) for first-person movement
        this.leftDown = false;       // LMB held (LMB+RMB = forward in first person)
        this.joy = { active: false, id: null, x: 0, y: 0 }; // mobile joystick, -1..1 (y>0 = forward)
        this.lookTouchId = null;     // finger that rotates the camera in first person
        this.viewSwitchT = 0;        // time of the last view switch (wheel cooldown)
        this.lastWheelT = 0;
        this.cameraAngle = Math.PI * 0.25; // 45 deg yaw
        // Elevation (pitch) is no longer a fixed constant — it eases between
        // pitchZoomedIn (flatter, more cinematic) at minDistance and
        // pitchZoomedOut (today's classic top-down Diablo angle) at
        // maxDistance, smoothly following the current zoom level. See
        // updateCameraPosition()'s targetPitch calculation.
        this.pitchZoomedIn = 0.3491; // 20 deg elevation at max zoom-in (-5 deg lower, as requested)
        this.pitchZoomedOut = 0.88; // ~50 deg elevation at max zoom-out (unchanged default)
        this.cameraPitch = this.pitchZoomedOut; // current, eased value — see updateCameraPosition()
        // Exponential-smoothing rate for the pitch ease, in 1/seconds (higher = snappier).
        // Applied frame-rate-independently via (1 - exp(-k*delta)), unlike the older fixed
        // per-frame lerp factors elsewhere in this method (those were tuned assuming ~60fps
        // and left as-is; this one is delta-based so the ease speed doesn't drift with FPS).
        this.pitchEaseRate = 4.0;
        this.cameraTarget = new THREE.Vector3(15, 0, 8);
        this.isRightMouseDown = false;
        this.lastMouseX = 0;

        this.clock = new THREE.Clock();
        this.clickMarkers = [];

        // Game time & pause state
        this.isReady = false;      // true after character/world finished loading
        this.isPaused = false;
        this.gameTime = 0;         // seconds of unpaused gameplay
        this.timers = [];          // game-time timers (frozen while paused)
        this.nextTimerId = 1;
        this.needsRender = false;  // one-off redraw while paused (e.g. after resize)

        this.init();
    }

    init() {
        // Scene setup
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0xa2c0cc);
        this.scene.fog = new THREE.FogExp2(0xa2c0cc, 0.012);

        // Camera setup
        this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.5, 600);
        // Enable layer 1 (in addition to the default layer 0) so the main
        // camera keeps seeing dense foliage that environment.js moved to
        // layer 1 to hide it from the water reflection's mirror camera —
        // see the comment on this.raycaster.layers.enable(1) above.
        this.camera.layers.enable(1);
        this.updateCameraPosition(true);

        // Renderer setup
        this.renderer = new THREE.WebGLRenderer({ antialias: !(window.GFX && window.GFX.aa === false), powerPreference: (window.GFX && window.GFX.isPhone) ? 'default' : 'high-performance' });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2.0));
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.05;
        // Подбор света (2026-11-01): ?exp=1.0 — экспозиция, ?hemi=0.75 / ?sun=1.1 — множители к
        // рассеянному свету и солнцу любой локации.
        this._lightTune = (() => {
            const q = new URLSearchParams(location.search);
            const n = k => { const v = parseFloat(q.get(k)); return isFinite(v) && v >= 0 ? v : null; };
            return { exp: n('exp'), hemi: n('hemi'), sun: n('sun') };
        })();
        if (this._lightTune.exp !== null) this.renderer.toneMappingExposure = this._lightTune.exp;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.container.appendChild(this.renderer.domElement);
        this.createVignette();

        // Lighting
        this.setupLighting();
        this.applyGraphicsProfile(true);

        // Water lives for the whole session (reconfigured per location)
        this.water = new LakesideWater(this.scene, this.sunLight, { terrain: { waterBody: { type: 'none' } } });

        // Click Indicator Ring Geometry & Material
        const ringGeo = new THREE.RingGeometry(0.3, 0.45, 32);
        ringGeo.rotateX(-Math.PI / 2);
        this.markerGeo = ringGeo;

        // Items / skills / hotbar systems (session-wide)
        this.skills = new AveloraSkillSystem(this);
        this.ui = new AveloraHotbarUI(this);
        this.combat = window.AveloraCombat ? new AveloraCombat(this) : null;
        this.hero = window.AveloraHero ? new AveloraHero(this) : null;   // level / xp / stats / mana (hero.js)
        this.map = window.AveloraMap ? new AveloraMap(this) : null;
        this.autoPlay = window.AveloraAutoPlay ? new AveloraAutoPlay(this) : null;
        this.mount = window.AveloraMountManager ? new AveloraMountManager(this) : null;

        // Event Listeners
        this.setupEvents();

        // Animation Loop
        this.animate = this.animate.bind(this);
        requestAnimationFrame(this.animate);

        this.bootstrap().catch(err => console.error('[Avelora] start failed', err));
    }

    // ---------------------------------------------------------------
    // Character selection & save-driven bootstrap (WoW-style)
    // ---------------------------------------------------------------
    /** First thing that runs */
    async bootstrap() {
        const slots = window.AveloraSlots ? window.AveloraSlots.getSlots() : [];
        this.selectedSlotId = slots.length > 0 ? slots[0].slotId : null;
        this.showCharacterSelect(false);
    }

    /** allowCancel: true when opened from the pause menu (an existing game session to go back to). */
    showCharacterSelect(allowCancel) {
        this.isPaused = true;
        this.isCharacterSelectOpen = true;
        document.body.classList.add('charselect-mode');

        // The menu has its OWN scene + camera (csScene / csCamera): the game world,
        // its lights, water and hero are not drawn while the menu is open.
        if (!this.csScene) {
            this.setupCharacterSelectStage();
        }
        this.frameCharSelectCamera();

        this.setupCharacterSelectEvents();
        this._bindSelectDrag();
        this.renderCharacterSlots();

        const overlay = document.getElementById('character-select-overlay');
        if (overlay) overlay.classList.remove('hidden');
        this.frameCharSelectCamera();

        const backBtn = document.getElementById('cs-btn-back') || document.getElementById('charselect-back');
        if (backBtn) backBtn.style.display = allowCancel ? '' : 'none';

        this.hideLoading();
    }

    hideCharacterSelect() {
        this.isCharacterSelectOpen = false;
        document.body.classList.remove('charselect-mode');

        // The game scene was never touched by the menu, nothing to restore.
        this.needsRender = true;

        const overlay = document.getElementById('character-select-overlay');
        if (overlay) overlay.classList.add('hidden');
        this.closeCharacterCreateModal();
    }

    base64ToArrayBuffer(base64) {
        const binaryString = window.atob(base64);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        return bytes.buffer;
    }

    /** Camera for the character showcase: whole pedestal + hero in frame (above the bottom button bar). */
    frameCharSelectCamera() {
        const cam = this.csCamera;
        if (!cam) return;
        const aspect = window.innerWidth / Math.max(1, window.innerHeight);
        cam.aspect = aspect;
        // narrow / portrait screens: pull back so the hero still fits horizontally
        const dist = aspect >= 1.2 ? 3.25 : 3.25 * Math.min(2.2, 1.2 / aspect);
        cam.position.set(-0.35, 1.25, dist);
        cam.lookAt(-0.35, 0.7, 0);
        // Slide the picture sideways so the hero + pedestal stand exactly above the "ВОЙТИ В МИР" button
        const W = window.innerWidth, H = window.innerHeight;
        const btn = document.getElementById('cs-btn-enter-world');
        const r = btn ? btn.getBoundingClientRect() : null;
        let dx = (r && r.width > 0) ? Math.round(W / 2 - (r.left + r.width / 2)) : 0;
        if (this.csCreating) {
            // экран создания: герой в свободной части слева от панели выбора (на узком портрете — по центру над панелью)
            const box = document.querySelector('#cs-create-modal .cs-create-box');
            const br = box ? box.getBoundingClientRect() : null;
            dx = (br && br.width > 0 && br.left > W * 0.4) ? Math.round(W / 2 - br.left / 2) : 0;
        }
        if (dx) cam.setViewOffset(W, H, dx, 0, W, H); else cam.clearViewOffset();
        cam.updateProjectionMatrix();
        const bt = this.csBgTex;
        if (bt) {   // фон «cover»: без растяжения, привязан к верху (арки и колонны)
            const ia = this.csBgAspect || 1.78;
            if (aspect > ia) { bt.repeat.set(1, ia / aspect); bt.offset.set(0, 1 - ia / aspect); }
            else { bt.repeat.set(aspect / ia, 1); bt.offset.set((1 - aspect / ia) / 2, 0); }
            bt.updateMatrix();
        }
    }

    setupCharacterSelectStage() {
        if (this.csPreviewGroup) return;
        this.csScene = new THREE.Scene();
        this.csScene.background = new THREE.Color(0x0e1418);
        this.csScene.fog = new THREE.FogExp2(0x0e1418, 0.035);
        this.csCamera = new THREE.PerspectiveCamera(45, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 60);
        this.frameCharSelectCamera();
        this.csPreviewGroup = new THREE.Group();

        // 1. Pedestal: Dark circular stone slab (proportional to character)
        const pedestalGeo = new THREE.CylinderGeometry(0.85, 0.93, 0.08, 64);
        const pedestalMat = new THREE.MeshStandardMaterial({
            color: 0x12171a,
            roughness: 0.85,
            metalness: 0.15
        });
        const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
        pedestal.position.set(-0.35, -0.04, 0);
        pedestal.receiveShadow = true;
        this.csPreviewGroup.add(pedestal);

        // 2. Glowing Golden Rune Ring on top of the stone
        const ringGeo = new THREE.RingGeometry(0.42, 0.56, 48);
        ringGeo.rotateX(-Math.PI / 2);
        const ringMat = new THREE.MeshBasicMaterial({
            color: 0xc3a05f,
            transparent: true,
            opacity: 0.45,
            side: THREE.DoubleSide
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(-0.35, 0.003, 0);

        // Outer ornate gold rim
        const rimGeo = new THREE.TorusGeometry(0.85, 0.014, 12, 64);
        rimGeo.rotateX(Math.PI / 2);
        const rimMat = new THREE.MeshStandardMaterial({
            color: 0x9a8045,
            metalness: 0.8,
            roughness: 0.35
        });
        const rim = new THREE.Mesh(rimGeo, rimMat);
        rim.position.set(-0.35, 0.003, 0);
        this.csPreviewGroup.add(rim);

        // 3. Stage Lighting (moody, contrasted dark fantasy showcase)
        // Свет витрины сведён к игровому: раньше рассеянный свет был 0x28323a×0.7 (почти чёрный), в игре — полусфера ×1.8.
        // ?csl=1.2 в адресной строке — общий множитель яркости витрины для подбора.
        let csl = 1; try { const v = parseFloat(new URLSearchParams(location.search).get('csl')); if (isFinite(v) && v > 0) csl = v; } catch (e) {}
        const amb = new THREE.HemisphereLight(0xb4c6dc, 0x6a6258, 1.45 * csl);
        this.csPreviewGroup.add(amb);

        const keyLight = new THREE.DirectionalLight(0xffecd0, 2.1 * csl);
        keyLight.position.set(1.5, 3.8, 3.0);
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.width = 1024;
        keyLight.shadow.mapSize.height = 1024;
        this.csPreviewGroup.add(keyLight);

        // Golden rim / back light to outline the character silhouette against the dark background
        const rimLight = new THREE.DirectionalLight(0xefcf7a, 1.6);
        rimLight.position.set(-2.0, 2.5, -2.5);
        this.csPreviewGroup.add(rimLight);

        // Холодный контровой свет: отделяет силуэт от фона
        const backLight = new THREE.DirectionalLight(0xa8c8ff, 1.5);
        backLight.position.set(2.2, 2.6, -2.8);
        this.csPreviewGroup.add(backLight);

        // Cool blue fill from bottom-left
        const fillLight = new THREE.DirectionalLight(0x40607a, 0.7);
        fillLight.position.set(-2.5, 1.0, 2.0);
        this.csPreviewGroup.add(fillLight);

        this._buildCharSelectFx();
        this._loadCharSelectBackground();
        this.csScene.add(this.csPreviewGroup);
    }

    /** Фон зала (data URI из js/cs_assets.js — WebGL-текстура с file:// иначе блокируется). */
    _loadCharSelectBackground() {
        const src = window.CS_ASSETS && window.CS_ASSETS.bg;
        if (!src || this.csBgTex) return;
        const img = new Image();
        img.onload = () => {
            const t = new THREE.Texture(img);
            t.minFilter = THREE.LinearFilter;
            t.generateMipmaps = false;
            t.needsUpdate = true;
            this.csBgTex = t;
            this.csBgAspect = img.width / img.height;
            this.csScene.background = t;
            this.csScene.fog = null;
            this.frameCharSelectCamera();
            this.needsRender = true;
        };
        img.src = src;
    }

    /** Светящийся рунный круг на плите, искры и парящие стихии вокруг героя. */
    _buildCharSelectFx() {
        const CX = -0.35;
        const fx = new THREE.Group();
        fx.position.set(CX, 0, 0);
        this.csFx = fx;

        // 1. Рунный круг (canvas-текстура: гексаграмма + кольцо рун, золотое свечение)
        const S = 1024, c = document.createElement('canvas');
        c.width = c.height = S;
        const g = c.getContext('2d');
        g.translate(S / 2, S / 2);
        g.lineCap = 'round';
        g.shadowColor = 'rgba(255,170,50,0.95)';
        g.shadowBlur = 16;
        g.strokeStyle = '#f2c867';
        const ring = (r, w) => { g.lineWidth = w; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); };
        ring(480, 5); ring(360, 4); ring(344, 2);
        g.lineWidth = 4;
        for (let k = 0; k < 2; k++) {
            g.beginPath();
            for (let i = 0; i < 3; i++) {
                const a = (k ? Math.PI / 3 : 0) - Math.PI / 2 + i * 2 * Math.PI / 3;
                const x = Math.cos(a) * 344, y = Math.sin(a) * 344;
                if (i) g.lineTo(x, y); else g.moveTo(x, y);
            }
            g.closePath(); g.stroke();
        }
        const glyphs = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ';
        g.fillStyle = '#ffd98a';
        g.font = '58px "Segoe UI Historic","Noto Sans Runic","Segoe UI Symbol",serif';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        const N = 36;
        for (let i = 0; i < N; i++) {
            g.save();
            g.rotate(i * 2 * Math.PI / N);
            g.translate(0, -420);
            g.fillText(glyphs[i % glyphs.length], 0, 0);
            g.restore();
        }
        const tex = new THREE.CanvasTexture(c);
        tex.anisotropy = 4;
        const runeMat = new THREE.MeshBasicMaterial({
            map: tex, transparent: true, depthWrite: false,
            blending: THREE.AdditiveBlending, opacity: 0.95
        });
        const runes = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), runeMat);
        runes.rotation.x = -Math.PI / 2;
        runes.position.y = 0.012;
        fx.add(runes);
        this.csRunes = runes;

        // 2. Искры
        const dot = document.createElement('canvas');
        dot.width = dot.height = 64;
        const d = dot.getContext('2d');
        const gr = d.createRadialGradient(32, 32, 0, 32, 32, 32);
        gr.addColorStop(0, 'rgba(255,230,160,1)'); gr.addColorStop(0.35, 'rgba(255,170,60,0.55)'); gr.addColorStop(1, 'rgba(255,140,30,0)');
        d.fillStyle = gr; d.fillRect(0, 0, 64, 64);
        const COUNT = 90;
        const pos = new Float32Array(COUNT * 3), seed = [];
        for (let i = 0; i < COUNT; i++) {
            seed.push({ a: Math.random() * 6.283, r: 0.25 + Math.random() * 0.85, sp: 0.12 + Math.random() * 0.25, ph: Math.random() * 6.283 });
            pos[i * 3 + 1] = Math.random() * 2.2;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const pts = new THREE.Points(geo, new THREE.PointsMaterial({
            size: 0.07, map: new THREE.CanvasTexture(dot), transparent: true, depthWrite: false,
            blending: THREE.AdditiveBlending, sizeAttenuation: true
        }));
        pts.frustumCulled = false;
        fx.add(pts);
        this.csSparks = { geo, seed, count: COUNT };

        // 3. Парящие стихии (спрайты-эмодзи), набор задаёт класс (characters.js orbit)
        this.csOrbitGroup = new THREE.Group();
        fx.add(this.csOrbitGroup);
        this.csOrbitList = '';
        this.csFxTime = 0;
        this.csAppearT = 1;
        this.csPreviewGroup.add(fx);
    }

    _setCharSelectOrbit(list) {
        if (!this.csOrbitGroup) return;
        const key = (list || []).join('|');
        if (key === this.csOrbitList) return;
        this.csOrbitList = key;
        while (this.csOrbitGroup.children.length) {
            const o = this.csOrbitGroup.children.pop();
            if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
        }
        (list || []).forEach((col, i) => {
            const c = document.createElement('canvas');
            c.width = c.height = 128;
            const g = c.getContext('2d');
            const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
            gr.addColorStop(0, 'rgba(255,255,255,1)');
            gr.addColorStop(0.16, 'rgba(255,255,255,0.95)');
            gr.addColorStop(0.32, col);
            gr.addColorStop(0.62, col + '55');
            gr.addColorStop(1, col + '00');
            g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
            const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
            sp.scale.set(0.3, 0.3, 1);
            sp.userData = { phase: i * 2.094, h: 1.05 + (i % 2) * 0.4 + i * 0.05 };
            this.csOrbitGroup.add(sp);
        });
    }

    updateCharSelectFx(dt) {
        if (!this.csFx) return;
        this.csFxTime += dt;
        const t = this.csFxTime;
        if (this.csRunes) {
            this.csRunes.rotation.z = t * 0.12;
            this.csRunes.material.opacity = 0.8 + Math.sin(t * 1.7) * 0.15;
        }
        const sp = this.csSparks;
        if (sp) {
            const arr = sp.geo.attributes.position.array;
            for (let i = 0; i < sp.count; i++) {
                const s = sp.seed[i];
                let y = arr[i * 3 + 1] + s.sp * dt;
                if (y > 2.3) y = 0;
                s.a += dt * 0.25;
                arr[i * 3] = Math.cos(s.a) * s.r + Math.sin(t + s.ph) * 0.03;
                arr[i * 3 + 1] = y;
                arr[i * 3 + 2] = Math.sin(s.a) * s.r;
            }
            sp.geo.attributes.position.needsUpdate = true;
        }
        const n = this.csOrbitGroup ? this.csOrbitGroup.children.length : 0;
        for (let i = 0; i < n; i++) {
            const o = this.csOrbitGroup.children[i];
            const a = t * 0.45 + o.userData.phase;
            o.position.set(Math.cos(a) * 1.05, o.userData.h + Math.sin(t * 1.3 + i) * 0.08, Math.sin(a) * 0.55 + 0.2);
            const pulse = 0.27 + Math.sin(t * 2.4 + i * 1.7) * 0.04; o.scale.set(pulse, pulse, 1);
        }
        // появление героя: выходит на шаг вперёд из глубины круга (не вырастает из плиты)
        const m = this.csPreviewModel;
        if (m && this.csAppearT < 1) {
            this.csAppearT = Math.min(1, this.csAppearT + dt / 0.6);
            const e = 1 - Math.pow(1 - this.csAppearT, 3);
            m.position.y = 0;
            m.position.z = -(1 - e) * 0.5;
            if (this.csRunes) this.csRunes.material.opacity = Math.min(1.4, this.csRunes.material.opacity + (1 - e) * 0.4);
        }
        this.needsRender = true;
    }

    clearPreviewCharacter() {
        this.csCurrentPreviewClass = null;
        this.csShownKey = null;
        if (this.csPreviewModel && this.csPreviewGroup) {
            this.csPreviewGroup.remove(this.csPreviewModel);
            this.csPreviewModel = null;
        }
        if (this.csMixer) {
            this.csMixer.stopAllAction();
            this.csMixer = null;
        }
        this.needsRender = true;
    }

    // вариант внешности (пол) сохранённого слота: у Чародейки своя модель в превью
    _slotPreviewVariant(details) {
        const cfg = window.getCharacterConfig ? window.getCharacterConfig(details.classId) : null;
        const g = cfg && window.getCharacterGender ? window.getCharacterGender(cfg, details.gender) : null;
        return g && g.preview ? g : null;
    }

    updatePreviewCharacter(classId, variant) {
        if (!classId) classId = 'mage';
        // variant.preview — витринная модель другого пола/варианта (например, «Чародейка» = Элисандра)
        const pv = (variant && variant.preview) || null;
        const key = pv ? classId + ':' + variant.id : classId;
        // csShownKey — ключ модели, которая РЕАЛЬНО стоит на сцене. Раньше сравнивали с csCurrentPreviewClass (ставится до загрузки):
        // вошёл в мир, пока модель Фионы грузилась, — загрузка отменялась, ключ оставался, а на сцене висел старый герой (первый в списке).
        if (this.csShownKey === key && this.csPreviewModel) return;
        this.csCurrentPreviewClass = key;

        if (!this.csPreviewGroup) {
            this.setupCharacterSelectStage();
        }

        const catalog = window.CHARACTER_CATALOG || [];
        const charConfig = catalog.find(c => c.id === classId) || catalog[0];
        if (!charConfig) return;

        const modelKey = pv ? pv.modelKey : charConfig.modelKey;
        this._setCharSelectOrbit(charConfig.orbit);
        if (!window.AveloraAssets) return;

        window.AveloraAssets.ensure(modelKey).then(() => {
            if (!this.isCharacterSelectOpen || this.csCurrentPreviewClass !== key) return;
            const b64 = window.GAME_ASSETS && window.GAME_ASSETS.models[modelKey];
            if (!b64) { console.warn('[Avelora] превью: модель не загружена', modelKey, 'вариант', key); return; }

            try {
                const buffer = this.base64ToArrayBuffer(b64);
                const loader = new THREE.GLTFLoader();
                loader.parse(buffer, '', (gltf) => {
                    if (!this.isCharacterSelectOpen || this.csCurrentPreviewClass !== key) return;

                    if (this.csPreviewModel) {
                        this.csPreviewGroup.remove(this.csPreviewModel);
                        this.csPreviewModel = null;
                    }
                    if (this.csMixer) {
                        this.csMixer.stopAllAction();
                        this.csMixer = null;
                    }

                    const model = gltf.scene;
                    if (window.AveloraColor) { window.AveloraColor.srgb(model, 1.0); }
                    if (!pv && classId === 'mage' && window.AveloraColor) window.AveloraColor.liftNavyFabric(model);
                    const scale = pv ? (pv.scale || 1.0) : (charConfig.scale || 1.0);
                    model.scale.set(scale, scale, scale);
                    model.position.set(-0.35, 0, 0);

                    // Face toward the camera (+Z)
                    const faceAngle = pv ? (pv.faceAngle || 0) : (charConfig.facingOffset || 0) + Math.PI;
                    model.rotation.y = faceAngle;

                    model.traverse((child) => {
                        if (child.isMesh) {
                            child.castShadow = true;
                            child.receiveShadow = true;
                            if (child.material) {
                                child.material.roughness = Math.max(0.35, child.material.roughness || 0.6);
                                child.material.metalness = 0.0;
                            }
                        }
                    });

                    // Play Idle animation
                    const mixer = new THREE.AnimationMixer(model);
                    this.csMixer = mixer;

                    const clips = gltf.animations || [];
                    const idleName = (pv && pv.idle) || (charConfig.animMap && charConfig.animMap.idle) || 'Idle';
                    let clip = clips.find(c => c.name.toLowerCase() === idleName.toLowerCase())
                        || clips.find(c => c.name.toLowerCase().includes('idle'))
                        || clips[0];

                    if (clip) {
                        const action = mixer.clipAction(clip);
                        action.play();
                    }

                    model.userData.baseScale = scale;
                    model.userData.baseRotY = faceAngle;
                    this.csPreviewModel = model;
                    this.csShownKey = key;
                    this.csAppearT = 0;
                    this.csPreviewGroup.add(model);
                    this.needsRender = true;
                }, (err) => console.error('[Avelora] GLTF parse error for preview', err));
            } catch (err) {
                console.error('[Avelora] could not build character preview', err);
            }
        });
    }

    setupCharacterSelectEvents() {
        if (this._charSelectEventsBound) return;
        this._charSelectEventsBound = true;

        // "ВОЙТИ В МИР" button
        const enterBtn = document.getElementById('cs-btn-enter-world');
        if (enterBtn) {
            enterBtn.addEventListener('click', () => {
                const slots = window.AveloraSlots ? window.AveloraSlots.getSlots() : [];
                if (slots.length === 0) {
                    this.openCharacterCreateModal();
                    return;
                }
                const slot = slots.find(s => s.slotId === this.selectedSlotId) || slots[0];
                if (slot) this.enterWorldWithSlot(slot);
            });
        }

        // "Новый персонаж" button
        const createBtn = document.getElementById('cs-btn-create-new');
        if (createBtn) {
            createBtn.addEventListener('click', () => this.openCharacterCreateModal());
        }

        // "Удалить" button
        const deleteBtn = document.getElementById('cs-btn-delete-char');
        if (deleteBtn) {
            deleteBtn.addEventListener('click', () => this.deleteSelectedCharacter());
        }

        // "Импорт" button & File input (strictly loads from .json file)
        const importBtn = document.getElementById('cs-btn-import');
        const fileInput = document.getElementById('cs-file-input');
        if (importBtn) {
            importBtn.addEventListener('click', () => {
                if (fileInput) {
                    fileInput.value = '';
                    fileInput.click();
                } else {
                    this.handleSlotImport();
                }
            });
        }

        if (fileInput) {
            fileInput.addEventListener('change', () => {
                const file = fileInput.files && fileInput.files[0];
                if (!file) return;
                window.AveloraSlots.importSlotFile(file, (res) => {
                    if (res.ok) {
                        this.selectedSlotId = res.slot.slotId;
                        alert(`Персонаж «${res.slot.name}» успешно импортирован из файла!`);
                        this.renderCharacterSlots();
                    } else {
                        alert('Ошибка импорта: ' + res.error);
                    }
                    fileInput.value = '';
                });
            });
        }

        // "Экспорт" button
        const exportBtn = document.getElementById('cs-btn-export');
        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                const slots = window.AveloraSlots ? window.AveloraSlots.getSlots() : [];
                const slot = slots.find(s => s.slotId === this.selectedSlotId);
                if (!slot) return;
                const ok = window.AveloraSlots.downloadSlotFile(slot.slotId);
                if (ok) {
                    alert(`Файл сохранения персонажа «${slot.name}» скачан на устройство!`);
                } else {
                    this.handleSlotExport();
                }
            });
        }

        // "Назад в игру" button (mid-session)
        const backBtn = document.getElementById('cs-btn-back');
        if (backBtn) {
            backBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.hideCharacterSelect();
                this.setPaused(true);
            });
        }
        const oldBackBtn = document.getElementById('charselect-back');
        if (oldBackBtn && oldBackBtn !== backBtn) {
            oldBackBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.hideCharacterSelect();
                this.setPaused(true);
            });
        }

        // Modal close buttons
        const modalClose = document.getElementById('cs-create-close');
        if (modalClose) modalClose.addEventListener('click', () => this.closeCharacterCreateModal());
        const modalCancel = document.getElementById('cs-create-cancel');
        if (modalCancel) modalCancel.addEventListener('click', () => this.closeCharacterCreateModal());
        const modalBackdrop = document.getElementById('cs-create-backdrop');
        if (modalBackdrop) modalBackdrop.addEventListener('click', () => this.closeCharacterCreateModal());

        // Modal confirm button
        const modalConfirm = document.getElementById('cs-create-confirm');
        if (modalConfirm) modalConfirm.addEventListener('click', () => this.confirmCharacterCreate());

        // Enter and Escape keys in character name input; stop bubbling so hotkeys don't intercept typing
        const nameInput = document.getElementById('cs-char-name-input');
        if (nameInput) {
            nameInput.addEventListener('keydown', (e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                    e.preventDefault();
                    this.confirmCharacterCreate();
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    this.closeCharacterCreateModal();
                }
            });
            nameInput.addEventListener('keyup', (e) => e.stopPropagation());
            nameInput.addEventListener('keypress', (e) => e.stopPropagation());
        }

        // Global Enter key: if character select overlay is visible and modal is NOT open, enter world
        window.addEventListener('keydown', (e) => {
            const overlay = document.getElementById('character-select-overlay');
            const modal = document.getElementById('cs-create-modal');
            if (overlay && !overlay.classList.contains('hidden') && (!modal || modal.style.display === 'none')) {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const slots = window.AveloraSlots ? window.AveloraSlots.getSlots() : [];
                    const slot = slots.find(s => s.slotId === this.selectedSlotId) || slots[0];
                    if (slot) this.enterWorldWithSlot(slot);
                }
            }
        });
    }

    renderCharacterSlots() {
        const slotsList = document.getElementById('cs-slots-list');
        if (!slotsList) return;
        slotsList.innerHTML = '';

        const maxSlots = window.AveloraSlots ? window.AveloraSlots.MAX_SLOTS : 8;
        const slots = window.AveloraSlots ? window.AveloraSlots.getSlots() : [];

        // Counter
        const counterEl = document.getElementById('cs-slot-counter');
        if (counterEl) counterEl.textContent = `${slots.length} / ${maxSlots}`;

        // Ensure valid selection
        if (!this.selectedSlotId || !slots.some(s => s.slotId === this.selectedSlotId)) {
            this.selectedSlotId = slots.length > 0 ? slots[0].slotId : null;
        }

        // Render filled slot cards
        slots.forEach((slot, index) => {
            const details = window.AveloraSlots.getSlotDetails(slot);
            const isActive = slot.slotId === this.selectedSlotId;

            const card = document.createElement('div');
            card.className = 'cs-slot-card' + (isActive ? ' active' : '');
            card.dataset.slotId = slot.slotId;

            // Icon / Avatar
            const iconBox = document.createElement('div');
            iconBox.className = 'cs-slot-icon-box';
            if (details.classId === 'mage' || details.classId === 'archer' || details.classId === 'warrior') {
                iconBox.classList.add('has-emblem');
                iconBox.innerHTML = this._classEmblemHtml(details.classId);   // тот же огненный шар / лук, что в окне создания
            } else {
                iconBox.textContent = details.icon || '🔮';
            }
            card.appendChild(iconBox);

            // Main Info
            const mainBox = document.createElement('div');
            mainBox.className = 'cs-slot-main';

            const header = document.createElement('div');
            header.className = 'cs-slot-header';

            const name = document.createElement('div');
            name.className = 'cs-slot-name';
            name.textContent = details.name;
            header.appendChild(name);

            const level = document.createElement('div');
            level.className = 'cs-slot-level';
            level.textContent = `Ур. ${details.level}`;
            header.appendChild(level);
            mainBox.appendChild(header);

            const cls = document.createElement('div');
            cls.className = 'cs-slot-class';
            cls.textContent = details.className;
            mainBox.appendChild(cls);

            const meta = document.createElement('div');
            meta.className = 'cs-slot-meta';

            const loc = document.createElement('div');
            loc.className = 'cs-slot-loc';
            loc.textContent = details.locationName;
            meta.appendChild(loc);

            // Reorder arrows: ▲ and ▼
            const reorderBox = document.createElement('div');
            reorderBox.className = 'cs-slot-reorder';

            const isFirst = index === 0;
            const isLast = index === slots.length - 1;

            const btnUp = document.createElement('button');
            btnUp.type = 'button';
            btnUp.className = 'cs-slot-arrow' + (isFirst ? ' disabled' : '');
            btnUp.textContent = '▲';
            btnUp.title = 'Переместить выше';
            btnUp.disabled = isFirst;
            btnUp.addEventListener('click', (e) => {
                e.stopPropagation();
                if (isFirst) return;
                if (window.AveloraSlots && window.AveloraSlots.moveCharacter) {
                    window.AveloraSlots.moveCharacter(slot.slotId, -1);
                    this.renderCharacterSlots();
                }
            });

            const btnDown = document.createElement('button');
            btnDown.type = 'button';
            btnDown.className = 'cs-slot-arrow' + (isLast ? ' disabled' : '');
            btnDown.textContent = '▼';
            btnDown.title = 'Переместить ниже';
            btnDown.disabled = isLast;
            btnDown.addEventListener('click', (e) => {
                e.stopPropagation();
                if (isLast) return;
                if (window.AveloraSlots && window.AveloraSlots.moveCharacter) {
                    window.AveloraSlots.moveCharacter(slot.slotId, 1);
                    this.renderCharacterSlots();
                }
            });

            reorderBox.appendChild(btnUp);
            reorderBox.appendChild(btnDown);
            meta.appendChild(reorderBox);

            mainBox.appendChild(meta);
            card.appendChild(mainBox);

            // First click selects; a click on the already selected character enters the world
            card.addEventListener('click', () => {
                if (this.selectedSlotId === slot.slotId && card.classList.contains('active')) {
                    const now = performance.now();
                    if (now - (this._csEnterAt || 0) < 500) return;   // ignore rapid extra clicks while loading
                    this._csEnterAt = now;
                    this.enterWorldWithSlot(slot);
                    return;
                }
                this.selectedSlotId = slot.slotId;
                const allCards = slotsList.querySelectorAll('.cs-slot-card');
                allCards.forEach(c => c.classList.remove('active'));
                card.classList.add('active');
                this.updateSlotPreview();
            });

            slotsList.appendChild(card);
        });

        // Render empty slot cards
        for (let i = slots.length; i < maxSlots; i++) {
            const emptyCard = document.createElement('div');
            emptyCard.className = 'cs-slot-empty';
            emptyCard.innerHTML = `<span class="cs-empty-plus">+</span><span>Пустой слот</span>`;
            emptyCard.title = 'Нажмите, чтобы создать нового персонажа';
            emptyCard.addEventListener('click', () => this.openCharacterCreateModal());
            slotsList.appendChild(emptyCard);
        }

        // Disable "Новый персонаж" button if full
        const createBtn = document.getElementById('cs-btn-create-new');
        if (createBtn) {
            createBtn.style.opacity = slots.length >= maxSlots ? '0.5' : '1';
            createBtn.style.pointerEvents = slots.length >= maxSlots ? 'none' : '';
        }

        // Update action buttons and preview
        const hasSelection = !!this.selectedSlotId;
        const enterBtn = document.getElementById('cs-btn-enter-world');
        if (enterBtn) {
            enterBtn.disabled = slots.length === 0;
            enterBtn.style.opacity = slots.length === 0 ? '0.5' : '1';
        }
        const deleteBtn = document.getElementById('cs-btn-delete-char');
        if (deleteBtn) {
            deleteBtn.style.display = hasSelection ? '' : 'none';
        }
        const exportBtn = document.getElementById('cs-btn-export');
        if (exportBtn) {
            exportBtn.style.display = hasSelection ? '' : 'none';
        }

        this.updateSlotPreview();
    }

    updateSlotPreview() {
        const previewBox = document.getElementById('cs-selected-preview');
        if (!previewBox) return;

        const slots = window.AveloraSlots ? window.AveloraSlots.getSlots() : [];
        const slot = slots.find(s => s.slotId === this.selectedSlotId);

        if (!slot) {
            previewBox.style.display = 'none';
            this.clearPreviewCharacter();
            return;
        }

        const details = window.AveloraSlots.getSlotDetails(slot);
        previewBox.style.display = 'flex';

        const nameEl = document.getElementById('cs-big-name');
        if (nameEl) nameEl.textContent = details.name;

        const classEl = document.getElementById('cs-big-class');
        if (classEl) classEl.textContent = `${details.className} • Уровень ${details.level}`;

        const locEl = document.getElementById('cs-big-loc');
        if (locEl) locEl.textContent = `${details.locationName} • Золото: ${details.gold} 🪙\nВремя в пути: ${details.playTimeStr}`;

        // Update 3D model in the center of the scene!
        this.updatePreviewCharacter(details.classId, this._slotPreviewVariant(details));
    }

    async enterWorldWithSlot(slot) {
        if (!slot) return;
        this.tryLockLandscape();
        clearTimeout(this.loadingHideTimer);

        const details = window.AveloraSlots.getSlotDetails(slot);
        const charConfig = details.charConfig || (window.CHARACTER_CATALOG && window.CHARACTER_CATALOG[0]);
        const customConfig = { ...charConfig, name: slot.name || charConfig.name };

        this.showLoading('Avelora', `Входит ${customConfig.name}...`);
        await nextFrame();
        await nextFrame();
        this.hideCharacterSelect();
        if (this.pauseOverlay) this.pauseOverlay.classList.remove('open');

        let save = null;
        if (window.AveloraSave && window.AveloraSave.loadSave) {
            save = window.AveloraSave.loadSave(slot.saveId);
        }

        const opts = save ? {
            saveId: slot.saveId,
            locationId: save.locationId,
            position: { x: save.x, z: save.z, r: save.r, y: save.y },
            under: (typeof save.under === 'string' && !save.relocated) ? save.under : null,
            relocated: !!save.relocated
        } : {
            saveId: slot.saveId
        };

        await this.startGame(customConfig, opts);
    }

    /** Эмблема класса для карточки (картинка из icons/charcreate). */
    _classEmblemHtml(classId) {
        const f = classId === 'archer' ? 'cs_bow' : classId === 'warrior' ? 'cs_sword' : 'cs_orb';
        return '<img src="icons/charcreate/' + f + '.png" alt="" draggable="false">';
    }

    _genderIconHtml(g) {
        return g && g.icon ? '<img src="icons/charcreate/' + g.icon + '.png" alt="" draggable="false">' : '';
    }

    _showSkillTip(chip, d) {
        const tip = document.getElementById('cs-skill-tip');
        if (!tip) return;
        const meta = [];
        if (d.cooldown) meta.push('перезарядка ' + d.cooldown + ' с');
        if (d.mana) meta.push('мана ' + d.mana);
        if (d.requiresLevel) meta.push('ур. ' + d.requiresLevel);
        tip.innerHTML = '<b></b><span></span><i></i>';
        tip.querySelector('b').textContent = d.name || '';
        tip.querySelector('span').textContent = d.description || '';
        tip.querySelector('i').textContent = meta.join(' • ');
        tip.style.display = 'block';
        const r = chip.getBoundingClientRect();
        const w = tip.offsetWidth, h = tip.offsetHeight;
        tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
        tip.style.top = Math.max(8, r.top - h - 10) + 'px';
    }

    _hideSkillTip() {
        const tip = document.getElementById('cs-skill-tip');
        if (tip) tip.style.display = 'none';
    }

    /** Вращение героя перетаскиванием (мышь и палец) на экране создания; двойной клик — сброс. */
    _bindCreateDrag() {
        const zone = document.getElementById('cs-create-drag');
        if (!zone || zone._bound) return;
        zone._bound = true;
        let down = false, lastX = 0;
        zone.addEventListener('pointerdown', (e) => { down = true; lastX = e.clientX; try { zone.setPointerCapture(e.pointerId); } catch (_) {} zone.classList.add('grabbing'); });
        const end = () => { down = false; zone.classList.remove('grabbing'); };
        zone.addEventListener('pointerup', end);
        zone.addEventListener('pointercancel', end);
        zone.addEventListener('pointermove', (e) => {
            if (!down || !this.csPreviewModel) return;
            this.csPreviewModel.rotation.y += (e.clientX - lastX) * 0.012;
            lastX = e.clientX;
            this.needsRender = true;
        });
        zone.addEventListener('dblclick', () => {
            const m = this.csPreviewModel;
            if (m) { m.rotation.y = m.userData.baseRotY || 0; this.needsRender = true; }
        });
    }

    // Вращение сохранённого героя на экране выбора: тянуть за любое свободное место (не за панель слотов и кнопки)
    _bindSelectDrag() {
        const ov = document.getElementById('character-select-overlay');
        if (!ov || ov._selDragBound) return;
        ov._selDragBound = true;
        let down = false, lastX = 0, pid = null;
        const blocked = (t) => !!(t && t.closest && t.closest('button, input, textarea, select, a, .cs-right-panel, .cs-bottom-bar, .cs-slot-card, .cs-create-modal'));
        ov.addEventListener('pointerdown', (e) => {
            if (this.csCreating || (e.button !== undefined && e.button !== 0) || blocked(e.target)) return;
            down = true; lastX = e.clientX; pid = e.pointerId;
        });
        window.addEventListener('pointermove', (e) => {
            if (!down || e.pointerId !== pid || !this.csPreviewModel) return;
            this.csPreviewModel.rotation.y += (e.clientX - lastX) * 0.012;
            lastX = e.clientX;
            this.needsRender = true;
        });
        const end = (e) => { if (e && e.pointerId !== pid) return; down = false; pid = null; };
        window.addEventListener('pointerup', end);
        window.addEventListener('pointercancel', end);
        ov.addEventListener('dblclick', (e) => {
            if (this.csCreating || blocked(e.target)) return;
            const m = this.csPreviewModel;
            if (m) { m.rotation.y = m.userData.baseRotY || 0; this.needsRender = true; }
        });
    }

    _randomHeroName(classId, genderId) {
        // Случайное имя: не длиннее 7 букв (влезает в слот и в плашку над героем)
        const male = ['Алдрик', 'Кассиан', 'Мелиор', 'Ориан', 'Валдис', 'Тайрон', 'Эйлан', 'Дарион', 'Севрин', 'Арвин', 'Бранн', 'Гаррет', 'Дориан', 'Эдрик', 'Зигран', 'Каэлан', 'Лорен', 'Мирон', 'Нериан', 'Орвин', 'Рейнар', 'Талеон', 'Ульрик', 'Фергус', 'Хельгар', 'Эльдар', 'Яррик', 'Торвин', 'Кейран', 'Лайрон', 'Рагнар', 'Вальтер', 'Айрон', 'Борин', 'Дэрион', 'Элиас', 'Гидеон', 'Кайден', 'Лучиан', 'Тарек', 'Альдер', 'Вейлан', 'Кельвин', 'Ронан', 'Тристан'];
        const female = ['Лианна', 'Ниара', 'Мирэль', 'Тамира', 'Эльвира', 'Алдара', 'Кириэль', 'Ивэйна', 'Аэлла', 'Дарина', 'Зарина', 'Нимуэ', 'Орелия', 'Селена', 'Талия', 'Фиона', 'Эйра', 'Эльза', 'Ясмина', 'Алира', 'Беатрис', 'Лейла', 'Мирана', 'Нэйла', 'Рианна', 'Сильва', 'Таэлла', 'Фэйра', 'Кэйра', 'Ларэна', 'Иллара', 'Эвелин', 'Мелина', 'Дэлиса', 'Арвена', 'Исольда', 'Ванесса', 'Элиана', 'Лавинья', 'Калиста', 'Миранда', 'Ренара', 'Сарина', 'Тиана', 'Эйлин', 'Вирена', 'Ирэна'];
        const list = (genderId === 'male' ? male : female).filter(n => n.length <= 7);
        return list[Math.floor(Math.random() * list.length)];
    }

    openCharacterCreateModal() {
        const slots = window.AveloraSlots ? window.AveloraSlots.getSlots() : [];
        const maxSlots = window.AveloraSlots ? window.AveloraSlots.MAX_SLOTS : 8;
        if (slots.length >= maxSlots) {
            alert(`Все слоты персонажей заняты (максимум ${maxSlots}). Удалите ненужного персонажа.`);
            return;
        }

        const modal = document.getElementById('cs-create-modal');
        if (!modal) return;

        const catalog = (window.CHARACTER_CATALOG || []).filter(c => !c.hidden);
        const classContainer = document.getElementById('cs-class-cards');
        const first = catalog.find(c => !c.disabled) || catalog[0];
        if (!classContainer || !first) return;

        classContainer.innerHTML = '';
        catalog.forEach(char => {
            const card = document.createElement('div');
            card.className = 'cs-class-card' + (char.disabled ? ' disabled' : '');
            card.dataset.classId = char.id;
            const emblem = document.createElement('div');
            emblem.className = 'cs-emblem';
            emblem.innerHTML = this._classEmblemHtml(char.id);
            card.appendChild(emblem);
            const name = document.createElement('div');
            name.className = 'cs-class-card-name';
            name.textContent = char.className || char.name;
            card.appendChild(name);
            if (!char.disabled) card.addEventListener('click', () => this._createPickClass(char.id));
            classContainer.appendChild(card);
        });

        const nameInput = document.getElementById('cs-char-name-input');
        const diceBtn = document.getElementById('cs-name-random');
        if (diceBtn && !diceBtn._bound) {
            diceBtn._bound = true;
            diceBtn.addEventListener('click', () => {
                const cfg = (window.CHARACTER_CATALOG || []).find(c => c.id === this._createSelectedClassId);
                const nm = this._randomHeroName(this._createSelectedClassId, this._createGenderId);
                if (nameInput) { nameInput.value = nm; this._createAutoName = nm; nameInput.focus(); }
            });
        }

        // Рунные огоньки на фоне (однократно)
        const runes = document.getElementById('cs-create-runes');
        if (runes && !runes.childNodes.length) {
            const glyphs = ['ᚠ', 'ᚢ', 'ᚦ', 'ᚨ', 'ᚱ', 'ᚲ', 'ᚷ', 'ᚹ', 'ᚺ', 'ᛉ'];
            for (let i = 0; i < 10; i++) {
                const r = document.createElement('span');
                r.textContent = glyphs[i];
                r.style.left = (4 + (i * 37) % 52) + '%';
                r.style.top = (24 + (i * 23) % 56) + '%';
                r.style.fontSize = (16 + (i % 3) * 6) + 'px';
                r.style.animationDelay = (i * 0.9) + 's';
                r.style.animationDuration = (6 + (i % 4)) + 's';
                runes.appendChild(r);
            }
        }

        this._createAutoName = '';
        if (nameInput) nameInput.value = '';
        this._bindCreateDrag();

        const overlay = document.getElementById('character-select-overlay');
        if (overlay) overlay.classList.add('creating');
        this.csCreating = true;
        modal.style.display = 'flex';
        this._createPickClass(first.id);
        this.frameCharSelectCamera();
        requestAnimationFrame(() => { this.frameCharSelectCamera(); this.needsRender = true; });
        setTimeout(() => { if (nameInput) { nameInput.focus(); nameInput.select(); } }, 50);
    }

    /** Выбор класса на экране создания: перерисовать пол, подпись, превью. */
    _createPickClass(classId) {
        const cfg = (window.CHARACTER_CATALOG || []).find(c => c.id === classId);
        if (!cfg) return;
        this._createSelectedClassId = classId;
        document.querySelectorAll('#cs-class-cards .cs-class-card').forEach(c =>
            c.classList.toggle('selected', c.dataset.classId === classId));

        const genders = cfg.genders || [];
        const row = document.getElementById('cs-gender-row');
        if (row) {
            row.innerHTML = '';
            genders.forEach(g => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'cs-gender-btn' + (g.locked ? ' locked' : '');
                b.dataset.genderId = g.id;
                b.innerHTML = this._genderIconHtml(g) +
                    '<span>' + g.label + '</span>' + (g.locked ? '<span class="lock">🔒</span>' : '');
                b.addEventListener('click', () => this._createPickGender(g.id));
                row.appendChild(b);
            });
        }
        const def = window.getCharacterGender ? window.getCharacterGender(cfg, null) : null;
        this._createPickGender(def ? def.id : null);

        // иконки навыков под героем
        const box = document.getElementById('cs-create-hero-skills');
        if (box) {
            box.innerHTML = '';
            const defs = (window.GAME_CONTENT && window.GAME_CONTENT.skills) || {};
            (cfg.previewSkills || []).forEach(id => {
                let d = defs[id];
                if (d && d.byClass && d.byClass[cfg.id]) d = Object.assign(Object.create(d), d.byClass[cfg.id]);   // свои цифры/текст класса (byClass)
                if (!d || !d.iconData) return;
                const chip = document.createElement('div');
                chip.className = 'cs-skill-chip';
                chip.style.backgroundImage = `url("${d.iconData}")`;
                const showTip = () => this._showSkillTip(chip, d);
                chip.addEventListener('mouseenter', showTip);
                chip.addEventListener('click', showTip);
                chip.addEventListener('mouseleave', () => this._hideSkillTip());
                box.appendChild(chip);
            });
        }
    }

    /** Выбор пола (варианта) внутри класса. Закрытый вариант («скоро») показывает превью, но создать нельзя. */
    _createPickGender(genderId) {
        const cfg = (window.CHARACTER_CATALOG || []).find(c => c.id === this._createSelectedClassId);
        if (!cfg) return;
        const g = (cfg.genders || []).find(x => x.id === genderId) || null;
        this._createGenderId = g ? g.id : null;
        this._createLocked = !!(g && g.locked);
        document.querySelectorAll('#cs-gender-row .cs-gender-btn').forEach(b =>
            b.classList.toggle('selected', !!g && b.dataset.genderId === g.id));

        const label = (g && (g.title || g.label)) || cfg.className || cfg.name;
        const nameEl = document.getElementById('cs-create-hero-name');
        if (nameEl) nameEl.textContent = label;
        const tagEl = document.getElementById('cs-create-hero-tag');
        if (tagEl) tagEl.textContent = cfg.tagline || '';

        const nameInput = document.getElementById('cs-char-name-input');
        const auto = (g && g.name) || cfg.name;
        if (nameInput && (!nameInput.value || nameInput.value === this._createAutoName)) {
            nameInput.value = auto;
            this._createAutoName = auto;
        }

        const note = document.getElementById('cs-create-note');
        if (note) note.textContent = this._createLocked ? `${label} появится в одном из ближайших обновлений` : '';
        const confirm = document.getElementById('cs-create-confirm');
        if (confirm) {
            confirm.classList.toggle('is-locked', this._createLocked);
            confirm.textContent = this._createLocked ? 'СКОРО' : 'СОЗДАТЬ И ВОЙТИ';
        }

        // превью: у закрытого варианта — витринная модель (если есть), иначе модель класса
        this.updatePreviewCharacter(cfg.id, g && g.preview ? g : null);
    }

    closeCharacterCreateModal() {
        const modal = document.getElementById('cs-create-modal');
        if (modal) modal.style.display = 'none';
        const overlay = document.getElementById('character-select-overlay');
        if (overlay) overlay.classList.remove('creating');
        this._hideSkillTip();
        this.csCreating = false;
        this.frameCharSelectCamera();
        // Restore preview of currently selected slot if any, or clear pedestal
        const slots = window.AveloraSlots ? window.AveloraSlots.getSlots() : [];
        const slot = slots.find(s => s.slotId === this.selectedSlotId);
        if (slot) {
            const details = window.AveloraSlots.getSlotDetails(slot);
            this.updatePreviewCharacter(details.classId, this._slotPreviewVariant(details));
        } else {
            this.clearPreviewCharacter();
        }
    }

    confirmCharacterCreate() {
        if (this._createLocked) {
            const note = document.getElementById('cs-create-note');
            if (note) { note.style.transition = 'none'; note.style.opacity = '0.3'; requestAnimationFrame(() => { note.style.transition = 'opacity 0.4s'; note.style.opacity = '1'; }); }
            return;
        }
        const classId = this._createSelectedClassId || 'mage';
        const nameInput = document.getElementById('cs-char-name-input');
        const customName = nameInput ? nameInput.value.trim() : '';

        const newSlot = window.AveloraSlots.createCharacter(classId, customName, this._createGenderId || undefined);
        if (!newSlot) return;

        this.closeCharacterCreateModal();
        this.selectedSlotId = newSlot.slotId;
        this.enterWorldWithSlot(newSlot);
    }

    deleteSelectedCharacter() {
        const slots = window.AveloraSlots ? window.AveloraSlots.getSlots() : [];
        const slot = slots.find(s => s.slotId === this.selectedSlotId);
        if (!slot) return;

        const details = window.AveloraSlots.getSlotDetails(slot);
        const confirmed = window.confirm(
            `Удалить персонажа «${details.name}» (${details.className}, Ур. ${details.level})?\n\n` +
            `Все сохранения, предметы в инвентаре и прогресс квестов этого персонажа будут удалены безвозвратно.`
        );
        if (!confirmed) return;

        window.AveloraSlots.deleteCharacter(slot.slotId);
        if (this.gameState && this.currentSaveId === slot.saveId) {
            this.gameState.discard();
        }

        this.selectedSlotId = null;
        this.renderCharacterSlots();
    }

    handleSlotImport() {
        // First check for legacy hero
        const importedCount = window.AveloraSlots.importLegacyHero();
        if (importedCount > 0) {
            alert(`Успешно импортировано сохранений: ${importedCount}`);
            this.renderCharacterSlots();
            return;
        }

        // Otherwise prompt for JSON backup
        const jsonStr = window.prompt('Вставьте JSON строку данных сохранения персонажа:');
        if (!jsonStr) return;

        const res = window.AveloraSlots.importSlotData(jsonStr);
        if (res.ok) {
            this.selectedSlotId = res.slot.slotId;
            alert(`Персонаж «${res.slot.name}» успешно импортирован!`);
            this.renderCharacterSlots();
        } else {
            alert('Ошибка импорта: ' + res.error);
        }
    }

    handleSlotExport() {
        const slots = window.AveloraSlots ? window.AveloraSlots.getSlots() : [];
        const slot = slots.find(s => s.slotId === this.selectedSlotId);
        if (!slot) return;

        const jsonStr = window.AveloraSlots.exportSlotData(slot.slotId);
        if (!jsonStr) {
            alert('Не удалось сформировать данные сохранения.');
            return;
        }

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(jsonStr).then(() => {
                alert(`Сохранение персонажа «${slot.name}» скопировано в буфер обмена!\n\nВы можете сохранить его в текстовый файл.`);
            }).catch(() => {
                window.prompt('Скопируйте данные персонажа:', jsonStr);
            });
        } else {
            window.prompt('Скопируйте данные персонажа:', jsonStr);
        }
    }

    async chooseCharacter(char, save) {
        const opts = save
            ? { locationId: save.locationId, position: { x: save.x, z: save.z, r: save.r }, relocated: !!save.relocated }
            : {};
        await this.startGame(char, opts);
    }

    // ---------------------------------------------------------------
    // Locations
    // ---------------------------------------------------------------
    getStartLocationId() {
        const locs = window.LOCATIONS || {};
        // Dev shortcut: index.html#savanna or index.html#loc=savanna
        const hash = decodeURIComponent((location.hash || '').replace(/^#(loc=)?/, ''));
        if (hash && locs[hash]) return hash;
        if (window.START_LOCATION && locs[window.START_LOCATION]) return window.START_LOCATION;
        return Object.keys(locs)[0];
    }

    resolveSpawn(loc, spawnId) {
        const spawns = loc.spawns || {};
        return (spawnId && spawns[spawnId]) || spawns.default || loc.playerSpawn || { x: 0, z: 0 };
    }

    /**
     * (Re)starts the game for a chosen character. Called once at boot, and
     * again whenever the player switches character or starts a new game
     * from the pause menu — in that case it first tears down whatever
     * location/character is currently live, so it's always safe to call.
     *
     * opts: { locationId?, spawnId?, position?: {x,z,r} } — from a save
     * (locationId + exact position) or empty for a brand new game (world's
     * default start location + default spawn).
     */
    /** Locations with camera settings apply them on entering; resets to default if omitted. */
    applyLocationCamera(loc) {
        if (loc && typeof loc.cameraAngle === 'number') {
            this.cameraAngle = this.targetCameraAngle = loc.cameraAngle;
        }
        this.minDistance = (loc && typeof loc.minDistance === 'number') ? loc.minDistance : 4.0;
        this.maxDistance = (loc && typeof loc.maxDistance === 'number') ? loc.maxDistance : 42.0;

        const limits = this.getCameraZoomLimits();
        // Always default to 'main' mode at 10% on start / load as requested
        this.camMode = 'main';
        this.cameraDistance = limits.main.def;
        this.savedMainDist = this.cameraDistance;
        this.savedTopdownDist = limits.topdown.def;

        this.pitchZoomedIn = (loc && typeof loc.pitchZoomedIn === 'number') ? loc.pitchZoomedIn : 0.3491;
        this.pitchZoomedOut = (loc && typeof loc.pitchZoomedOut === 'number') ? loc.pitchZoomedOut : 0.82;
    }

    /** Returns min, max, default distances for current mode brackets */
    getCameraZoomLimits() {
        const minD = (typeof this.minDistance === 'number') ? this.minDistance : 4.0;
        const maxD = (typeof this.maxDistance === 'number') ? this.maxDistance : 42.0;
        const span = Math.max(0.1, maxD - minD);
        const d25 = minD + span * 0.25;
        return {
            main: { min: minD, max: d25, def: Math.min(d25, Math.max(minD, 8.5)) },
            topdown: { min: d25, max: maxD, def: minD + span * 0.50 }
        };
    }

    /** Cycle through the 3 camera modes: main (0-25%) -> topdown (25-100%) -> first person -> main */
    cycleCamMode() {
        const limits = this.getCameraZoomLimits();
        if (this.camMode === 'main') {
            this.savedMainDist = this.cameraDistance;
            this.camMode = 'topdown';
            if (this.viewMode === 'first') this.setViewMode('third');
            this.cameraDistance = Math.max(limits.topdown.min, Math.min(limits.topdown.max, this.savedTopdownDist || limits.topdown.def));
        } else if (this.camMode === 'topdown') {
            this.savedTopdownDist = this.cameraDistance;
            this.camMode = 'first';
            this.setViewMode('first');
        } else { // 'first'
            this.camMode = 'main';
            this.setViewMode('third');
            this.cameraDistance = Math.max(limits.main.min, Math.min(limits.main.max, this.savedMainDist || limits.main.def));
        }
    }

    async startGame(characterConfig, opts) {
        opts = opts || {};
        clearTimeout(this.loadingHideTimer);
        this.showLoading('Avelora', characterConfig.name ? `Входит ${characterConfig.name}...` : 'Вход в средневековый мир...');
        this.isTransitioning = true;
        await nextFrame();

        // Persist the OUTGOING character's progress before tearing anything
        // down — startGame() is also the character-switch/new-game entry
        // point, and without this the previous character's movement since
        // the last autosave tick (up to AUTOSAVE_INTERVAL_MS) was silently lost.
        this.saveProgress();
        if (this.gameState) this.gameState.save();

        // Clean slate if a previous character/location is still live (switch/new game)
        this.stopAutosave();
        if (this.locationRoot) this.teardownLocation();
        if (this.mount) { try { if (this.mount.cancelSummon && this.mount.summoning) this.mount.cancelSummon(); this.mount.dismount('silent'); } catch (e) { console.warn('[mount] reset', e); } }   // вход героя всегда пешим: маунт прежнего героя не переносим
        if (this.character) { this.character.dispose(); this.character = null; }
        if (this.skills) { this.skills.clearAll(); this.skills.resetCooldowns(); }
        if (this.ui) {
            if (this.ui.closeDialog) this.ui.closeDialog();
            if (this.ui.closeChest) this.ui.closeChest();
        }
        if (this.worldObjects && this.worldObjects.openContainer) {
            this.worldObjects.openContainer = null;
        }
        if (this.setInventoryOpen) this.setInventoryOpen(false);

        this.currentCharacterConfig = characterConfig;
        this.currentSaveId = (opts && opts.saveId) || characterConfig.id;
        // Per-character inventory/hotbar/pickups (separate key from the position save)
        this.gameState = window.AveloraState ? window.AveloraState.load(this.currentSaveId, characterConfig.id) : null;

        let startId = (opts.locationId && window.LOCATIONS[opts.locationId]) ? opts.locationId : this.getStartLocationId();

        // Безопасность подземелий: если сохранение было в данже, при перезагрузке выкидываем наружу ко входу в пещеру
        if (window.LOCATIONS && window.LOCATIONS[startId] && window.LOCATIONS[startId].isDungeon) {
            const dungeonLoc = window.LOCATIONS[startId];
            startId = dungeonLoc.surfaceLocation || 'forestEdge';
            opts.spawnId = dungeonLoc.surfaceSpawn || 'fromDungeon';
            opts.position = null; // спавним в безопасной точке снаружи
        }

        // Сохранение указывало на несуществующую локацию: координаты чужие, ставим в стартовой точке
        if (opts.locationId && !window.LOCATIONS[opts.locationId]) { opts.position = null; opts.relocated = true; }
        const built = this.buildLocationSafe(startId, opts.spawnId || null, opts.position || null);
        if (built.fallback) { opts.position = null; opts.relocated = true; }
        const defaultSpawn = built.spawn;
        let spawn = opts.position || defaultSpawn;

        // Auto-rescue: check if character coordinates are stuck inside mountains/cliffs/water/edge (e.g. from an older map save)
        let rescued = false;
        // Герой сохранился на полу 2 этажа: сетка земли под ним может быть занята (стена внизу) — это не «застрял»
        // (постройки создаются позже героя, поэтому поверхности 2 этажа ещё нет — судим по сохранённой высоте)
        const onDeck = Number.isFinite(spawn.y) && this.terrain && this.building && this.building.cfg &&
            spawn.y > this.terrain.getRawHeightAt(spawn.x, spawn.z) + 1.0;
        if (this.pathfinder && !onDeck && !this.pathfinder.isWalkableWorld(spawn.x, spawn.z)) {
            console.warn(`[Avelora] Spawn position (${spawn.x.toFixed(1)}, ${spawn.z.toFixed(1)}) is impassable. Rescuing to safe terrain...`);
            const safe = this.pathfinder.findNearestWalkableWorld(spawn.x, spawn.z, 120);
            if (safe) {
                spawn = { x: safe.x, z: safe.z, r: spawn.r || 0 };
            } else {
                spawn = defaultSpawn;
            }
            rescued = true;
        }

        const characterLoaded = new Promise(resolve => {
            this.character = new MedievalCharacter(this.scene, this.terrain, characterConfig, () => resolve());
        });
        this.character.teleport(spawn.x, spawn.z, spawn.r);
        this._pendingElevY = (!rescued && Number.isFinite(spawn.y)) ? spawn.y : undefined;   // 2 этаж и т.п.: высота ног из сохранения
        this.applyPendingElevation();
        if (opts.under && !rescued && this.cellars) { const cel = this.cellars.find(c => c.cfg && c.cfg.id === opts.under); if (cel && cel.restoreHero(this.character) && this.mount && this.mount.isMounted) this.mount.update(0); }   // сохранение «внизу»: на пол подвала (верхом — волк сразу на пол)
        if (this.mount && this.mount.isMounted) this.mount.update(0);   // верхом: волк (корень сцены) помнит высоту прежней локации — переставляем на землю новой, иначе камера (привязана к волку) оказывается под ним
        this.cameraTarget.copy(this.getCameraAnchor());
        this.applyLocationCamera(this.location);
        this.updateCameraPosition(true);

        const minLoadTime = new Promise(r => setTimeout(r, 80));

        await Promise.all([
            characterLoaded,
            this.environment ? this.environment.ready : null,
            this.worldObjects ? this.worldObjects.ready : null,
            this.creatures ? this.creatures.ready : null,
            this.harvest ? this.harvest.ready : null,
            window.AveloraAssets ? window.AveloraAssets.idle() : null,   // ближние модели локации подгружены
            minLoadTime
        ]);
        Promise.all([
            this.environment ? (this.environment.allReady || this.environment.ready) : null,
            this.worldObjects ? (this.worldObjects.allReady || this.worldObjects.ready) : null,
            this.creatures ? (this.creatures.allReady || this.creatures.ready) : null
        ]).then(() => window.AveloraAssets ? window.AveloraAssets.idle() : null)
          .then(() => { if (window.AveloraAssets) window.AveloraAssets.evictUnused(); });
        if (this.hero) this.hero.bind(this.gameState, characterConfig);
        if (this.combat) this.combat.bindCharacter(characterConfig); // full HP, no fight
        if (this.ui) {
            this.ui.bindCharacter(this.gameState);
            this.ui.applyEquipment();
            if (opts.relocated && this.ui.floatText) setTimeout(() => this.ui.floatText('Прежняя локация недоступна: вы на стартовой точке', 'info'), 1500);
        }
        if (this.skills && this.skills.forCharacter(characterConfig.id).length) this.skills.prewarm();

        // Текстуры, сетки и шейдеры всей локации — на видеокарту заранее, иначе рывки при первом взгляде на объект (warmup.js)
        try { if (window.AveloraWarm) await window.AveloraWarm.load(this); } catch (e) { console.warn('[Avelora] warmup:', e); }

        // Warm up shaders & render fresh frame under loading overlay so old frame is never seen
        try {
            if (this.renderer && this.scene && this.camera) {
                if (typeof this.renderer.compile === 'function') {
                    this.renderer.compile(this.scene, this.camera);
                }
                this.renderer.render(this.scene, this.camera);
            }
        } catch (e) {
            console.warn('[Avelora] Shader warmup warning:', e);
        }

        await nextFrame();
        await nextFrame();

        this.clock.getDelta(); // don't count select/loading time as game time
        this.isTransitioning = false;
        this.isPaused = false;
        this.isReady = true;
        this.hideLoading();
        this.showLocationBanner(this.location.name);

        // startGame() can be entered while isPaused was already true (boot's
        // character-select, or "Выбор персонажа"/"Начать заново" from the
        // pause menu) — in all of those the pause overlay's 'open' class was
        // left on screen. Setting isPaused above doesn't go through
        // setPaused(), so close it explicitly here too, otherwise it stays
        // visually stuck open (not dismissed by "Продолжить", needing an
        // extra Escape) even though the game underneath is now unpaused.
        if (this.pauseOverlay) {
            this.pauseOverlay.classList.remove('open');
            this.pauseOverlay.setAttribute('aria-hidden', 'true');
        }

        this.saveProgress();
        this.scheduleAutosave();
    }

    // ---------------------------------------------------------------
    // Save/progress (per character — see save.js)
    // ---------------------------------------------------------------
    /** Persists the current character's location + exact position. No-op until a character is playing. */
    /** Постройки спавнятся асинхронно (building.js, после шаблона брёвен): высоту применяем, когда есть и герой, и постройки. */
    applyPendingElevation() {
        const y = this._pendingElevY;
        if (y === undefined || !this.character || !this.building || !this.building._ready) return;
        this._pendingElevY = undefined;
        this.restoreSavedElevation(y);
    }

    /** Загрузка: если герой стоял на возвышении (пол 2 этажа, настил), поднимаем его на ту поверхность, что ближе к сохранённой высоте. */
    restoreSavedElevation(savedY) {
        const c = this.character, t = this.terrain;
        if (!c || !t || !Number.isFinite(savedY)) return;
        if (savedY < t.getRawHeightAt(c.position.x, c.position.z) + 1.0) return;
        const h = t.getHeightAt(c.position.x, c.position.z, savedY);
        if (Number.isFinite(h) && Math.abs(h - savedY) < 0.8) c.position.y = h;
        if (c.mesh) c.mesh.position.copy(c.position);
    }

    saveProgress() {
        if (!this.currentCharacterConfig || !this.character || !this.location || !window.AveloraSave) return;
        const saveId = this.currentSaveId || this.currentCharacterConfig.id;
        window.AveloraSave.writeSave(saveId, {
            locationId: this.location.id,
            x: this.character.position.x,
            z: this.character.position.z,
            r: this.character.currentRotation,
            y: this.character.position.y,
            under: (this.cellars && (this.cellars.find(c => c.below) || {}).cfg) ? this.cellars.find(c => c.below).cfg.id : null
        });
    }

    scheduleAutosave() {
        this.stopAutosave();
        this.autosaveTimer = setInterval(() => this.saveProgress(), AUTOSAVE_INTERVAL_MS);
    }

    stopAutosave() {
        if (this.autosaveTimer) {
            clearInterval(this.autosaveTimer);
            this.autosaveTimer = null;
        }
    }

    /**
     * buildLocation с запасным выходом: если локацию не удалось построить (ошибка в данных, удалена и т.п.),
     * герой (со всей сумкой, навыками и опытом — они в game_state) переносится на стартовую точку стартовой локации.
     * Возвращает { spawn, fallback }.
     */
    buildLocationSafe(id, spawnId, hintPos) {
        try {
            return { spawn: this.buildLocation(id, spawnId, hintPos), fallback: false };
        } catch (e) {
            console.error(`[Avelora] location "${id}" failed to build, moving the hero to the start location`, e);
            try { this.teardownLocation(); } catch (e2) { console.warn('[Avelora] teardown after failed build', e2); }
            const sid = (window.START_LOCATION && window.LOCATIONS[window.START_LOCATION]) ? window.START_LOCATION : id;
            return { spawn: this.buildLocation(sid, null, null), fallback: true };
        }
    }

    /** Builds terrain, navigation, water, objects and exits of a location. Returns spawn point. */
    buildLocation(id, spawnId, hintPos) {
        const loc = window.LOCATIONS[id];
        if (!loc) throw new Error(`Unknown location "${id}"`);
        if (!loc.id) loc.id = id;
        window.CURRENT_LOCATION = loc;
        this.location = loc;
        this.pendingSpawn = hintPos || this.resolveSpawn(loc, spawnId);
        // asset_loader.js: с этого момента считаем, какие модели нужны локации (остальные выгрузятся после загрузки)
        if (window.AveloraAssets) window.AveloraAssets.beginLocation();

        const t = loc.terrain || {};
        const sizeX = t.sizeX || (Array.isArray(t.size) ? t.size[0] : t.size) || 120;
        const sizeZ = t.sizeZ || (Array.isArray(t.size) ? t.size[1] : t.size) || 120;

        // Sky & fog
        const atm = loc.atmosphere || {};
        const skyColor = new THREE.Color(atm.sky !== undefined ? atm.sky : 0xc6dbe3);
        const fogColor = new THREE.Color(atm.fogColor !== undefined ? atm.fogColor : (atm.sky !== undefined ? atm.sky : 0xc6dbe3));
        this.scene.background = fogColor;
        this.scene.fog = new THREE.FogExp2(fogColor.getHex(), atm.fogDensity !== undefined ? atm.fogDensity : 0.0065);
        this.buildSkyDome(atm);

        this.locationRoot = new THREE.Group();
        this.locationRoot.name = `location:${id}`;
        this.scene.add(this.locationRoot);

        const gridX = Math.round(sizeX / NAV_CELL_SIZE);
        const gridZ = Math.round(sizeZ / NAV_CELL_SIZE);

        if (window.AveloraTown) window.AveloraTown.prepareLocation(loc);   // town.js: ровные площадки под процедурные здания — до рельефа
        if (window.AveloraCellar) window.AveloraCellar.prepareLocation(loc);   // cellar.js: площадка, окно под траншею, чистые зоны — до рельефа
        this.terrain = new LakesideTerrain(this.locationRoot, {}, loc);
        // погода локации (js/weather.js): снегопад и позёмка, поле loc.weather
        this.weather = (loc.weather && window.AveloraWeather) ? new window.AveloraWeather(this.locationRoot, loc.weather, { low: !!(window.GFX && window.GFX.particles !== undefined && window.GFX.particles < 100) }) : null;
        this.pathfinder = new DiabloPathfinder(this.terrain, gridX, gridZ, sizeX, sizeZ);
        this.water.setLocation(loc);
        this.waterfall = (loc.waterfalls && loc.waterfalls.length && window.AveloraWaterfall)
            ? new AveloraWaterfall(this.locationRoot, loc.waterfalls[0], this.terrain, this.pathfinder)
            : null;
        // Lighting adjustment (dungeons vs outdoor)
        if (loc.lighting) {
            if (this.hemiLight) {
                if (loc.lighting.hemiSky !== undefined) this.hemiLight.color.setHex(loc.lighting.hemiSky);
                if (loc.lighting.hemiGround !== undefined) this.hemiLight.groundColor.setHex(loc.lighting.hemiGround);
                if (loc.lighting.hemiIntensity !== undefined) this.hemiLight.intensity = loc.lighting.hemiIntensity;
            }
            if (this.sunLight) {
                if (loc.lighting.sunColor !== undefined) this.sunLight.color.setHex(loc.lighting.sunColor);
                if (loc.lighting.sunIntensity !== undefined) this.sunLight.intensity = loc.lighting.sunIntensity;
            }
        } else {
            if (this.hemiLight) {
                this.hemiLight.color.setHex(0x9ec8e8);
                this.hemiLight.groundColor.setHex(0x6e8060);
                this.hemiLight.intensity = 1.8;
            }
            if (this.sunLight) {
                this.sunLight.color.setHex(0xfff5e6);
                this.sunLight.intensity = 0.85;
            }
        }
        if (this._lightTune) {
            if (this.hemiLight && this._lightTune.hemi !== null) this.hemiLight.intensity *= this._lightTune.hemi;
            if (this.sunLight && this._lightTune.sun !== null) this.sunLight.intensity *= this._lightTune.sun;
        }

        this.grottos = (loc.grottos && loc.grottos.length && window.AveloraGrotto)
            ? loc.grottos.map(cfg => new AveloraGrotto(this.locationRoot, cfg, this.terrain, this.pathfinder))
            : [];
        this.dungeon = (loc.dungeon && loc.dungeon.kind === 'depths' && window.AveloraDepths)
            ? new AveloraDepths(this.locationRoot, loc.dungeon, this.terrain, this.pathfinder)    // depths.js: природные пещеры (Недра вулкана)
            : (loc.dungeon && loc.dungeon.kind === 'temple' && window.AveloraTemple)
            ? new AveloraTemple(this.locationRoot, loc.dungeon, this.terrain, this.pathfinder)    // temple.js: Храм Стихий
            : ((loc.dungeon && window.AveloraDungeon)
                ? new AveloraDungeon(this.locationRoot, loc.dungeon, this.terrain, this.pathfinder)
                : null);
        this.cellars = (loc.cellars && loc.cellars.length && window.AveloraCellar)   // cellar.js: подвал как нижний этаж этой же локации
            ? loc.cellars.map(c => new AveloraCellar(this, c))
            : [];
        this.town = (loc.town && window.AveloraTown) ? new AveloraTown(this, loc.town) : null;   // town.js: процедурные здания (серый дом и мраморный храм)
        this.environment = new LakesideEnvironment(this.locationRoot, this.terrain, this.pathfinder, loc, this.pendingSpawn);
        this.worldObjects = window.AveloraWorldObjects ? new AveloraWorldObjects(this, loc) : null;
        this.building = window.AveloraBuilding ? new AveloraBuilding(this, loc) : null;   // building.js: player buildings (home camp)
        this.creatures = window.AveloraCreatures ? new AveloraCreatures(this, loc) : null;
        this.companion = window.AveloraCompanion ? new AveloraCompanion(this, loc) : null;   // companion.js: Вейра идёт за героем (диалог «Отведи меня»)
        this.harvest = window.AveloraHarvest ? new AveloraHarvest(this, loc) : null;
        this.buildExits(loc);

        return this.resolveSpawn(loc, spawnId);
    }

    /** Releases everything that belongs to the current location. */
    teardownLocation() {
        this.hideObjectTooltip();
        // leaving a dungeon whose boss is dead (any portal / death): the reset countdown starts now
        const od = this.location && this.location.dungeon;
        if (od && od.bossId && this.gameState && this.gameState.getKilled(this.location.id, od.bossId) !== null
            && this.gameState.getKilled(this.location.id, '__exit') === null) {
            this.gameState.setKilled(this.location.id, '__exit', Math.floor(Date.now() / 1000));
        }
        this.exits.forEach(e => { if (e.labelEl) e.labelEl.remove(); });
        this.exits = [];

        if (this.waterfall) { this.waterfall.dispose(); this.waterfall = null; }
        if (this.grottos) { this.grottos.forEach(g => g.dispose()); this.grottos = []; }
        this.cameraBlockers = [];
        if (this.dungeon) { this.dungeon.dispose(); this.dungeon = null; }
        if (this.weather) { this.weather.dispose(); this.weather = null; }
        if (this.cellars) { this.cellars.forEach(c => c.dispose()); this.cellars = []; }
        if (this.town) { this.town.dispose(); this.town = null; }
        if (this.skills) this.skills.clearAll(); // no projectile/impact survives into the next location
        if (this.combat) { this.combat.cancel(); this.combat.clearTarget(); }
        if (this.map) this.map.clearAll();        // close map panel when leaving location
        if (this.companion) { this.companion.dispose(); this.companion = null; }
        if (this.creatures) { this.creatures.dispose(); this.creatures = null; }
        if (this.harvest) { this.harvest.dispose(); this.harvest = null; }
        this._pendingElevY = undefined;
        if (this.building) { this.building.dispose(); this.building = null; }
        if (this.worldObjects) { this.worldObjects.dispose(); this.worldObjects = null; }
        if (this.environment) this.environment.dispose();
        if (this.terrain && this.terrain.dispose) this.terrain.dispose();

        // Click markers live in the scene root
        this.clickMarkers.forEach(m => { this.scene.remove(m.mesh); m.mesh.material.dispose(); });
        this.clickMarkers = [];

        if (this.locationRoot) {
            const geos = new Set();
            const mats = new Set();
            this.locationRoot.traverse(o => {
                if (o.geometry) geos.add(o.geometry);
                if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => mats.add(m));
            });
            mats.forEach(m => {
                Object.keys(m).forEach(k => { if (m[k] && m[k].isTexture) m[k].dispose(); });
                m.dispose();
            });
            geos.forEach(g => g.dispose());
            this.scene.remove(this.locationRoot);
        }

        this.locationRoot = null;
        this.environment = null;
        this.terrain = null;
        this.pathfinder = null;
    }

    buildSkyDome(atm = {}) {
        if (this.skyDome) {
            this.scene.remove(this.skyDome);
            this.skyDome.geometry.dispose();
            this.skyDome.material.dispose();
            this.skyDome = null;
        }
        const skyGeo = new THREE.SphereGeometry(460, 32, 16);
        const topHex = atm.skyTop !== undefined ? atm.skyTop : 0x4a8fc9;
        const btmHex = atm.sky !== undefined ? atm.sky : 0xc6dbe3;
        const skyMat = new THREE.ShaderMaterial({
            uniforms: {
                topColor: { value: new THREE.Color(topHex) },
                bottomColor: { value: new THREE.Color(btmHex) },
                offset: { value: 14.0 },
                exponent: { value: 0.55 }
            },
            vertexShader: `
                varying vec3 vWorldPosition;
                void main() {
                    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
                    vWorldPosition = worldPosition.xyz;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                    // небо всегда на дальней плоскости: отражение воды рисуется с дальностью 50 м (lib/Water.js), небо при этом не обрезается
                    gl_Position.z = gl_Position.w * 0.99999;
                }
            `,
            fragmentShader: `
                uniform vec3 topColor;
                uniform vec3 bottomColor;
                uniform float offset;
                uniform float exponent;
                varying vec3 vWorldPosition;
                void main() {
                    float h = normalize(vWorldPosition + offset).y;
                    gl_FragColor = vec4(mix(bottomColor, topColor, max(pow(max(h, 0.0), exponent), 0.0)), 1.0);
                }
            `,
            side: THREE.BackSide,
            depthWrite: false
        });
        this.skyDome = new THREE.Mesh(skyGeo, skyMat);
        this.skyDome.name = 'skyDome';
        this.scene.add(this.skyDome);
    }

    /** Travel to another location (loading screen, rebuild, place player at spawn). */
    async changeLocation(targetId, spawnId, loadingText, position) {
        if (this.isTransitioning) return;
        const target = window.LOCATIONS && window.LOCATIONS[targetId];
        if (!target) {
            console.warn(`[Avelora] exit leads to unknown location "${targetId}"`);
            return;
        }

        this.isTransitioning = true;
        this.isReady = false;
        this.isRightMouseDown = false;
        this.setInventoryOpen(false);
        if (this.ui) this.ui.setSkillsOpen(false);
        if (this.character) this.character.stopMovement();
        if (this.mount && this.mount.beforeLocationChange) this.mount.beforeLocationChange(target);   // dungeons: on foot

        this.showLoading(target.name || targetId, loadingText || 'Дорога ведёт дальше…');
        if (this.gameState) this.gameState.save(); // persists playTime (the respawn/regrow clock)
        await nextFrame();
        await nextFrame();

        this.teardownLocation();
        const builtLoc = this.buildLocationSafe(targetId, spawnId, position || null);
        targetId = this.location.id || targetId;
        let spawn = builtLoc.spawn;
        if (position && !builtLoc.fallback) spawn = { x: position.x, z: position.z, r: position.r || 0, under: position.under || null };
        if (this.pathfinder && !this.pathfinder.isWalkableWorld(spawn.x, spawn.z)) {
            const safe = this.pathfinder.findNearestWalkableWorld(spawn.x, spawn.z, 120);
            if (safe) spawn = { x: safe.x, z: safe.z, r: spawn.r || 0 };
        }

        this.character.setTerrain(this.terrain);
        this.character.teleport(spawn.x, spawn.z, spawn.r);
        if (spawn.under && this.cellars) { const cel = this.cellars.find(c => c.cfg && c.cfg.id === spawn.under); if (cel && cel.restoreHero(this.character) && this.mount && this.mount.isMounted) this.mount.update(0); }   // возврат (портал домой) из подвала — обратно на пол подвала; верхом волк сразу переставляется на пол, иначе его прежняя высота выкидывает героя на поверхность
        if (this.mount && this.mount.isMounted) this.mount.update(0);   // верхом: волк (корень сцены) помнит высоту прежней локации — переставляем на землю новой, иначе камера (привязана к волку) оказывается под ним
        this.cameraTarget.copy(this.getCameraAnchor());
        this.applyLocationCamera(this.location);
        this.updateCameraPosition(true);

        await Promise.all([this.environment.ready, this.worldObjects ? this.worldObjects.ready : null,
            this.creatures ? this.creatures.ready : null, this.harvest ? this.harvest.ready : null,
            window.AveloraAssets ? window.AveloraAssets.idle() : null]);
        Promise.all([
            this.environment ? (this.environment.allReady || this.environment.ready) : null,
            this.worldObjects ? (this.worldObjects.allReady || this.worldObjects.ready) : null,
            this.creatures ? (this.creatures.allReady || this.creatures.ready) : null
        ]).then(() => window.AveloraAssets ? window.AveloraAssets.idle() : null)
          .then(() => { if (window.AveloraAssets) window.AveloraAssets.evictUnused(); });
        // Рендерим первый кадр под экраном загрузки: компиляция шейдеров и текстур в GPU
        // завершается до снятия оверлея, поэтому экран загрузки открывает уже готовый кадр без задержек и чёрных вспышек
        try { if (window.AveloraWarm) await window.AveloraWarm.load(this); } catch (e) { console.warn('[Avelora] warmup:', e); }   // всё на видеокарту заранее (warmup.js)
        try {
            if (this.renderer && this.scene && this.camera) {
                this.renderer.render(this.scene, this.camera);
            }
        } catch (e) { console.warn('[Avelora] Warmup frame warning:', e); }

        this.clock.getDelta(); // don't count loading time as game time
        this.isTransitioning = false;
        this.isReady = true;
        this.hideLoading();
        this.showLocationBanner(this.location.name);
        this.saveProgress();
        window.dispatchEvent(new CustomEvent('game:location', { detail: { id: targetId, spawn: spawnId } }));
    }

    // ---------------------------------------------------------------
    // Exits (zones that lead to other locations)
    // ---------------------------------------------------------------
    buildExits(loc) {
        (loc.exits || []).forEach(ex => {
            const radius = ex.radius || 3;

            // Sit the marker directly on the terrain surface or at explicit Y
            const exCel = ex.under && this.cellars ? this.cellars.find(c => c.cfg && c.cfg.id === ex.under) : null;   // under: маркер на полу подвала, срабатывает только «внизу»
            const y = exCel ? exCel.F + 0.04 : (ex.y !== undefined) ? ex.y : ((this.terrain && this.terrain.getHeightAt) ? this.terrain.getHeightAt(ex.x, ex.z) + 0.04 : 0.04);
            const colorHex = (ex.color !== undefined) ? ex.color : 0xffd98a;
            const pHeight = (ex.height !== undefined) ? ex.height : 3.2;

            const group = new THREE.Group();
            group.position.set(ex.x, y, ex.z);
            if (ex.r !== undefined) group.rotation.y = ex.r;

            const ringGeo = new THREE.RingGeometry(radius * 0.82, radius, 64, 1);
            ringGeo.rotateX(-Math.PI / 2);
            // на открытой местности кольцо повторяет рельеф (иначе на неровной земле видна только «подкова»);
            // у порталов с явным Y (грот, подземелье) пол ровный — оставляем плоским
            const conform = (ex.y === undefined) && !ex.track && !exCel && this.terrain && this.terrain.getHeightAt;   // track: маркер следует за высотой настила (приподнятый диск портала)
            if (conform) {
                const rp = ringGeo.attributes.position;
                for (let i = 0; i < rp.count; i++) rp.setY(i, this.terrain.getHeightAt(ex.x + rp.getX(i), ex.z + rp.getZ(i)) + 0.08 - y);
                rp.needsUpdate = true;
            }
            const ringMat = new THREE.MeshBasicMaterial({
                color: colorHex, transparent: true, opacity: 0.55,
                depthWrite: false, blending: THREE.AdditiveBlending
            });
            const ring = new THREE.Mesh(ringGeo, ringMat);
            if (!ex.noRing) group.add(ring);   // noRing: без белого кольца на полу (портал в тумане)

            // Soft vertical light column (fades upward)
            // столб уходит на 1.2 м под землю (на склоне нижний край не висит в воздухе); шейдер зажимает высоту
            const pDown = conform ? 1.2 : 0.0;
            const pillarGeo = new THREE.CylinderGeometry(radius * 0.9, radius * 0.9, pHeight + pDown, 40, 1, true);
            pillarGeo.translate(0, (pHeight - pDown) * 0.5, 0);
            const pillarMat = new THREE.ShaderMaterial({
                uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(colorHex) } },
                vertexShader: `
                    varying float vH;
                    void main() {
                        vH = clamp(position.y / ${pHeight.toFixed(2)}, 0.0, 1.0);
                        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                    }`,
                fragmentShader: `
                    uniform float uTime;
                    uniform vec3 uColor;
                    varying float vH;
                    void main() {
                        float a = (1.0 - vH) * (1.0 - vH) * (0.22 + 0.08 * sin(uTime * 2.0));
                        gl_FragColor = vec4(uColor, a);
                    }`,
                transparent: true,
                depthWrite: false,
                side: THREE.DoubleSide,
                blending: THREE.AdditiveBlending
            });
            const pillar = new THREE.Mesh(pillarGeo, pillarMat);
            group.add(pillar);
            if (ex.style === 'disc') {
                // «диск»: яркое кольцо и заливка на полу, без столба света — не меняется от угла обзора и видно на светлом полу
                pillar.visible = false;
                ringMat.blending = THREE.NormalBlending; ringMat.opacity = 0.95; ringMat.polygonOffset = true; ringMat.polygonOffsetFactor = -2;
                const dg = new THREE.CircleGeometry(radius * 0.82, 64); dg.rotateX(-Math.PI / 2);
                const dm = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
                const disc = new THREE.Mesh(dg, dm); disc.position.y = 0.01; disc.renderOrder = 2; ring.renderOrder = 3; group.add(disc);
            }

            // Дымка в створе ущелья (ex.fog = {w, h, dz, color}): ОДНА мягкая плоскость, края и верх/низ плавно сходят на нет (без видимых слоёв и швов о скалу)
            if (ex.fog && ex.fog.planes) {   // плоскость дымки светилась (unlit) — отключена, остаётся только объёмный туман
                const cv = document.createElement('canvas'); cv.width = 128; cv.height = 128;
                const cx = cv.getContext('2d');
                const img = cx.createImageData(128, 128);
                const sm = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
                for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
                    const u = Math.abs(x / 127 - 0.5) * 2, v = y / 127;       // v: 0 верх, 1 низ
                    const a = (1 - sm(0.2, 1.0, u)) * sm(0.0, 0.12, 1 - v) * sm(0.0, 0.4, v);
                    const k = (y * 128 + x) * 4;
                    img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; img.data[k + 3] = Math.round(255 * a);
                }
                cx.putImageData(img, 0, 0);
                const fogTex = new THREE.CanvasTexture(cv);
                const fc = new THREE.Color(ex.fog.color !== undefined ? ex.fog.color : 0xb9c6cf).multiplyScalar(0.55);   // приглушено: плоскость unlit, светилась слишком ярко
                const fw = ex.fog.w || 3.4, fh = ex.fog.h || 7, fdz = ex.fog.dz || 1.2;
                group.userData.fogPlanes = [];
                // слои идут от начала дымки (ex.fog.from — расстояние назад от выхода) к концу ущелья, плотность растёт к выходу
                const n = ex.fog.n || 9, back = ex.fog.from || 6.5;
                for (let k = 0; k < n; k++) {
                    const t = n > 1 ? k / (n - 1) : 1, base = n > 1 ? 0.10 + 0.42 * t : 0.42;
                    const m = new THREE.MeshBasicMaterial({ map: fogTex, color: fc, transparent: true, opacity: base, depthWrite: false, side: THREE.DoubleSide, fog: false });
                    const pl = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), m);
                    pl.position.set(0, fh * 0.5 - 0.8, fdz - back * (1 - t));
                    pl.renderOrder = 5;
                    pl.userData.base = base;
                    group.add(pl);
                    group.userData.fogPlanes.push(pl);
                }
            }

            this.locationRoot.add(group);

            let labelEl = null;
            if (this.labelsEl) {
                labelEl = document.createElement('div');
                labelEl.className = 'world-label';
                const targetLoc = window.LOCATIONS[ex.to];
                labelEl.textContent = ex.label || (targetLoc && targetLoc.name) || ex.to;
                this.labelsEl.appendChild(labelEl);
            }

            this.exits.push({
                data: ex, radius, y, group, ring, pillarMat, labelEl,
                armed: false // armed once the player has been outside the zone
            });
        });
    }

    /** Отладка F6: сетка 1 м вокруг героя по мировым координатам (линии каждые 5 м ярче, у пересечений подписи x,z). */
    toggleGridDebug() {
        this._gridOn = !this._gridOn;
        if (!this._gridOn && this._gridGroup) { this.scene.remove(this._gridGroup); this._gridGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); }); this._gridGroup = null; this._gridKey = null; }
        return this._gridOn;
    }

    updateGridDebug() {
        if (!this._gridOn || !this.character || !this.terrain) return;
        const R = 20, cxm = Math.round(this.character.position.x), czm = Math.round(this.character.position.z);
        const key = cxm + '|' + czm;
        if (key === this._gridKey && this._gridTerr === this.terrain && this._gridGroup && this._gridGroup.parent === this.scene) return;
        this._gridKey = key; this._gridTerr = this.terrain;
        if (this._gridGroup) { this.scene.remove(this._gridGroup); this._gridGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
        const g = new THREE.Group(); g.renderOrder = 20;
        const hx = this.terrain.halfX !== undefined ? this.terrain.halfX : 1e9, hz = this.terrain.halfZ !== undefined ? this.terrain.halfZ : 1e9;
        const minor = [], major = [], STEP = 0.5, LIFT = 0.12;
        const h = (x, z) => this.terrain.getHeightAt(x, z) + LIFT;
        for (let a = -R; a <= R; a++) {
            const wx = cxm + a, wz = czm + a;
            const isMajX = ((wx % 5) + 5) % 5 === 0, isMajZ = ((wz % 5) + 5) % 5 === 0;
            for (let t = -R; t < R; t += STEP) {
                // линия x = wx (вдоль z)
                if (Math.abs(wx) <= hx + 1) { const z1 = czm + t, z2 = czm + t + STEP; (isMajX ? major : minor).push(wx, h(wx, z1), z1, wx, h(wx, z2), z2); }
                // линия z = wz (вдоль x)
                if (Math.abs(wz) <= hz + 1) { const x1 = cxm + t, x2 = cxm + t + STEP; (isMajZ ? major : minor).push(x1, h(x1, wz), wz, x2, h(x2, wz), wz); }
            }
        }
        const mk = (arr, color, op) => { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); const m = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false, fog: false })); m.renderOrder = 20; m.frustumCulled = false; return m; };
        g.add(mk(minor, 0x66ccff, 0.55)); g.add(mk(major, 0xffee44, 0.95));
        this._gridLbl = this._gridLbl || {};
        for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
            const wx = cxm + a, wz = czm + b;
            if (((wx % 5) + 5) % 5 !== 0 || ((wz % 5) + 5) % 5 !== 0) continue;
            if (Math.abs(a) > 15 || Math.abs(b) > 15) continue;
            const txt = wx + ',' + wz;
            let tex = this._gridLbl[txt];
            if (!tex) { const cv = document.createElement('canvas'); cv.width = 128; cv.height = 40; const c2 = cv.getContext('2d'); c2.font = 'bold 26px sans-serif'; c2.textAlign = 'center'; c2.fillStyle = 'rgba(0,0,0,0.55)'; c2.fillRect(0, 0, 128, 40); c2.fillStyle = '#fff3a0'; c2.fillText(txt, 64, 29); tex = this._gridLbl[txt] = new THREE.CanvasTexture(cv); }
            const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false }));
            sp.scale.set(1.6, 0.5, 1); sp.position.set(wx, h(wx, wz) + 0.5, wz); sp.renderOrder = 21; g.add(sp);
        }
        this.scene.add(g); this._gridGroup = g;
    }

    updateExits(delta) {
        if (!this.character) return;
        if (this.combat && this.combat.isDead) return; // a corpse doesn't travel
        const p = this.character.position;

        // Дымка в проходе (exit.fog): настоящий объёмный туман — плотность сцены плавно растёт, пока герой идёт к выходу (без слоёв-плоскостей)
        const fe = this.exits.find(e => e.data.fog && e.data.fog.scene && !e.disabled);   // добавка плотности тумана у выхода отключена (давала белое свечение); включается fog.scene:true
        const sf = this.scene.fog;
        if (fe && sf) {
            if (this._fogRefObj !== sf) { this._fogRefObj = sf; this._fogRef = { d: sf.density, c: sf.color.clone() }; this._fogMod = false; }
            const fg = fe.data.fog, fr = fe.data.r || 0;
            // ось движения к выходу: r=0 — вдоль +z, r=-PI/2 — вдоль -x (западное ущелье); s — путь героя вдоль оси, l — смещение вбок
            const dxp = p.x - fe.data.x, dzp = p.z - fe.data.z;
            const sAx = dxp * Math.sin(fr) + dzp * Math.cos(fr), lAx = dxp * Math.cos(fr) - dzp * Math.sin(fr);
            const zEnd = (fg.dz || 0), zStart = zEnd - (fg.from || 6);
            let t = Math.min(1, Math.max(0, (sAx - zStart) / (zEnd - zStart)));
            t = Math.pow(t, 0.7);
            const ax = Math.min(1, Math.max(0, (Math.abs(lAx) - 3) / 3));
            t *= 1 - ax * ax * (3 - 2 * ax);
            if (t <= 0.001) {
                if (this._fogMod) { sf.density = this._fogRef.d; sf.color.copy(this._fogRef.c); this._fogMod = false; }
                else { this._fogRef.d = sf.density; this._fogRef.c.copy(sf.color); }
            } else {
                this._fogMod = true;
                sf.density = this._fogRef.d + t * (fg.density || 0.1);
                sf.color.copy(this._fogRef.c);   // цвет тумана не осветляем — без свечения, только плотность
            }
        }

        for (const ex of this.exits) {
            if (ex.disabled) continue;
            if (ex.data.minLevel) {   // вход закрыт низким уровнем: подпись с требованием, пластина врат тёмная, вход не срабатывает
                const lock = ((this.hero && this.hero.level) || 1) < ex.data.minLevel;
                if (!!ex.locked !== lock) {
                    ex.locked = lock;
                    if (ex.labelEl) ex.labelEl.textContent = (ex.data.label || '') + (lock ? ' [ур. ' + ex.data.minLevel + '+]' : '');
                    if (this.town && this.town.setGateLocked) this.town.setGateLocked(lock || !!ex.disabled);
                }
                if (lock) { ex.armed = false; continue; }
            }
            // Pulse (game time => frozen on pause)
            ex.pillarMat.uniforms.uTime.value = this.gameTime;
            if (ex.data.style !== 'disc') ex.ring.material.opacity = 0.45 + Math.sin(this.gameTime * 2.4) * 0.15;
            if (ex.group.userData.fogPlanes) ex.group.userData.fogPlanes.forEach((pl, k) => { pl.material.opacity = pl.userData.base * (0.9 + 0.1 * Math.sin(this.gameTime * 0.7 + k * 1.7)); });
            if (ex.data.under) { const ec = this.cellars && this.cellars.find(c => c.cfg && c.cfg.id === ex.data.under); if (!ec || !ec.below) { ex.armed = false; continue; } }
            if (ex.data.track && !ex.data.under && this.terrain && this.terrain.getHeightAt) { ex.y = this.terrain.getHeightAt(ex.data.x, ex.data.z) + 0.06; ex.group.position.y = ex.y; }

            const dx = p.x - ex.data.x;
            const dz = p.z - ex.data.z;
            const dist = Math.sqrt(dx * dx + dz * dz);

            if (dist > ex.radius + 0.5) ex.armed = true;
            if (ex.armed && dist < ex.radius * 0.8) {
                this.changeLocation(ex.data.to, ex.data.spawn);
                return;
            }
        }
    }

    /** True while the dungeon `locId` is cooling down: its boss was killed less than dungeon.resetSeconds (played time) ago. */
    dungeonCooling(locId) {
        const L = window.LOCATIONS && window.LOCATIONS[locId];
        const d = L && L.dungeon, st = this.gameState;
        if (!d || !d.bossId || !st) return false;
        // the clock starts when the hero LEAVES the dungeon after the boss kill (killed['__exit'] = wall-clock seconds;
        // it runs while the game is closed; a clock set back counts as elapsed)
        const t = st.getKilled(locId, '__exit');
        if (st.getKilled(locId, d.bossId) === null || st.getKilled(locId, '__cleared') === null || t === null) return false;
        const el = Date.now() / 1000 - t;
        return el >= 0 && el < (d.resetSeconds || 60);
    }

    /**
     * Boss killed: the entrance portal on the surface goes out and an exit portal opens where the boss stood;
     * when the dungeon resets (boss respawned) the exit closes and the entrance is back.
     */
    updateDungeonPortals() {
        const loc = this.location;
        if (!loc || !this.gameState) return;
        for (const ex of this.exits) {
            const target = window.LOCATIONS && window.LOCATIONS[ex.data.to];
            if (!target || !target.dungeon || !target.dungeon.bossId) continue;
            const off = this.dungeonCooling(ex.data.to);
            if (!!ex.disabled !== off) {
                ex.disabled = off; ex.group.visible = !off; ex.armed = false;
                if (ex.data.minLevel && this.town && this.town.setGateLocked) this.town.setGateLocked(off || !!ex.locked);   // откат данжа: пластина врат тёмная
            }
        }
        const d = loc.dungeon;
        if (d && d.bossId && d.bossExit) {
            const cooling = this.gameState.getKilled(loc.id, d.bossId) !== null && this.gameState.getKilled(loc.id, '__cleared') !== null;   // boss dead -> exit portal open
            const i = this.exits.findIndex(e => e.data.id === d.bossExit.id);
            if (cooling && i < 0) this.buildExits({ exits: [Object.assign({}, d.bossExit)] });
            else if (!cooling && i >= 0) {
                const e = this.exits[i];
                if (e.group && e.group.parent) e.group.parent.remove(e.group);
                if (e.labelEl) e.labelEl.remove();
                this.exits.splice(i, 1);
            }
        }
    }

    updateWorldLabels() {
        if (!this.exits.length) return;
        const w = window.innerWidth, h = window.innerHeight;
        const v = new THREE.Vector3();
        const pp = this.character ? this.character.position : null;
        for (const ex of this.exits) {
            if (!ex.labelEl) continue;
            const pHeight = (ex.data.height !== undefined) ? ex.data.height : 3.2;
            v.set(ex.data.x, ex.y + pHeight + 0.35, ex.data.z).project(this.camera);
            // portal captions only close up (not across the whole location)
            const near = pp && Math.hypot(pp.x - ex.data.x, pp.z - ex.data.z) < PORTAL_LABEL_DIST;
            const visible = !ex.disabled && near && v.z > -1 && v.z < 1 && v.x > -1.1 && v.x < 1.1 && v.y > -1.1 && v.y < 1.1;
            ex.labelEl.style.display = visible ? 'block' : 'none';
            if (visible) {
                ex.labelEl.style.transform =
                    `translate(-50%, -100%) translate(${((v.x + 1) / 2 * w).toFixed(1)}px, ${((1 - v.y) / 2 * h).toFixed(1)}px)`;
            }
        }
    }

    // ---------------------------------------------------------------
    // Loading screen & location banner (UI only)
    // ---------------------------------------------------------------
    showLoading(title, subtitle) {
        if (!this.loadingEl) return;
        const t = this.loadingEl.querySelector('.loading-title');
        const s = this.loadingEl.querySelector('.loading-subtitle');
        if (t) t.textContent = title;
        if (s) s.textContent = subtitle || '';
        clearTimeout(this.loadingHideTimer);
        this.loadingEl.style.display = 'flex';
        this.loadingEl.style.transition = 'none';
        this.loadingEl.style.opacity = '1';
        this.loadingEl.classList.remove('hidden');
        void this.loadingEl.offsetWidth; // force browser layout
        requestAnimationFrame(() => {
            if (this.loadingEl) this.loadingEl.style.transition = '';
        });
    }

    hideLoading() {
        if (!this.loadingEl) return;
        this.loadingEl.style.transition = 'opacity 0.5s ease-out';
        this.loadingEl.classList.add('hidden');
        this.loadingHideTimer = setTimeout(() => { this.loadingEl.style.display = 'none'; }, 550);
    }

    tryLockLandscape() {
        try {
            if (screen.orientation && typeof screen.orientation.lock === 'function') {
                screen.orientation.lock('landscape').catch(() => {});
            }
        } catch (_) {}
    }

    showLocationBanner(name) {
        if (!this.bannerEl || !name) return;
        this.bannerEl.textContent = name;
        this.bannerEl.classList.remove('show');
        void this.bannerEl.offsetWidth; // restart CSS animation
        this.bannerEl.classList.add('show');
    }

    setupLighting() {
        // HemisphereLight: небо (0x9ec8e8) даёт мягкий дневной рассеянный свет,
        // земляной отскок (0x6e8060) убирает чёрные провалы в тени снизу.
        const hemiLight = new THREE.HemisphereLight(0x9ec8e8, 0x6e8060, 1.8);
        hemiLight.position.set(0, 50, 0);
        this.scene.add(hemiLight);
        this.hemiLight = hemiLight;

        // Солнце: даёт направление и тени, но НЕ слепит (0.85 вместо оригинальных 1.45)
        this.sunLight = new THREE.DirectionalLight(0xfff5e6, 0.85);
        this.sunLight.position.set(38, 48, 32);
        this.sunLight.castShadow = true;

        this.sunLight.shadow.mapSize.width = 2048;
        this.sunLight.shadow.mapSize.height = 2048;
        this.sunLight.shadow.camera.near = 10;
        this.sunLight.shadow.camera.far = 140;

        const d = 42;
        this.sunLight.shadow.camera.left = -d;
        this.sunLight.shadow.camera.right = d;
        this.sunLight.shadow.camera.top = d;
        this.sunLight.shadow.camera.bottom = -d;
        this.sunLight.shadow.bias = -0.0004;

        this.scene.add(this.sunLight);
    }

    /**
     * VISUAL_TODO V0.2: применяет профиль GFX (low/high) на лету, без пересоздания сцены.
     * Вызывается на старте (force) и из handleResize (debounce) — срабатывает только при смене профиля.
     */
    applyGraphicsProfile(force = false) {
        const G = window.GFX;
        if (!G) return;
        const changed = G.refresh();
        if (!changed && !force) return;
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, G.dpr));
        this.renderer.setSize(window.innerWidth, window.innerHeight);

        const sun = this.sunLight;
        if (sun) {
            // Телефон (GFX.softShadows = false): обычный PCF вместо PCFSoft — заметно дешевле на каждый пиксель
            const shadowType = G.softShadows === false ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
            const typeChanged = this.renderer.shadowMap.type !== shadowType;
            this.renderer.shadowMap.type = shadowType;
            const shadowsChanged = this.renderer.shadowMap.enabled !== G.shadows || typeChanged;
            this.renderer.shadowMap.enabled = G.shadows;
            sun.castShadow = G.shadows;
            if (sun.shadow.mapSize.width !== G.shadowMapSize) {
                sun.shadow.mapSize.set(G.shadowMapSize, G.shadowMapSize);
                if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
            }
            if (shadowsChanged) {
                this.scene.traverse(o => {
                    const m = o.material;
                    if (!m) return;
                    (Array.isArray(m) ? m : [m]).forEach(mm => { mm.needsUpdate = true; });
                });
            }
        }
        if (this.scene.fog && this._fogBase !== undefined) this.scene.fog.density = this._fogBase * G.fogMul;
        document.body.classList.toggle('gfx-low', G.tier === 'low');
        document.body.classList.toggle('gfx-high', G.tier === 'high');
        // Отражение воды (lib/Water.js читает AVELORA_WOPT.throttle каждый кадр): раз в N кадров
        if (window.AVELORA_WOPT && G.waterThrottle) window.AVELORA_WOPT.throttle = G.waterThrottle;
        if (this.environment && this.character && this.character.position) {
            this.environment._cullT = 1;
            this.environment.updateCulling(0, this.character.position);
        }
        this.needsRender = true;
    }

    setupEvents() {
        const handleResize = () => {
            const w = window.innerWidth;
            const h = window.innerHeight;
            this.camera.aspect = w / h;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(w, h);
            if (this.isCharacterSelectOpen) this.frameCharSelectCamera();
            this.needsRender = true; // resize clears the canvas; redraw even if paused
            clearTimeout(this._gfxTimer);
            this._gfxTimer = setTimeout(() => this.applyGraphicsProfile(), 150);
        };
        window.addEventListener('resize', handleResize);
        window.addEventListener('orientationchange', () => {
            handleResize();
            setTimeout(handleResize, 100);
            setTimeout(handleResize, 300);
        });
        document.addEventListener('fullscreenchange', () => {
            handleResize();
            setTimeout(handleResize, 100);
            setTimeout(handleResize, 300);
        });

        // Pause menu: Escape toggles, "Продолжить" / ☰ button as alternatives
        this.pauseOverlay = document.getElementById('pause-overlay');
        this.pauseResumeBtn = document.getElementById('pause-resume');
        window.addEventListener('keydown', (e) => {
            if (e.repeat) return;
            const ae = document.activeElement;
            const t = e.target;
            if ((ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) ||
                (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable))) {
                return;
            }
            const csOverlay = document.getElementById('character-select-overlay');
            if (csOverlay && !csOverlay.classList.contains('hidden')) {
                const modal = document.getElementById('cs-create-modal');
                if ((e.key === 'Escape' || e.code === 'Escape') && modal && modal.style.display !== 'none') {
                    e.preventDefault();
                    this.closeCharacterCreateModal();
                }
                return;
            }
            if (e.key === 'Escape' || e.code === 'Escape') {
                e.preventDefault();
                // Escape закрывает карту если она открыта
                if (this.map && this.map.isOpen) { this.map.close(); return; }
                if (!this.isPaused && this.building && this.building.onEscape()) return;   // placement mode / build menu
                // Escape closes open windows first (bag + skills + hero + quests + micromenu + potion), otherwise toggles pause
                const skillsOpen = this.ui && this.ui.isSkillsOpen();
                const heroOpen = this.ui && this.ui.isHeroOpen && this.ui.isHeroOpen();
                const questsOpen = this.ui && this.ui.isQuestsOpen && this.ui.isQuestsOpen();
                const microMenuOpen = this.ui && this.ui.isMicroMenuOpen && this.ui.isMicroMenuOpen();
                const potionOpen = this.ui && this.ui.isPotionOpen && this.ui.isPotionOpen();
                const chestOpen = this.ui && ((this.ui.isChestOpen && this.ui.isChestOpen()) || (this.ui.isDialogOpen && this.ui.isDialogOpen()));
                if (!this.isPaused && chestOpen) {
                    if (this.worldObjects) this.worldObjects.closeChest(); else this.ui.closeChest();
                    if (this.isInventoryOpen) this.setInventoryOpen(false);
                } else if (!this.isPaused && (this.isInventoryOpen || skillsOpen || heroOpen || questsOpen || microMenuOpen || potionOpen)) {
                    if (this.isInventoryOpen) this.setInventoryOpen(false);
                    if (skillsOpen) this.ui.setSkillsOpen(false);
                    if (heroOpen) this.ui.setHeroOpen(false);
                    if (questsOpen) this.ui.setQuestsOpen(false);
                    if (microMenuOpen) this.ui.closeMicroMenu();
                    if (potionOpen) this.ui.closePotionModal();
                } else if (this.isPaused && this.pauseSubview && this.pauseSubview !== 'main') {
                    this.showPausePanel('main');
                } else {
                    this.togglePause();
                }
            } else if (e.code === 'KeyI') { // physical key: works in RU layout too (Ш)
                if (!this.isPaused && this.isReady) this.toggleInventory();
            } else if (e.code === 'Tab') {
                // Tab: cycle through nearest living creatures in front of the character
                e.preventDefault();
                if (!this.isPaused && this.isReady && this.combat && !this.combat.isDead) {
                    this.combat.tabTarget();
                }
            } else if (e.code === 'F4') { // debug: show/hide hover/click hit cylinders (hitboxes.js)
                e.preventDefault();
                if (window.AveloraHitDebug) {
                    const on = window.AveloraHitDebug.toggle(this);
                    if (this.ui && this.ui.floatText) this.ui.floatText(on ? 'Хитбоксы: показаны (F4)' : 'Хитбоксы: скрыты', 'info');
                }
            } else if (e.code === 'F6') { // debug: метровая сетка вокруг героя (подписи по краям кратным 5 м)
                e.preventDefault();
                const on = this.toggleGridDebug();
                if (this.ui && this.ui.floatText) this.ui.floatText(on ? 'Сетка 1 м: показана (F6)' : 'Сетка 1 м: скрыта', 'info');
            } else if (e.code === 'KeyM') {
                if (!this.isReady || !this.map) return;
                e.preventDefault();
                // При открытом меню паузы карта по M не открывается
                const isMenuOpen = this.pauseOverlay && this.pauseOverlay.classList.contains('open');
                if (isMenuOpen) return;

                if (this.map.isOpen) {
                    this.map.close();
                } else if (!this.isPaused) {
                    this.map.open();
                }
            }
        });
        if (this.pauseResumeBtn) {
            this.pauseResumeBtn.addEventListener('click', () => this.setPaused(false));
        }
        const pauseUnstuckBtn = document.getElementById('pause-unstuck-btn');
        if (pauseUnstuckBtn) {
            pauseUnstuckBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!this.character || !this.location) return;
                const curPos = this.character.position;
                let safe = null;
                if (this.pathfinder) {
                    safe = this.pathfinder.findNearestWalkableWorld(curPos.x, curPos.z, 120);
                }
                const targetPos = safe || this.resolveSpawn(this.location, 'default');
                this.character.teleport(targetPos.x, targetPos.z, 0);
                this.cameraTarget.copy(this.character.position);
                this.updateCameraPosition(true);
                this.saveProgress();
                this.setPaused(false);
                this.showLocationBanner('Персонаж на безопасной тропе');
            });
        }
        const menuBtn = document.getElementById('menu-btn');
        if (menuBtn) {
            menuBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (this.ui && this.ui.closeMicroMenu) this.ui.closeMicroMenu();
                if (this.ui && this.ui.closePotionModal) this.ui.closePotionModal();
                this.togglePause();
            });
        }

        // Character-select entry point: always available from the pause menu,
        // to switch characters or start a fresh game mid-session.
        const pauseCharSelectBtn = document.getElementById('pause-character-select');
        if (pauseCharSelectBtn) {
            pauseCharSelectBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.showCharacterSelect(true);
            });
        }
        const charSelectBackBtn = document.getElementById('charselect-back');
        if (charSelectBackBtn) {
            charSelectBackBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.hideCharacterSelect();
                // Still mid-session (this.character survived — we never torn it
                // down), so just drop back into the paused game.
                this.setPaused(true);
            });
        }

        const pauseExitBtn = document.getElementById('pause-exit-btn');
        if (pauseExitBtn) {
            pauseExitBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!window.confirm('Вы действительно хотите выйти из игры? Весь прогресс сохранён.')) return;
                this.saveProgress();
                if (this.gameState) this.gameState.save();

                // 1. Android Native Bridges (WebView JavascriptInterface)
                if (window.Android && typeof window.Android.exitApp === 'function') { window.Android.exitApp(); return; }
                if (window.Android && typeof window.Android.closeApp === 'function') { window.Android.closeApp(); return; }
                if (window.AndroidBridge && typeof window.AndroidBridge.closeApp === 'function') { window.AndroidBridge.closeApp(); return; }
                if (window.AveloraApp && typeof window.AveloraApp.exit === 'function') { window.AveloraApp.exit(); return; }

                // 2. Cordova / Capacitor
                if (navigator.app && typeof navigator.app.exitApp === 'function') { navigator.app.exitApp(); return; }
                if (navigator.device && typeof navigator.device.exitApp === 'function') { navigator.device.exitApp(); return; }

                // 3. Web Window Close (handles WebChromeClient.onCloseWindow)
                try {
                    window.close();
                } catch (_) {}

                // 4. Exit fullscreen if active so mobile system navigation reappears
                try {
                    const doc = document;
                    const exitFs = doc.exitFullscreen || doc.webkitExitFullscreen || doc.mozCancelFullScreen || doc.msExitFullscreen;
                    if (exitFs && (doc.fullscreenElement || doc.webkitFullscreenElement)) {
                        exitFs.call(doc).catch(() => {});
                    }
                } catch (_) {}

                // 5. Fallback if browser policy blocks window.close():
                // Safely dismiss pause menu, return to character select, and notify user
                if (this.pauseOverlay) this.pauseOverlay.classList.remove('open');
                this.showCharacterSelect(false);
                this.showLocationBanner('Игра сохранена');
            });
        }

        // Final safety net: capture progress if the tab/window closes without
        // hitting a location change or an autosave tick in between.
        window.addEventListener('beforeunload', () => {
            this.saveProgress();
            if (this.gameState) this.gameState.save(); // state is written on every change; this is only a safety net
        });

        // Pause menu sub-panels ("Управление" / "Настройки") — kept as
        // separate popups behind buttons instead of always inline, so the
        // main pause panel stays short.
        this.pausePanelMain = document.getElementById('pause-panel-main');
        this.pausePanelControls = document.getElementById('pause-panel-controls');
        this.pausePanelSettings = document.getElementById('pause-panel-settings');
        const pauseControlsBtn = document.getElementById('pause-controls-btn');
        const pauseSettingsBtn = document.getElementById('pause-settings-btn');
        const pauseControlsBack = document.getElementById('pause-controls-back');
        const pauseSettingsBack = document.getElementById('pause-settings-back');
        if (pauseControlsBtn) pauseControlsBtn.addEventListener('click', (e) => { e.stopPropagation(); this.showPausePanel('controls'); });
        if (pauseSettingsBtn) pauseSettingsBtn.addEventListener('click', (e) => { e.stopPropagation(); this.showPausePanel('settings'); });
        if (pauseControlsBack) pauseControlsBack.addEventListener('click', (e) => { e.stopPropagation(); this.showPausePanel('main'); });
        if (pauseSettingsBack) pauseSettingsBack.addEventListener('click', (e) => { e.stopPropagation(); this.showPausePanel('main'); });

        const pauseTabs = document.querySelectorAll('.pause-tab-btn');
        pauseTabs.forEach(tab => {
            tab.addEventListener('click', (e) => {
                e.stopPropagation();
                const target = tab.dataset.tab;
                pauseTabs.forEach(t => t.classList.toggle('active', t === tab));
                const contents = document.querySelectorAll('.pause-tab-content');
                contents.forEach(c => {
                    c.classList.toggle('active', c.id === `tab-controls-${target}`);
                });
            });
        });

        const resetAllBtn = document.getElementById('reset-all-data-btn');
        if (resetAllBtn) {
            resetAllBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!window.confirm('ВНИМАНИЕ: Вы действительно хотите полностью сбросить ВСЕ сохранения ВСЕХ персонажей?')) return;
                try {
                    window.localStorage.clear();
                } catch (err) {
                    console.warn('[Avelora] failed to clear localStorage', err);
                }
                alert('Все сохранения успешно удалены.');
                location.reload();
            });
        }

        // FPS counter toggle — lives in Settings, remembered in localStorage ('avelora_fps_counter').
        this.fpsEl = document.getElementById('fps-counter');
        if (this.fpsEl && window.AveloraLag) {   // клик по счётчику — журнал просадок в буфер обмена
            this.fpsEl.title = 'Клик — скопировать журнал просадок. Shift+клик — проверка, что тормозит (40 с, стойте на месте)';
            this.fpsEl.addEventListener('click', (e) => { e.stopPropagation(); if (e.shiftKey) { window.AveloraLag.startTest(); return; } const ok = window.AveloraLag.copy(); if (this.ui && this.ui.floatText) this.ui.floatText(ok ? 'Журнал просадок скопирован' : 'Не удалось скопировать'); });
        }
        const fpsToggle = document.getElementById('fps-toggle');
        const setFpsCounter = (on) => {
            this.fpsCounterEnabled = !!on;
            if (this.fpsEl) {
                this.fpsEl.style.display = this.fpsCounterEnabled ? 'block' : 'none';
                if (!this.fpsCounterEnabled) this.fpsEl.textContent = '';
            }
            this._fpsSmoothed = undefined;
            this._fpsAccum = 0;
        };
        let savedFps = false;
        try { savedFps = localStorage.getItem('avelora_fps_counter') === 'true'; } catch (_) {}
        setFpsCounter(savedFps);
        if (fpsToggle) {
            fpsToggle.checked = savedFps;
            fpsToggle.addEventListener('change', (e) => {
                setFpsCounter(e.target.checked);
                try { localStorage.setItem('avelora_fps_counter', e.target.checked ? 'true' : 'false'); } catch (_) {}
            });
        }

        // «Экономная графика» (только ПК; на телефоне всегда экономная и строки в настройках нет).
        // Выбор запоминается (gfx_profile.js, 'avelora_gfx_quality'), по умолчанию — полная графика.
        const gfxRow = document.getElementById('gfx-eco-row');
        const gfxToggle = document.getElementById('gfx-eco-toggle');
        const G0 = window.GFX;
        if (gfxRow && G0 && G0.isPhone) gfxRow.style.display = 'none';
        if (gfxToggle && G0) {
            gfxToggle.checked = G0.quality() === 'eco';
            gfxToggle.addEventListener('change', (e) => {
                G0.setQuality(e.target.checked ? 'eco' : 'high');
                this.applyGraphicsProfile();
            });
        }

        // Mobile visual joystick setting
        this.lastManualCamTime = 0;
        let savedJoyVisual = null;
        try { savedJoyVisual = localStorage.getItem('avelora_joy_visual'); } catch (_) {}
        if (savedJoyVisual === 'false') {
            document.body.classList.add('joy-visual-hidden');
        } else {
            document.body.classList.remove('joy-visual-hidden');
        }
        const joyToggle = document.getElementById('joystick-toggle');
        if (joyToggle) {
            joyToggle.checked = !document.body.classList.contains('joy-visual-hidden');
            joyToggle.addEventListener('change', (e) => {
                this.setVisualJoystick(e.target.checked);
            });
        }

        // Inventory (stub window; does NOT pause the game, like Diablo)
        this.isInventoryOpen = false;
        this.inventoryPanel = document.getElementById('inventory-panel');
        this.inventoryBtn = document.getElementById('inventory-btn');
        if (this.inventoryBtn) {
            this.inventoryBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!this.isPaused && this.isReady) this.toggleInventory();
            });
        }
        const inventoryClose = document.getElementById('inventory-close');
        if (inventoryClose) {
            inventoryClose.addEventListener('click', (e) => {
                e.stopPropagation();
                this.setInventoryOpen(false);
            });
        }

        const orientBtn = document.getElementById('orient-lock-btn');
        if (orientBtn) {
            orientBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.tryLockLandscape();
                const doc = document.documentElement;
                const req = doc.requestFullscreen || doc.webkitRequestFullscreen || doc.mozRequestFullScreen || doc.msRequestFullscreen;
                if (req) req.call(doc).catch(() => {});
            });
        }

        // PC Mouse Controls (LMB: Click to Move, RMB: Drag to Rotate Camera)
        window.addEventListener('pointerdown', (e) => {
            if (e.pointerType === 'touch') return; // Handled by touch events below
            if (this.isPaused) return;
            if (e.button === 0) {
                if (!(e.target && e.target.closest && e.target.closest(UI_SELECTOR))) this.leftDown = true;
                if (this.viewMode === 'first') {
                    // first person: LMB acts on what is under the mouse (RMB held = pure movement/look)
                    if (!this.isRightMouseDown) this.handleGroundClick({ fpAim: true, clientX: e.clientX, clientY: e.clientY, target: e.target });
                } else if (!this.isRightMouseDown) {   // RMB held: LMB+RMB = run forward, not click-to-move
                    this.handleGroundClick(e);
                }
            } else if (e.button === 2) {
                this.isRightMouseDown = true;
                this.lastMouseX = e.clientX;
                this.lastMouseY = e.clientY;
                this.hideObjectTooltip();
            }
        });

        window.addEventListener('pointerup', (e) => {
            if (e.pointerType === 'touch') return;
            if (e.button === 0) this.leftDown = false;
            if (e.button === 2) {
                this.isRightMouseDown = false;
                this.handleHover(e);
            }
            this.syncMouseButtons(e);
        });
        window.addEventListener('blur', () => { this.moveKeys = {}; this.leftDown = false; this.isRightMouseDown = false; this.hideObjectTooltip(); });
        // First-person movement keys (physical keys: work in any layout)
        const MOVE_CODES = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'];
        window.addEventListener('keydown', (e) => {
            if (!MOVE_CODES.includes(e.code)) return;
            if (e.altKey) return;
            const t = e.target;
            const ae = document.activeElement;
            if ((t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) ||
                (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable))) return;
            const csOverlay = document.getElementById('character-select-overlay');
            if (csOverlay && !csOverlay.classList.contains('hidden')) return;
            this.moveKeys[e.code] = true;
            if (this.viewMode === 'first' && e.code.startsWith('Arrow')) e.preventDefault();
        });
        window.addEventListener('keyup', (e) => { delete this.moveKeys[e.code]; });
        this.setupJoystick();

        window.addEventListener('pointermove', (e) => {
            // Remember where the pointer last was over the world (skills aim there);
            // over HUD elements the previous world position is kept.
            if (e.pointerType === 'touch') {
                if (this.viewMode !== 'first') this.lastPointer.type = 'touch';
                return;
            }
            this.inputTouch = false;   // a real mouse is in use: it aims (first person too)
            if (!(e.target && e.target.closest && e.target.closest(UI_SELECTOR))) {
                this.lastPointer.x = e.clientX;
                this.lastPointer.y = e.clientY;
                this.lastPointer.type = 'mouse';
                this.lastPointer.valid = true;
                this.lastPointer.overUI = false;
            } else {
                this.lastPointer.overUI = true;
            }
            this.syncMouseButtons(e);
            if (this.isPaused) return;
            if (this.isRightMouseDown) {
                const deltaX = e.clientX - this.lastMouseX;
                this.cameraAngle -= deltaX * 0.007;
                this.targetCameraAngle = this.cameraAngle;
                this.lastManualCamTime = performance.now();
                this.lastMouseX = e.clientX;
                this.tiltCamera(e.clientY - this.lastMouseY, 0.005);   // mouse up/down: look up/down (both views)
                this.lastMouseY = e.clientY;
                this.hideObjectTooltip();
            }
            // Hover tooltip for interactable environment objects (trees/boulders/
            // shrubs/reeds) — skip while dragging the camera, matches click-to-move
            // which is also suppressed by the drag.
            if (!this.isRightMouseDown && !(this.ui && this.ui.drag && this.ui.drag.active)) {
                this.handleHover(e);
            }
        });

        // PC Mouse Wheel Zoom
        window.addEventListener('wheel', (e) => {
            if (this.isPaused) return;
            if (e.target && e.target.closest && e.target.closest(UI_SELECTOR)) return; // scrolling a panel/list must not zoom the camera
            const now = performance.now();
            this.lastWheelT = now;
            if (now - this.viewSwitchT < 350) return;      // cooldown after a view switch

            // Mode 3: First person
            if (this.viewMode === 'first' || this.camMode === 'first') {
                if (e.deltaY > 0) {
                    // Zoom out: exit back to main mode
                    this.camMode = 'main';
                    this.setViewMode('third');
                }
                return;
            }

            const limits = this.getCameraZoomLimits();
            // Mode 1: Main (0% .. 25%)
            if (this.camMode === 'main') {
                this.cameraDistance = Math.max(limits.main.min, Math.min(limits.main.max, this.cameraDistance + e.deltaY * 0.02));
                this.savedMainDist = this.cameraDistance;
                return;
            }

            // Mode 2: Top-down (25% .. 100%)
            if (this.camMode === 'topdown') {
                this.cameraDistance = Math.max(limits.topdown.min, Math.min(limits.topdown.max, this.cameraDistance + e.deltaY * 0.02));
                this.savedTopdownDist = this.cameraDistance;
                return;
            }
        }, { passive: true });

        // Camera button: cycle through 3 camera modes (Main -> Top-down -> 1st Person -> Main)
        const camBtn = document.getElementById('cam-btn');
        if (camBtn) {
            camBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (this.isPaused) return;
                this.cycleCamMode();
            });
        }

        // Mobile Touch Gestures (1-finger: Tap to Move, 2-finger: Pinch Zoom & Rotate)
        this.touchStartPos = { x: 0, y: 0 };
        this.touchMoved = false;
        this.touchStartedOnUI = false;
        this.touchStartDist = 0;
        this.touchStartAngle = 0;
        this.touchInitialCamDist = this.cameraDistance;
        this.touchInitialCamAngle = this.cameraAngle;

        window.addEventListener('touchstart', (e) => {
            this.tryLockLandscape();
            this.inputTouch = true;
            document.body.classList.add('touch-ui');
            if (this.viewMode !== 'first') this.lastPointer.type = 'touch'; // skills fire straight ahead after touch input
            // Touch screens: a finger on the right half of the screen rotates the camera (both 1st and 3rd person)
            const onUI = !!(e.target && e.target.closest && e.target.closest(UI_SELECTOR));
            if (!this.isPaused && !onUI) {
                for (const t of e.changedTouches) {
                    if (this.lookTouchId === null && t.clientX > window.innerWidth * 0.42) {
                        this.lookTouchId = t.identifier;
                        this.touchLast = { x: t.clientX, y: t.clientY };
                        this.lookStart = { x: t.clientX, y: t.clientY, t: performance.now() };
                    }
                }
            }
            if (this.viewMode === 'first') {
                if (this.isPaused || onUI) return;
                if (e.touches.length === 2 && !this.joy.active) {   // two free fingers: pinch out = back to third person
                    this.touchStartDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
                    this.pinchSwitched = false;
                    this.fpPinch = true;
                }
                return;
            }
            if (this.isPaused || onUI) {
                this.touchStartedOnUI = true;
                return;
            }
            this.touchStartedOnUI = false;
            if (e.touches.length === 1) {
                this.touchStartPos.x = e.touches[0].clientX;
                this.touchStartPos.y = e.touches[0].clientY;
                this.touchMoved = false;
            } else if (e.touches.length === 2 && !this.joy.active) {
                this.pinchSwitched = false;
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                this.touchStartDist = Math.hypot(dx, dy);
                this.touchStartAngle = Math.atan2(dy, dx);
                this.touchInitialCamDist = this.cameraDistance;
                this.touchInitialCamAngle = this.cameraAngle;
            }
        }, { passive: false });

        window.addEventListener('touchmove', (e) => {
            // finger on the right half: rotate + tilt the camera (not while two free fingers pinch)
            if (!this.isPaused && this.lookTouchId !== null && (e.touches.length === 1 || this.joy.active || this.viewMode === 'first')) {
                for (const t of e.changedTouches) {
                    if (t.identifier === this.lookTouchId && this.touchLast) {
                        const dx = t.clientX - this.touchLast.x;
                        const dy = t.clientY - this.touchLast.y;
                        if (Math.hypot(dx, dy) > 2) this.touchMoved = true;
                        this.cameraAngle -= dx * 0.006;
                        this.targetCameraAngle = this.cameraAngle;
                        this.lastManualCamTime = performance.now();
                        this.tiltCamera(dy, 0.004);
                        this.touchLast = { x: t.clientX, y: t.clientY };
                    }
                }
            }
            if (this.viewMode === 'first') {
                if (this.isPaused) return;
                if (e.touches.length === 2 && this.fpPinch && !this.joy.active && !this.pinchSwitched) {
                    const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
                    if (this.touchStartDist > 0 && d > this.touchStartDist * 1.3) {
                        this.pinchSwitched = true;
                        this.camMode = 'main';
                        this.setViewMode('third');
                    }
                }
                if (e.cancelable) e.preventDefault();
                return;
            }
            if (this.isPaused || e.target.closest(UI_SELECTOR)) return;
            if (e.touches.length === 1) {
                const dist = Math.hypot(
                    e.touches[0].clientX - this.touchStartPos.x,
                    e.touches[0].clientY - this.touchStartPos.y
                );
                if (dist > 12) {
                    this.touchMoved = true;
                }
            } else if (e.touches.length === 2 && !this.joy.active) {
                e.preventDefault(); // Prevent native browser pinch zoom of page
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                const currentDist = Math.hypot(dx, dy);
                const currentAngle = Math.atan2(dy, dx);

                // Pinch to Zoom
                if (this.touchStartDist > 0) {
                    const factor = this.touchStartDist / currentDist;
                    const limits = this.getCameraZoomLimits();
                    if (this.viewMode === 'first' || this.camMode === 'first') {
                        if (factor > 1.3 && !this.pinchSwitched) {
                            this.pinchSwitched = true;
                            this.camMode = 'main';
                            this.setViewMode('third');
                        }
                    } else if (!this.pinchSwitched) {
                        const raw = this.touchInitialCamDist * factor;
                        if (this.camMode === 'main') {
                            this.cameraDistance = Math.max(limits.main.min, Math.min(limits.main.max, raw));
                            this.savedMainDist = this.cameraDistance;
                        } else {
                            this.cameraDistance = Math.max(limits.topdown.min, Math.min(limits.topdown.max, raw));
                            this.savedTopdownDist = this.cameraDistance;
                        }
                    }
                }

                // Two-finger Rotation (third person only)
                if (this.viewMode !== 'first' && !this.pinchSwitched) {
                    const deltaAngle = currentAngle - this.touchStartAngle;
                    this.cameraAngle = this.touchInitialCamAngle - deltaAngle * 1.3;
                    this.targetCameraAngle = this.cameraAngle;
                }
            }
        }, { passive: false });

        const fpTouchEnd = (e) => {
            for (const t of e.changedTouches) {
                if (t.identifier !== this.lookTouchId) continue;
                this.lookTouchId = null;
                // short tap on the right half = action at the crosshair
                const ls = this.lookStart;
                if (e.type === 'touchend' && ls && this.viewMode === 'first' && !this.isPaused
                    && performance.now() - ls.t < 300 && Math.hypot(t.clientX - ls.x, t.clientY - ls.y) < 14) {
                    this.handleGroundClick({ fpAim: true, aimCenter: true, target: null });
                }
            }
            if (e.touches.length < 2) this.fpPinch = false;
        };
        window.addEventListener('touchcancel', fpTouchEnd);
        window.addEventListener('touchend', (e) => {
            fpTouchEnd(e);
            const justUiTap = (performance.now() - (window.__avelora_just_ui_tap || 0) < 450);
            const onUI = this.touchStartedOnUI || justUiTap || !!(e.target && e.target.closest && e.target.closest(UI_SELECTOR));
            if (e.touches.length === 0) this.touchStartedOnUI = false;
            if (this.isPaused || onUI || justUiTap) return;
            if (e.touches.length === 0 && !this.touchMoved && this.viewMode !== 'first') {
                // Clean single tap: move character
                this.handleGroundClick({
                    clientX: this.touchStartPos.x,
                    clientY: this.touchStartPos.y,
                    target: e.target
                });
            }
        });

        // Compass Click: Reset to North
        const compassBtn = document.getElementById('compass-btn');
        if (compassBtn) {
            compassBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (this.isPaused) return;
                this.resetCameraToNorth();
            });
        }

        // Prevent context menu on right click
        window.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // ---------------------------------------------------------------
    // Pause
    // ---------------------------------------------------------------
    togglePause() {
        if (this.map && this.map.isOpen) {
            this.map.close();
        }
        this.setPaused(!this.isPaused);
    }

    /** Swap which pause-overlay panel is visible: 'main' | 'controls' | 'settings'. */
    showPausePanel(name) {
        if (this.pausePanelMain) this.pausePanelMain.style.display = name === 'main' ? '' : 'none';
        if (this.pausePanelControls) this.pausePanelControls.style.display = name === 'controls' ? '' : 'none';
        if (this.pausePanelSettings) this.pausePanelSettings.style.display = name === 'settings' ? '' : 'none';
        this.pauseSubview = name;
    }

    setPaused(paused, showOverlay = true) {
        if (paused && !this.isReady) return; // no pause menu during loading screen
        if (paused === this.isPaused) {
            if (this.pauseOverlay && showOverlay && paused) {
                this.pauseOverlay.classList.add('open');
                this.pauseOverlay.setAttribute('aria-hidden', 'false');
                if (this.pauseResumeBtn) this.pauseResumeBtn.focus({ preventScroll: true });
            }
            return;
        }
        this.isPaused = paused;

        // Drop any in-progress camera drag so it doesn't "stick" after resume
        this.isRightMouseDown = false;
        this.touchMoved = true;
        if (paused && showOverlay) {
            this.hideObjectTooltip();
            this.showPausePanel('main'); // always open on the main panel, not a leftover sub-view
        }

        const shouldOpen = paused && showOverlay;
        if (!shouldOpen && document.activeElement && this.pauseOverlay && this.pauseOverlay.contains(document.activeElement)) {
            try { document.activeElement.blur(); } catch (_) {}
        }
        if (this.pauseOverlay) {
            this.pauseOverlay.classList.toggle('open', shouldOpen);
            this.pauseOverlay.setAttribute('aria-hidden', shouldOpen ? 'false' : 'true');
        }
        if (paused && showOverlay) {
            if (this.pauseResumeBtn) this.pauseResumeBtn.focus({ preventScroll: true });
        }

        // Если пауза снята (например кнопкой «Продолжить»), закрываем карту
        if (!paused && this.map && this.map.isOpen) {
            this.map.close();
        }

        // Discard the wall-clock time that passed while paused
        this.clock.getDelta();

        window.dispatchEvent(new CustomEvent(paused ? 'game:pause' : 'game:resume'));
    }

    // ---------------------------------------------------------------
    // Inventory
    // ---------------------------------------------------------------
    toggleInventory() {
        this.setInventoryOpen(!this.isInventoryOpen);
    }

    setInventoryOpen(open) {
        this.isInventoryOpen = open;
        if (!open && document.activeElement && this.inventoryPanel && this.inventoryPanel.contains(document.activeElement)) {
            try { document.activeElement.blur(); } catch (_) {}
        }
        if (this.inventoryPanel) {
            this.inventoryPanel.classList.toggle('open', open);
            this.inventoryPanel.setAttribute('aria-hidden', open ? 'false' : 'true');
        }
        if (this.inventoryBtn) this.inventoryBtn.classList.toggle('active', open);
        if (this.ui) this.ui.layoutPanels();
    }

    setVisualJoystick(show) {
        document.body.classList.toggle('joy-visual-hidden', !show);
        try { localStorage.setItem('avelora_joy_visual', show ? 'true' : 'false'); } catch (_) {}
        const joyToggle = document.getElementById('joystick-toggle');
        if (joyToggle) joyToggle.checked = show;
        if (this.ui && this.ui.floatText) {
            this.ui.floatText(show ? 'Отображение джойстика: Вкл' : 'Отображение джойстика: Скрыто', 'info');
        }
    }

    // ---------------------------------------------------------------
    // Game-time timers (use instead of setTimeout for gameplay)
    // ---------------------------------------------------------------
    setGameTimeout(callback, seconds) {
        const id = this.nextTimerId++;
        this.timers.push({ id, at: this.gameTime + seconds, callback });
        return id;
    }

    clearGameTimeout(id) {
        this.timers = this.timers.filter(t => t.id !== id);
    }

    updateTimers() {
        if (this.timers.length === 0) return;
        const due = this.timers.filter(t => t.at <= this.gameTime);
        if (due.length === 0) return;
        this.timers = this.timers.filter(t => t.at > this.gameTime);
        due.forEach(t => t.callback());
    }

    resetCameraToNorth() {
        // Points camera directly North (-Z)
        this.targetCameraAngle = 0.0;
    }

    /**
     * Click / tap in the world. Priority: HUD (ignored here) > creature (target/attack)
     * > item pile (pick up) > tree (chop / walk there) > ground (walk).
     *
     * TARGET LOGIC (soft-lock):
     *   First click on a creature  → select it as target (visual ring appears)
     *   Second click on the SAME creature (already targeted) → engage (walk up and attack)
     *   Click on a different creature → switch target to it (no attack yet)
     *   Click on ground / pile / tree → deselect target, then handle normally
     */
    handleGroundClick(e) {
        if (e.target && e.target.closest && e.target.closest(UI_SELECTOR)) return;
        if (!this.isReady || this.isTransitioning || !this.terrain) return;
        // First person: only crosshair actions (fpAim), never walking to a ground point
        const fpAim = this.viewMode === 'first';
        if (fpAim && !e.fpAim) return;
        if (this.combat && this.combat.isDead) return;
        if (this.building && this.building.handleWorldClick(e)) return;   // placing a building: the click is its own

        const center = fpAim && e.aimCenter;   // touch: the screen centre (crosshair)
        this.mouse.x = center ? 0 : (e.clientX / window.innerWidth) * 2 - 1;
        this.mouse.y = center ? 0 : -(e.clientY / window.innerHeight) * 2 + 1;

        this.raycaster.setFromCamera(this.mouse, this.camera);

        // Creature: target on first click, attack on second click (same creature already targeted)
        const creature = this.creatures ? this.creatures.pickAt(this.raycaster) : null;
        if (creature && this.combat) {
            if (this.autoPlay && this.autoPlay.hasAnyActive && this.autoPlay.hasAnyActive()) {
                this.autoPlay.onManualMove('Авто остановлен: ручная атака');
            }
            const alreadyTargeted = this.combat.selectedTarget === creature;
            this.combat.selectTarget(creature);   // always update/confirm the target
            if (alreadyTargeted) {
                // Second click on the same creature → engage (walk up and melee)
                this.combat.attackCreature(creature);
            }
            // First click: just selects target, no movement
            return;
        }

        if (performance.now() - (window.__avelora_just_ui_tap || 0) < 450) return;

        // A click out in the world closes the chest window (unless it is the chest itself)
        if (this.worldObjects && this.worldObjects.openContainer) {
            const hitChest = this.worldObjects.pickContainerAt(this.raycaster);
            if (!hitChest || hitChest !== this.worldObjects.openContainer) this.worldObjects.closeChest();
        }

        // Clicked elsewhere: stop melee engagement / chopping, but KEEP selectedTarget (deselected only via portrait click or death)
        if (this.combat) {
            this.combat.cancel();
        }

        // Click on an item pile: walk there and pick it up on arrival (world_objects.js)
        if (this.worldObjects) {
            const pile = this.worldObjects.pickAt(this.raycaster);
            if (pile) {
                if (this.autoPlay && this.autoPlay.hasAnyActive && this.autoPlay.hasAnyActive()) {
                    this.autoPlay.onManualMove('Авто остановлен: ручной сбор');
                }
                this.worldObjects.requestPickup(pile);
                return;
            }
            const chest = this.worldObjects.pickContainerAt(this.raycaster);
            if (chest) {
                this.worldObjects.requestOpenContainer(chest);
                return;
            }
            this.worldObjects.cancelPending(); // clicked elsewhere: forget the pending pickup
        }

        // Tree (or another harvestable environment object): chop with a chop tool, else walk there
        if (this.harvest) {
            const entry = this.pickEnvironmentObject();
            if (entry && this.harvest.isHarvestable(entry) && this.harvest.request(entry)) return;
        }

        if (fpAim) return;
        let intersects = this.raycaster.intersectObject(this.terrain.mesh);
        // walking on a plank deck: the floor of a building is hit before the ground under it
        const floorHit = this.building ? this.building.pickFloor(this.raycaster) : null;
        if (floorHit && (!intersects.length || floorHit.distance < intersects[0].distance)) intersects = [floorHit];
        let cellFloor = false;
        if (this.cellars) for (let i = 0; i < this.cellars.length; i++) {   // ступени и полы подвала: луч считается по ним, а не по земле над ними
            const cf = this.cellars[i].pickFloor(this.raycaster, intersects[0]);
            if (cf) { intersects = [cf]; cellFloor = true; break; }
        }

        if (intersects.length > 0) {
            const hitPoint = intersects[0].point;

            // Spawn visual ground marker
            this.spawnClickMarker(hitPoint);

            // Pathfinding to hit point
            if (this.character && this.pathfinder) {
                let dest = hitPoint;
                if (this.cellars) for (let i = 0; i < this.cellars.length; i++) { const w = this.cellars[i].routeClick(hitPoint, cellFloor); if (w) dest = new THREE.Vector3(w.x, hitPoint.y, w.z); }   // этажи: сначала к лестнице
                const path = this.pathfinder.findPath(this.character.position, dest);
                if (path && path.length > 0) {
                    this.character.setPath(path);
                    if (this.autoPlay && this.autoPlay.hasAnyActive && this.autoPlay.hasAnyActive()) {
                        this.autoPlay.onManualMove('Авто остановлен: шаг мышью');
                    }
                }
            }
        }
    }


    // Hover tooltip for interactable environment props (trees/boulders/shrubs/
    // reeds — see HOVER_KINDS in environment.js). Ported from the "Озерье"
    // prototype's pickProp()/mousemove logic, adapted to Avelora's chunked
    // InstancedMesh foliage (needs an extra instanceId -> object-id lookup that
    // Озерье's per-mesh props didn't need). Text tooltip + cursor change only —
    // no outline/glow on the object itself, matching the original.
    handleHover(e) {
        if (this.isRightMouseDown) {
            this.hideObjectTooltip();
            return;
        }
        if (e.target && e.target.closest && e.target.closest(UI_SELECTOR)) {
            this.hideObjectTooltip();
            return;
        }
        if (!this.isReady || this.isTransitioning || !this.environment || (this.building && this.building.placing)) {
            this.hideObjectTooltip();
            return;
        }

        this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
        this.mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
        this.raycaster.setFromCamera(this.mouse, this.camera);

        // Creatures first (name + HP bar), then item piles: "Камень ×5" (small, in front of foliage)
        const creature = this.creatures ? this.creatures.pickAt(this.raycaster) : null;
        if (this.creatures) this.creatures.hovered = creature;
        if (creature) {
            this.showObjectTooltip(creature.def.name, e.clientX, e.clientY);
            return;
        }
        const pile = this.worldObjects ? this.worldObjects.pickAt(this.raycaster) : null;
        if (pile) {
            this.showObjectTooltip(this.worldObjects.labelOf(pile), e.clientX, e.clientY);
            return;
        }
        const chestHover = this.worldObjects ? this.worldObjects.pickContainerAt(this.raycaster) : null;
        if (chestHover) {
            this.showObjectTooltip(this.worldObjects.labelOfContainer(chestHover), e.clientX, e.clientY);
            return;
        }
        const entry = this.pickEnvironmentObject();
        if (entry) {
            const label = this.harvest && this.harvest.isHarvestable(entry) ? this.harvest.labelFor(entry) : entry.label;
            this.showObjectTooltip(label, e.clientX, e.clientY);
        } else {
            this.hideObjectTooltip();
        }
    }

    /** Hoverable environment object (tree/boulder/...) under the already set-up raycaster, or null. */
    pickEnvironmentObject() {
        if (!this.environment || !this.environment.hoverMeshes.length) return null;
        const intersects = this.raycaster.intersectObjects(this.environment.hoverMeshes, false);
        for (let i = 0; i < intersects.length; i++) {
            const hit = intersects[i];
            const objId = hit.object.userData.instanceIds ? hit.object.userData.instanceIds[hit.instanceId] : null;
            const entry = objId != null ? this.environment.objects.get(objId) : null;
            if (entry && entry.visible !== false) return entry; // skip felled (zero-scaled) trees
        }
        return null;
    }

    showObjectTooltip(label, clientX, clientY) {
        if (!this.tooltipEl) return;
        this.tooltipEl.textContent = label;
        this.tooltipEl.style.left = `${clientX + 14}px`;
        this.tooltipEl.style.top = `${clientY + 10}px`;
        this.tooltipEl.classList.remove('hidden');
        if (this.container) this.container.style.cursor = 'pointer';
    }

    hideObjectTooltip() {
        if (this.tooltipEl) this.tooltipEl.classList.add('hidden');
        if (this.container) this.container.style.cursor = '';
    }

    spawnClickMarker(pos) {
        const markerMat = new THREE.MeshBasicMaterial({
            color: 0xffd24d,
            transparent: true,
            opacity: 0.9,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        });

        const mesh = new THREE.Mesh(this.markerGeo, markerMat);
        mesh.position.set(pos.x, pos.y + 0.04, pos.z);
        mesh.scale.set(1, 1, 1);
        this.scene.add(mesh);

        this.clickMarkers.push({
            mesh: mesh,
            age: 0,
            maxAge: 0.6
        });
    }

    /**
     * The 2nd mouse button pressed while another is held does NOT fire pointerdown (and the
     * first release does not fire pointerup) — so LMB/RMB state is re-read from e.buttons.
     */
    syncMouseButtons(e) {
        if (e.pointerType === 'touch') return;
        this.leftDown = !!(e.buttons & 1);
        const r = !!(e.buttons & 2);
        if (r && !this.isRightMouseDown) {
            this.isRightMouseDown = true;
            this.lastMouseX = e.clientX; this.lastMouseY = e.clientY;
            this.hideObjectTooltip();
        } else if (!r && this.isRightMouseDown) {
            this.isRightMouseDown = false;
        }
    }

    /** Mouse / finger drag up-down: first person looks up/down, third person raises/lowers the camera. */
    tiltCamera(dy, k) {
        if (this.viewMode === 'first') {
            this.fpPitch = Math.max(-1.0, Math.min(1.0, this.fpPitch - dy * k));
        } else {
            // drag up = look up = camera goes lower
            this.camPitchOffset = Math.max(-0.3, Math.min(0.5, this.camPitchOffset + dy * k * 0.8));
        }
    }

    /** Mobile virtual joystick (compact racing style, works with touch and mouse). */
    setupJoystick() {
        const zone = document.getElementById('joy-zone');
        const base = document.getElementById('joy-base');
        const knob = document.getElementById('joy-knob');
        if (!zone || !base || !knob) return;
        const checkTouch = () => {
            // Класс ставится и СНИМАЕТСЯ по текущим условиям: при сенсорном экране, сужении окна <= 880
            // или альбомной ориентации мобильного экрана (высота <= 540) включается мобильный HUD.
            const hwTouch = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
                'ontouchstart' in window || (navigator.maxTouchPoints && navigator.maxTouchPoints > 0) || this.inputTouch;
            const isMobileScreen = window.innerWidth <= 880 || (window.innerHeight <= 540 && window.innerWidth > window.innerHeight);
            document.body.classList.toggle('touch-ui', !!(hwTouch || isMobileScreen));
        };
        checkTouch();
        window.addEventListener('resize', checkTouch);
        const maxRadius = 70;
        const reset = () => {
            this.joy.active = false;
            this.joy.id = null;
            this.joy.x = 0;
            this.joy.y = 0;
            knob.style.transform = 'translate(0px, 0px)';
            base.classList.remove('active');
        };

        const handleMove = (clientX, clientY) => {
            const rect = base.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;

            const dx = clientX - centerX;
            const dy = clientY - centerY;
            const dist = Math.hypot(dx, dy);

            let clampedX = dx;
            let clampedY = dy;
            if (dist > maxRadius) {
                clampedX = (dx / dist) * maxRadius;
                clampedY = (dy / dist) * maxRadius;
            }

            knob.style.transform = `translate(${clampedX}px, ${clampedY}px)`;
            let nx = clampedX / maxRadius;
            let ny = -clampedY / maxRadius;
            if (Math.hypot(nx, ny) < 0.1) { nx = 0; ny = 0; } // dead zone
            this.joy.x = nx;
            this.joy.y = ny;
        };

        zone.addEventListener('pointerdown', (e) => {
            if (this.joy.active) return;
            e.preventDefault();
            this.joy.active = true;
            this.joy.id = e.pointerId;
            try { zone.setPointerCapture(e.pointerId); } catch (_) {}
            base.classList.add('active');
            handleMove(e.clientX, e.clientY);
        });

        zone.addEventListener('pointermove', (e) => {
            if (!this.joy.active || e.pointerId !== this.joy.id) return;
            e.preventDefault();
            handleMove(e.clientX, e.clientY);
        });

        const up = (e) => {
            if (e.pointerId === this.joy.id) {
                e.preventDefault();
                reset();
            }
        };
        zone.addEventListener('pointerup', up);
        zone.addEventListener('pointercancel', up);
        this._joyReset = reset;
    }

    /** First person: skills aim at the screen centre (crosshair); tooltip of whatever is under it. */
    updateFpAim(delta) {
        const touchAim = this.viewMode === 'first' && !!this.inputTouch;
        document.body.classList.toggle('aim-center', touchAim);   // crosshair is shown only for touch aiming
        if (!touchAim) return;                                    // mouse: the real cursor aims
        const lp = this.lastPointer;
        lp.x = window.innerWidth / 2; lp.y = window.innerHeight / 2; lp.type = 'mouse'; lp.valid = true; lp.overUI = false;
        this._hoverT = (this._hoverT || 0) - delta;
        if (this._hoverT <= 0) {
            this._hoverT = 0.1;
            this.handleHover({ clientX: lp.x, clientY: lp.y, target: null });
        }
    }

    /**
     * Direct (WoW-style) movement in both views: WASD / arrows, LMB+RMB, joystick.
     * Click-to-move (third person) still works; manual input simply takes over.
     * First person and "RMB held": the hero faces where the camera looks (backpedal/strafe slower);
     * otherwise he turns toward the direction he walks.
     */
    updateDirectMove(delta) {
        const c = this.character;
        if (!c || !c.driveStep) return;
        const fp = this.viewMode === 'first';
        if (this.combat && this.combat.isDead) {
            if (c.driving) c.driveStep(0, 0, 0);
            return;
        }
        const k = this.moveKeys;
        // keyboard turning (arrows): right = camera angle decreases
        const turn = (k.ArrowLeft ? 1 : 0) - (k.ArrowRight ? 1 : 0);
        if (turn) { this.cameraAngle += turn * 2.2 * delta; this.targetCameraAngle = this.cameraAngle; }

        const rmb = this.isRightMouseDown;
        let fwd = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0);
        let str = (k.KeyD || k.KeyE ? 1 : 0) - (k.KeyA || k.KeyQ ? 1 : 0);
        if (this.leftDown && rmb) fwd += 1;      // WoW: LMB+RMB = forward

        // Hybrid joystick input:
        // 1st person: pure FPS stick (joy.y = fwd/back, joy.x = pure sideways strafe, camera orientation unchanged)
        // 3rd person: 360-degree movement relative to current camera heading
        fwd += this.joy.y;
        str += this.joy.x;

        const mag = Math.hypot(fwd, str);
        if (mag > 1) { fwd /= mag; str /= mag; }
        const a = this.cameraAngle;
        const twoButtonsRun = this.leftDown && rmb;
        const faceCam = fp || twoButtonsRun;
        const manual = mag > 0.01;

        if (faceCam && (fp || manual)) {   // hero looks where the camera looks
            c.currentRotation = a; c.targetRotation = a; c.isTurning = false;
        }
        if (manual) {   // steering by hand: drop auto-chase / auto-walk / click-to-move
            if (this.combat && this.combat.engagement) this.combat.cancel();
            if (this.autoPlay) this.autoPlay.onManualMove();
            if (this.worldObjects && this.worldObjects.cancelPending) this.worldObjects.cancelPending();
        }
        const sp = c.moveSpeed * ((k.ShiftLeft || k.ShiftRight) ? 0.5 : 1);
        let vx, vz;
        const fx = -Math.sin(a), fz = -Math.cos(a), rx = Math.cos(a), rz = -Math.sin(a);
        if (faceCam) {
            const fSp = (fwd < 0 ? 0.6 : 1) * fwd, rSp = 0.85 * str;
            vx = (fx * fSp + rx * rSp) * sp;
            vz = (fz * fSp + rz * rSp) * sp;
        } else {
            vx = (fx * fwd + rx * str) * sp;
            vz = (fz * fwd + rz * str) * sp;
            if (manual && !c.isCasting && !c.isAttacking) {   // turn toward the walking direction
                const tr = Math.atan2(vx, vz) + Math.PI;
                let diff = tr - c.currentRotation;
                while (diff < -Math.PI) diff += Math.PI * 2;
                while (diff > Math.PI) diff -= Math.PI * 2;
                c.targetRotation = tr; c.isTurning = false;
                c.currentRotation += diff * Math.min(1, 14 * delta);

                // Smart subtle camera follow (3rd person only):
                // Triggers ONLY when continuously running mostly forward (fwd > 0.65, |str| < 0.4),
                // ONLY after a 1.8s cooldown from manual camera rotation,
                // and NEVER when backing up / strafing / rotating camera by hand.
                const now = performance.now();
                const sinceManualCam = now - (this.lastManualCamTime || 0);
                const isRunningForward = fwd > 0.65 && Math.abs(str) < 0.4;
                if (!rmb && this.lookTouchId === null && isRunningForward && sinceManualCam > 1800) {
                    let camDiff = tr - this.cameraAngle;
                    while (camDiff < -Math.PI) camDiff += Math.PI * 2;
                    while (camDiff > Math.PI) camDiff -= Math.PI * 2;
                    const followSpeed = 1.4; // gentle, smooth centering
                    this.cameraAngle += camDiff * Math.min(1.0, followSpeed * delta);
                    this.targetCameraAngle = this.cameraAngle;
                }
            }
        }
        const pf = this.pathfinder;
        c.driveStep(delta, vx, vz, pf ? (x, z) => {
            const terrain = this.terrain;
            const rawY = terrain ? terrain.getRawHeightAt(x, z) : 0;
            if (terrain && terrain.platforms) {
                for (const p of terrain.platforms) {
                    if (!p.stair) continue;
                    const dx = x - p.x, dz = z - p.z;
                    const lx = dx * p.cos - dz * p.sin, lz = dx * p.sin + dz * p.cos;
                    if (lz >= p.hz - 0.1 && lz <= p.hz + p.rampLen + 0.1 &&
                        Math.abs(lx) > p.rampHx - 0.18 && Math.abs(lx) < p.rampHx + 0.28) return true;
                }
            }
            // настил с nav-полем (пирс над глубокой водой): сетка навигации действует и наверху — иначе WASD/джойстик сходит с края в воду
            let navDeck = false;
            if (terrain && terrain.platforms) for (const p of terrain.platforms) {
                if (!p.nav) continue;
                const dx = x - p.x, dz = z - p.z, lx = dx * p.cos - dz * p.sin, lz = dx * p.sin + dz * p.cos;
                if (Math.abs(lx) <= p.hx + 0.3 && Math.abs(lz) <= p.hz + 0.3) { navDeck = true; break; }
            }
            const elevatedSurface = !navDeck && terrain && c.position.y > rawY + 1.0 &&
                terrain.getHeightAt(x, z, c.position.y) > rawY + 1.0;
            // На возвышении (2 этаж) сетка земли не действует; препятствия того же этажа — building.blockedAtLevel
            if (elevatedSurface) return !!(this.building && this.building.blockedAtLevel && this.building.blockedAtLevel(x, z, c.position.y));
            return !pf.isWalkableWorld(x, z);
        } : null);
    }

    /** 'first' | 'third'. Hides the whole hero body in first person, shows the crosshair. */
    setViewMode(mode) {
        if (mode === this.viewMode) return;
        this.viewMode = mode;
        this.viewSwitchT = performance.now();
        this.isRightMouseDown = false;
        if (this.character && this.character.driveStep) this.character.driveStep(0, 0, 0);
        this.leftDown = false; this.lookTouchId = null;
        if (this._joyReset) this._joyReset();
        if (this.hideObjectTooltip) this.hideObjectTooltip();
        if (this.creatures) this.creatures.hovered = null;
        if (mode === 'first') {
            this.camMode = 'first';
            if (this.character && this.character.isMoving) this.character.stopMovement(); // drop any click-to-move path
            this.fpPitch = 0;
            if (this.hideObjectTooltip) this.hideObjectTooltip();
        } else {
            if (this.camMode === 'first') this.camMode = 'main';
            const limits = this.getCameraZoomLimits();
            if (this.camMode === 'main') {
                this.cameraDistance = Math.max(limits.main.min, Math.min(limits.main.max, this.savedMainDist || limits.main.def));
            } else {
                this.cameraDistance = Math.max(limits.topdown.min, Math.min(limits.topdown.max, this.savedTopdownDist || limits.topdown.def));
            }
        }
        document.body.classList.toggle('fp-view', mode === 'first');
        this.applyBodyVisibility();
        this.updateCameraPosition(true);
    }

    applyBodyVisibility() {
        const m = this.character && this.character.mesh;
        if (m) m.visible = this.viewMode !== 'first';
    }

    /**
     * Точка, за которой следит камера. Верхом — корень маунта (земля + сглаженный наклон)
     * + высота седла: дыхание/галоп волка двигают модель героя, но не камеру.
     * x/z — героя (без рывка при посадке). Пешком (после любого спешивания) — сам герой.
     */
    getCameraAnchor() {
        const c = this.character;
        const mm = this.mount;
        const m = mm && mm.isMounted ? mm.activeMount : null;
        if (!m || !m.group || !c.isMounted) return c.position;
        if (!this._camAnchor) this._camAnchor = new THREE.Vector3();
        const rideH = (m.def && m.def.rideHeight) || c.mountRideHeight || 0.65;
        return this._camAnchor.set(c.position.x, m.group.position.y + rideH, c.position.z);
    }

    updateCameraPosition(instant = false, delta = 0.016) {
        if (!this.character || !this.character.position) return;
        const anchor = this.getCameraAnchor();

        // Smoothly interpolate camera rotation towards target angle (e.g. on compass click)
        if (!instant && this.targetCameraAngle !== undefined) {
            let diff = this.targetCameraAngle - this.cameraAngle;
            while (diff < -Math.PI) diff += Math.PI * 2;
            while (diff > Math.PI) diff -= Math.PI * 2;
            this.cameraAngle += diff * 0.12;
        }

        // ---- First person: camera sits at the hero's eyes ----
        const fp = this.viewMode === 'first';
        const wantFov = fp ? this.fpFov : this.thirdFov;
        if (Math.abs(this.camera.fov - wantFov) > 0.05) {
            this.camera.fov = instant ? wantFov : this.camera.fov + (wantFov - this.camera.fov) * (1 - Math.exp(-10 * delta));
            this.camera.updateProjectionMatrix();
        }
        this.applyBodyVisibility();
        if (fp) {
            const p = anchor;
            this.cameraTarget.copy(p);
            const yaw = this.cameraAngle, pit = this.fpPitch, cp = Math.cos(pit);
            const ex = p.x - Math.sin(yaw) * 0.12, ey = p.y + this.fpEyeHeight, ez = p.z - Math.cos(yaw) * 0.12;
            this.camera.position.set(ex, ey, ez);
            this.camera.lookAt(ex - Math.sin(yaw) * cp, ey + Math.sin(pit), ez - Math.cos(yaw) * cp);
        }

        // Target tracks character smoothly
        if (fp) {
            // (camera already placed above)
        } else if (instant) {
            this.cameraTarget.copy(anchor);
        } else {
            this.cameraTarget.lerp(anchor, 0.08);
        }

        // Camera pitch eases with zoom: flatter/lower angle when zoomed in
        // (cinematic close-up), back to the classic top-down angle when
        // zoomed back out. zoomT: 0 at minDistance (fully zoomed in), 1 at
        // maxDistance (fully zoomed out).
        const zoomT = Math.max(0, Math.min(1, (this.cameraDistance - this.minDistance) / (this.maxDistance - this.minDistance)));
        const targetPitch = Math.max(0.08, Math.min(1.35, this.pitchZoomedIn + (this.pitchZoomedOut - this.pitchZoomedIn) * zoomT + this.camPitchOffset));
        if (instant) {
            this.cameraPitch = targetPitch;
        } else {
            // Frame-rate-independent exponential ease: reaches the same point
            // in the same wall-clock time regardless of FPS (unlike a fixed
            // per-frame multiplier, which would ease slower on lower FPS).
            const pitchLerp = 1 - Math.exp(-this.pitchEaseRate * delta);
            this.cameraPitch += (targetPitch - this.cameraPitch) * pitchLerp;
        }

        if (!fp) {
            const hDist = this.cameraDistance * Math.cos(this.cameraPitch);
            const vDist = this.cameraDistance * Math.sin(this.cameraPitch);

            let cx = this.cameraTarget.x + Math.sin(this.cameraAngle) * hDist;
            let cz = this.cameraTarget.z + Math.cos(this.cameraAngle) * hDist;
            let cy = this.cameraTarget.y + vDist;

            // Подземелья: настоящие столкновения камеры со стенами/сводом пещеры и склепа
            // (в обычных локациях можно задать коробку cameraBounds)
            const dng = this.dungeon && this.dungeon.constrainCamera ? this.dungeon : null;
            const headPt = { x: this.cameraTarget.x, y: this.cameraTarget.y + 1.4, z: this.cameraTarget.z };
            const wantCam = { x: cx, y: cy, z: cz }, rawX = cx, rawY = cy, rawZ = cz;
            const outdoor = !dng && this.terrain && !(this.location && this.location.isDungeon);
            if (dng) {
                dng.constrainCamera(wantCam, headPt);
                cx = wantCam.x; cy = wantCam.y; cz = wantCam.z;
            } else if (outdoor) {
                this.constrainCameraOutdoor(wantCam, headPt);
                cx = wantCam.x; cy = wantCam.y; cz = wantCam.z;
            } else if (this.location && this.location.cameraBounds) {
                const b = this.location.cameraBounds;
                if (typeof b.minX === 'number') cx = Math.max(b.minX, Math.min(b.maxX, cx));
                if (typeof b.minZ === 'number') cz = Math.max(b.minZ, Math.min(b.maxZ, cz));
                if (typeof b.minY === 'number') cy = Math.max(b.minY, Math.min(b.maxY, cy));
            }

            if (instant) {
                this.camera.position.set(cx, cy, cz);
            } else {
                // Быстрее подтягиваем камеру, если она упирается в стену (без «проезда» сквозь камень)
                if (!this._camLerpTmp) { this._camLerpTmp = new THREE.Vector3(); this._camPrev = new THREE.Vector3(); this._camRest = { x: 0, y: 0, z: 0, hx: 0, hy: 0, hz: 0 }; }
                this._camPrev.copy(this.camera.position);
                this.camera.position.lerp(this._camLerpTmp.set(cx, cy, cz), 0.12);
                if (dng || outdoor) {
                    const cp = { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z };
                    if (dng) dng.constrainCamera(cp, headPt); else this.constrainCameraOutdoor(cp, headPt, false);
                    // Герой стоит и камеру не крутят, а доводка упирается в стену: каждый кадр вперёд и обратно — дрожь.
                    // Шаг, который отбрасывает камеру дальше от цели, чем она была, не принимаем: остаёмся на прошлом (уже проверенном) месте. В подвале не применяется.
                    const rs = this._camRest, pv = this._camPrev;
                    const still = Math.abs(rs.x - rawX) + Math.abs(rs.y - rawY) + Math.abs(rs.z - rawZ) + Math.abs(rs.hx - headPt.x) + Math.abs(rs.hy - headPt.y) + Math.abs(rs.hz - headPt.z) < 0.004;
                    rs.x = rawX; rs.y = rawY; rs.z = rawZ; rs.hx = headPt.x; rs.hy = headPt.y; rs.hz = headPt.z;
                    if (still && !dng && !(this.cellars && this.cellars.some(c => c.below)) && Math.hypot(cp.x - cx, cp.y - cy, cp.z - cz) > Math.hypot(pv.x - cx, pv.y - cy, pv.z - cz) + 0.002) { cp.x = pv.x; cp.y = pv.y; cp.z = pv.z; }
                    this.camera.position.set(cp.x, cp.y, cp.z);
                }
            }

            this.camera.lookAt(this.cameraTarget.x, this.cameraTarget.y + 1.2, this.cameraTarget.z);
        }

        // Keep sun shadow camera focused near character (snapped to shadow texel grid to prevent shadow edge shimmering)
        if (this.sunLight) {
            const d = Math.max(20, Math.min(46, this.cameraDistance * 1.05 + 4));
            const sc = this.sunLight.shadow.camera;
            if (Math.abs(sc.right - d) > 0.5) {
                sc.left = -d; sc.right = d; sc.top = d; sc.bottom = -d;
                sc.updateProjectionMatrix();
            }
            const mapW = (this.sunLight.shadow && this.sunLight.shadow.mapSize && this.sunLight.shadow.mapSize.width) || 1024;
            const snap = Math.max(0.05, (2 * d) / mapW);
            const sx = Math.round(this.cameraTarget.x / snap) * snap;
            const sz = Math.round(this.cameraTarget.z / snap) * snap;
            this.sunLight.target.position.set(sx, this.cameraTarget.y, sz);
            this.sunLight.position.set(sx + SUN_OFFSET.x, this.cameraTarget.y + SUN_OFFSET.y, sz + SUN_OFFSET.z);
            this.sunLight.target.updateMatrixWorld();
        }

        if (this.skyDome) {
            this.skyDome.position.set(this.camera.position.x, 0, this.camera.position.z);
        }
    }

    /**
     * Камера в открытых локациях. Если луч к камере упирается в крупную твёрдую модель (скала, дом) и камеру
     * пришлось сильно подтянуть к герою, пробуем объехать препятствие: поворачиваем место камеры вокруг героя
     * (до ~80°) и берём ближайший к исходному направлению вариант, где обзор заметно свободнее. Взгляд
     * по-прежнему на героя, угол камеры игрока (cameraAngle) не меняется. slide=false — только подрезка по лучу.
     */
    constrainCameraOutdoor(cam, head, slide = true) {
        const t = this.terrain;
        if (!t) return cam;
        const cel0 = this._cellarNear(head.x, head.z);
        const heroY = this.character && this.character.position ? this.character.position.y : head.y;
        if (cel0 && (cel0.below || heroY < cel0.y0 - 0.3)) return this._cellarCamera(cel0, cam, head, slide);   // фактическая высота героя (как в сохранении), не высота головы камеры
        const r0 = this._constrainCameraRay({ x: cam.x, y: cam.y, z: cam.z }, head);
        let best = r0;
        if (slide && r0._byModel && r0._k < 0.85) {
            // то же правило, что в подземельях (dungeon.constrainCamera): повороты вокруг героя + подъём камеры,
            // штраф за отклонение, память прошлого варианта против дёрганья, не ближе 0.9 м к герою
            const vx = cam.x - head.x, vy = cam.y - head.y, vz = cam.z - head.z, R = Math.hypot(vx, vy, vz) || 1;
            const yaw0 = Math.atan2(vx, vz), pit0 = Math.asin(Math.max(-1, Math.min(1, vy / R)));
            const dyaws = [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1], dpits = [0, 0.14, 0.28, 0.42, 0.56];
            let bestScore = -1e9, bestIdx = -1, k = 0;
            for (let yi = 0; yi < dyaws.length; yi++) for (let pi = 0; pi < dpits.length; pi++, k++) {
                const yaw = yaw0 + dyaws[yi], pit = Math.min(1.25, pit0 + dpits[pi]), cp = Math.cos(pit);
                const r = this._constrainCameraRay({ x: head.x + Math.sin(yaw) * cp * R, y: head.y + Math.sin(pit) * R, z: head.z + Math.cos(yaw) * cp * R }, head);
                const reach = (r._k === undefined ? 1 : r._k) * R;
                const score = reach - 3.0 * Math.abs(dyaws[yi]) - 2.2 * dpits[pi] + (k === this._lastOutCamCand ? 0.5 : 0);
                if (score > bestScore) { bestScore = score; best = r; bestIdx = k; }
            }
            // Герой вплотную к зданию (под крыльцом, свесом): все ракурсы ±63° смотрят в препятствие — пробуем сторону за героем
            // (мягкий штраф за поворот; берём, только если там заметно больше места, иначе дрожь).
            if ((best._k === undefined ? 1 : best._k) * R < 1.0) {
                const bestReach = (best._k === undefined ? 1 : best._k) * R;
                let bs = bestScore;
                for (const yo of [1.45, -1.45, 1.8, -1.8, 2.2, -2.2, 2.6, -2.6, Math.PI]) for (const po of dpits) {
                    const yaw = yaw0 + yo, pit = Math.min(1.25, pit0 + po), cp = Math.cos(pit);
                    const r = this._constrainCameraRay({ x: head.x + Math.sin(yaw) * cp * R, y: head.y + Math.sin(pit) * R, z: head.z + Math.cos(yaw) * cp * R }, head);
                    const reach = (r._k === undefined ? 1 : r._k) * R;
                    const score = reach - 0.9 * Math.abs(yo) - 1.1 * po;
                    if (reach > bestReach + 1.5 && score > bs) { bs = score; best = r; bestIdx = -1; }
                }
            }
            this._lastOutCamCand = bestIdx;
            const L = Math.hypot(best.x - head.x, best.y - head.y, best.z - head.z);
            if (L > 0.01 && L < 0.9) { const f = 0.9 / L; best.x = head.x + (best.x - head.x) * f; best.y = head.y + (best.y - head.y) * f; best.z = head.z + (best.z - head.z) * f; }
        } else this._lastOutCamCand = -1;
        cam.x = best.x; cam.y = best.y; cam.z = best.z;
        return cam;
    }

    /**
     * Камера в открытых локациях: не вылетает за край мира, не уходит под рельеф (горный барьер по периметру,
     * склоны у водопада) и не залезает в крупные скальные модели (вход в грот). Деревья, кусты и прочие мелкие объекты
     * НЕ учитываются — камера по ним скользит, как раньше. Камера притягивается к герою вдоль своего луча,
     * направление взгляда и зум не меняются.
     */
    _constrainCameraRay(cam, head) {
        const t = this.terrain;
        if (!t) return cam;
        const dx = cam.x - head.x, dy = cam.y - head.y, dz = cam.z - head.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 0.5) return cam;
        let k = 1;

        // 1. Край мира (с запасом): дальше только пустота за горами
        const mg = 0.5;
        const hx = (t.halfX !== undefined ? t.halfX : (t.sizeX || 120) / 2) - mg;
        const hz = (t.halfZ !== undefined ? t.halfZ : (t.sizeZ || 120) / 2) - mg;
        if (dx > 0 && head.x + dx * k > hx) k = Math.min(k, Math.max(0, (hx - head.x) / dx));
        if (dx < 0 && head.x + dx * k < -hx) k = Math.min(k, Math.max(0, (-hx - head.x) / dx));
        if (dz > 0 && head.z + dz * k > hz) k = Math.min(k, Math.max(0, (hz - head.z) / dz));
        if (dz < 0 && head.z + dz * k < -hz) k = Math.min(k, Math.max(0, (-hz - head.z) / dz));

        const kBounds = k;

        // 2. Рельеф: камера не уходит в склон между героем и собой (рядом с подвалом — аналитический объём подвала вместо рельефа)
        const cel = this._cellarNear(head.x, head.z);
        const N = 14;
        for (let i = 1; i <= N; i++) {
            const s = (i / N) * k;
            const py = head.y + dy * s;
            const gh = t.getHeightAt(head.x + dx * s, head.z + dz * s);
            if (cel ? !cel.camOk(head.x + dx * s, py, head.z + dz * s) : py < gh + 0.5) { k = Math.min(k, Math.max(0, ((i - 1) / N) * k)); break; }
        }

        // 3. Крупные скальные модели (грот): луч от головы к камере
        // не прижимаем камеру вплотную к герою (рельеф); скалы — отдельно, ниже
        const kmin = Math.min(1, (cel ? 0.5 : 2.5) / dist);
        if (k < 1) k = Math.min(kBounds, Math.max(k, kmin));

        if (cel && k < 0.85) cam._byModel = true;
        const blockers = this._cameraBlockerModels();
        const dir = { x: dx / dist, y: dy / dist, z: dz / dist };
        // «Толстый» луч: ближняя плоскость камеры 0.5 м и поле зрения широкое, поэтому одного луча мало —
        // камера у стены попадала внутрь камня или давала прозрачные срезы. Проверяем центр и 4 точки вокруг
        // позиции камеры (±0.45 по горизонтали, ±0.28 по вертикали), запас до поверхности 0.8 м.
        if (blockers.length) {
            const hl = Math.hypot(dir.x, dir.z) || 1;
            const rx = dir.z / hl, rz = -dir.x / hl;                 // «вправо» от луча (горизонталь)
            const offs = [[0, 0, 0], [rx * 0.45, 0, rz * 0.45], [-rx * 0.45, 0, -rz * 0.45], [0, 0.28, 0], [0, -0.28, 0]];
            const M = 0.8, p = { x: 0, y: 0, z: 0 }, dd = { x: 0, y: 0, z: 0 };
            for (let i = 0; i < blockers.length; i++) {
                for (let o = 0; o < offs.length; o++) {
                    p.x = dx * k + offs[o][0]; p.y = dy * k + offs[o][1]; p.z = dz * k + offs[o][2];
                    const L = Math.hypot(p.x, p.y, p.z);
                    if (L < 0.05) continue;
                    dd.x = p.x / L; dd.y = p.y / L; dd.z = p.z / L;
                    const d = this._modelRayLimit(blockers[i], head, dd, L);
                    if (d !== null) {
                        const lim = Math.max(0, d - M) / L * k;      // доля исходного (уже ограниченного) отрезка
                        const kn = Math.min(k, Math.max(lim, Math.min(0.55, d * 0.5) / dist));
                        if (kn < k - 1e-4) cam._byModel = true;
                        k = kn;
                    }
                }
            }
        }
        cam.x = head.x + dx * k; cam.y = head.y + dy * k; cam.z = head.z + dz * k;
        const g = t.getHeightAt(cam.x, cam.z) + 0.6;
        if (!cel && cam.y < g) cam.y = g;
        cam._k = k;
        return cam;
    }

    // Камера и крупные твёрдые объекты. Блокирует любой объект сцены, чья модель (THREE.Object3D)
    // попадает в список: модель водопада, грота или любой Object3D, добавленный через addCameraBlocker().
    // Координаты не зашиты — если объект переставить, коллизия переедет вместе с ним.
    _cameraBlockerModels() {
        const out = [];
        if (this.waterfall && this.waterfall.model) out.push(this.waterfall.model);
        if (this.grottos) this.grottos.forEach(g => { if (g.model) out.push(g.model); });
        if (this.cameraBlockers) this.cameraBlockers.forEach(o => { if (o) out.push(o); });
        return out;
    }

    /** Дальность луча от головы без выхода из объёма подвала: шаг 0.2 м, затем деление отрезка пополам (непрерывно, без скачков). */
    _cellarReach(cel, head, dx, dy, dz, r) {
        const st = 0.2;
        let prev = 0, s0 = st;
        if (!cel.camOk(head.x, head.y, head.z)) {
            // Голова героя внутри запретной коробки (стоит под свесом или в запасе 0.5 м у стены здания): камера может выйти
            // из неё вдоль луча, но только если выход близко (≤3 м); иначе луч идёт вглубь здания — дальность 0.
            let ex = -1;
            for (let t = st; t <= 3.0 && t <= r; t += st) if (cel.camOk(head.x + dx * t, head.y + dy * t, head.z + dz * t)) { ex = t; break; }
            if (ex < 0) return 0;
            s0 = ex; prev = ex;
        }
        for (let s = s0; ; s += st) {
            const d = Math.min(s, r);
            if (!cel.camOk(head.x + dx * d, head.y + dy * d, head.z + dz * d)) {
                let lo = prev, hi = d;
                for (let i = 0; i < 7; i++) { const m = (lo + hi) / 2; if (cel.camOk(head.x + dx * m, head.y + dy * m, head.z + dz * m)) lo = m; else hi = m; }
                return lo;
            }
            prev = d;
            if (d >= r) return r;
        }
    }

    /** Камера в подвале: как dungeon.constrainCamera — свободный луч без поправок, иначе поворот/подъём вокруг героя с памятью прошлого варианта. */
    _cellarCamera(cel, cam, head, slide = true) {
        const vx = cam.x - head.x, vy = cam.y - head.y, vz = cam.z - head.z;
        const r = Math.hypot(vx, vy, vz) || 1;
        const direct = this._cellarReach(cel, head, vx / r, vy / r, vz / r, r);
        if (direct >= r - 0.01) { if (slide) this._lastCelCand = -1; return cam; }
        if (!slide) {   // второй проход после сглаживания: только подрезка вдоль луча (без выбора нового варианта — иначе дрожь)
            // не проталкивать камеру на 0.9 м, если до стены/колонны ближе (иначе она оказывается внутри текстур)
            const k = Math.max(0, direct - 0.1) / r;
            cam.x = head.x + vx * k; cam.y = head.y + vy * k; cam.z = head.z + vz * k;
            return cam;
        }
        const yaw0 = Math.atan2(vx, vz), pit0 = Math.asin(Math.max(-1, Math.min(1, vy / r)));
        const dyaws = [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1], dpits = [0, 0.14, 0.28, 0.42, 0.56];
        let bestScore = -1e9, bestD = null, bestIdx = -1, k = 0;
        for (let yi = 0; yi < dyaws.length; yi++) for (let pi = 0; pi < dpits.length; pi++, k++) {
            const yaw = yaw0 + dyaws[yi], pit = Math.min(1.25, pit0 + dpits[pi]), cp = Math.cos(pit);
            const dx = Math.sin(yaw) * cp, dy = Math.sin(pit), dz = Math.cos(yaw) * cp;
            const reach = this._cellarReach(cel, head, dx, dy, dz, r);
            const score = reach - 3.0 * Math.abs(dyaws[yi]) - 2.2 * dpits[pi] + (k === this._lastCelCand ? 0.5 : 0);
            if (score > bestScore) { bestScore = score; bestD = [dx, dy, dz, reach]; bestIdx = k; }
        }
        // Герой вплотную к стене/зданию: все ракурсы ±63° смотрят в препятствие. Пробуем сторону за героем (мягкий штраф за поворот).
        if (bestD[3] < 1.0) {
            let bs = bestScore;
            for (const yawOffset of [1.45, -1.45, 1.8, -1.8, 2.2, -2.2, 2.6, -2.6, Math.PI]) for (const pitchOffset of dpits) {
                const pit = Math.min(1.25, pit0 + pitchOffset), cp = Math.cos(pit), yaw = yaw0 + yawOffset;
                const dx = Math.sin(yaw) * cp, dy = Math.sin(pit), dz = Math.cos(yaw) * cp;
                const reach = this._cellarReach(cel, head, dx, dy, dz, r);
                const score = reach - 0.9 * Math.abs(yawOffset) - 1.1 * pitchOffset;
                if (reach > bestD[3] + 1.5 && score > bs) { bs = score; bestD = [dx, dy, dz, reach]; bestIdx = -1; }
            }
        }
        this._lastCelCand = bestIdx;
        const reach = Math.max(0, bestD[3] - 0.1);   // то же: без принудительных 0.9 м сквозь стену
        cam.x = head.x + bestD[0] * reach; cam.y = head.y + bestD[1] * reach; cam.z = head.z + bestD[2] * reach;
        return cam;
    }

    /** Подвал, рядом с которым сейчас герой (или null): камера проверяется по его объёму, а не по рельефу. */
    _cellarNear(x, z) {
        const cs = this.cellars;
        if (!cs) return null;
        for (let i = 0; i < cs.length; i++) if (cs[i].near(x, z)) return cs[i];
        return null;
    }

    // Регистрация любого другого крупного объекта как препятствия камеры (деревья/кусты не регистрируем).
    addCameraBlocker(obj) {
        if (!this.cameraBlockers) this.cameraBlockers = [];
        if (obj && !this.cameraBlockers.includes(obj)) this.cameraBlockers.push(obj);
    }

    // Расстояние от origin до ближайшей поверхности модели по лучу (двусторонне) или null.
    // Шаг 51: вместо перебора всех треугольников модели (скалы водопада ~40k, грот ~47k → ~2.4 мс на луч)
    // один раз строится сетка-индекс треугольников в мировых координатах; луч идёт по ячейкам сетки (3D DDA)
    // и проверяет только треугольники в них (обычно десятки–сотни). Точность прежняя — это та же геометрия.
    // Индекс пересобирается, если модель сдвинули/масштабировали.
    _modelRayLimit(model, origin, dir, maxDist) {
        const e = model.matrixWorld.elements;
        let c = model.userData._cb;
        // объект переставили — индекс строится заново. Сравнение числами: вызовов до 20 тысяч за кадр, строки (toFixed) здесь стоили 20–50 мс
        if (!c || Math.abs(c.k0 - e[12]) > 0.005 || Math.abs(c.k1 - e[13]) > 0.005 || Math.abs(c.k2 - e[14]) > 0.005 || Math.abs(c.k3 - e[0]) > 0.0005 || Math.abs(c.k4 - e[5]) > 0.0005 || Math.abs(c.k5 - e[2]) > 0.0005) {
            c = model.userData._cb = this._buildRayIndex(model);
            c.k0 = e[12]; c.k1 = e[13]; c.k2 = e[14]; c.k3 = e[0]; c.k4 = e[5]; c.k5 = e[2];
        }
        if (!c.nTri) return null;
        return this._rayIndexHit(c, origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, maxDist + 0.5);
    }

    _buildRayIndex(model) {
        model.updateWorldMatrix(true, true);
        const parts = [];
        let nTri = 0;
        const v = new THREE.Vector3();
        model.traverse((o) => {
            if (!o.isMesh || o.isInstancedMesh || !o.geometry || !o.geometry.attributes.position) return;
            const pos = o.geometry.attributes.position, idx = o.geometry.index;
            const wv = new Float32Array(pos.count * 3);
            for (let i = 0; i < pos.count; i++) {
                v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
                wv[i * 3] = v.x; wv[i * 3 + 1] = v.y; wv[i * 3 + 2] = v.z;
            }
            const n = Math.floor((idx ? idx.count : pos.count) / 3);
            parts.push({ wv, idx, n });
            nTri += n;
        });
        const T = new Float32Array(nTri * 9);
        let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        let w = 0;
        for (const p of parts) {
            for (let t = 0; t < p.n; t++) {
                for (let k = 0; k < 3; k++) {
                    const vi = p.idx ? p.idx.getX(t * 3 + k) : t * 3 + k;
                    const x = p.wv[vi * 3], y = p.wv[vi * 3 + 1], z = p.wv[vi * 3 + 2];
                    T[w++] = x; T[w++] = y; T[w++] = z;
                    if (x < minX) minX = x; if (x > maxX) maxX = x;
                    if (y < minY) minY = y; if (y > maxY) maxY = y;
                    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
                }
            }
        }
        if (!nTri) return { nTri: 0 };
        const ext = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
        const cs = Math.max(0.75, ext / 64);
        const nx = Math.max(1, Math.ceil((maxX - minX) / cs) + 1);
        const ny = Math.max(1, Math.ceil((maxY - minY) / cs) + 1);
        const nz = Math.max(1, Math.ceil((maxZ - minZ) / cs) + 1);
        const nCells = nx * ny * nz;
        const cellOf = (x, mn, n) => Math.max(0, Math.min(n - 1, Math.floor((x - mn) / cs)));
        const counts = new Uint32Array(nCells + 1);
        const range = new Int32Array(nTri * 6);
        for (let t = 0; t < nTri; t++) {
            const b = t * 9;
            const x0 = Math.min(T[b], T[b + 3], T[b + 6]), x1 = Math.max(T[b], T[b + 3], T[b + 6]);
            const y0 = Math.min(T[b + 1], T[b + 4], T[b + 7]), y1 = Math.max(T[b + 1], T[b + 4], T[b + 7]);
            const z0 = Math.min(T[b + 2], T[b + 5], T[b + 8]), z1 = Math.max(T[b + 2], T[b + 5], T[b + 8]);
            const r = t * 6;
            range[r] = cellOf(x0, minX, nx); range[r + 1] = cellOf(x1, minX, nx);
            range[r + 2] = cellOf(y0, minY, ny); range[r + 3] = cellOf(y1, minY, ny);
            range[r + 4] = cellOf(z0, minZ, nz); range[r + 5] = cellOf(z1, minZ, nz);
            for (let k = range[r + 4]; k <= range[r + 5]; k++)
                for (let j = range[r + 2]; j <= range[r + 3]; j++)
                    for (let i = range[r]; i <= range[r + 1]; i++) counts[(k * ny + j) * nx + i + 1]++;
        }
        for (let i = 0; i < nCells; i++) counts[i + 1] += counts[i];
        const start = counts;                       // start[cell]..start[cell+1]
        const fill = new Uint32Array(nCells);
        const items = new Uint32Array(start[nCells]);
        for (let t = 0; t < nTri; t++) {
            const r = t * 6;
            for (let k = range[r + 4]; k <= range[r + 5]; k++)
                for (let j = range[r + 2]; j <= range[r + 3]; j++)
                    for (let i = range[r]; i <= range[r + 1]; i++) {
                        const cell = (k * ny + j) * nx + i;
                        items[start[cell] + fill[cell]++] = t;
                    }
        }
        return {
            nTri, T, start, items, cs, nx, ny, nz,
            minX, minY, minZ, maxX: minX + nx * cs, maxY: minY + ny * cs, maxZ: minZ + nz * cs,
            stamp: new Uint32Array(nTri), query: 0
        };
    }

    // Ближайшее пересечение луча (dir — единичный) с треугольниками индекса на [0, maxT] или null.
    _rayIndexHit(c, ox, oy, oz, dx, dy, dz, maxT) {
        // отсечение по коробке сетки
        let t0 = 0, t1 = maxT;
        const slab = (o, d, mn, mx) => {
            if (Math.abs(d) < 1e-12) return o >= mn && o <= mx;
            let a = (mn - o) / d, b = (mx - o) / d;
            if (a > b) { const s = a; a = b; b = s; }
            if (a > t0) t0 = a; if (b < t1) t1 = b;
            return t0 <= t1;
        };
        if (!slab(ox, dx, c.minX, c.maxX) || !slab(oy, dy, c.minY, c.maxY) || !slab(oz, dz, c.minZ, c.maxZ)) return null;
        const cs = c.cs, nx = c.nx, ny = c.ny, nz = c.nz, T = c.T;
        const ts = t0 + 1e-6;
        let i = Math.max(0, Math.min(nx - 1, Math.floor((ox + dx * ts - c.minX) / cs)));
        let j = Math.max(0, Math.min(ny - 1, Math.floor((oy + dy * ts - c.minY) / cs)));
        let k = Math.max(0, Math.min(nz - 1, Math.floor((oz + dz * ts - c.minZ) / cs)));
        const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
        const INF = Infinity;
        let tMx = Math.abs(dx) < 1e-12 ? INF : (c.minX + (i + (dx > 0 ? 1 : 0)) * cs - ox) / dx;
        let tMy = Math.abs(dy) < 1e-12 ? INF : (c.minY + (j + (dy > 0 ? 1 : 0)) * cs - oy) / dy;
        let tMz = Math.abs(dz) < 1e-12 ? INF : (c.minZ + (k + (dz > 0 ? 1 : 0)) * cs - oz) / dz;
        const tDx = Math.abs(dx) < 1e-12 ? INF : cs / Math.abs(dx);
        const tDy = Math.abs(dy) < 1e-12 ? INF : cs / Math.abs(dy);
        const tDz = Math.abs(dz) < 1e-12 ? INF : cs / Math.abs(dz);
        const q = ++c.query;
        if (q >= 0xfffffff0) { c.stamp.fill(0); c.query = 1; }
        const qq = c.query;
        let best = INF;
        for (let guard = 0; guard < 4096; guard++) {
            const cell = (k * ny + j) * nx + i;
            for (let p = c.start[cell], pe = c.start[cell + 1]; p < pe; p++) {
                const t = c.items[p];
                if (c.stamp[t] === qq) continue;
                c.stamp[t] = qq;
                const b = t * 9;
                const ax = T[b], ay = T[b + 1], az = T[b + 2];
                const e1x = T[b + 3] - ax, e1y = T[b + 4] - ay, e1z = T[b + 5] - az;
                const e2x = T[b + 6] - ax, e2y = T[b + 7] - ay, e2z = T[b + 8] - az;
                const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
                const det = e1x * px + e1y * py + e1z * pz;
                if (det > -1e-12 && det < 1e-12) continue;
                const inv = 1 / det;
                const s0 = ox - ax, s1 = oy - ay, s2 = oz - az;
                const u = (s0 * px + s1 * py + s2 * pz) * inv;
                if (u < 0 || u > 1) continue;
                const qx = s1 * e1z - s2 * e1y, qy = s2 * e1x - s0 * e1z, qz = s0 * e1y - s1 * e1x;
                const vv = (dx * qx + dy * qy + dz * qz) * inv;
                if (vv < 0 || u + vv > 1) continue;
                const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
                if (tt > 1e-6 && tt < best && tt <= maxT) best = tt;
            }
            const tExit = Math.min(tMx, tMy, tMz);
            if (best <= tExit || tExit > t1) break;
            if (tMx <= tMy && tMx <= tMz) { i += sx; if (i < 0 || i >= nx) break; tMx += tDx; }
            else if (tMy <= tMz) { j += sy; if (j < 0 || j >= ny) break; tMy += tDy; }
            else { k += sz; if (k < 0 || k >= nz) break; tMz += tDz; }
        }
        return best < INF ? best : null;
    }

    updateHUD() {
        if (this.coordsEl && this.character) {
            const p = this.character.position;
            const name = this.currentCharacterConfig ? this.currentCharacterConfig.name : '';
            const showCharacterName = !document.body.classList.contains('touch-ui');
            const text = `${showCharacterName && name ? name + '  ' : ''}X: ${p.x.toFixed(1)} | Z: ${p.z.toFixed(1)}`;
            if (this._hudCoordsText !== text) {
                this._hudCoordsText = text;
                this.coordsEl.textContent = text;
            }
        }

        // Update compass needle orientation (pointing North)
        const needle = this._compassNeedleEl || (this._compassNeedleEl = document.getElementById('compass-needle'));
        if (needle) {
            const degStr = (-(this.cameraAngle) * (180 / Math.PI)).toFixed(1);
            if (this._compassDegStr !== degStr) {
                this._compassDegStr = degStr;
                needle.style.transform = `rotate(${degStr}deg)`;
            }
        }
    }

    /**
     * FPS counter — off by default, remembered in localStorage (see the Settings
     * toggle in setupEvents()); reflects the real render-loop rate, so it
     * deliberately keeps ticking even while paused (rAF still fires then),
     * unlike gameplay timers which must freeze — same "bookkeeping, not
     * simulation" exemption as the autosave heartbeat (see AUTOSAVE_INTERVAL_MS).
     */
    updateFPS(delta) {
        if (!this.fpsCounterEnabled || !this.fpsEl) return;
        const instant = delta > 0 ? 1 / delta : 0;
        this._fpsSmoothed = this._fpsSmoothed === undefined ? instant : this._fpsSmoothed * 0.9 + instant * 0.1;
        this._fpsAccum = (this._fpsAccum || 0) + delta;
        if (this._fpsAccum >= 0.25) {
            this._fpsAccum = 0;
            const inf = this.renderer && this.renderer.info;
            const extra = inf ? ' | calls ' + inf.render.calls + ' | tri ' + Math.round(inf.render.triangles / 1000) + 'k' : '';
            const G = window.GFX;
            this.fpsEl.textContent = Math.round(this._fpsSmoothed) + ' FPS' + extra +
                (G ? ' | ' + G.tier + ' dpr ' + this.renderer.getPixelRatio() + ' cap ' + G.fpsCap : '') + (window.AveloraLag && !this.isPaused ? window.AveloraLag.short() : '');
        }
    }

    /**
     * Виньетка рисуется внутри WebGL (один полноэкранный треугольник поверх кадра), а не HTML-слоем
     * с mix-blend-mode: в Firefox композитинг HTML над WebGL-канвасом стоил ~13 пунктов GPU.
     * Отключение: GFX.vignette = false (профиль low) или ?novig=1 (если раскомментирован блок в gfx_profile.js).
     */
    createVignette() {
        this.vigScene = new THREE.Scene();
        this.vigCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        const mat = new THREE.ShaderMaterial({
            transparent: true, depthTest: false, depthWrite: false,
            vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
            fragmentShader: [
                'varying vec2 vUv;',
                'void main(){',
                '  vec2 d = (vUv - 0.5) * vec2(1.0, 0.85);',
                '  float r = length(d) * 1.45;',
                '  float a = smoothstep(0.55, 1.15, r);',
                '  vec3 col = mix(vec3(0.07, 0.055, 0.04), vec3(0.03, 0.024, 0.016), a);',
                '  gl_FragColor = vec4(col, a * 0.55);',
                '}'
            ].join('\n')
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
        this.vignetteMesh = new THREE.Mesh(geo, mat);
        this.vignetteMesh.frustumCulled = false;
        this.vigScene.add(this.vignetteMesh);
    }

    /** Кадр: сцена + (опционально) виньетка поверх. Единая точка для всех renderer.render в animate(). */
    drawFrame() {
        if (this.isCharacterSelectOpen && this.csScene) this.renderer.render(this.csScene, this.csCamera);
        else this.renderer.render(this.scene, this.camera);
        const G = window.GFX;
        if (this.vignetteMesh && G && G.vignette !== false && !G.noVig) {
            const r = this.renderer;
            const info = r.info.autoReset;
            r.info.autoReset = false;            // без сброса счётчика: виньетка добавит +1 call/+1 tri
            r.autoClear = false;
            r.render(this.vigScene, this.vigCam);
            r.autoClear = true;
            r.info.autoReset = info;
        }
    }

    animate() {
        requestAnimationFrame(this.animate);

        // Лимит кадров (GFX.fpsCap, 0 = без лимита): без него на мониторах 120+ Гц GPU рисует 100+ FPS и висит на 80-95%.
        // Расписание: каждый показанный кадр сдвигает _nextFrameAt ровно на 1000/fpsCap, поэтому средний FPS равен лимиту
        // на любой частоте монитора (75/144/165 Гц и т.д.); допуск 3 мс только сглаживает дрожание rAF и не накапливается.
        // Пропущенный кадр не трогает clock, поэтому delta копится и скорость симуляции не меняется.
        if ((!this.isPaused || this.isCharacterSelectOpen) && window.GFX && window.GFX.fpsCap > 0) {
            const nowMs = performance.now();
            const minMs = 1000 / window.GFX.fpsCap;
            if (this._capMs !== minMs) { this._capMs = minMs; this._nextFrameAt = 0; }   // смена профиля — расписание заново
            if (nowMs < (this._nextFrameAt || 0) - 3) return;
            this._nextFrameAt = (nowMs > (this._nextFrameAt || 0) + minMs) ? nowMs + minMs : this._nextFrameAt + minMs;   // после паузы/лага — без «догоняющей» серии кадров
        }

        const delta = Math.min(this.clock.getDelta(), 0.1);
        this.updateFPS(delta);

        // LIVE 3D CHARACTER PREVIEW: updates idle animation in real time
        if (this.isCharacterSelectOpen) {
            if (this.csMixer) this.csMixer.update(delta);
            this.updateCharSelectFx(delta);
            this.drawFrame();
            return;
        }

        // PAUSED: freeze all simulation (movement, animations, water, wind,
        // particles, markers, camera, timers). Only redraw the frozen frame
        // when the canvas was cleared (window resize).
        if (this.isPaused) {
            if (window.AveloraLag) window.AveloraLag.reset();
            if (this.needsRender) {
                this.drawFrame();
                this.needsRender = false;
            }
            return;
        }
        this.needsRender = false;

        // LOADING A LOCATION: simulation frozen, just draw (the loading screen covers it)
        if (this.isTransitioning) {
            this.drawFrame();
            return;
        }

        const lag = this.fpsCounterEnabled ? window.AveloraLag : null;   // журнал просадок (lag_log.js), только при включённом счётчике FPS
        const t0 = lag ? performance.now() : 0;
        this.simulate(delta);
        const t1 = lag ? performance.now() : 0;

        // Render scene
        if (window.AveloraWarm) window.AveloraWarm.tick(this);
        this.drawFrame();
        if (lag) lag.frame(this, t0, t1 - t0, performance.now() - t1);
    }

    /**
     * One step of game simulation (everything except drawing). animate() calls it
     * once per frame with the real, clamped delta; debugAdvance() (tests) calls it
     * repeatedly with a fixed step to fast-forward on slow headless GPUs.
     */
    /**
     * Глобальная защита от падения за край (одинакова для всех локаций, ничего настраивать в новой локации не нужно).
     * Навигационная сетка уже блокирует полосу у края (AVELORA_EDGE_MARGIN), но толчок, телепорт или «стою в закрытой клетке»
     * обходят сетку — поэтому каждый кадр координаты героя и существ принудительно зажимаются в границы карты.
     * Подземелья пропускаются (у них свои стены). Прячущийся вдали край мира за горами/террейном-юбкой не виден.
     */
    enforceWorldBounds() {
        const t = this.terrain;
        if (!t || t.halfX === undefined || (this.location && this.location.isDungeon)) return;
        const m = window.AVELORA_EDGE_MARGIN || 2.0;
        const hx = t.halfX - m, hz = t.halfZ - m;
        const ch = this.character;
        if (ch && ch.position) {
            const p = ch.position;
            if (p.x > hx) p.x = hx; else if (p.x < -hx) p.x = -hx;
            if (p.z > hz) p.z = hz; else if (p.z < -hz) p.z = -hz;
        }
        const cr = this.creatures && this.creatures.list;
        if (cr) {
            for (let i = 0; i < cr.length; i++) {
                const r = cr[i];
                if (!(r.x > hx || r.x < -hx || r.z > hz || r.z < -hz)) continue;
                r.x = Math.max(-hx, Math.min(hx, r.x)); r.z = Math.max(-hz, Math.min(hz, r.z));
                if (r.kbT) r.kbT = 0;   // толчок упёрся в край
                if (r.group && r.group.position) r.group.position.x = r.x, r.group.position.z = r.z;
            }
        }
    }

    simulate(delta) {
        // Advance game time & fire due game timers
        this.gameTime += delta;
        if (this.gameState) this.gameState.playTime += delta; // played time: respawn / regrow clock
        this.updateTimers();

        // Update systems
        if (this.character) {
            this.updateDirectMove(delta);
            this.updateFpAim(delta);   // first person: direct movement (no-op in third person)
            this.character.update(delta);   // incl. the procedural swing / death pose overlay
        }
        if (this.combat) this.combat.update(delta);       // melee engagement, pending hits, HP regen
        if (this.autoPlay) this.autoPlay.update(delta);     // auto-combat & auto-quest
        if (this.hero) this.hero.update(delta);           // mana regeneration
        if (this.creatures) this.creatures.update(delta); // AI, animation, corpses, respawns
        if (this.companion) this.companion.update(delta); // спутник героя
        if (this.harvest) this.harvest.update(delta);     // chips, shakes, falling trees, regrow
        if (this.water) {
            this.water.update(delta);
        }
        if (this.waterfall) {
            this.waterfall.update(delta);
        }
        if (this.town && this.town.update) this.town.update(delta);   // town.js: вода фонтана (время шейдеров)
        if (this.grottos && this.grottos.length) {
            this.grottos.forEach(g => g.update(delta));
        }
        if (this.dungeon) {
            this.dungeon.update(delta, this.gameTime, this.character ? this.character.position : null);
            const dgc = this.location && this.location.dungeon;
            if (this.dungeon.setGuardians && dgc && dgc.guardians && this.gameState) {   // печать врат босса: хранители убиты?
                this._guardT = (this._guardT || 0) - delta;
                if (this._guardT <= 0) { this._guardT = 0.4; this.dungeon.setGuardians(dgc.guardians.map(gd => this.gameState.getKilled(this.location.id, gd.id) !== null)); }
            }
        }
        if (this.cellars && this.cellars.length && this.character) {
            for (let i = 0; i < this.cellars.length; i++) this.cellars[i].update(delta, this.character.position);
        }
        if (this.environment) {
            this.environment.update(delta, this.character ? this.character.position : null);
        }
        if (this.worldObjects) this.worldObjects.update(delta); // auto-pickup on arrival
        if (this.weather) this.weather.update(delta, this.camera, this.character ? this.character.position : null, this.renderer);
        if (this.building) this.building.update(delta);         // placement ghost, roof fade near/inside buildings
        if (this.mount) this.mount.update(delta);               // mounts: riding, animation sync, terrain tilt
        this.enforceWorldBounds();                              // жёсткая защита от выхода за край карты (герой и все существа)
        if (this.skills) this.skills.update(delta);             // casts, projectiles, VFX
        if (this.ui) this.ui.update(delta);                     // cooldown sweeps, floating texts

        // Update click markers
        for (let i = this.clickMarkers.length - 1; i >= 0; i--) {
            const m = this.clickMarkers[i];
            m.age += delta;
            const progress = m.age / m.maxAge;
            if (progress >= 1.0) {
                this.scene.remove(m.mesh);
                m.mesh.geometry.dispose();
                m.mesh.material.dispose();
                this.clickMarkers.splice(i, 1);
            } else {
                const s = 1.0 + progress * 0.9;
                m.mesh.scale.set(s, s, s);
                m.mesh.material.opacity = (1.0 - progress) * 0.9;
            }
        }

        // Location exits (may start a location change)
        this.updateDungeonPortals();
        this.updateExits(delta);
        this.updateGridDebug();

        // Update camera and HUD
        this.updateCameraPosition(false, delta);
        if (this.creatures && this.creatures.cullToCamera) this.creatures.cullToCamera(this.camera);   // существа вне кадра не рисуются
        if (this.worldObjects && this.worldObjects.cullNpcs) this.worldObjects.cullNpcs(this.camera);   // персонажи тоже
        this.updateHUD();
        this.updateWorldLabels();
    }

    // ---------------------------------------------------------------
    // Test / debug hooks (headless tests run SwiftShader at ~1 FPS)
    // ---------------------------------------------------------------
    /**
     * Fast-forwards `seconds` of game simulation in fixed `step`s without
     * drawing, then draws once. Respects pause/loading (returns false then).
     */
    debugAdvance(seconds, step) {
        if (this.isPaused || this.isTransitioning || !this.isReady) return false;
        const dt = step || 1 / 30;
        let left = seconds;
        while (left > 1e-6 && !this.isTransitioning && !this.isPaused) {
            const d = Math.min(dt, left);
            this.simulate(d);
            left -= d;
        }
        this.clock.getDelta();
        this.renderer.render(this.scene, this.camera);
        return true;
    }

    /** Adds played time (respawn / regrow clock) and runs the checks right away. */
    debugAddPlayTime(seconds) {
        if (!this.gameState) return;
        this.gameState.playTime += seconds;
        if (this.creatures) this.creatures.checkRespawns();
        if (this.harvest) this.harvest.checkRegrow();
        this.gameState.save();
    }
}

// Launch on page load
window.addEventListener('DOMContentLoaded', () => {
    window.game = new AveloraGame();
});
