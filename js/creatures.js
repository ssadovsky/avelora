/**
 * Avelora — Creatures: spawning, AI, animation, damage, death & respawn
 *
 * Definitions: `window.GAME_CONTENT.creatures` (content/creatures/<id>/creature.json,
 * field reference in content/README.md). Spawns: world_data.js per location
 *
 *   creatures: [{ id, type, x, z, r? }]     // id = unique per location (persistence key)
 *
 * MODEL: `modelKey` (content/creatures/<id>/model.glb) is parsed ONCE per type per
 * location and cloned per spawn with a skinned-mesh clone (three r128 ships no
 * SkeletonUtils: cloneSkinned() below rebinds each clone's skeleton to its own
 * cloned bones). Materials are cloned per instance (the red hit-flash is per
 * creature); geometry/textures stay shared. Convention: faces +Z, origin on the
 * ground, meters; clips `Idle`, `Walk`, `Run`, `Attack` (hit at ~45% of the clip),
 * `Hit`, `Death` (last frame = corpse). A missing model -> a neutral body+head
 * fallback; a missing clip -> a small procedural bob / lunge / tilt / roll.
 *
 * AI states: idle -> wander (pauses, within wanderRadius of home, walkSpeed)
 *   `aggressive`: player alive within aggroRadius -> chase (runSpeed) -> attack
 *   `retaliate`:  ignores the player until damaged, then chases/attacks
 *   leash: farther than leashRadius from home, or the player died -> return home
 *   ("evading": immune, doesn't re-aggro), full heal on arrival.
 * Movement: terrain height; direct steering while the nav grid has line of sight
 * to the goal (checked every LOS_INTERVAL), otherwise the A* pathfinder
 * (re-path at most every REPATH_INTERVAL). Heading turns smoothly.
 *
 * DEATH: Death clip, the corpse stays CORPSE_TIME s, sinks, is removed. The kill
 * is persisted per character (game_state.js `killed[loc][id] = playTime`); after
 * `respawnMinutes` of PLAYED time the creature respawns at home (checked every
 * RESPAWN_CHECK s and whenever the location is (re)built).
 *
 * Hover/click/Spark use an invisible generous proxy cylinder (hitRadius) per
 * creature, like item piles. Everything lives under game.locationRoot; dispose()
 * on teardown. Only update(delta) moves anything -> frozen while paused.
 * Per-frame path allocates nothing (scratch vectors), except the occasional
 * A* re-path.
 */
(function () {
    'use strict';

    const PLAYER_RADIUS = 0.35;     // m — reach is measured to the player's body, not its centre
    const REPATH_INTERVAL = 0.5;    // s — A* at most this often per creature
    const LOS_INTERVAL = 0.25;      // s — nav-grid line-of-sight re-check
    const CORPSE_TIME = 8;          // s the corpse lies before sinking
    const SINK_TIME = 1.6;          // s to sink into the ground
    const RESPAWN_CHECK = 2;        // s between respawn checks (game time)
    const CREATURE_DRAW_DIST = 1e6;  // м: дальше существо не рисуется. Сейчас без ограничения (появление волка на бегу раздражало); можно вернуть ~80–150 для слабых устройств
    const CREATURE_SHADOW_DIST = 40; // м: тень существа только вблизи
    const CREATURE_LOD_DIST = 40;    // м: дальше — лёгкая модель <modelKey>_far (content/creatures/<id>/model_far.glb), если она есть; та же дальность, что у тени — у дальней тени нет
    const HIT_FLASH = 0.22;         // s red emissive flash
    const HIT_CLIP_GAP = 0.7;       // s — don't restart the Hit clip more often than this
    const FADE = 0.2;               // s clip cross-fade
    const HP_BAR_SHOW = 4;          // s the HP bar stays after the last hit (then only while damaged & targeted/hovered)
    const SPAWN_GROW = 0.6;         // s scale-in on (re)spawn
    const TURN_RATE = 9;            // 1/s heading ease

    // -----------------------------------------------------------------
    // Skinned clone (equivalent of three's SkeletonUtils.clone, r128)
    // -----------------------------------------------------------------
    function parallelTraverse(a, b, cb) {
        cb(a, b);
        for (let i = 0; i < a.children.length; i++) parallelTraverse(a.children[i], b.children[i], cb);
    }

    function cloneSkinned(source) {
        const srcOf = new Map(), cloneOf = new Map();
        const clone = source.clone();
        parallelTraverse(source, clone, (s, c) => { srcOf.set(c, s); cloneOf.set(s, c); });
        clone.traverse(node => {
            if (!node.isSkinnedMesh) return;
            const src = srcOf.get(node);
            const bones = src.skeleton.bones.map(b => cloneOf.get(b));
            node.skeleton = new THREE.Skeleton(bones, src.skeleton.boneInverses);
            node.bind(node.skeleton, src.bindMatrix);
        });
        return clone;
    }

    // Существа, у которых клип Idle — одна застывшая поза (напр. магмовый голем: последняя поза «Arise», руки хватают воздух).
    // Для них Idle собирается из Walk: средняя поза за цикл шага = спокойная стойка, плюс медленное «дыхание» корпуса и рук.
    // Включается списком ниже или полем creature.json "idleFromWalk": true.
    const IDLE_FROM_WALK = { magma_golem: true };
    function synthIdleFromWalk(type, def, clips) {
        if (!clips || !(IDLE_FROM_WALK[type] || (def && def.idleFromWalk))) return clips;
        const walk = findClip(clips, 'Walk'); if (!walk) return clips;
        const DUR = 4.0, T = [0, 1, 2, 3, 4], tracks = [];
        const qA = new THREE.Quaternion(), qB = new THREE.Quaternion(), ax = new THREE.Vector3();
        walk.tracks.forEach(tr => {
            const v = tr.values, n = tr.times.length, name = tr.name;
            if (/\.quaternion$/.test(name)) {
                // средний кватернион за цикл (со сведением знаков)
                let x = 0, y = 0, z = 0, w = 0;
                for (let i = 0; i < n; i++) { const s = (v[i * 4] * v[0] + v[i * 4 + 1] * v[1] + v[i * 4 + 2] * v[2] + v[i * 4 + 3] * v[3]) < 0 ? -1 : 1; x += v[i * 4] * s; y += v[i * 4 + 1] * s; z += v[i * 4 + 2] * s; w += v[i * 4 + 3] * s; }
                qA.set(x, y, z, w).normalize();
                // «дыхание»: корпус чуть наклоняется, плечи и руки покачиваются, голова медленно ведёт
                let amp = 0, phase = 0; ax.set(1, 0, 0);
                if (/Spine2|Spine1|chest/i.test(name)) amp = 0.022; else if (/Spine|spine/i.test(name)) amp = 0.012;
                else if (/Shoulder/i.test(name)) { amp = 0.02; ax.set(0, 0, 1); }
                else if (/ForeArm/i.test(name)) { amp = 0.03; phase = 0.6; }
                else if (/Arm/i.test(name)) { amp = 0.025; phase = 0.3; ax.set(0, 0, 1); }
                else if (/Head$|Neck/i.test(name)) { amp = 0.02; phase = 1.3; ax.set(0, 1, 0); }
                const out = [];
                T.forEach(t => { const a = amp * Math.sin(t / DUR * Math.PI * 2 + phase); qB.setFromAxisAngle(ax, a); qB.premultiply(qA); out.push(qB.x, qB.y, qB.z, qB.w); });
                tracks.push(new THREE.QuaternionKeyframeTrack(name, T, out));
            } else if (/\.(position|scale)$/.test(name)) {
                const m = [0, 0, 0]; for (let i = 0; i < n; i++) { m[0] += v[i * 3]; m[1] += v[i * 3 + 1]; m[2] += v[i * 3 + 2]; } m[0] /= n; m[1] /= n; m[2] /= n;
                const out = []; T.forEach(() => out.push(m[0], m[1], m[2]));
                tracks.push(new THREE.VectorKeyframeTrack(name, T, out));
            }
        });
        const idle = new THREE.AnimationClip('Idle', DUR, tracks);
        return clips.filter(c => c !== findClip(clips, 'Idle')).concat([idle]);
    }

    // Летуны на «спецификационном» риге (кости wing_L/R_0..3, leg_*, tail_*): ходьба по земле у них выглядит неестественно
    // (пепельная гарпия — это летучая мышь с короткими лапами: лапы под брюхом почти не видны, тело «скользит»).
    // Для таких существ Idle / Walk / Run собираются заново как полёт: взмахи крыльев с запаздыванием к кончикам, лапы поджаты,
    // хвост волной, в погоне корпус наклонён вперёд. Высота полёта — flyHeight (см. applyFlightDefs).
    const FLIGHT = { ash_harpy: { flyHeight: 1.15, flap: 1.0 }, lava_bat: { flyHeight: 1.0, flap: 1.0 } };
    function applyFlightDefs(defs) { if (!defs) return; Object.keys(FLIGHT).forEach(k => { if (defs[k] && !defs[k].flyHeight) defs[k].flyHeight = FLIGHT[k].flyHeight; }); }
    function synthFlight(type, scene, clips) {
        const F = FLIGHT[type]; if (!F || !scene || !clips) return clips;
        const bones = {}; scene.traverse(o => { if (o.isBone || /^(wing|leg|tail)_|^(pelvis|chest|neck|head|spine_1)$/.test(o.name)) bones[o.name] = o; });
        if (!bones.wing_L_0 || !bones.wing_R_0) return clips;
        const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1), q = new THREE.Quaternion(), q2 = new THREE.Quaternion();
        const make = (name, dur, amp, pitch, tuck) => {
            const N = 16, T = []; for (let i = 0; i <= N; i++) T.push(dur * i / N);
            const tracks = [];
            const rot = (bone, fn) => { const b = bones[bone]; if (!b) return; const out = []; T.forEach(t => { const r = fn(t / dur * Math.PI * 2); q.setFromAxisAngle(r[0], r[1]); if (r[2]) { q2.setFromAxisAngle(r[2], r[3]); q.multiply(q2); } q.multiply(b.quaternion); out.push(q.x, q.y, q.z, q.w); }); tracks.push(new THREE.QuaternionKeyframeTrack(bone + '.quaternion', T, out)); };
            const WA = [0.60, 0.36, 0.30, 0.24], lag = 0.55;
            for (let k = 0; k < 4; k++) {
                // взмах: вниз быстрее, вверх медленнее (sin со сдвигом), кончики запаздывают; лёгкий постоянный подъём крыла
                const f = ph => Math.sin(ph - k * lag) + 0.22 * Math.sin(2 * (ph - k * lag));
                rot('wing_L_' + k, ph => [Z, (WA[k] * f(ph) + (k === 0 ? 0.10 : 0)) * amp * F.flap]);
                rot('wing_R_' + k, ph => [Z, -(WA[k] * f(ph) + (k === 0 ? 0.10 : 0)) * amp * F.flap]);
            }
            ['FL', 'FR', 'BL', 'BR'].forEach((s, i) => {
                const back = (s[0] === 'B') ? 1 : 0.7;
                rot('leg_' + s + '_0', ph => [X, tuck * back + 0.06 * Math.sin(ph + i)]);
                rot('leg_' + s + '_1', ph => [X, -tuck * 1.3 * back + 0.05 * Math.sin(ph + i + 1)]);
            });
            rot('tail_0', ph => [X, 0.05 * Math.sin(ph + 0.4) - pitch * 0.4]);
            rot('tail_1', ph => [X, 0.10 * Math.sin(ph - 0.3)]);
            rot('tail_2', ph => [X, 0.16 * Math.sin(ph - 1.0)]);
            rot('pelvis', ph => [X, pitch + 0.03 * Math.sin(ph + 1.2)]);
            rot('chest', ph => [X, 0.05 * Math.sin(ph + 2.0)]);
            rot('neck', ph => [X, -pitch * 0.6 + 0.03 * Math.sin(ph + 2.4)]);
            const pv = bones.pelvis; if (pv) { const out = []; T.forEach(t => out.push(pv.position.x, pv.position.y - 0.05 * amp * Math.sin(t / dur * Math.PI * 2 + 0.6), pv.position.z)); tracks.push(new THREE.VectorKeyframeTrack('pelvis.position', T, out)); }
            return new THREE.AnimationClip(name, dur, tracks);
        };
        const made = { Idle: make('Idle', 0.95, 0.85, 0.0, 0.5), Walk: make('Walk', 0.80, 1.0, 0.12, 0.6), Run: make('Run', 0.52, 1.25, 0.30, 0.75) };
        return clips.filter(c => !made[c.name]).concat(Object.values(made));
    }

    function findClip(clips, name) {
        const lower = name.toLowerCase();
        return clips.find(c => c.name === name)
            || clips.find(c => c.name.toLowerCase().endsWith('|' + lower))
            || clips.find(c => c.name.toLowerCase() === lower)
            || null;
    }

    /* LEVEL-HELPERS-BEGIN */
    /**
     * Mob level in a dungeon: tier = step * floor((hero level + offset) / step), clamped to the dungeon's
     * minLevel / maxLevel (location.dungeon). With step 5, offset 1: hero 5-8 -> 5, 9-13 -> 10, 14-18 -> 15, 19-23 -> 20 ...
     */
    function dungeonMobLevel(heroLvl, scaling, dg) {
        const s = scaling || {}, d = dg || {};
        const step = Math.max(1, Number(s.step) || 5);
        const off = Number.isFinite(Number(s.offset)) ? Number(s.offset) : 1;
        const minL = d.minLevel !== undefined ? Number(d.minLevel) : (s.minLevel !== undefined ? Number(s.minLevel) : 5);
        const maxL = d.maxLevel !== undefined ? Number(d.maxLevel) : Infinity;
        const tier = step * Math.floor(((Number(heroLvl) || 1) + off) / step);
        return Math.max(minL, Math.min(Math.max(minL, maxL), tier));
    }

    /** creature.json lootTiers { "5": [rolls], "10": [rolls] }: rolls of the highest tier key <= level (or null). */
    function pickLootTier(tiers, level) {
        if (!tiers || typeof tiers !== 'object') return null;
        let best = -1;
        Object.keys(tiers).forEach(k => { const n = Number(k); if (Number.isFinite(n) && n <= level && n > best) best = n; });
        return best < 0 ? null : (Array.isArray(tiers[best]) ? tiers[best] : null);
    }
    /* LEVEL-HELPERS-END */

    const _v = new THREE.Vector3();

    class AveloraCreatures {
        constructor(game, location) {
            this.game = game;
            this.location = location;
            this.root = game.locationRoot;
            this.terrain = game.terrain;
            this.pathfinder = game.pathfinder;
            this.list = [];              // every spawn record (alive, dead or waiting to respawn)
            this.proxies = [];           // proxy meshes of ALIVE creatures (raycast)
            this.templates = {};         // type -> Promise<{scene, clips, height}>
            this.proxyGeos = {};         // type -> CylinderGeometry
            this.hovered = null;
            this.respawnTimer = RESPAWN_CHECK;
            this.disposed = false;
            this.labelsEl = document.getElementById('world-labels');

            this.onSkillImpact = (e) => this.applySplash(e.detail);
            window.addEventListener('game:skillImpact', this.onSkillImpact);

            const jobs = [];
            // Dungeon reset: the boss was killed and the hero LEFT the dungeon (killed['__exit'] = playTime of leaving,
            // set in main.js teardownLocation) more than resetSeconds ago => every kill is forgotten, boss included.
            const dg = location.dungeon;
            if (dg && dg.bossId && this.state) {
                // a boss kill without the '__cleared' mark is a leftover of an older version/test run: forget it
                if (this.state.getKilled(location.id, dg.bossId) !== null && this.state.getKilled(location.id, '__cleared') === null) {
                    this.state.clearKilled(location.id, dg.bossId);
                    this.state.clearKilled(location.id, '__exit');
                }
                const bt = this.state.getKilled(location.id, dg.bossId);
                const lt = this.state.getKilled(location.id, '__exit');
                const el = Date.now() / 1000 - lt;   // wall-clock seconds since the hero left (also while the game was closed)
                if (bt !== null && lt !== null && (el < 0 || el >= (dg.resetSeconds || 60))) {
                    (location.creatures || []).forEach(sp => this.state.clearKilled(location.id, sp.id));
                    this.state.clearKilled(location.id, '__exit');
                    this.state.clearKilled(location.id, '__cleared');
                }
            }
            const spPos = (game && game.pendingSpawn) || (location.spawns && location.spawns.default) || location.playerSpawn || { x: 0, z: 0 };
            const sx = spPos.x || 0, sz = spPos.z || 0;
            const farRecs = [];
            (location.creatures || []).forEach(sp => {
                const def = this.def(sp.type);
                if (!def || !sp.id) {
                    console.warn(`[Avelora] location "${location.id}": bad creature spawn`, sp);
                    return;
                }
                if (def.modelKey && window.AveloraAssets && window.AveloraAssets.markUsed) {
                    window.AveloraAssets.markUsed(def.modelKey);
                }
                const rec = this.makeRecord(sp, def);
                this.list.push(rec);
                if (this.state && this.state.isSlain(location.id, sp.id)) { rec.state = 'gone'; rec.slain = true; return; } // killed for good by a quest
                const killedAt = this.state ? this.state.getKilled(location.id, sp.id) : null;
                if (location.isDungeon) {
                    // В подземелье индивидуального респавна нет:
                    // убитые мобы не воскресают, пока весь данж не будет сброшен после победы над боссом и выхода
                    if (killedAt !== null) {
                        rec.state = 'gone';
                        return;
                    }
                } else {
                    const now = Math.floor(Date.now() / 1000);
                    const deathTime = (killedAt !== null && killedAt < 1e9) ? (now - Math.max(0, this.playTime - killedAt)) : killedAt;
                    if (killedAt !== null && (now - deathTime < this.respawnSeconds(def))) {
                        rec.state = 'gone'; // still dead: waits for respawn
                        return;
                    }
                    if (killedAt !== null && this.state) this.state.clearKilled(location.id, sp.id);
                }
                const dx = (sp.x || 0) - sx, dz = (sp.z || 0) - sz;
                if (!location.isDungeon && (dx * dx + dz * dz > 45 * 45)) {
                    farRecs.push(rec);
                } else {
                    jobs.push(this.spawn(rec, false));
                }
            });
            if (/[?&]nocreatures\b/.test(window.location.search)) { jobs.length = 0; farRecs.length = 0; this.list.forEach(r => { r.state = 'gone'; r.slain = true; }); }   // ?nocreatures — отладка нагрузки GPU
            this.ready = Promise.all(jobs).then(() => undefined);
            this.allReady = this.ready.then(() => this._spawnFarBatch(farRecs));
        }

        async _spawnFarBatch(farRecs) {
            for (let i = 0; i < farRecs.length; i += 2) {
                if (this.disposed) return;
                await new Promise(r => setTimeout(r, 16));
                if (this.disposed) return;
                await Promise.all(farRecs.slice(i, i + 2).map(rec => this.spawn(rec, false)));
            }
        }

        get state() { return this.game.gameState; }
        get playTime() { return this.state ? this.state.playTime : 0; }

        def(type) {
            const defs = (window.GAME_CONTENT && window.GAME_CONTENT.creatures) || {};
            applyFlightDefs(defs);
            return Object.prototype.hasOwnProperty.call(defs, type) ? defs[type] : null;
        }

        /** Дальняя атака моба: снаряд из верхней части модели в точку, где герой стоит в момент выстрела.
         *  Урон проходит, только если герой к прилёту остался в радиусе dodge от точки попадания (можно отбежать или встать за дерево). */
        rangedShot(rec, def, amount) {
            const sk = this.game.skills, ch = this.game.character;
            if (!ch || !ch.position) return;
            const R = def.ranged, base = (sk.get && sk.get(R.skill)) || {};
            const sdef = Object.assign({}, base, { id: 'enemy_' + (base.id || 'bolt'), range: (R.range || 12) + 8, speed: R.speed || 15, damage: null });
            if (R.vfx) sdef.vfx = Object.assign({}, base.vfx || {}, R.vfx);
            const h = Math.max(1.0, rec.height || 1.6);
            let from;
            if (R.fromBone && rec.model) {
                const bone = rec._rangedBone !== undefined ? rec._rangedBone : (rec._rangedBone = rec.model.getObjectByName(R.fromBone) || null);
                if (bone) {
                    const wp = _v.set(0, 0, 0);
                    bone.getWorldPosition(wp);
                    const fwd = R.fromFwd !== undefined ? R.fromFwd : 0.35;
                    from = { x: wp.x + Math.sin(rec.yaw) * fwd, y: wp.y, z: wp.z + Math.cos(rec.yaw) * fwd };
                }
            }
            if (!from) from = { x: rec.x + Math.sin(rec.yaw) * 0.6, y: rec.y + h * 0.85, z: rec.z + Math.cos(rec.yaw) * 0.6 };
            const to = { x: ch.position.x, y: ch.position.y, z: ch.position.z };
            const dodge = R.dodge || 1.7;
            sk.spawnEnemyProjectile(sdef, from, to, (pt) => {
                const c2 = this.game.character;
                if (!c2 || !c2.position || !this.game.combat) return;
                if (Math.hypot(c2.position.x - pt.x, c2.position.z - pt.z) <= dodge) this.game.combat.damagePlayer(amount, rec);
            });
        }

        respawnSeconds(def) { return Math.max(5, (Number(def.respawnMinutes) || 5) * 60); }

        makeRecord(sp, def) {
            const hasOverrides = sp.scale !== undefined || sp.s !== undefined || sp.behavior || sp.aggroRadius !== undefined || sp.leashRadius !== undefined || sp.rank !== undefined || sp.passive !== undefined;
            const mergedDef = hasOverrides
                ? Object.assign({}, def, sp, (sp.scale !== undefined ? { scale: sp.scale } : (sp.s !== undefined ? { scale: sp.s } : {})))
                : def;
            // Параметры рангов и масштабирования берутся из js/config/creatures.js
            const cfg = window.AVELORA_CREATURES_CONFIG || {};

            // Уровень существа: в подземельях (isDungeon: true) — ступень по уровню героя (dungeonMobLevel, js/config/creatures.js
            // dungeonScaling: step 5), фиксируется на всё посещение; границы задаёт dungeon.minLevel / dungeon.maxLevel.
            // В остальных локациях — из спавна sp.level или creature.json def.level (по умолчанию 1)
            let level = Math.max(1, Math.floor(Number(sp.level !== undefined ? sp.level : def.level) || 1));
            if (this.location && this.location.isDungeon) {
                const dScale = cfg.dungeonScaling || {};
                if (dScale.enabled !== false) {
                    if (this._dungeonLevel === undefined) {
                        const heroLvl = (this.game && this.game.hero && this.game.hero.level)
                            || (window.AveloraProgress && this.state && window.AveloraProgress.levelForXp(this.state.xp))
                            || 1;
                        this._dungeonLevel = dungeonMobLevel(heroLvl, dScale, this.location.dungeon);
                    }
                    level = this._dungeonLevel;
                }
            } else if (sp.levelFromHero || def.levelFromHero) {
                // Opt-in overworld scaling for named encounters: snapshot hero level on entry.
                const heroLvl = (this.game && this.game.hero && this.game.hero.level)
                    || (window.AveloraProgress && this.state && window.AveloraProgress.levelForXp(this.state.xp))
                    || 1;
                level = Math.max(1, Math.floor(Number(heroLvl) || 1));
            }
            const rank = sp.rank || def.rank || 'normal';
            const RANK_MULTS = cfg.ranks || {
                normal: { hp: 1.0, dmg: 1.0, xp: 1.0, gold: 1.0 },
                elite:  { hp: 2.0, dmg: 1.25, xp: 2.0, gold: 2.0 },
                boss:   { hp: 3.0, dmg: 1.5, xp: 3.0, gold: 3.0 }
            };
            const rm = RANK_MULTS[rank] || RANK_MULTS.normal;

            // Множитель индивидуальной силы существа для стандартной базы (statMultiplier):
            // 1.0 = обычная сила для своего уровня. Задаётся в creature.json каждого моба.
            const statMult = (mergedDef.statMultiplier !== undefined && Number.isFinite(mergedDef.statMultiplier))
                ? mergedDef.statMultiplier
                : (mergedDef.powerMultiplier !== undefined && Number.isFinite(mergedDef.powerMultiplier))
                    ? mergedDef.powerMultiplier
                    : 1.0;

            const hpStatMult = (mergedDef.hpMultiplier !== undefined && Number.isFinite(mergedDef.hpMultiplier))
                ? mergedDef.hpMultiplier
                : statMult;

            const dmgStatMult = (mergedDef.dmgMultiplier !== undefined && Number.isFinite(mergedDef.dmgMultiplier))
                ? mergedDef.dmgMultiplier
                : (mergedDef.damageMultiplier !== undefined && Number.isFinite(mergedDef.damageMultiplier))
                    ? mergedDef.damageMultiplier
                    : statMult;

            // Степенная модель (прирост ускоряется с каждым уровнем: stepBase + level * stepAcc)
            const baseHp = (cfg.baseHp !== undefined ? cfg.baseHp : 50);
            const stepBase = cfg.hpStepBase !== undefined ? cfg.hpStepBase : 15;
            const stepAcc  = cfg.hpStepAcc !== undefined ? cfg.hpStepAcc : 3;
            const n = Math.max(0, level - 1);
            const levelHp = baseHp + n * stepBase + (n * level / 2) * stepAcc;
            const scaledHp = Math.max(1, Math.round(levelHp * hpStatMult * rm.hp));
            const hpMult = scaledHp / Math.max(1, baseHp);

            const baseDmgCfg = cfg.baseDamage || [5, 8];
            const dmgStepBase = cfg.dmgStepBase !== undefined ? cfg.dmgStepBase : 1.5;
            const dmgStepAcc  = cfg.dmgStepAcc !== undefined ? cfg.dmgStepAcc : 0.25;
            const dmgAdd = n * dmgStepBase + (n * level / 2) * dmgStepAcc;
            const dmgMin = Math.max(1, Math.round(((baseDmgCfg[0] || 5) + dmgAdd) * dmgStatMult * rm.dmg));
            const dmgMax = Math.max(dmgMin, Math.round(((baseDmgCfg[1] || baseDmgCfg[0] || 8) + dmgAdd) * dmgStatMult * rm.dmg));

            // Расчет опыта за моба по формуле AveloraProgress.mobXp:
            const xpMultiplier = (cfg.xpMultiplier !== undefined ? cfg.xpMultiplier : 1.0);
            let customXpMult = 1.0;
            if (mergedDef.xp !== undefined && Number.isFinite(mergedDef.xp)) {
                if (mergedDef.xp === 0) customXpMult = 0;
            }
            if (mergedDef.xpMultiplier !== undefined && Number.isFinite(mergedDef.xpMultiplier)) {
                customXpMult *= mergedDef.xpMultiplier;
            }
            const scaledXp = (customXpMult === 0) ? 0 : (
                (window.AveloraProgress && window.AveloraProgress.mobXp)
                    ? window.AveloraProgress.mobXp(level, rank, statMult, xpMultiplier * customXpMult)
                    : Math.max(1, Math.round((20 + (level - 1) * 8) * rm.xp * statMult * xpMultiplier * customXpMult))
            );
            const xpMult = rm.xp * xpMultiplier * customXpMult;

            const goldMult = level * rm.gold * (cfg.goldMultiplier !== undefined ? cfg.goldMultiplier : 1.0);
            const baseGold = Array.isArray(mergedDef.gold) ? mergedDef.gold : (cfg.baseGold || [1, 2]);
            // золото: в подземельях — со всех; вне данжей — только с боссов, элиты и помеченных спавнов (sp.goldDrop)
            const goldOk = Boolean((this.location && this.location.isDungeon) || rank === 'elite' || rank === 'boss' || sp.goldDrop === true);
            const scaledGold = goldOk ? [
                Math.max(0, Math.round((baseGold[0] || 0) * goldMult)),
                Math.max(1, Math.round((baseGold[1] || 1) * goldMult))
            ] : [0, 0];

            return {
                id: sp.id, type: sp.type, def: mergedDef, spawn: sp,
                level: level,
                rank: rank,
                levelMult: hpMult,
                xpMult: xpMult,
                xpReward: scaledXp,
                scaledDamage: [dmgMin, dmgMax],
                scaledGold: scaledGold,
                home: { x: sp.x, z: sp.z },
                under: sp.under || null,   // id подвала (cellar.js): моб стоит на полу нижнего этажа

                state: 'gone',       // idle | wander | chase | attack | return | dead | gone
                hp: scaledHp, maxHp: scaledHp,
                x: sp.x, z: sp.z, y: 0, yaw: sp.r || 0,
                group: null, model: null, proxy: null, mixer: null, actions: {}, current: null, anim: null,
                materials: [], height: 0.5,
                timer: 0, goal: { x: sp.x, z: sp.z }, path: null, pathIdx: 0, lastPath: -99, losT: 0, los: false,
                pathGoal: { x: NaN, z: NaN },
                attackT: -1, attackHitDone: false, nextAttack: 0, attackDur: 0.6, hitAt: 0.3,
                staggerT: 0, slowT: 0, slowF: 1, slowFx: null, iceOn: false, _iceFx: null, stunT: 0, stunOn: false, _stunFx: null, _woundFx: null, lastHitClip: -99, flashT: 0, lastDamaged: -99, aggro: false,
                deadT: 0, growT: 0, speed: 0, moveAnim: 0,
                hpEl: null, hpFill: null, hpShown: false, hpFrac: -1
            };
        }

        // -----------------------------------------------------------
        // Templates
        // -----------------------------------------------------------
        loadTemplate(type, def) {
            if (this.templates[type]) return this.templates[type];
            // модель подгружается своим файлом (asset_loader.js), потом разбирается как раньше
            const assetReady = (def.modelKey && window.AveloraAssets) ? window.AveloraAssets.ensure(def.modelKey) : Promise.resolve(true);
            const farKey = def.modelKey ? def.modelKey + '_far' : null;
            const hasFar = !!(farKey && window.AveloraAssets && window.AveloraAssets.known && window.AveloraAssets.known(farKey));
            this.templates[type] = assetReady.then(() => new Promise(resolve => {
                const buffer = def.modelKey && window.LakesideEnvironment
                    ? window.LakesideEnvironment.getModelBuffer(def.modelKey) : null;
                const finish = (scene, clips) => {
                    clips = synthIdleFromWalk(type, def, clips);
                    clips = synthFlight(type, scene, clips);
                    if (!scene) scene = AveloraCreatures.makeFallback(def);
                    scene.traverse(o => {
                        if (o.isMesh) {
                            o.castShadow = true;
                            o.receiveShadow = true;
                            o.frustumCulled = false; // skinned bounds are the bind pose; creatures are few
                        }
                    });
                    scene.updateMatrixWorld(true);
                    const box = new THREE.Box3().setFromObject(scene);
                    const s = def.scale || 1;
                    const groundAlign = !!def.modelGroundAlign;
                    const height = Math.max(0.3, (box.max.y - (groundAlign ? box.min.y : Math.max(0, box.min.y))) * s);
                    const groundOffsetY = groundAlign ? -box.min.y * s : 0;
                    // body footprint (for the hit cylinder): geometric mean of width/length, as a radius
                    const bodyR = 0.5 * Math.sqrt(Math.max(1e-4, (box.max.x - box.min.x) * s) * Math.max(1e-4, (box.max.z - box.min.z) * s));
                    if (def.textureKey && window.GAME_ASSETS && window.GAME_ASSETS.textures && window.GAME_ASSETS.textures[def.textureKey]) {
                        const texData = window.GAME_ASSETS.textures[def.textureKey];
                        const texLoader = new THREE.TextureLoader();
                        texLoader.load(texData, (newTex) => {
                            newTex.flipY = false;
                            newTex.encoding = THREE.sRGBEncoding;
                            resolve({ scene, clips: clips || [], height, bodyR, groundOffsetY, fallback: !buffer, customMap: newTex });
                        }, undefined, () => {
                            resolve({ scene, clips: clips || [], height, bodyR, groundOffsetY, fallback: !buffer });
                        });
                        return;
                    }
                    resolve({ scene, clips: clips || [], height, bodyR, groundOffsetY, fallback: !buffer });
                };
                if (!buffer) { finish(null, null); return; }
                try {
                    new THREE.GLTFLoader().parse(buffer, '', gltf => finish(gltf.scene, gltf.animations), err => {
                        console.warn(`[Avelora] creature model "${def.modelKey}" failed to parse — fallback`, err);
                        finish(null, null);
                    });
                } catch (err) {
                    console.warn(`[Avelora] creature model "${def.modelKey}" failed to parse — fallback`, err);
                    finish(null, null);
                }
            }));
            if (!hasFar) this.templates[type] = this.templates[type].then(tpl => {
                // готовой дальней модели нет — считаем лёгкую сетку сами (world_objects.js, farNpcGeometry); если хоть одна часть не упростилась — без неё
                if (!tpl || tpl.fallback || !window.AveloraFarGeometry) return tpl;
                const geos = [], big = []; tpl.scene.traverse(o => { if (o.isSkinnedMesh) { const f = window.AveloraFarGeometry(o.geometry, 50, 2000); geos.push(f || o.geometry); if (f) big.push(f); } });
                if (big.length) { (this.autoGeos = this.autoGeos || []).push(...big); tpl.farGeos = geos; tpl.autoLod = big; tpl.lodDist = Math.min(CREATURE_LOD_DIST, Math.max(14, tpl.height * 14)); }
                return tpl;
            });
            if (hasFar) this.templates[type] = this.templates[type].then(tpl => this.loadFarGeos(farKey).then(geos => { if (tpl && !tpl.fallback && geos.length) tpl.farGeos = geos; return tpl; }));
            return this.templates[type];
        }

        /** Дальняя LOD-модель: геометрии её SkinnedMesh (в порядке обхода сцены). Привязываются к скелету ближней модели (кости и skin те же — lighten.mjs). */
        loadFarGeos(key) {
            return window.AveloraAssets.ensure(key).then(() => new Promise(resolve => {
                const buf = window.LakesideEnvironment ? window.LakesideEnvironment.getModelBuffer(key) : null;
                if (!buf) { resolve([]); return; }
                const done = gltf => { const geos = []; if (gltf) gltf.scene.traverse(o => { if (o.isSkinnedMesh) geos.push(o.geometry); }); resolve(geos); };
                try { new THREE.GLTFLoader().parse(buf, '', done, err => { console.warn(`[Avelora] far model "${key}" failed`, err); resolve([]); }); }
                catch (err) { console.warn(`[Avelora] far model "${key}" failed`, err); resolve([]); }
            })).catch(() => []);
        }

        /** No model.glb yet: an ellipsoid body with a head bump, sized from hitRadius (+Z forward). */
        static makeFallback(def) {
            const r = Math.max(0.15, def.hitRadius || 0.4);
            const g = new THREE.Group();
            g.name = 'fallback';
            const mat = new THREE.MeshStandardMaterial({ color: 0x5c4a3a, roughness: 0.95 });
            const body = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), mat);
            body.scale.set(r * 0.85, r * 0.7, r * 1.4);
            body.position.y = r * 0.8;
            const head = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), mat);
            head.scale.set(r * 0.45, r * 0.42, r * 0.55);
            head.position.set(0, r * 0.95, r * 1.35);
            g.add(body, head);
            return g;
        }

        // -----------------------------------------------------------
        // Spawning / removal
        // -----------------------------------------------------------
        spawn(rec, grow) {
            return this.loadTemplate(rec.type, rec.def).then(tpl => {
                if (this.disposed || rec.group) return;
                const def = rec.def;
                const group = new THREE.Group();
                group.name = `creature:${rec.id}`;
                const model = tpl.fallback ? tpl.scene.clone() : cloneSkinned(tpl.scene);
                model.scale.setScalar(def.scale || 1);
                model.position.y = tpl.groundOffsetY || 0;
                // Per-instance materials (hit flash); shared geometry/textures
                rec.materials.length = 0;
                model.traverse(o => {
                    if (!o.isMesh || !o.material) return;
                    const m = o.material.clone();
                    o.material = m;
                    if (window.AveloraColor) window.AveloraColor.srgb(m);   // мобы — sRGB-режим (js/color_mode.js)
                    if (tpl.customMap) {
                        m.map = tpl.customMap;
                        m.needsUpdate = true;
                    }
                    if (m.color) m.userData.baseColor = m.color.clone();
                    if (m.emissive) {
                        m.userData.baseEmissive = m.emissive.clone();
                        m.userData.baseEmissiveIntensity = m.emissiveIntensity;
                        rec.materials.push(m);
                    } else if (m.color) {
                        rec.materials.push(m);
                    }
                });
                group.add(model);
                // LOD: дальняя геометрия на том же скелете и с тем же (уже клонированным) материалом — вспышка удара, лёд и т. п. работают и на ней
                rec.lod = null; rec._lodFar = false; rec.lodDist = tpl.lodDist || CREATURE_LOD_DIST; rec.lodShadow = !!tpl.autoLod;
                if (tpl.farGeos && tpl.farGeos.length) {
                    const nears = []; model.traverse(o => { if (o.isSkinnedMesh) nears.push(o); });
                    if (nears.length === tpl.farGeos.length) {
                        rec.lod = nears.map((near, i) => {
                            const far = new THREE.SkinnedMesh(tpl.farGeos[i], near.material);
                            far.name = near.name + '_far';
                            far.position.copy(near.position); far.quaternion.copy(near.quaternion); far.scale.copy(near.scale);
                            far.bind(near.skeleton, near.bindMatrix);
                            far.frustumCulled = false; far.castShadow = rec.lodShadow; far.receiveShadow = true; far.visible = false;
                            far.userData.lodFar = true;
                            near.parent.add(far);
                            return { near, far };
                        });
                    }
                }

                // Generous invisible hit cylinder (hover / click / tap / Spark)
                if (!this.proxyGeos[rec.type]) {
                    const isFlyer = (def.flyHeight && def.flyHeight > 0) || rec.type === 'bee' || rec.type === 'dragonfly';
                    const H = (window.AVELORA_HIT && window.AVELORA_HIT.creature) || { sizeMul: 0.9, minRadius: 0.3, maxRadius: 1.2, heightMul: 0.9, minHeight: 0.4 };
                    const pr = isFlyer
                        ? Math.max(0.75, (tpl.bodyR || def.hitRadius || 0.45) * 1.55)
                        : Math.min(H.maxRadius, Math.max(H.minRadius, (tpl.bodyR || def.hitRadius || 0.4) * H.sizeMul));
                    const ph = isFlyer
                        ? Math.max(1.35, tpl.height * 2.5 + 0.6)
                        : Math.max(H.minHeight, tpl.height * H.heightMul);
                    let geo;
                    if (Array.isArray(def.hitBox) && def.hitBox.length >= 3) {
                        // длинное тело (крокодил): коробка [ширина, высота, длина, сдвиг по Z] вместо цилиндра — кликается и голова, и хвост
                        geo = new THREE.BoxGeometry(def.hitBox[0], def.hitBox[1], def.hitBox[2]);
                        geo.translate(0, def.hitBox[1] / 2 - 0.1, def.hitBox[3] || 0);
                    } else {
                        geo = new THREE.CylinderGeometry(pr, pr, ph, 12, 1);
                        geo.translate(0, isFlyer ? ph * 0.5 - 0.35 : ph / 2 - 0.1, 0);
                    }
                    this.proxyGeos[rec.type] = geo;
                }
                const proxy = new THREE.Mesh(this.proxyGeos[rec.type], window.AveloraWorldObjects
                    ? window.AveloraWorldObjects.proxyMaterial() : new THREE.MeshBasicMaterial({ visible: false }));
                proxy.userData.creature = rec;
                group.add(proxy);
                if (window.AveloraHitDebug) window.AveloraHitDebug.attach(proxy, 'creature');

                rec.group = group; rec.model = model; rec.proxy = proxy;
                rec.height = tpl.height;
                rec.hp = rec.maxHp;
                rec.x = rec.home.x; rec.z = rec.home.z; rec.yaw = rec.spawn.r || 0;
                const baseGroundY = this._gy(rec);
                rec.y = baseGroundY + (def.flyHeight || 0);
                rec.hoverT = Math.random() * Math.PI * 2;
                rec.state = 'idle';
                rec.timer = 1 + Math.random() * 3;
                rec.aggro = false; rec.attackT = -1; rec.staggerT = 0; rec.flashT = 0; rec.path = null; rec.slowT = 0; rec.slowFx = null; rec.iceOn = false; rec.stunT = 0; rec.stunOn = false;
                rec.deadT = 0; rec.lastDamaged = -99;
                rec.growT = grow ? 0 : SPAWN_GROW;
                group.position.set(rec.x, rec.y, rec.z);
                group.rotation.y = rec.yaw;
                group.scale.setScalar(grow ? 0.01 : 1);

                rec.mixer = null; rec.actions = {}; rec.current = null; rec.anim = null;
                if (tpl.clips.length) {
                    rec.mixer = new THREE.AnimationMixer(model);
                    ['Idle', 'Walk', 'Run', 'Swim', 'Attack', 'Hit', 'Death', 'Dance1', 'Dance2', 'Dance3'].forEach(n => {
                        const clip = findClip(tpl.clips, n);
                        if (!clip) return;
                        const a = rec.mixer.clipAction(clip);
                        if (n === 'Attack' || n === 'Hit' || n === 'Death' || n.startsWith('Dance')) {
                            a.setLoop(THREE.LoopOnce, 1);
                            a.clampWhenFinished = true;
                        }
                        rec.actions[n] = a;
                    });
                    const atk = rec.actions.Attack;
                    if (atk) {
                        const dur = atk.getClip().duration;
                        // A clip longer than the cooldown is sped up so attacks never overlap
                        const cd = Math.max(0.4, def.attackCooldown || 1.2);
                        atk.timeScale = dur > cd * 0.9 ? dur / (cd * 0.9) : 1;
                        rec.attackDur = dur / atk.timeScale;
                        rec.hitAt = rec.attackDur * 0.45;
                    }
                }
                if (!rec.actions.Attack) { rec.attackDur = 0.55; rec.hitAt = 0.28; }
                if (def.dance && rec.actions.Dance1) {
                    rec.danceIdx = 1;
                    this.play(rec, 'Dance1', 0);
                } else {
                    this.play(rec, 'Idle', 0);
                }

                this.root.add(group);
                if (!def.passive) this.proxies.push(proxy);   // неприкасаемых не ловит луч мыши
            });
        }

        /** Detach and free a creature's instance (corpse gone / teardown). */
        despawn(rec) {
            if (rec.proxy) {
                const i = this.proxies.indexOf(rec.proxy);
                if (i >= 0) this.proxies.splice(i, 1);
            }
            if (rec.mixer) { rec.mixer.stopAllAction(); rec.mixer.uncacheRoot(rec.model); }
            if (rec._iceFx) {
                if (rec._iceFx.snowGeo) rec._iceFx.snowGeo.dispose();
                rec._iceFx = null;
            }
            if (rec._stunFx) {
                if (rec._stunFx.sparkGeo) rec._stunFx.sparkGeo.dispose();
                rec._stunFx = null;
            }
            if (rec._woundFx) {
                if (rec._woundFx.splatGeo) rec._woundFx.splatGeo.dispose();
                if (rec._woundFx.dropGeo)  rec._woundFx.dropGeo.dispose();
                rec._woundFx = null;
            }
            if (rec.group && rec.group.parent) rec.group.parent.remove(rec.group);
            rec.materials.forEach(m => m.dispose());
            if (rec.model) rec.model.traverse(o => {
                if (o.isSkinnedMesh && o.skeleton && !o.userData.lodFar) o.skeleton.dispose();
                if (o.isMesh && o.material && rec.materials.indexOf(o.material) < 0) o.material.dispose();
            });
            rec.materials.length = 0;
            rec.group = rec.model = rec.proxy = rec.mixer = null; rec.lod = null;
            rec.actions = {}; rec.current = null; rec.anim = null;
            if (this.hovered === rec) this.hovered = null;
            this.hideHpBar(rec);
        }

        // -----------------------------------------------------------
        // Animation
        // -----------------------------------------------------------
        /** Cross-fade to a clip by name; `restart` replays a one-shot clip. Missing clip -> procedural only. */
        /** Водоплавающие (def.swimmer): 0..1 — насколько существо «в воде» (у самого берега плавно, дно ниже ~0.05 м). */
        swimK(rec) {
            if (!rec.def.swimmer || !this.terrain || !this.terrain.getHeightAt) return 0;
            const wy = this._gy(rec);
            const t = Math.min(1, Math.max(0, (0.05 - wy) / 0.1));
            return t * t * (3 - 2 * t);
        }

        play(rec, name, fade, restart) {
            if (rec.def.swimmer && (name === 'Walk' || name === 'Run') && rec.actions.Swim && this.swimK(rec) > 0.5) name = 'Swim';
            if (rec.anim === name && !restart) return;
            rec.anim = name;
            rec.animT = 0;
            rec._poseDirty = true;
            const next = rec.actions[name];
            if (!next) return;
            const f = fade === undefined ? FADE : fade;
            next.reset();
            next.enabled = true;
            next.setEffectiveWeight(1);
            next.fadeIn(f).play();
            if (rec.current && rec.current !== next) rec.current.fadeOut(f);
            rec.current = next;
        }

        hasClip(rec, name) { return !!rec.actions[name]; }

        updateDance(rec, dt) {
            if (rec.spawn && typeof rec.spawn.r === 'number') {
                this.turnToYaw(rec, rec.spawn.r, dt);
            }
            rec.danceIdx = rec.danceIdx || 1;
            const currentName = 'Dance' + rec.danceIdx;
            const act = rec.actions && rec.actions[currentName];
            if (!act) {
                this.play(rec, 'Idle');
                return;
            }
            if (rec.anim !== currentName) {
                this.play(rec, currentName, 0.4);
            } else {
                const dur = act.getClip().duration;
                if (act.time >= dur - 0.45) {
                    let nextIdx = (rec.danceIdx % 3) + 1;
                    let nextName = 'Dance' + nextIdx;
                    if (!rec.actions[nextName]) {
                        nextIdx = 1;
                        nextName = 'Dance1';
                    }
                    rec.danceIdx = nextIdx;
                    this.play(rec, nextName, 0.4, true);
                }
            }
        }

        /** Procedural stand-ins for missing clips (bob when moving, lunge, hit tilt, death roll). */
        /** def.orbit = {prefix, speed}: узлы модели prefix0..N обращаются вокруг оси модели (Сердце Стихий) */
        orbitShards(rec, dt) {
            const od = rec.def.orbit, m = rec.model;
            if (!od || !m) return;
            if (!rec._orb) {
                rec._orb = [];
                for (let i = 0; i < 8; i++) {
                    const n = m.getObjectByName((od.prefix || 'shard_') + i);
                    if (!n) break;
                    const p = n.position;
                    rec._orb.push({ n, r: Math.hypot(p.x, p.z), a: Math.atan2(p.z, p.x), y: p.y, s: i });
                }
                rec._orbT = 0;
            }
            rec._orbT += dt * (rec.state === 'dead' ? 0.15 : (rec.heartCast ? 3.4 : (rec.aggro ? 1.7 : 1)));
            const sp = od.speed || 0.6;
            for (let i = 0; i < rec._orb.length; i++) {
                const o = rec._orb[i], a = o.a + rec._orbT * sp;
                o.n.position.set(Math.cos(a) * o.r, o.y + Math.sin(rec._orbT * 1.3 + o.s * 1.7) * 0.18, Math.sin(a) * o.r);
                o.n.rotation.y += dt * (0.8 + o.s * 0.2);
            }
        }

        proceduralPose(rec, dt) {
            const m = rec.model;
            if (!m) return;
            this.orbitShards(rec, dt);
            const h = rec.height;
            let py = 0, pz = 0, rx = 0, rz = 0, ry = 0;
            if (rec.state === 'dead') {
                if (rec.def.proceduralDeath) {
                    // элементаль рассыпается: застывает в позе покоя, раздаётся вширь и оседает в кучу
                    const t = Math.min(1, rec.deadT / 0.9), e = t * t;
                    const bs = rec.def.scale || 1; m.scale.set(bs * (1 + 0.25 * e), bs * Math.max(0.04, 1 - 0.96 * e), bs * (1 + 0.25 * e));
                } else if (!this.hasClip(rec, 'Death')) {
                    const t = Math.min(1, rec.deadT / 0.5);
                    rz = t * t * Math.PI * 0.5;
                    py = t * h * 0.15;
                }
            } else {
                if (rec.speed > 0.05 && !this.hasClip(rec, rec.speed > rec.def.walkSpeed * 1.2 ? 'Run' : 'Walk')) {
                    rec.moveAnim += dt * (4 + rec.speed * 3);
                    py = Math.abs(Math.sin(rec.moveAnim)) * h * 0.06;
                    rx = Math.sin(rec.moveAnim * 2) * 0.05;
                    if (rec.def.proceduralIdle) { rz = Math.sin(rec.moveAnim) * 0.05; ry = Math.sin(rec.moveAnim) * 0.07; }
                } else if (rec.def.proceduralIdle && !this.hasClip(rec, 'Idle') && rec.state !== 'attack') {
                    // no skeleton: breathing, periodic sniffing (nose down + twitch), looking around
                    rec.idleT = (rec.idleT || Math.random() * 20) + dt;
                    const t = rec.idleT, u = (t % 9) / 9;
                    rx = Math.sin(t * 1.7) * 0.012;
                    py = Math.sin(t * 1.7) * h * 0.004;
                    if (u < 0.4) {
                        const env = Math.sin(u / 0.4 * Math.PI);
                        rx += env * (0.16 + Math.sin(t * 13) * 0.025);
                        ry = Math.sin(t * 0.9) * 0.22 * env;
                        py -= env * h * 0.01;
                    } else if (u > 0.6 && u < 0.85) {
                        ry = Math.sin((u - 0.6) / 0.25 * Math.PI) * 0.3 * Math.sin(t * 0.6 + 1);
                    }
                }
                if (rec.attackT >= 0 && !this.hasClip(rec, 'Attack')) {
                    const u = rec.attackT / rec.attackDur;
                    const k = u < 0.5 ? -Math.sin(u / 0.5 * Math.PI * 0.5) * 0.3 : Math.sin((u - 0.5) / 0.5 * Math.PI) ;
                    pz = k * (rec.def.hitRadius || 0.4) * 0.6;
                    rx = k * 0.15;
                }
                if (rec.staggerT > 0 && !this.hasClip(rec, 'Hit')) {
                    rx -= rec.staggerT * 0.6;
                }
            }
            // водоплавающие (swimmer): тело на уровне воды (y=0) и осадка swimSink — не бегут по воде, а плывут
            if (rec.def.swimmer && rec.state !== 'dead') {
                const k = this.swimK(rec);
                if (k > 0) {
                    const wy = this._gy(rec);
                    py += k * (Math.max(0, -wy) - (rec.def.swimSink || 0.13));
                }
            }
            // земноводные (waterSink, м): на мелководье тело садится глубже — торчит над водой примерно наполовину
            if (rec.def.waterSink && rec.state !== 'dead' && this.terrain && this.terrain.getHeightAt) {
                const wy = this._gy(rec);
                if (wy < 0) py -= rec.def.waterSink * Math.min(1, -wy / 0.4);
            }
            m.position.set(0, py, pz);
            m.rotation.set(rx, ry, rz);
        }

        // -----------------------------------------------------------
        // Per-frame
        // -----------------------------------------------------------
        /**
         * Существа вне кадра не рисуются (2026-10-18). Раньше рисовались все существа карты каждый кадр —
         * в «Опушке» ~89 штук по 20–50 тыс. треугольников, из них на экране обычно 5–10.
         * Проверка — сфера вокруг существа (с запасом на анимацию и тень) против пирамиды камеры; вызывается
         * из main.js сразу после камеры, поэтому при резком повороте ничего не «выскакивает».
         */
        cullToCamera(cam) {
            if (this.disposed || !cam) return;
            if (!this._fr) { this._fr = new THREE.Frustum(); this._fm = new THREE.Matrix4(); this._fs = new THREE.Sphere(); }
            cam.updateMatrixWorld();
            this._fm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
            this._fr.setFromProjectionMatrix(this._fm);
            const s = this._fs;
            for (let i = 0; i < this.list.length; i++) {
                const rec = this.list[i];
                if (!rec.group) continue;
                let vis = rec._inRange !== false;
                if (vis) {
                    const h = Math.max(0.5, rec.height || 1);
                    const p = rec.group.position;
                    s.center.set(p.x, p.y + h * 0.5, p.z);
                    s.radius = h * 1.2 + (rec.bodyR || 0.5) * 2 + 2.5;   // запас: лапы/хвост в анимации, тень
                    vis = this._fr.intersectsSphere(s);
                }
                if (rec.group.visible !== vis) {
                    rec.group.visible = vis;
                    if (vis) {
                        if (rec.mixer && rec._animDt > 0) {
                            rec.mixer.update(rec._animDt);
                            rec._animDt = 0;
                        }
                        if (rec.def.tiltSpan && rec.state !== 'dead') this.alignToTerrain(rec, 0.16);
                    }
                }
            }
        }

        update(delta) {
            if (this.disposed) return;
            const g = this.game;
            const c = g.character;
            const combat = g.combat;
            const playerAlive = !!(c && combat && !combat.isDead);
            const now = g.gameTime;

            this.updateRally(playerAlive);

            this.respawnTimer -= delta;
            if (this.respawnTimer <= 0) {
                this.respawnTimer = RESPAWN_CHECK;
                this.checkRespawns();
            }

            for (let i = 0; i < this.list.length; i++) {
                const rec = this.list[i];
                if (!rec.group) continue;

                // Дальность прорисовки: у существ отключён frustumCulled (skinned bounds), поэтому отрисовку
                // прячет cullToCamera() (main.js, после камеры) — по сфере вокруг существа и кадру камеры.
                // ИИ и анимация идут как обычно — прячется только отрисовка. Тень — только вблизи.
                if (c && c.position) {
                    const dx = rec.group.position.x - c.position.x, dz = rec.group.position.z - c.position.z;
                    const d2 = dx * dx + dz * dz;
                    rec._d2 = d2;
                    const vis = d2 < CREATURE_DRAW_DIST * CREATURE_DRAW_DIST;
                    rec._inRange = vis;
                    if (rec.lod) {
                        const lim = rec.lodDist + (rec._lodFar ? -1 : 1);   // ±1 м — без мигания на границе
                        const farOn = d2 > lim * lim;
                        if (rec._lodFar !== farOn) {
                            rec._lodFar = farOn;
                            for (let k = 0; k < rec.lod.length; k++) { rec.lod[k].near.visible = !farOn; rec.lod[k].far.visible = farOn; }
                        }
                    }
                    if (vis) {
                        const sh = d2 < CREATURE_SHADOW_DIST * CREATURE_SHADOW_DIST;
                        if (rec._shadowOn !== sh) {
                            rec._shadowOn = sh;
                            rec.group.traverse(o => { if (o.isMesh && (rec.lodShadow || !o.userData.lodFar)) o.castShadow = sh; });
                        }
                    }
                }

                if (rec.growT < SPAWN_GROW) {
                    rec.growT = Math.min(SPAWN_GROW, rec.growT + delta);
                    const t = rec.growT / SPAWN_GROW;
                    rec.group.scale.setScalar(0.01 + 0.99 * (1 - (1 - t) * (1 - t)));
                }

                if (rec.state === 'dead') {
                    this.updateDead(rec, delta);
                    // the corpse may have just sunk and been removed (rec.group = null)
                    if (!rec.group) continue;
                } else {
                    this.think(rec, delta, now, c, playerAlive);
                }

                // Hit flash (per-instance materials)
                if (rec.flashT > 0) {
                    rec.flashT = Math.max(0, rec.flashT - delta);
                    const k = rec.flashT / HIT_FLASH;
                    for (let j = 0; j < rec.materials.length; j++) {
                        const m = rec.materials[j];
                        if (!m.emissive || !m.userData.baseEmissive) continue;
                        m.emissive.copy(m.userData.baseEmissive).lerp(AveloraCreatures.FLASH_COLOR, k);
                        m.emissiveIntensity = Math.max(m.userData.baseEmissiveIntensity, k * 1.4);
                    }
                }

                // Эффект оглушения (стан) или замедления (вспышка попадания сильнее и перекрывает его)
                if (rec.flashT <= 0) {
                    if (rec.stunT > 0) {
                        // Лёгкий жёлтый emissive-пульс — только намёк, тело читается
                        const pulse = 0.5 + 0.5 * Math.sin(this.game.gameTime * 18);
                        const k = Math.min(1, rec.stunT / 0.5) * 0.28 * pulse;
                        for (let j = 0; j < rec.materials.length; j++) {
                            const m = rec.materials[j];
                            if (!m.emissive || !m.userData.baseEmissive) continue;
                            m.emissive.copy(m.userData.baseEmissive).lerp(AveloraCreatures.STUN_COLOR, k);
                            m.emissiveIntensity = Math.max(m.userData.baseEmissiveIntensity, k * 0.6);
                        }
                        rec.stunOn = true;
                    } else if (rec.stunOn) {
                        for (let j = 0; j < rec.materials.length; j++) {
                            const m = rec.materials[j];
                            if (!m.emissive || !m.userData.baseEmissive) continue;
                            m.emissive.copy(m.userData.baseEmissive);
                            m.emissiveIntensity = m.userData.baseEmissiveIntensity;
                        }
                        rec.stunOn = false;
                    } else if (rec.slowT > 0 && rec.state !== 'dead') {
                        if (rec.slowFx === 'ice') {
                            const k = Math.min(1, rec.slowT / 0.45) * 0.22;
                            for (let j = 0; j < rec.materials.length; j++) {
                                const m = rec.materials[j];
                                if (m.userData.baseColor && m.color) m.color.copy(m.userData.baseColor).lerp(AveloraCreatures.ICE_TINT, k);
                                if (m.emissive && m.userData.baseEmissive) {
                                    m.emissive.copy(m.userData.baseEmissive);
                                    m.emissiveIntensity = m.userData.baseEmissiveIntensity;
                                }
                            }
                        } else if (rec.slowFx === 'wound') {
                            // Лёгкий тёмно-красный emissive-пульс — намёк на ранение, тело читается
                            const pulse = 0.72 + 0.28 * Math.sin(this.game.gameTime * 5.5);
                            const k = Math.min(1, rec.slowT / 0.4) * 0.17 * pulse;
                            for (let j = 0; j < rec.materials.length; j++) {
                                const m = rec.materials[j];
                                if (!m.emissive || !m.userData.baseEmissive) continue;
                                m.emissive.copy(m.userData.baseEmissive).lerp(AveloraCreatures.WOUND_COLOR, k);
                                m.emissiveIntensity = Math.max(m.userData.baseEmissiveIntensity, k * 0.45);
                            }
                        } else {
                            const k = Math.min(1, rec.slowT / 0.6) * 0.6;
                            for (let j = 0; j < rec.materials.length; j++) {
                                const m = rec.materials[j];
                                if (!m.emissive || !m.userData.baseEmissive) continue;
                                m.emissive.copy(m.userData.baseEmissive).lerp(AveloraCreatures.ICE_COLOR, k);
                                m.emissiveIntensity = Math.max(m.userData.baseEmissiveIntensity, k * 1.1);
                            }
                        }
                        rec.iceOn = true;
                    } else if (rec.iceOn) {
                        for (let j = 0; j < rec.materials.length; j++) {
                            const m = rec.materials[j];
                            if (m.userData.baseColor && m.color) m.color.copy(m.userData.baseColor);
                            if (m.emissive && m.userData.baseEmissive) {
                                m.emissive.copy(m.userData.baseEmissive);
                                m.emissiveIntensity = m.userData.baseEmissiveIntensity;
                            }
                        }
                        rec.iceOn = false;
                        rec.slowFx = null;
                    }
                }

                const iceActive = rec.slowT > 0 && rec.slowFx === 'ice' && rec.state !== 'dead';
                if (iceActive || rec._iceFx) {
                    this._updateIceFx(rec, delta, iceActive);
                }

                const stunActive = rec.stunT > 0 && rec.state !== 'dead';
                if (stunActive || rec._stunFx) {
                    this._updateStunFx(rec, delta, stunActive);
                }

                const woundActive = rec.slowT > 0 && rec.slowFx === 'wound' && rec.state !== 'dead';
                if (woundActive || rec._woundFx) {
                    this._updateWoundFx(rec, delta, woundActive);
                }

                const isVis = rec.group.visible;
                if (rec.mixer) {
                    const noDeathFreeze = rec.state === 'dead' && (!this.hasClip(rec, 'Death') || rec.def.proceduralDeath) && rec.deadT > 0.22;
                    const animRate = noDeathFreeze ? 0 : (rec.stunT > 0 ? 0.05 : (rec.slowT > 0 ? rec.slowF : 1));
                    rec._animDt = (rec._animDt || 0) + delta * animRate;
                    const d2 = rec._d2 || 0;
                    const mustStep = rec._poseDirty || (rec.state === 'dead' && rec.deadT < 2.0 && !noDeathFreeze);
                    const stride = !isVis ? 0 : (d2 < 1600 ? 1 : (d2 < 7225 ? 2 : 4));
                    rec._animTick = ((rec._animTick || i) + 1) | 0;
                    if (mustStep || (stride > 0 && (stride === 1 || (rec._animTick % stride) === 0))) {
                        rec.mixer.update(rec._animDt);
                        rec._animDt = 0;
                        rec._poseDirty = false;
                    } else if (!isVis && rec._animDt > 1.5) {
                        rec._animDt = 1.5;
                    }
                }
                if (isVis || rec.state === 'dead') {
                    this.proceduralPose(rec, delta);
                }
                if (rec.def.flyHeight) {
                    if (rec._groundY === undefined || Math.abs(rec.x - rec._groundX) + Math.abs(rec.z - rec._groundZ) > 0.02) {
                        rec._groundX = rec.x;
                        rec._groundZ = rec.z;
                        rec._groundY = this._gy(rec);
                    }
                    const groundY = rec._groundY;
                    if (rec.state === 'dead') {
                        // Smoothly fall down to the ground upon death
                        const fallProgress = Math.min(1, rec.deadT / 0.6);
                        rec.y = groundY + rec.def.flyHeight * (1 - fallProgress);
                    } else if (isVis) {
                        rec.hoverT = (rec.hoverT || 0) + delta * 3.5;
                        const hoverBob = Math.sin(rec.hoverT) * 0.12;
                        rec.y = groundY + rec.def.flyHeight + hoverBob;
                    }
                }
                rec.group.position.set(rec.x, rec.y, rec.z);
                rec.group.rotation.y = rec.yaw;
                if (isVis && rec.def.tiltSpan && rec.state !== 'dead') this.alignToTerrain(rec, delta);
            }
            this.updateHpBars();
        }

        think(rec, dt, now, c, playerAlive) {
            const def = rec.def;
            const p = c ? c.position : null;
            const dxp = p ? p.x - rec.x : 0, dzp = p ? p.z - rec.z : 0;
            const distP = p ? Math.sqrt(dxp * dxp + dzp * dzp) : Infinity;
            const distHome = Math.hypot(rec.x - rec.home.x, rec.z - rec.home.z);
            const isDungeon = Boolean(this.location && this.location.isDungeon);
            const defaultLeash = isDungeon ? 36 : 24;
            const leash = rec.rallied ? 400 : Math.max(defaultLeash, def.leashRadius || defaultLeash);
            // def.ranged = {skill, range, speed?, dodge?}: моб останавливается на range и бьёт снарядом (вид — от навыка героя skill)
            const reach = (def.ranged ? (def.ranged.range || 12) : (def.attackRange || 0.8)) + (def.hitRadius || 0.4) + PLAYER_RADIUS;
            rec.speed = 0;
            // Оглушение (длительность из skill.json stun.duration): существо парализовано, не двигается и не атакует
            if (rec.stunT > 0) {
                rec.stunT = Math.max(0, rec.stunT - dt);
                rec.attackT = -1;
                rec.path = null;
                rec.speed = 0;
                return;
            }
            // Замедление (skill.json `slow`): весь ИИ идёт в slowF раз медленнее — шаг, замах атаки, оглушение (анимации см. mixer.update)
            if (rec.slowT > 0) { rec.slowT = Math.max(0, rec.slowT - dt); dt *= rec.slowF; }
            if (rec.staggerT > 0) rec.staggerT = Math.max(0, rec.staggerT - dt);
            if (rec.kbT > 0) { this.stepKnockback(rec, dt); return; }   // being pushed back: no AI until it ends
            // герой и моб на разных этажах (над/под подвалом): агро сбрасывается, моб возвращается домой — сквозь землю и потолок не нападает
            if (rec.aggro && rec.state !== 'return' && !this.sameLevel(rec)) { rec.attackT = -1; this.startReturn(rec); rec.lastPath = -99; return; }

            // Minotaur boss: special shockwave cast logic
            if (rec.minotaurCasting) {
                this.updateMinotaurShockwave(rec, dt, now, c, playerAlive);
                return;
            }

            // Сердце Стихий: стихийное умение в процессе
            if (rec.heartCast) {
                this.heartUpdate(rec, dt, now, c, playerAlive);
                return;
            }

            // Attack in progress: runs to completion (the hit lands at hitAt)
            if (rec.attackT >= 0) {
                rec.attackT += dt;
                if (p) this.turnTowards(rec, p.x, p.z, dt);
                if (!rec.attackHitDone && rec.attackT >= rec.hitAt) {
                    rec.attackHitDone = true;
                    if (playerAlive && distP <= reach + (def.ranged ? 6.0 : 0.5) && this.game.combat && this.sameLevel(rec)) {
                        const d = rec.scaledDamage || def.damage || [1, 2];
                        const amount = Math.round(d[0] + Math.random() * ((d[1] || d[0]) - d[0]));
                        if (def.ranged && distP > (def.attackRange || 0.8) + (def.hitRadius || 0.4) + PLAYER_RADIUS + 0.5 && this.game.skills && this.game.skills.spawnEnemyProjectile) this.rangedShot(rec, def, amount);   // вплотную — обычный удар
                        else this.game.combat.damagePlayer(amount, rec);
                    }
                }
                if (rec.attackT >= rec.attackDur) {
                    rec.attackT = -1;
                    this.play(rec, 'Idle', 0.15);
                }
                return;
            }

            // Aggro acquisition (aggressive only; retaliate is set in damage())
            const isDungeonBoss = Boolean(this.location && this.location.dungeon && this.location.dungeon.bossId === rec.id);
            if (def.behavior === 'aggressive' && !rec.aggro && playerAlive && rec.state !== 'return' && this.sameLevel(rec)
                && distP < (def.aggroRadius || 0) && Math.hypot(p.x - rec.home.x, p.z - rec.home.z) < leash) {
                rec.aggro = true;
            }
            // Босс подземелья держит бой на всей арене зала (не сбрасывается и не регенится, пока игрок внутри зала)
            const bArea = isDungeonBoss && this.location.dungeon.bossArena;
            const playerInBossArena = isDungeonBoss && p && (bArea ? (p.x >= bArea[0] && p.z >= bArea[1] && p.x <= bArea[2] && p.z <= bArea[3]) : p.z >= 17.0);
            if (rec.aggro && (!playerAlive || !this.sameLevel(rec) || (distHome > leash && !playerInBossArena))) {
                this.startReturn(rec);
            }
            if (rec.aggro && rec.state !== 'chase' && rec.state !== 'attack' && rec.state !== 'return') {
                rec.state = 'chase';
                rec.lastPath = -99;
            }

            // Minotaur boss: shockwave skill trigger
            if (rec.type === 'minotaur' && rec.aggro && playerAlive && rec.state !== 'return') {
                if (rec.minotaurSkillTimer === undefined) {
                    rec.minotaurSkillTimer = now + 4.5; // первый каст через 4.5 с боя
                } else if (now >= rec.minotaurSkillTimer && distP < 26.0) {
                    this.startMinotaurShockwave(rec, now, c);
                    return;
                }
            }

            // Сердце Стихий: запуск умений (огонь / вода / воздух / камень по очереди, первое через 5 с боя)
            if (def.elementBoss && rec.aggro && playerAlive && rec.state !== 'return') {
                if (rec.heartTimer === undefined) rec.heartTimer = now + 5.0;
                else if (now >= rec.heartTimer && distP < 34.0) { this.heartStart(rec, now, c); return; }
            }

            if (rec.staggerT > 0) return; // flinching from a hit

            switch (rec.state) {
                case 'idle': {
                    if (def.dance && rec.actions && rec.actions.Dance1) {
                        this.updateDance(rec, dt);
                    } else {
                        this.play(rec, 'Idle');
                        rec.timer -= dt;
                        if (rec.timer <= 0) this.pickWander(rec);
                    }
                    break;
                }
                case 'wander': {
                    if (this.moveTo(rec, rec.goal.x, rec.goal.z, def.walkSpeed || 1, dt, 0.3, now)) {
                        rec.state = 'idle';
                        const ip = def.idlePause || [2, 6];
                        rec.timer = ip[0] + Math.random() * (ip[1] - ip[0]);
                    }
                    break;
                }
                case 'chase': {
                    if (distP <= reach * 0.85) {
                        rec.state = 'attack';
                        rec.path = null;
                        break;
                    }
                    this.moveTo(rec, p.x, p.z, def.runSpeed || 3, dt, reach * 0.8, now);
                    break;
                }
                case 'attack': {
                    if (distP > reach + 0.3) { rec.state = 'chase'; rec.lastPath = -99; break; }
                    this.play(rec, 'Idle', 0.15);
                    this.turnTowards(rec, p.x, p.z, dt);
                    if (now >= rec.nextAttack) this.startAttack(rec, now);
                    break;
                }
                case 'return': {
                    if (this.moveTo(rec, rec.home.x, rec.home.z, def.runSpeed || 3, dt, 0.5, now)) {
                        rec.state = 'idle';
                        rec.timer = 1 + Math.random() * 2;
                        rec.hp = rec.maxHp;
                        if (rec.spawn && typeof rec.spawn.r === 'number') {
                            rec.yaw = rec.spawn.r;
                        }
                    }
                    break;
                }
            }

            // Separation: не проходим сквозь игрока в пассивных состояниях
            if (p && rec.state !== 'chase' && rec.state !== 'attack') {
                const sep = (def.hitRadius || 0.4) + PLAYER_RADIUS + 0.15;
                const sdx = rec.x - p.x, sdz = rec.z - p.z;
                const sd = Math.sqrt(sdx * sdx + sdz * sdz);
                if (sd < sep && sd > 0.001) {
                    const push = sep - sd;
                    rec.x += (sdx / sd) * push;
                    rec.z += (sdz / sd) * push;
                    rec.y = this._gy(rec);
                }
            }
        }

        /** Big animals: pitch/roll the body so the feet follow the slope (tiltSpan = [hindZ, frontZ, halfWidth] in metres, model space). */
        alignToTerrain(rec, dt) {
            const T = rec.def.tiltSpan, th = this.terrain;
            if (!th || !th.getHeightAt) return;
            let pitch, roll, y0;
            if (rec._tY0 !== undefined && Math.abs(rec.x - rec._tX) + Math.abs(rec.z - rec._tZ) + Math.abs(rec.yaw - rec._tYaw) < 0.015) {
                pitch = rec._tPitch;
                roll = rec._tRoll;
                y0 = rec._tY0;
            } else {
                const sy = Math.sin(rec.yaw), cy = Math.cos(rec.yaw);
                const uref = this._underRef(rec);
                const H = (fz, rx) => th.getHeightAt(rec.x + sy * fz + cy * rx, rec.z + cy * fz - sy * rx, uref);
                // the four feet (hind pair at T[0], front pair at T[1]); fit a plane, then lift so no foot is below ground
                const hHL = H(T[0], -T[2]), hHR = H(T[0], T[2]), hFL = H(T[1], -T[2]), hFR = H(T[1], T[2]);
                const span = T[1] - T[0];
                pitch = -Math.atan2((hFL + hFR) / 2 - (hHL + hHR) / 2, span);
                roll = Math.atan2((hHR + hFR) / 2 - (hHL + hFL) / 2, 2 * T[2]);
                const sp = Math.sin(pitch), sr = Math.sin(roll);
                const off = (z, x) => -sp * z + sr * x;
                y0 = Math.max(hHL - off(T[0], -T[2]), hHR - off(T[0], T[2]), hFL - off(T[1], -T[2]), hFR - off(T[1], T[2]));
                rec._tX = rec.x; rec._tZ = rec.z; rec._tYaw = rec.yaw;
                rec._tPitch = pitch; rec._tRoll = roll; rec._tY0 = y0;
            }
            const k = Math.min(1, 6 * dt);
            rec.tiltX = (rec.tiltX || 0) + (pitch - (rec.tiltX || 0)) * k;
            rec.tiltZ = (rec.tiltZ || 0) + (roll - (rec.tiltZ || 0)) * k;
            rec.tiltY = (rec.tiltY === undefined ? y0 : rec.tiltY) + (y0 - (rec.tiltY === undefined ? y0 : rec.tiltY)) * k;
            if (y0 > rec.tiltY) rec.tiltY = y0;   // never sink: rise at once, settle down smoothly
            const g = rec.group;
            g.rotation.order = 'YXZ';
            g.rotation.x = rec.tiltX; g.rotation.z = rec.tiltZ;
            g.position.y = rec.tiltY;
        }

        startAttack(rec, now) {
            rec.attackT = 0;
            rec.attackHitDone = false;
            rec.nextAttack = now + Math.max(0.4, rec.def.attackCooldown || 1.2) / (rec.slowT > 0 ? rec.slowF : 1);
            this.play(rec, 'Attack', 0.08, true);
        }

        startReturn(rec) {
            rec.aggro = false;
            rec.rallied = false;
            rec.state = 'return';
            rec.attackT = -1;
            if (rec.minotaurCasting) this.cleanupMinotaurShockwave(rec);
            if (rec.heartCast) this.heartCleanup(rec);
            rec.lastPath = -99;
            rec.hp = rec.maxHp; // leashing resets the fight
        }

        pickWander(rec) {
            // Patrol: фиксированный маршрут туда-обратно (задаётся в spawn как patrol:[{x,z},...])
            const patrol = rec.spawn.patrol;
            if (patrol && patrol.length >= 2) {
                if (rec.patrolIdx === undefined) { rec.patrolIdx = 0; rec.patrolDir = 1; }
                const next = rec.patrolIdx + rec.patrolDir;
                if (next >= patrol.length)      { rec.patrolDir = -1; rec.patrolIdx = patrol.length - 2; }
                else if (next < 0)              { rec.patrolDir =  1; rec.patrolIdx = 1; }
                else                            { rec.patrolIdx = next; }
                const pt = patrol[rec.patrolIdx];
                rec.goal.x = pt.x; rec.goal.z = pt.z;
                rec.state = 'wander';
                rec.lastPath = -99;
                return;
            }
            const wr = rec.def.wanderRadius || 0;
            if (wr <= 0.2) { rec.timer = 3 + Math.random() * 3; return; }
            for (let k = 0; k < 6; k++) {
                const a = Math.random() * Math.PI * 2, d = wr * (0.35 + 0.65 * Math.sqrt(Math.random()));
                const x = rec.home.x + Math.cos(a) * d, z = rec.home.z + Math.sin(a) * d;
                if (this.isWalkable(x, z, rec)) {
                    rec.goal.x = x; rec.goal.z = z;
                    rec.state = 'wander';
                    rec.lastPath = -99;
                    return;
                }
            }
            rec.timer = 2 + Math.random() * 2;
        }

        // Сетка прямоугольная (halfWorldX/Z, cellWidth/Height): переводим через worldToGrid самой сетки.
        // (Раньше здесь читались несуществующие pf.halfWorld / pf.cellSize -> NaN -> «всегда непроходимо»: мобы не блуждали.)
        /** жёсткая граница подземелья (стены/колонны храма): ни толчок, ни «стою в закрытой клетке» не пускают моба в камень */
        hardOK(x, z) {
            const d = this.game.dungeon;
            return !(d && d._isWalkPoint) || d._isWalkPoint(x, z);
        }

        isWalkable(x, z, rec) {
            const pf = this.pathfinder;
            if (!pf) return true;
            const g = pf.worldToGrid(x, z);
            // два этажа (cellar.js): моб подвала ходит по сетке подвала, остальные — по сетке поверхности, независимо от того, где герой
            if (pf._gridS && pf._gridU) {
                const want = (rec && rec.under) ? pf._gridU : pf._gridS;
                if (pf.grid !== want) { const keep = pf.grid; pf.grid = want; const r = pf.isWalkable(g.x, g.z); pf.grid = keep; return r; }
            }
            return pf.isWalkable(g.x, g.z);
        }

        // ---- этажи: высота пола под мобом, опорная высота, совпадение этажа с героем
        _cellarOf(id) { const l = this.game && this.game.cellars; if (!l) return null; for (let i = 0; i < l.length; i++) if (l[i].cfg && l[i].cfg.id === id) return l[i]; return null; }
        /** Опорная высота для getHeightAt: где моб стоял в прошлый раз (так он сам «выбирает» этаж: пол зала / лестница / земля). До первого шага — этаж из спавна. */
        _underRef(rec) {
            if (Number.isFinite(rec._lastY)) return rec._lastY;
            if (rec.spawn && Number.isFinite(rec.spawn.floorDy)) return this.terrain.getRawHeightAt(rec.x, rec.z) + rec.spawn.floorDy;   // стоит на настиле (сцена, терраса): floorDy — высота настила над землёй
            if (!rec.under) return null;
            const c = this._cellarOf(rec.under); return c ? c.F : null;
        }
        _gy(rec) {
            const y = this.terrain.getHeightAt(rec.x, rec.z, this._underRef(rec));
            rec._lastY = y;
            const l = this.game && this.game.cellars;
            if (l && l.length) {   // этаж моба — по его высоте внутри подвала: сидит глубже земли → «внизу» (для сетки, агро, атаки)
                let u = null;
                for (let i = 0; i < l.length; i++) {
                    const cl = l[i], q = cl.n.toLocal(rec.x, rec.z);
                    if (((Math.abs(q.lx) <= cl.n.hw + 0.2 && q.lz >= 0 && q.lz <= cl.n.L + 0.5) || cl._inRooms(q.lx, q.lz, 0)) && y < cl.y0 - 0.6) { u = cl.cfg.id; break; }
                }
                rec.under = u;
            }
            return y;
        }
        /** Моб и герой на одном этаже? (подвал — cellar.below; нет подвалов — всегда да) */
        sameLevel(rec) {
            const l = this.game && this.game.cellars;
            if (!l || !l.length) return true;
            let heroIn = null;
            for (let i = 0; i < l.length; i++) if (l[i].below) { heroIn = l[i].cfg && l[i].cfg.id; break; }
            return (rec.under || null) === (heroIn || null);
        }

        losTo(rec, x, z) {
            const pf = this.pathfinder;
            if (!pf) return true;
            const a = pf.worldToGrid(rec.x, rec.z), b = pf.worldToGrid(x, z);
            return pf.hasLineOfSight(a.x, a.z, b.x, b.z);
        }

        /**
         * Steps toward (tx, tz); returns true once within `stopDist`.
         * Direct steering with nav-grid line of sight, otherwise A* waypoints.
         */
        moveTo(rec, tx, tz, speed, dt, stopDist, now) {
            let dx = tx - rec.x, dz = tz - rec.z;
            const dist = Math.sqrt(dx * dx + dz * dz);
            if (dist <= stopDist) return true;

            rec.losT -= dt;
            if (rec.losT <= 0) {
                rec.losT = LOS_INTERVAL;
                rec.los = this.losTo(rec, tx, tz);
            }
            let sx = tx, sz = tz;
            if (!rec.los && this.pathfinder) {
                const moved = Math.hypot(tx - rec.pathGoal.x, tz - rec.pathGoal.z);
                if (!rec.path || (now - rec.lastPath >= REPATH_INTERVAL && moved > 0.8) || now - rec.lastPath > 3) {
                    if (now - rec.lastPath >= REPATH_INTERVAL) {
                        _v.set(tx, 0, tz);
                        rec.path = this.pathfinder.findPath({ x: rec.x, z: rec.z }, _v);
                        rec.pathIdx = 0;
                        rec.lastPath = now;
                        rec.pathGoal.x = tx; rec.pathGoal.z = tz;
                    }
                }
                const path = rec.path;
                while (path && rec.pathIdx < path.length && Math.hypot(path[rec.pathIdx].x - rec.x, path[rec.pathIdx].z - rec.z) < 0.3) rec.pathIdx++;
                if (path && rec.pathIdx < path.length) { sx = path[rec.pathIdx].x; sz = path[rec.pathIdx].z; }
                else if (path && path.length === 0) { return true; } // unreachable: give up where we are
            }
            dx = sx - rec.x; dz = sz - rec.z;
            const d = Math.sqrt(dx * dx + dz * dz);
            if (d > 1e-4) {
                const step = Math.min(d, speed * dt);
                const nx = rec.x + (dx / d) * step, nz = rec.z + (dz / d) * step;
                // Never step into water / blocked cells (e.g. while steering directly)
                if (this.hardOK(nx, nz) && (this.isWalkable(nx, nz, rec) || !this.isWalkable(rec.x, rec.z, rec))) {
                    rec.x = nx; rec.z = nz;
                    rec.speed = speed;
                } else {
                    rec.los = false; rec.losT = LOS_INTERVAL; // force the pathfinder next frame
                }
                this.turnTowards(rec, sx, sz, dt);
            }
            rec.y = this._gy(rec);
            this.play(rec, speed > (rec.def.walkSpeed || 1) * 1.2 && this.hasClip(rec, 'Run') ? 'Run' : (this.hasClip(rec, 'Walk') ? 'Walk' : 'Run'));
            return false;
        }

        turnTowards(rec, x, z, dt) {
            const dx = x - rec.x, dz = z - rec.z;
            if (dx * dx + dz * dz < 1e-6) return;
            const target = Math.atan2(dx, dz); // model faces +Z
            let diff = target - rec.yaw;
            while (diff < -Math.PI) diff += Math.PI * 2;
            while (diff > Math.PI) diff -= Math.PI * 2;
            rec.yaw += diff * Math.min(1, TURN_RATE * dt);
        }

        turnToYaw(rec, targetYaw, dt) {
            let diff = targetYaw - rec.yaw;
            while (diff < -Math.PI) diff += Math.PI * 2;
            while (diff > Math.PI) diff -= Math.PI * 2;
            rec.yaw += diff * Math.min(1, TURN_RATE * dt);
            return Math.abs(diff) < 0.05;
        }

        updateDead(rec, dt) {
            rec.deadT += dt;
            rec.speed = 0;
            const ct = rec.def.proceduralDeath ? 2.5 : CORPSE_TIME;
            if (rec.deadT > ct) {
                const t = (rec.deadT - ct) / SINK_TIME;
                rec.y = this._gy(rec) - t * (rec.height + 0.3);
                if (t >= 1) {
                    this.despawn(rec);
                    rec.state = 'gone';
                }
            }
        }

        // -----------------------------------------------------------
        // Damage
        // -----------------------------------------------------------
        isAlive(rec) { return !!(rec && rec.group && rec.state !== 'dead' && rec.state !== 'gone'); }
        /** Можно ли выбрать/ударить: живое и не «неприкасаемое» (creature.json или спавн `passive: true` — утки, бабочки, оленята). */
        isTargetable(rec) { return this.isAlive(rec) && !(rec.def && rec.def.passive); }

        /** Applies damage from the player (melee / Spark). Returns the damage actually dealt. */
        damage(rec, amount, source) {
            if (!this.isTargetable(rec) || !(amount > 0)) return 0;
            const ui = this.game.ui;
            if (rec.state === 'return') {
                if (ui && ui.floatAt) ui.floatAt('Уклонение', 'miss', rec.x, rec.y + rec.height + 0.3, rec.z);
                return 0;
            }
            const now = this.game.gameTime;
            rec.hp = Math.max(0, rec.hp - amount);
            rec.lastDamaged = now;
            rec.flashT = HIT_FLASH;
            if (ui && ui.floatAt) ui.floatAt(String(Math.round(amount)), source === 'spark' ? 'dmg-magic' : 'dmg', rec.x, rec.y + rec.height + 0.25, rec.z);
            window.dispatchEvent(new CustomEvent('game:creatureDamaged', { detail: { id: rec.id, type: rec.type, amount, hp: rec.hp, source } }));
            if (source === 'spark') {
                const st = this.state || (this.game && this.game.gameState);
                if (st && st.setQuestFlag) st.setQuestFlag('spark_hit_creature', true);
                const dlg = (this.game && this.game.ui && this.game.ui.dialog);
                if (dlg && dlg.updateTracker) dlg.updateTracker();
                if (this.game && this.game.ui && this.game.ui.updateQuestsProgress) this.game.ui.updateQuestsProgress();
                window.dispatchEvent(new CustomEvent('game:questUpdated'));
            }
            if (rec.hp <= 0) {
                this.kill(rec);
                return amount;
            }
            // Retaliate (and aggressive creatures that hadn't noticed yet)
            rec.aggro = true;
            // Hit reaction: never cuts an attack short, and not re-triggered constantly
            if (rec.attackT < 0 && now - rec.lastHitClip >= HIT_CLIP_GAP) {
                rec.lastHitClip = now;
                if (this.hasClip(rec, 'Hit')) {
                    this.play(rec, 'Hit', 0.06, true);
                    rec.staggerT = Math.min(0.45, rec.actions.Hit.getClip().duration);
                } else {
                    rec.staggerT = 0.25;
                }
            }
            return amount;
        }

        kill(rec) {
            rec.state = 'dead';
            rec.deadT = 0;
            rec.attackT = -1;
            rec.aggro = false;
            rec.rallied = false;
            rec.staggerT = 0;
            rec.stunT = 0;
            rec.stunOn = false;
            const i = this.proxies.indexOf(rec.proxy);
            if (i >= 0) this.proxies.splice(i, 1);
            if (this.hasClip(rec, 'Death') && !rec.def.proceduralDeath) {
                this.play(rec, 'Death', 0.1, true);
            } else if (rec.mixer) {
                // Если у модели нет анимации Death (носорог, динозавры и др.) — плавно возвращаем ноги из бега в спокойную позу
                if (this.hasClip(rec, 'Idle')) {
                    this.play(rec, 'Idle', 0.18, true);
                } else {
                    rec.mixer.stopAllAction();
                }
            }
            if (this.hovered === rec) this.hovered = null;
            this.hideHpBar(rec);
            if (rec.minotaurCasting) this.cleanupMinotaurShockwave(rec);
            if (rec.heartCast) this.heartCleanup(rec);
            if (this.state) this.state.setKilled(this.location.id, rec.id, Math.floor(Date.now() / 1000));
            const bd = this.location.dungeon;
            if (this.state && bd && bd.bossId === rec.id) this.state.setKilled(this.location.id, '__cleared', Math.floor(Date.now() / 1000));   // boss killed under the dungeon-reset rules
            this.dropLoot(rec);
            window.dispatchEvent(new CustomEvent('game:creatureKilled', {
                detail: { id: rec.id, type: rec.type, level: rec.level, levelMult: rec.levelMult, rank: rec.rank, xpMult: rec.xpMult, xpReward: rec.xpReward }
            }));
        }

        /**
         * creature.json `drops: [{item, count, chance?}]` and gold: straight into the bag/purse.
         */
        dropLoot(rec) {
            const wo = this.game.worldObjects, st = this.state, ui = this.game.ui;
            if (!st) return;

            // Таблица добычи по ступеням (creature.json lootTiers): ступень = наибольший ключ <= уровня существа
            (pickLootTier(rec.def.lootTiers, rec.level) || []).forEach((r, i) => {
                const ch = (r && r.rankChance && r.rankChance[rec.rank] !== undefined) ? r.rankChance[rec.rank] : (r && r.chance);   // rankChance: шанс по рангу моба
                if (!r || (ch !== undefined && Math.random() > ch)) return;
                const Items = window.AveloraItems;
                let pool = Array.isArray(r.pool) ? r.pool.filter(id => Items.get(id)) : (r.item && Items.get(r.item) ? [r.item] : []);
                if (r.forClass) {   // only what the hero's class can wear/wield
                    const cls = this.game.character && this.game.character.config && this.game.character.config.id;
                    pool = pool.filter(id => !Items.classRestriction(id, cls) && (!Items.get(id).dropClass || Items.get(id).dropClass === cls));   // dropClass: бижутерия «для класса» падает только своему
                    // Чужой основной стат (инт / ловкость / сила) = бесполезная вещь: ткань с интом не падает лучнику
                    const own = { mage: 'int', archer: 'dex', warrior: 'str' }[cls];
                    if (own) pool = pool.filter(id => {
                        const st = Items.get(id).stats || {};
                        const prim = ['str', 'dex', 'int'].filter(k => st[k] > 0);
                        return !prim.length || prim.indexOf(own) >= 0;
                    });
                }
                if (!pool.length) return;
                const id = pool[Math.floor(Math.random() * pool.length)], want = Math.max(1, (r.rankCount && r.rankCount[rec.rank]) || r.count || 1);
                const got = st.inventory.add(id, want), def = Items.get(id);
                if (got > 0 && ui) { ui.bagFloat(`+${got} ${def.name}`, 0.25 + i * 0.15); ui.pulseInventory(); }
                if (got < want && wo) wo.addDrop(id, want - got, rec.x + 0.6 + i * 0.4, rec.z + 0.6);
            });

            // Gold drop
            const gRange = rec.scaledGold;
            if (Array.isArray(gRange) && gRange[1] > 0) {
                const gMin = gRange[0] || 0, gMax = gRange[1] || gMin;
                const gAmount = Math.max(1, Math.round(gMin + Math.random() * (gMax - gMin)));
                if (gAmount > 0) {
                    st.addGold(gAmount);
                    if (ui && ui.bagFloat) { ui.bagFloat(`+${gAmount} 🪙`, 0.05); }
                }
            }

            const drops = rec.def.drops;
            if (!Array.isArray(drops)) return;
            drops.forEach((d, i) => {
                if (!d || !d.item || !window.AveloraItems.get(d.item) || (d.chance !== undefined && Math.random() > d.chance)) return;
                const want = Math.max(1, d.count || 1);
                const got = st.inventory.add(d.item, want);
                const def = window.AveloraItems.get(d.item);
                if (got > 0 && ui) { ui.bagFloat(`+${got} ${def.name}`, (i + 1) * 0.15); ui.pulseInventory(); }
                const left = want - got;
                if (left > 0 && wo) {
                    if (ui) ui.floatText('Сумка полна', 'warn', i * 0.2 + 0.1);
                    const a = (i / Math.max(1, drops.length)) * Math.PI * 2 + rec.y;
                    wo.addDrop(d.item, left, rec.x + Math.cos(a) * 0.6, rec.z + Math.sin(a) * 0.6);
                }
            });
        }

        /**
         * Knockback (skill.json `knockback: {distance, duration}`): pushes the creature away from (fromX, fromZ)
         * with a velocity that decays to 0 over `duration`. creature.json `knockbackResist` 0..1 shortens it
         * (1 = immune). Cuts a running attack; walls / water stop the slide (see stepKnockback).
         */
        knockback(rec, fromX, fromZ, kb) {
            if (!kb || !this.isTargetable(rec)) return;
            const resist = Math.max(0, Math.min(1, rec.def.knockbackResist || 0));
            const dist = (kb.distance || 0) * (1 - resist);
            if (!(dist > 0.05)) return;
            let dx = rec.x - fromX, dz = rec.z - fromZ, d = Math.hypot(dx, dz);
            if (d < 0.05) { const a = Math.random() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); d = 1; }
            const dur = Math.max(0.1, kb.duration || 0.35);
            rec.kbDx = dx / d; rec.kbDz = dz / d;
            rec.kbT = rec.kbDur = dur;
            rec.kbV0 = 2 * dist / dur;          // linear slow-down: travelled distance = v0 * dur / 2
            rec.attackT = -1; rec.path = null; rec.lastPath = -99;
            rec.staggerT = Math.max(rec.staggerT, dur + 0.15);
            if (this.hasClip(rec, 'Hit')) this.play(rec, 'Hit', 0.06, true);
        }

        /**
         * Slow (skill.json `slow: {factor, duration}`): movement, attacks and animations run at `factor` (0.1..1) speed
         * for `duration` s. creature.json `slowResist` 0..1 weakens it (1 = immune). A stronger/longer slow is not overwritten by a weaker one.
         */
        slow(rec, sl, fx) {
            if (!sl || !this.isTargetable(rec)) return;
            const resist = Math.max(0, Math.min(1, rec.def.slowResist || 0));
            const f0 = Math.max(0.1, Math.min(1, sl.factor || 0.5));
            const f = 1 - (1 - f0) * (1 - resist);
            const dur = Math.max(0, sl.duration || 3) * (1 - resist * 0.5);
            if (!(dur > 0) || f >= 0.999) return;
            rec.slowF = rec.slowT > 0 ? Math.min(rec.slowF, f) : f;
            rec.slowT = Math.max(rec.slowT, dur);
            if (fx) rec.slowFx = fx;
            else if (rec.slowT <= 0) rec.slowFx = null;
        }

        /** Общие геометрии и материалы для ледяного эффекта (создаются лениво 1 раз). */
        _ensureIceRes() {
            if (this._iceRes) return this._iceRes;
            const ringGeo = new THREE.CircleGeometry(1.18, 12);
            ringGeo.rotateX(-Math.PI / 2);
            const ringMat = new THREE.MeshBasicMaterial({
                color: 0xaee8ff, transparent: true, opacity: 0.34, depthWrite: false
            });

            // Корона из 7 гранёных ледяных кристаллов в одной BufferGeometry (1 draw call)
            const N = 7, SIDES = 5;
            const pos = new Float32Array(N * SIDES * 9);
            let p = 0;
            for (let i = 0; i < N; i++) {
                const a = (i / N) * Math.PI * 2 + (i % 2 ? 0.14 : -0.1);
                const rad = 0.72 + (i % 3) * 0.11;
                const cx = Math.cos(a) * rad, cz = Math.sin(a) * rad;
                const h = 0.62 + ((i * 37) % 10) * 0.048;
                const br = 0.14 + (i % 2) * 0.04;
                const tilt = 0.22 + (i % 3) * 0.07;
                const tx = cx + Math.cos(a) * h * tilt;
                const tz = cz + Math.sin(a) * h * tilt;
                for (let s = 0; s < SIDES; s++) {
                    const a0 = a + (s / SIDES) * Math.PI * 2;
                    const a1 = a + ((s + 1) / SIDES) * Math.PI * 2;
                    const x0 = cx + Math.cos(a0) * br, z0 = cz + Math.sin(a0) * br;
                    const x1 = cx + Math.cos(a1) * br, z1 = cz + Math.sin(a1) * br;
                    pos[p++] = x0; pos[p++] = -0.04; pos[p++] = z0;
                    pos[p++] = x1; pos[p++] = -0.04; pos[p++] = z1;
                    pos[p++] = tx; pos[p++] = h;     pos[p++] = tz;
                }
            }
            const crystalGeo = new THREE.BufferGeometry();
            crystalGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            crystalGeo.computeVertexNormals();
            const crystalMat = new THREE.MeshStandardMaterial({
                color: 0x8be2ff, emissive: 0x164a66, emissiveIntensity: 0.22,
                roughness: 0.18, metalness: 0.08, transparent: true, opacity: 0.74,
                flatShading: true, depthWrite: false
            });

            // Процедурная текстура снежинки 32x32
            const c = document.createElement('canvas');
            c.width = c.height = 32;
            const ctx = c.getContext('2d');
            const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 14);
            g.addColorStop(0, 'rgba(255,255,255,1)');
            g.addColorStop(0.45, 'rgba(210,242,255,0.65)');
            g.addColorStop(1, 'rgba(180,235,255,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 32, 32);
            ctx.strokeStyle = 'rgba(255,255,255,0.92)';
            ctx.lineWidth = 1.6;
            ctx.lineCap = 'round';
            for (let k = 0; k < 3; k++) {
                const ang = (k * Math.PI) / 3;
                const dx = Math.cos(ang) * 11, dy = Math.sin(ang) * 11;
                ctx.beginPath();
                ctx.moveTo(16 - dx, 16 - dy);
                ctx.lineTo(16 + dx, 16 + dy);
                ctx.stroke();
            }
            const snowTex = new THREE.CanvasTexture(c);
            const snowMat = new THREE.PointsMaterial({
                map: snowTex, color: 0xdcf4ff, size: 0.16, sizeAttenuation: true,
                transparent: true, opacity: 0.88, depthWrite: false
            });

            this._iceRes = { ringGeo, ringMat, crystalGeo, crystalMat, snowTex, snowMat };
            return this._iceRes;
        }

        _ensureIceFx(rec) {
            if (rec._iceFx) return rec._iceFx;
            const res = this._ensureIceRes();
            const group = new THREE.Group();
            group.visible = false;

            const ring = new THREE.Mesh(res.ringGeo, res.ringMat);
            ring.position.y = 0.025;
            ring.renderOrder = 2;
            const crystals = new THREE.Mesh(res.crystalGeo, res.crystalMat);
            crystals.renderOrder = 3;
            group.add(ring);
            group.add(crystals);

            const COUNT = 9;
            const snowPos = new Float32Array(COUNT * 3);
            const snowData = [];
            for (let i = 0; i < COUNT; i++) {
                snowData.push({
                    a: (i / COUNT) * Math.PI * 2 + Math.random() * 0.4,
                    rad: 0.65 + (i % 3) * 0.22,
                    y: (i / COUNT),
                    vy: 0.35 + (i % 3) * 0.12,
                    va: (i % 2 ? 1 : -1) * (1.1 + (i % 4) * 0.25)
                });
            }
            const snowGeo = new THREE.BufferGeometry();
            snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
            const points = new THREE.Points(snowGeo, res.snowMat);
            points.frustumCulled = false;
            points.renderOrder = 4;
            group.add(points);

            rec.group.add(group);
            rec._iceFx = { group, ring, crystals, snowGeo, snowData, age: 0 };
            return rec._iceFx;
        }

        _updateIceFx(rec, delta, active) {
            if (!active) {
                if (rec._iceFx && rec._iceFx.group.visible) {
                    rec._iceFx.group.visible = false;
                    rec._iceFx.age = 0;
                }
                return;
            }
            const fx = this._ensureIceFx(rec);
            fx.group.visible = true;
            // Кристаллы стоят в земле, а не вращаются вместе с разворотами моба
            fx.group.rotation.y = -rec.yaw;
            fx.age = Math.min(0.2, fx.age + delta);
            const inK = fx.age / 0.2;
            const outK = Math.min(1, rec.slowT / 0.35);
            const k = Math.min(inK * (2 - inK), outK);

            const r = Math.max(0.36, (rec.def.hitRadius || 0.45) * 1.05);
            const h = Math.min(0.68, Math.max(0.26, (rec.height || 1.0) * 0.32));
            const groundOffset = rec.def.flyHeight ? -rec.def.flyHeight : 0;
            fx.ring.position.y = groundOffset + 0.025;
            fx.crystals.position.y = groundOffset;
            fx.ring.scale.setScalar(r * (0.45 + 0.55 * k));
            fx.crystals.scale.set(r, h * Math.max(0.05, k), r);

            if (!rec.group.visible) return;
            const mh = Math.max(0.6, rec.height || 1.0);
            const arr = fx.snowGeo.attributes.position.array;
            for (let i = 0; i < fx.snowData.length; i++) {
                const d = fx.snowData[i];
                d.a += d.va * delta;
                d.y -= d.vy * delta;
                if (d.y < 0) d.y += 1;
                const sr = r * d.rad;
                arr[i * 3] = Math.cos(d.a) * sr;
                arr[i * 3 + 1] = 0.08 + d.y * mh * 0.95;
                arr[i * 3 + 2] = Math.sin(d.a) * sr;
            }
            fx.snowGeo.attributes.position.needsUpdate = true;
        }

        /**
         * Stun (skill.json `stun: {duration}`): target is completely paralyzed (cannot move or attack)
         * for `duration` seconds.
         */
        stun(rec, stCfg) {
            if (!stCfg || !this.isTargetable(rec)) return;
            const dur = typeof stCfg === 'number' ? stCfg : (stCfg.duration || 5);
            const resist = Math.max(0, Math.min(1, rec.def.stunResist || 0));
            const finalDur = Math.max(0, dur * (1 - resist));
            if (finalDur <= 0) return;
            rec.stunT = Math.max(rec.stunT || 0, finalDur);
            rec.attackT = -1;
            rec.path = null;
            rec.speed = 0;
            const ui = this.game.ui;
            if (ui && ui.floatAt) {
                ui.floatAt('Оглушение (' + (Math.round(finalDur * 10) / 10) + ' с)', 'warn', rec.x, rec.y + rec.height + 0.45, rec.z);
            }
        }

        stepKnockback(rec, dt) {
            const t0 = rec.kbT;
            rec.kbT = Math.max(0, t0 - dt);
            const step = rec.kbV0 * ((t0 + rec.kbT) * 0.5 / rec.kbDur) * Math.min(dt, t0);   // trapezoid: exact total distance
            const nx = rec.x + rec.kbDx * step, nz = rec.z + rec.kbDz * step;
            if (this.hardOK(nx, nz) && (this.isWalkable(nx, nz, rec) || !this.isWalkable(rec.x, rec.z, rec))) { rec.x = nx; rec.z = nz; }   // standing on a blocked nav cell (tree margin): do not get stuck
            else if (this.hardOK(nx, rec.z) && this.isWalkable(nx, rec.z, rec)) rec.x = nx;      // slide along a wall
            else if (this.hardOK(rec.x, nz) && this.isWalkable(rec.x, nz, rec)) rec.z = nz;
            else rec.kbT = 0;                                     // blocked
            rec.y = this._gy(rec);
        }

        /** Spark impact hook (window 'game:skillImpact'): damage every creature whose body is within the radius. */
        applySplash(detail) {
            if (!detail || !detail.point || !(detail.amount > 0) || this.disposed) return;
            const pt = detail.point, R = detail.radius || 1;
            for (let i = 0; i < this.list.length; i++) {
                const rec = this.list[i];
                if (!this.isTargetable(rec)) continue;
                if (detail.excludeId && rec.id === detail.excludeId) continue;
                const d = Math.hypot(rec.x - pt.x, rec.z - pt.z) - (rec.def.hitRadius || 0.4);
                if (d <= R && pt.y <= rec.y + rec.height + R) {
                    const dealt = this.damage(rec, detail.amount, 'spark');
                    if (dealt > 0 && detail.knockback) this.knockback(rec, pt.x, pt.z, detail.knockback);
                    if (dealt > 0 && detail.slow) this.slow(rec, detail.slow, detail.slowFx || (detail.damage && detail.damage.type === 'ice' ? 'ice' : null));
                    if (dealt > 0 && detail.stun) this.stun(rec, detail.stun);
                    if (detail.skillId === 'spark') {
                        const st = this.state || (this.game && this.game.gameState);
                        if (st && st.setQuestFlag) st.setQuestFlag('spark_hit_creature', true);
                        const dlg = (this.game && this.game.ui && this.game.ui.dialog);
                        if (dlg && dlg.updateTracker) dlg.updateTracker();
                        if (this.game && this.game.ui && this.game.ui.updateQuestsProgress) this.game.ui.updateQuestsProgress();
                        window.dispatchEvent(new CustomEvent('game:questUpdated'));
                    }
                }
            }
        }

        /** Общие геометрии и материалы для эффекта ранения crippling_shot (лениво, 1 раз). */
        _ensureWoundRes() {
            if (this._woundRes) return this._woundRes;

            // Пятно крови на земле — градиентный круг
            const splat = document.createElement('canvas');
            splat.width = splat.height = 64;
            const sc = splat.getContext('2d');
            const sg = sc.createRadialGradient(32, 32, 0, 32, 32, 28);
            sg.addColorStop(0,    'rgba(140,6,6,0.9)');
            sg.addColorStop(0.4,  'rgba(100,3,3,0.6)');
            sg.addColorStop(0.75, 'rgba(60,1,1,0.25)');
            sg.addColorStop(1,    'rgba(30,0,0,0)');
            sc.fillStyle = sg;
            sc.beginPath(); sc.arc(32, 32, 28, 0, Math.PI * 2); sc.fill();
            for (let i = 0; i < 6; i++) {
                const a = (i / 6) * Math.PI * 2 + 0.4;
                const rr = 12 + (i % 3) * 7;
                const cx = 32 + Math.cos(a) * rr, cy = 32 + Math.sin(a) * rr;
                const gr = sc.createRadialGradient(cx, cy, 0, cx, cy, 5 + (i % 2) * 3);
                gr.addColorStop(0, 'rgba(120,4,4,0.65)');
                gr.addColorStop(1, 'rgba(60,0,0,0)');
                sc.fillStyle = gr;
                sc.beginPath(); sc.arc(cx, cy, 5 + (i % 2) * 3, 0, Math.PI * 2); sc.fill();
            }
            const splatTex = new THREE.CanvasTexture(splat);
            const splatMat = new THREE.MeshBasicMaterial({
                map: splatTex, transparent: true, opacity: 0.8, depthWrite: false
            });

            // Текстура капли крови — ярче, заметнее
            const dropTex = document.createElement('canvas');
            dropTex.width = dropTex.height = 24;
            const dc = dropTex.getContext('2d');
            const dg = dc.createRadialGradient(12, 12, 0, 12, 12, 10);
            dg.addColorStop(0,   'rgba(230,20,20,1)');
            dg.addColorStop(0.4, 'rgba(160,8,8,0.8)');
            dg.addColorStop(1,   'rgba(80,0,0,0)');
            dc.fillStyle = dg;
            dc.beginPath(); dc.arc(12, 12, 10, 0, Math.PI * 2); dc.fill();
            const dropTex3 = new THREE.CanvasTexture(dropTex);
            const dropMat = new THREE.PointsMaterial({
                map: dropTex3, color: 0xff2020, size: 0.19, sizeAttenuation: true,
                transparent: true, opacity: 0.92, depthWrite: false
            });

            this._woundRes = { splatTex, splatMat, dropTex3, dropMat };
            return this._woundRes;
        }

        _ensureWoundFx(rec) {
            if (rec._woundFx) return rec._woundFx;
            const res = this._ensureWoundRes();
            const group = new THREE.Group();
            group.visible = false;

            // Плоская текстура крови на земле — своя геометрия на каждого моба
            const splatGeo = new THREE.PlaneGeometry(1, 1);
            splatGeo.rotateX(-Math.PI / 2);
            const splat = new THREE.Mesh(splatGeo, res.splatMat);
            splat.position.y = 0.03;
            splat.renderOrder = 2;
            group.add(splat);

            // Капли крови — PER-INSTANCE буфер позиций
            const DROP_COUNT = 7;
            const dropPos = new Float32Array(DROP_COUNT * 3);
            const dropGeo = new THREE.BufferGeometry();
            dropGeo.setAttribute('position', new THREE.BufferAttribute(dropPos, 3));
            const drops = new THREE.Points(dropGeo, res.dropMat);
            drops.frustumCulled = false;
            drops.renderOrder = 3;
            group.add(drops);

            rec.group.add(group);

            const dropData = [];
            for (let i = 0; i < DROP_COUNT; i++) {
                dropData.push({
                    a:   (i / DROP_COUNT) * Math.PI * 2 + Math.random() * 0.6,
                    rad: 0.2 + (i % 3) * 0.18,
                    y:   Math.random(),
                    vy:  0.22 + (i % 3) * 0.09
                });
            }
            rec._woundFx = { group, splat, splatGeo, drops, dropGeo, dropData, age: 0 };
            return rec._woundFx;
        }

        _updateWoundFx(rec, delta, active) {
            if (!active) {
                if (rec._woundFx && rec._woundFx.group.visible) {
                    rec._woundFx.group.visible = false;
                    rec._woundFx.age = 0;
                }
                return;
            }
            const fx = this._ensureWoundFx(rec);
            fx.group.visible = true;
            fx.group.rotation.y = -rec.yaw;

            fx.age = Math.min(0.25, fx.age + delta);
            const inK  = fx.age / 0.25;
            const outK = Math.min(1, rec.slowT / 0.4);
            const k    = Math.min(inK * (2 - inK), outK);

            const r = Math.max(0.38, (rec.def.hitRadius || 0.45) * 1.3);
            fx.splat.scale.setScalar(r * 2.6 * k);
            // Для четвероногих подниmaем чуть выше — чтоб не уходила в землю
            fx.splat.position.y = 0.03 + (rec.def.flyHeight || 0);

            if (!rec.group.visible) return;
            const mh = Math.max(0.45, rec.height || 1.0);
            const posArr = fx.dropGeo.attributes.position.array;  // per-instance
            for (let i = 0; i < fx.dropData.length; i++) {
                const d = fx.dropData[i];
                d.y -= d.vy * delta;
                if (d.y < 0) d.y += 1;
                const sr = r * d.rad * k;
                posArr[i * 3]     = Math.cos(d.a) * sr;
                posArr[i * 3 + 1] = 0.05 + d.y * mh * 0.6;
                posArr[i * 3 + 2] = Math.sin(d.a) * sr;
            }
            fx.dropGeo.attributes.position.needsUpdate = true;
        }

        /** Общие геометрии и материалы для эффекта стана (лениво, 1 раз). */
        _ensureStunRes() {
            if (this._stunRes) return this._stunRes;

            // Процедурная текстура для искр: мягкое яркое пятно с острыми лучами
            const c = document.createElement('canvas');
            c.width = c.height = 48;
            const ctx = c.getContext('2d');
            // Сердцевина
            const g = ctx.createRadialGradient(24, 24, 0, 24, 24, 20);
            g.addColorStop(0,   'rgba(255,255,255,1)');
            g.addColorStop(0.18,'rgba(255,248,180,1)');
            g.addColorStop(0.42,'rgba(255,220,60,0.7)');
            g.addColorStop(1,   'rgba(255,200,30,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 48, 48);
            // Острые горизонтальные лучи — делают искру, а не шарик
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.fillStyle = 'rgba(255,255,220,0.55)';
            for (let r = 0; r < 4; r++) {
                ctx.save();
                ctx.translate(24, 24);
                ctx.rotate(r * Math.PI / 4);
                ctx.scale(1, 0.14);
                const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, 20);
                rg.addColorStop(0, 'rgba(255,255,255,0.9)');
                rg.addColorStop(1, 'rgba(255,255,255,0)');
                ctx.fillStyle = rg;
                ctx.beginPath();
                ctx.arc(0, 0, 20, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
            ctx.restore();
            const sparkTex = new THREE.CanvasTexture(c);

            // 5 искр-Points (позиции меняются в update)
            const COUNT = 5;
            const sparkMat = new THREE.PointsMaterial({
                map: sparkTex, color: 0xfffde0, size: 0.28, sizeAttenuation: true,
                transparent: true, opacity: 0.95, depthWrite: false,
                blending: THREE.AdditiveBlending
            });

            // Дуга-орбита: тонкое кольцо из LineLoop — видно плоскость вращения искр (статическая геометрия)
            const SEG = 48;
            const arcPos = new Float32Array((SEG + 1) * 3);
            for (let i = 0; i <= SEG; i++) {
                const a = (i / SEG) * Math.PI * 2;
                arcPos[i * 3]     = Math.cos(a);
                arcPos[i * 3 + 1] = 0;
                arcPos[i * 3 + 2] = Math.sin(a);
            }
            const arcGeo = new THREE.BufferGeometry();
            arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPos, 3));
            const arcMat = new THREE.LineBasicMaterial({
                color: 0xffe566, transparent: true, opacity: 0.22, depthWrite: false,
                blending: THREE.AdditiveBlending
            });

            this._stunRes = { sparkTex, sparkMat, arcGeo, arcMat, COUNT };
            return this._stunRes;
        }

        _ensureStunFx(rec) {
            if (rec._stunFx) return rec._stunFx;
            const res = this._ensureStunRes();
            const group = new THREE.Group();
            group.visible = false;

            const arc = new THREE.LineLoop(res.arcGeo, res.arcMat);
            arc.renderOrder = 5;
            const sparkPos = new Float32Array(res.COUNT * 3);
            const sparkGeo = new THREE.BufferGeometry();
            sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
            const points = new THREE.Points(sparkGeo, res.sparkMat);
            points.frustumCulled = false;
            points.renderOrder = 6;
            group.add(arc);
            group.add(points);

            rec.group.add(group);

            // Данные по каждой искре
            const COUNT = res.COUNT;
            const sparks = [];
            for (let i = 0; i < COUNT; i++) {
                sparks.push({
                    phase:  (i / COUNT) * Math.PI * 2,  // угол по орбите
                    yPhase: (i / COUNT) * Math.PI * 2,  // боковое колебание
                    speed:  1.8 + (i % 3) * 0.55        // угловая скорость (рад/с)
                });
            }
            rec._stunFx = { group, arc, points, sparkGeo, sparks, age: 0 };
            return rec._stunFx;
        }

        _updateStunFx(rec, delta, active) {
            if (!active) {
                if (rec._stunFx && rec._stunFx.group.visible) {
                    rec._stunFx.group.visible = false;
                    rec._stunFx.age = 0;
                }
                return;
            }
            const fx = this._ensureStunFx(rec);
            fx.group.visible = true;
            fx.group.rotation.y = -rec.yaw; // искры не вращаются с мобом

            fx.age = Math.min(0.18, fx.age + delta);
            const inK  = fx.age / 0.18;
            const outK = Math.min(1, rec.stunT / 0.4);
            const k    = Math.min(inK * (2 - inK), outK); // плавное появление/исчезновение

            const mh = Math.max(0.7, rec.height || 1.0);
            // Орбита: расположена чуть выше головы
            const orbitY = mh + 0.38;
            const orbitR = Math.max(0.32, (rec.def.hitRadius || 0.4) * 1.2 + 0.18);

            // Масштаб кольца орбиты
            fx.arc.position.y = orbitY;
            fx.arc.scale.setScalar(orbitR * k);

            if (!rec.group.visible) return;

            const arr = fx.sparkGeo.attributes.position.array;
            const t   = this.game.gameTime;
            for (let i = 0; i < fx.sparks.length; i++) {
                const sp = fx.sparks[i];
                sp.phase += sp.speed * delta;
                // Вертикальное колебание по синусу — искры «живые», немного прыгают
                const yOff = Math.sin(sp.yPhase + t * 3.5 + i) * 0.14 * k;
                const a = sp.phase;
                arr[i * 3]     = Math.cos(a) * orbitR * k;
                arr[i * 3 + 1] = orbitY + yOff;
                arr[i * 3 + 2] = Math.sin(a) * orbitR * k;
            }
            fx.sparkGeo.attributes.position.needsUpdate = true;
        }

        /** Projectile collision (skills.js): alive creature whose body cylinder contains `pos`, or null. */
        hitTest(pos) {
            for (let i = 0; i < this.list.length; i++) {
                const rec = this.list[i];
                if (!this.isTargetable(rec)) continue;
                const r = rec.def.hitRadius || 0.4;
                const dx = pos.x - rec.x, dz = pos.z - rec.z;
                if (dx * dx + dz * dz <= r * r && pos.y >= rec.y - 0.1 && pos.y <= rec.y + rec.height + 0.1) return rec;
            }
            return null;
        }

        /** Creature under the raycaster, or nearest candidate within smart distance tolerance. */
        pickAt(raycaster) {
            if (!this.proxies.length) return null;
            // 1. Direct hit on proxy cylinder
            const hit = raycaster.intersectObjects(this.proxies, false)[0];
            if (hit && hit.object && hit.object.userData && hit.object.userData.creature) {
                return hit.object.userData.creature;
            }

            // 2. Distant smart picking (allows easily targeting distant visible creatures)
            const ray = raycaster.ray;
            const origin = ray.origin;
            const dir = ray.direction;
            let bestRec = null;
            let bestScore = Infinity;

            for (let i = 0; i < this.list.length; i++) {
                const rec = this.list[i];
                if (!this.isTargetable(rec)) continue;

                const cy = rec.y + (rec.height || 0.8) * 0.5;
                const dx = rec.x - origin.x;
                const dy = cy - origin.y;
                const dz = rec.z - origin.z;

                const proj = dx * dir.x + dy * dir.y + dz * dir.z;
                if (proj <= 1.0 || proj > 95.0) continue;

                const px = origin.x + dir.x * proj;
                const py = origin.y + dir.y * proj;
                const pz = origin.z + dir.z * proj;
                const distToRay = Math.hypot(rec.x - px, cy - py, rec.z - pz);

                const baseR = (rec.def && rec.def.hitRadius) || 0.45;
                const isFlyer = (rec.def && rec.def.flyHeight > 0) || rec.type === 'bee' || rec.type === 'dragonfly';
                const allowedRadius = Math.max(isFlyer ? 0.85 : baseR, proj * (isFlyer ? 0.065 : 0.045));

                if (distToRay <= allowedRadius) {
                    const score = distToRay / allowedRadius;
                    if (score < bestScore) {
                        bestScore = score;
                        bestRec = rec;
                    }
                }
            }

            return bestRec;
        }

        /** Player died / respawned: every living creature forgets the fight and goes home at full health. */
        resetAll() {
            this.list.forEach(rec => {
                if (!this.isAlive(rec)) return;
                rec.aggro = false;
                rec.attackT = -1;
                rec.staggerT = 0;
                rec.slowT = 0;
                rec.slowFx = null;
                rec.stunT = 0;
                rec.stunOn = false;
                rec.hp = rec.maxHp;
                rec.x = rec.home.x; rec.z = rec.home.z;
                rec.y = this._gy(rec);
                rec.state = 'idle';
                rec.timer = 1 + Math.random() * 2;
                rec.path = null;
                this.play(rec, 'Idle', 0.1);
            });
        }

        /**
         * location.dungeon.rally = { triggerId, radius, types }: when the hero comes within `radius` of the trigger
         * creature's home (the kobold room) every living creature of those types in the dungeon (rats, spiders)
         * aggroes and runs to attack, ignoring its leash.
         */
        updateRally(playerAlive) {
            const rl = this.location.dungeon && this.location.dungeon.rally;
            const c = this.game.character;
            if (!rl || !c || !playerAlive) { this._rallyIn = false; return; }
            const trig = this.list.find(r => r.id === rl.triggerId);
            if (!trig) return;
            const inside = Math.hypot(c.position.x - trig.home.x, c.position.z - trig.home.z) < (rl.radius || 16);
            if (inside && !this._rallyIn) {
                this.list.forEach(r => {
                    if (!r.group || r.state === 'dead' || r.state === 'gone' || r.state === 'spawning') return;
                    if (!(rl.types || []).includes(r.type) || r.aggro) return;
                    r.rallied = true;
                    r.aggro = true;
                });
            }
            this._rallyIn = inside;
        }

        // -----------------------------------------------------------
        // Respawn (real wall-clock time)
        // -----------------------------------------------------------
        checkRespawns() {
            const st = this.state;
            if (!st) return;
            // В подземелье индивидуального респавна нет (данж сбрасывается только целиком после убийства босса и выхода)
            if (this.location && this.location.isDungeon) return;
            const now = Math.floor(Date.now() / 1000);
            for (let i = 0; i < this.list.length; i++) {
                const rec = this.list[i];
                if (rec.state !== 'gone' || rec.group || rec.slain) continue;
                const t = st.getKilled(this.location.id, rec.id);
                if (t !== null) {
                    const deathTime = (t < 1e9) ? (now - Math.max(0, this.playTime - t)) : t;
                    if (now - deathTime < this.respawnSeconds(rec.def)) continue;
                    st.clearKilled(this.location.id, rec.id);
                }
                rec.state = 'spawning';
                this.spawn(rec, true);
            }
        }

        // -----------------------------------------------------------
        // HP bars (DOM, only while damaged / targeted / hovered)
        // -----------------------------------------------------------
        ensureHpBar(rec) {
            if (rec.hpEl || !this.labelsEl) return;
            const el = document.createElement('div');
            el.className = 'creature-hp';
            const fill = document.createElement('div');
            fill.className = 'creature-hp-fill';
            el.appendChild(fill);
            el.style.display = 'none';
            this.labelsEl.appendChild(el);
            rec.hpEl = el; rec.hpFill = fill; rec.hpShown = false; rec.hpFrac = -1;
        }

        hideHpBar(rec) {
            if (rec.hpEl && rec.hpShown) { rec.hpEl.style.display = 'none'; rec.hpShown = false; }
        }

        updateHpBars() {
            const g = this.game;
            const combat = g.combat;
            const engTarget = combat ? combat.targetCreature() : null;
            const selTarget = combat ? combat.selectedTarget : null;
            const w = window.innerWidth, h = window.innerHeight;
            for (let i = 0; i < this.list.length; i++) {
                const rec = this.list[i];
                const alive = this.isAlive(rec);
                const want = alive && (rec === engTarget || rec === selTarget || rec === this.hovered
                    || g.gameTime - rec.lastDamaged < HP_BAR_SHOW
                    || (rec.hp < rec.maxHp && rec.aggro));
                if (!want) { this.hideHpBar(rec); continue; }
                this.ensureHpBar(rec);
                if (!rec.hpEl) continue;
                _v.set(rec.x, rec.y + (rec.def.hpBarHeight || rec.height) + 0.35, rec.z).project(g.camera);   // hpBarHeight: у летунов анимация поднимает тело выше габарита позы
                if (_v.z >= 1 || _v.x < -1.1 || _v.x > 1.1 || _v.y < -1.1 || _v.y > 1.1) { this.hideHpBar(rec); continue; }
                if (!rec.hpShown) { rec.hpEl.style.display = 'block'; rec.hpShown = true; }
                const frac = Math.round(rec.hp / rec.maxHp * 100) / 100;
                if (frac !== rec.hpFrac) { rec.hpFrac = frac; rec.hpFill.style.width = (frac * 100) + '%'; }
                rec.hpEl.style.transform = `translate(-50%, -100%) translate(${((_v.x + 1) / 2 * w).toFixed(1)}px, ${((1 - _v.y) / 2 * h).toFixed(1)}px)`;
            }
        }

        // -----------------------------------------------------------
        // Tests / debug
        // -----------------------------------------------------------
        get(id) { return this.list.find(r => r.id === id) || null; }
        aliveCount() { return this.list.filter(r => this.isAlive(r)).length; }
        /** Screen position of a creature's body (tests click/tap on it). */
        screenPos(rec) {
            _v.set(rec.x, rec.y + (rec.def.hpBarHeight || rec.height) * 0.5, rec.z).project(this.game.camera);
            return [(_v.x + 1) / 2 * window.innerWidth, (1 - _v.y) / 2 * window.innerHeight];
        }

        // -----------------------------------------------------------
        // Minotaur Boss Mechanics (ancientCatacombs)
        // -----------------------------------------------------------
        startMinotaurShockwave(rec, now, c) {
            rec.minotaurCasting = true;
            rec.minotaurCastT = 0;
            rec.minotaurCastPhase = 'roar';
            rec.speed = 0;
            rec.attackT = -1;
            if (this.hasClip(rec, 'Greeting')) {
                this.play(rec, 'Greeting', 0.15, true);
            }

            // Вспышка жаровен в зале босса
            const env = this.game.environment;
            if (env && env.dungeon && typeof env.dungeon.flareBraziers === 'function') {
                env.dungeon.flareBraziers(4.0);
            }

            // Предупреждение для игрока
            const ui = this.game.ui;
            if (ui && ui.floatText) {
                ui.floatText('Минотавр сотрясает катакомбы! В укрытие за колонну!', 'warn', 0.1);
            }

            // Создаем визуальный телеграф на полу под минотавром
            if (this.root) {
                const rGeo = new THREE.RingGeometry(0.5, 6.0, 32);
                rGeo.rotateX(-Math.PI / 2);
                const rMat = new THREE.MeshBasicMaterial({
                    color: 0xff4400,
                    transparent: true,
                    opacity: 0.35,
                    side: THREE.DoubleSide,
                    depthWrite: false
                });
                const telegraph = new THREE.Mesh(rGeo, rMat);
                telegraph.position.set(rec.x, rec.y + 0.05, rec.z);
                this.root.add(telegraph);
                rec.minotaurTelegraph = telegraph;
            }
        }

        updateMinotaurShockwave(rec, dt, now, c, playerAlive) {
            rec.minotaurCastT += dt;
            rec.speed = 0;

            if (c && c.position) {
                this.turnTowards(rec, c.position.x, c.position.z, dt * 0.8);
            }

            if (rec.minotaurTelegraph) {
                rec.minotaurTelegraph.position.set(rec.x, rec.y + 0.05, rec.z);
                const pulse = 0.3 + 0.25 * Math.sin(rec.minotaurCastT * 8.0);
                rec.minotaurTelegraph.material.opacity = pulse;
                const scale = 1.0 + Math.min(1.5, rec.minotaurCastT * 0.6);
                rec.minotaurTelegraph.scale.set(scale, 1, scale);
            }

            // Фаза 1: Рев и ярость (Greeting)
            if (rec.minotaurCastPhase === 'roar' && rec.minotaurCastT >= 2.0) {
                rec.minotaurCastPhase = 'slam';
                if (this.hasClip(rec, 'Attack')) {
                    this.play(rec, 'Attack', 0.08, true);
                }
            }

            // Фаза 2: Сокрушительный удар в пол катакомб (Attack)
            if (rec.minotaurCastPhase === 'slam' && rec.minotaurCastT >= 2.5) {
                rec.minotaurCastPhase = 'aftermath';
                this.executeMinotaurShockwaveImpact(rec, c, playerAlive);
            }

            // Завершение каста
            if (rec.minotaurCastT >= 3.6) {
                this.cleanupMinotaurShockwave(rec);
                rec.minotaurCasting = false;
                rec.minotaurSkillTimer = now + 16.0 + Math.random() * 4.0;
                this.play(rec, 'Idle', 0.15);
            }
        }

        executeMinotaurShockwaveImpact(rec, c, playerAlive) {
            if (rec.minotaurTelegraph) {
                if (this.root) this.root.remove(rec.minotaurTelegraph);
                if (rec.minotaurTelegraph.geometry) rec.minotaurTelegraph.geometry.dispose();
                if (rec.minotaurTelegraph.material) rec.minotaurTelegraph.material.dispose();
                rec.minotaurTelegraph = null;
            }

            // Огненная ударная волна по полу зала
            if (this.root) {
                const waveGeo = new THREE.RingGeometry(0.5, 2.2, 36);
                waveGeo.rotateX(-Math.PI / 2);
                const waveMat = new THREE.MeshBasicMaterial({
                    color: 0xff3300,
                    transparent: true,
                    opacity: 0.85,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                    blending: THREE.AdditiveBlending
                });
                const waveMesh = new THREE.Mesh(waveGeo, waveMat);
                waveMesh.position.set(rec.x, rec.y + 0.08, rec.z);
                this.root.add(waveMesh);

                const startTime = performance.now();
                const waveDuration = 700;
                const maxRadius = 24.0;

                const animateWave = () => {
                    const elapsed = performance.now() - startTime;
                    const progress = elapsed / waveDuration;
                    if (progress >= 1.0 || this.disposed || !waveMesh.parent) {
                        if (waveMesh.parent) waveMesh.parent.remove(waveMesh);
                        waveGeo.dispose();
                        waveMat.dispose();
                        return;
                    }
                    const curScale = 1.0 + progress * (maxRadius / 2.2);
                    waveMesh.scale.set(curScale, 1, curScale);
                    waveMat.opacity = 0.85 * (1.0 - progress);
                    requestAnimationFrame(animateWave);
                };
                requestAnimationFrame(animateWave);
            }

            if (!playerAlive || !c || !c.position) return;
            const px = c.position.x, pz = c.position.z;
            const dist = Math.hypot(px - rec.x, pz - rec.z);
            const ui = this.game.ui;

            if (dist <= 22.0) {
                const covered = this.isBehindDungeonColumn(rec.x, rec.z, px, pz);
                if (covered) {
                    if (ui && ui.floatAt) {
                        ui.floatAt('Укрытие за колонной! 0 урона', 'gain', px, c.position.y + 1.8, pz);
                    }
                    if (ui && ui.floatText) {
                        ui.floatText('Колонна защитила от огненной волны!', 'gain', 0.2);
                    }
                } else {
                    const dmg = Math.round(36 + Math.random() * 12);
                    if (this.game.combat) {
                        this.game.combat.damagePlayer(dmg, rec);
                    }
                    if (ui && ui.floatAt) {
                        ui.floatAt(`Огненная волна! -${dmg}`, 'dmg-magic', px, c.position.y + 2.0, pz);
                    }
                    const cam = this.game.camera;
                    if (cam && typeof cam.shake === 'function') {
                        cam.shake(0.35, 14);
                    }
                }
            }
        }

        cleanupMinotaurShockwave(rec) {
            rec.minotaurCasting = false;
            rec.minotaurCastT = 0;
            if (rec.minotaurTelegraph) {
                if (this.root) this.root.remove(rec.minotaurTelegraph);
                if (rec.minotaurTelegraph.geometry) rec.minotaurTelegraph.geometry.dispose();
                if (rec.minotaurTelegraph.material) rec.minotaurTelegraph.material.dispose();
                rec.minotaurTelegraph = null;
            }
        }


        // -----------------------------------------------------------
        // Сердце Стихий (босс Храма Стихий): стихийные умения с предупреждением на полу
        // огонь — кольцо пламени по всему залу (спасает колонна), вода — приливы кругами, воздух — три луча-веера, камень — обвал
        // -----------------------------------------------------------
        heartStart(rec, now, c) {
            const order = ['fire', 'water', 'air', 'stone'];
            let k;
            do { k = order[(Math.random() * 4) | 0]; } while (k === rec.heartLast && Math.random() < 0.85);
            rec.heartLast = k;
            rec.speed = 0; rec.attackT = -1;
            const cast = rec.heartCast = { k, t: 0, zones: [], end: 3.0 };
            const ui = this.game.ui;
            const msg = {
                fire: 'Сердце Стихий вызывает огненное кольцо! Прячьтесь за колонной!',
                water: 'Сердце Стихий поднимает приливы! Уйдите с отмеченных кругов!',
                air: 'Сердце Стихий заряжает бурю! Уйдите с линий удара!',
                stone: 'Сердце Стихий обрушивает камни! Не стойте на отметках!'
            }[k];
            if (ui && ui.floatText) ui.floatText(msg, 'warn', 0.1);
            const px = c && c.position ? c.position.x : rec.x, pz = c && c.position ? c.position.z : rec.z + 1;
            const color = { fire: 0xff4a14, water: 0x3aa8ff, air: 0xdff2ff, stone: 0xc89a5a }[k];
            const dmgBase = 50 * Math.max(1, (rec.level || 10) / 10);
            const circle = (x, z, r, delay, o) => cast.zones.push(Object.assign({ type: 'circle', x, z, r, delay, color }, o || {}));
            const clampX = x => Math.max(-13, Math.min(13, x)), clampZ = z => Math.max(12, Math.min(38, z));
            if (k === 'fire') {
                circle(rec.x, rec.z, 19.0, 2.6, { cover: true, dmg: dmgBase * 1.15, label: 'Огненное кольцо' });
                cast.end = 3.6;
            } else if (k === 'water') {
                circle(px, pz, 2.7, 2.2, { dmg: dmgBase, label: 'Прилив' });
                for (let i = 0; i < 4; i++) { const a = Math.random() * 6.28, d = 3 + Math.random() * 6; circle(clampX(px + Math.cos(a) * d), clampZ(pz + Math.sin(a) * d), 2.7, 2.2 + i * 0.15, { dmg: dmgBase, label: 'Прилив' }); }
                cast.end = 3.4;
            } else if (k === 'air') {
                const base = Math.atan2(pz - rec.z, px - rec.x);
                for (const da of [-0.55, 0, 0.55]) { const a = base + da; cast.zones.push({ type: 'rect', x: rec.x, z: rec.z, dx: Math.cos(a), dz: Math.sin(a), len: 26, w: 3.0, delay: 2.0, color, dmg: dmgBase * 1.05, label: 'Буря' }); }
                cast.end = 3.0;
            } else {
                circle(px, pz, 2.3, 1.8, { dmg: dmgBase, label: 'Обвал' });
                for (let i = 0; i < 6; i++) { const a = Math.random() * 6.28, d = 2 + Math.random() * 8; circle(clampX(px + Math.cos(a) * d), clampZ(pz + Math.sin(a) * d), 2.3, 1.8 + i * 0.12, { dmg: dmgBase, label: 'Обвал' }); }
                cast.end = 3.0;
            }
            if (this.root) cast.zones.forEach(zn => {
                const mats = [];
                const mk = (geo, op) => { const m = new THREE.MeshBasicMaterial({ color: zn.color, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false }); mats.push(m); const o = new THREE.Mesh(geo, m); o.renderOrder = 6; this.root.add(o); return o; };
                if (zn.type === 'circle') {
                    zn.base = mk(new THREE.CircleGeometry(zn.r, 40).rotateX(-Math.PI / 2), 0.22);
                    zn.fill = mk(new THREE.CircleGeometry(zn.r, 40).rotateX(-Math.PI / 2), 0.4);
                    zn.base.position.set(zn.x, rec.y + 0.06, zn.z); zn.fill.position.set(zn.x, rec.y + 0.07, zn.z); zn.fill.scale.set(0.01, 1, 0.01);
                } else {
                    zn.base = mk(new THREE.PlaneGeometry(zn.len, zn.w).rotateX(-Math.PI / 2).translate(zn.len / 2, 0, 0), 0.2);
                    zn.fill = mk(new THREE.PlaneGeometry(zn.len, zn.w).rotateX(-Math.PI / 2).translate(zn.len / 2, 0, 0), 0.4);
                    for (const m of [zn.base, zn.fill]) { m.position.set(zn.x, rec.y + 0.06, zn.z); m.rotation.y = -Math.atan2(zn.dz, zn.dx); }
                    zn.fill.scale.set(0.01, 1, 1);
                }
                zn.mats = mats;
            });
        }

        heartHit(rec, zn, px, pz) {
            if (zn.type === 'circle') {
                if (Math.hypot(px - zn.x, pz - zn.z) > zn.r) return false;
                if (zn.cover && this.heartCovered(rec.x, rec.z, px, pz)) return 'cover';
                return true;
            }
            const rx = (px - zn.x) * zn.dx + (pz - zn.z) * zn.dz, ry = Math.abs(-(px - zn.x) * zn.dz + (pz - zn.z) * zn.dx);
            return rx >= 0 && rx <= zn.len && ry <= zn.w / 2;
        }

        heartCovered(bx, bz, px, pz) {
            const d = this.game.dungeon, pil = d && d.pillars;
            if (!pil) return false;
            const vx = px - bx, vz = pz - bz, L2 = vx * vx + vz * vz;
            if (L2 < 0.01) return false;
            for (let i = 0; i < pil.length; i++) {
                const q = pil[i]; if (q[2] < 0.7) continue;                      // только колонны, не жаровни
                const t = Math.max(0, Math.min(1, ((q[0] - bx) * vx + (q[1] - bz) * vz) / L2));
                if (Math.hypot(bx + vx * t - q[0], bz + vz * t - q[1]) < q[2] + 0.15 && t < 0.98) return true;
            }
            return false;
        }

        heartUpdate(rec, dt, now, c, playerAlive) {
            const cast = rec.heartCast;
            cast.t += dt; rec.speed = 0;
            if (c && c.position) this.turnTowards(rec, c.position.x, c.position.z, dt * 0.8);
            const ui = this.game.ui;
            for (let i = 0; i < cast.zones.length; i++) {
                const zn = cast.zones[i];
                if (!zn.base) continue;
                if (!zn.fired) {
                    const pr = Math.min(1, cast.t / zn.delay);
                    if (zn.type === 'circle') zn.fill.scale.set(Math.max(0.01, pr), 1, Math.max(0.01, pr)); else zn.fill.scale.set(Math.max(0.01, pr), 1, 1);
                    zn.base.material.opacity = 0.16 + 0.1 * Math.sin(cast.t * 9);
                    if (cast.t >= zn.delay) {
                        zn.fired = true; zn.flashT = 0;
                        zn.fill.material.opacity = 0.9; zn.fill.scale.set(1, 1, 1);
                        if (playerAlive && c && c.position && this.game.combat && this.sameLevel(rec)) {
                            const px = c.position.x, pz = c.position.z, hit = this.heartHit(rec, zn, px, pz);
                            if (hit === 'cover') {
                                if (ui && ui.floatAt) ui.floatAt('Укрытие за колонной! 0 урона', 'gain', px, c.position.y + 1.8, pz);
                            } else if (hit && !cast.hitDone) {
                                cast.hitDone = true;                                              // за одно умение игрок получает урон один раз
                                const dmg = Math.round(zn.dmg * (0.9 + Math.random() * 0.25));
                                this.game.combat.damagePlayer(dmg, rec);
                                if (ui && ui.floatAt) ui.floatAt(`${zn.label}! -${dmg}`, 'dmg-magic', px, c.position.y + 2.0, pz);
                                const cam = this.game.camera; if (cam && typeof cam.shake === 'function') cam.shake(0.3, 12);
                            }
                        }
                    }
                } else {
                    zn.flashT += dt;
                    const f = Math.max(0, 1 - zn.flashT / 0.45);
                    zn.fill.material.opacity = 0.9 * f; zn.base.material.opacity = 0.2 * f;
                }
            }
            if (cast.t >= cast.end) {
                this.heartCleanup(rec);
                rec.heartTimer = now + 8.5 + Math.random() * 3.0;
                this.play(rec, 'Idle', 0.15);
            }
        }

        heartCleanup(rec) {
            const cast = rec.heartCast;
            if (cast) cast.zones.forEach(zn => {
                [zn.base, zn.fill].forEach(m => { if (m) { if (m.parent) m.parent.remove(m); if (m.geometry) m.geometry.dispose(); } });
                (zn.mats || []).forEach(m => m.dispose());
            });
            rec.heartCast = null;
        }

        isBehindDungeonColumn(bx, bz, px, pz) {
            const cols = window.AVELORA_DUNGEON_COLUMNS ||
                (this.game.environment && this.game.environment.dungeon && this.game.environment.dungeon.columns);
            if (!cols || cols.length === 0) return false;

            const vx = px - bx, vz = pz - bz;
            const vLenSq = vx * vx + vz * vz;
            if (vLenSq < 0.01) return false;

            const colRadius = 1.45;

            for (let i = 0; i < cols.length; i++) {
                const col = cols[i];
                const wx = col.x - bx, wz = col.z - bz;
                const t = (wx * vx + wz * vz) / vLenSq;
                if (t > 0.08 && t < 0.95) {
                    const projX = bx + t * vx, projZ = bz + t * vz;
                    const d = Math.hypot(col.x - projX, col.z - projZ);
                    if (d <= colRadius) return true;
                }
            }
            return false;
        }

        dispose() {
            this.disposed = true;
            window.removeEventListener('game:skillImpact', this.onSkillImpact);
            this.list.forEach(rec => {
                if (rec.group) this.despawn(rec);
                if (rec.hpEl) { rec.hpEl.remove(); rec.hpEl = null; }
            });
            this.list.length = 0;
            this.proxies.length = 0;
            Object.keys(this.proxyGeos).forEach(k => this.proxyGeos[k].dispose());
            this.proxyGeos = {};
            (this.autoGeos || []).forEach(q => q.dispose()); this.autoGeos = null;
            if (this._iceRes) {
                this._iceRes.ringGeo.dispose();
                this._iceRes.ringMat.dispose();
                this._iceRes.crystalGeo.dispose();
                this._iceRes.crystalMat.dispose();
                this._iceRes.snowTex.dispose();
                this._iceRes.snowMat.dispose();
                this._iceRes = null;
            }
            if (this._stunRes) {
                this._stunRes.sparkMat.dispose();
                this._stunRes.sparkTex.dispose();
                this._stunRes.arcGeo.dispose();
                this._stunRes.arcMat.dispose();
                this._stunRes = null;
            }
            if (this._woundRes) {
                this._woundRes.splatTex.dispose();
                this._woundRes.splatMat.dispose();
                this._woundRes.dropTex3.dispose();
                this._woundRes.dropMat.dispose();
                this._woundRes = null;
            }
            // Templates are never in the scene: free their GPU resources (clones share them)
            Object.keys(this.templates).forEach(k => this.templates[k].then(tpl => {
                const geos = new Set(), mats = new Set();
                tpl.scene.traverse(o => {
                    if (o.geometry) geos.add(o.geometry);
                    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => mats.add(m));
                });
                mats.forEach(m => {
                    Object.keys(m).forEach(key => { if (m[key] && m[key].isTexture) m[key].dispose(); });
                    m.dispose();
                });
                geos.forEach(g => g.dispose());
            }));
            this.templates = {};
        }
    }

    AveloraCreatures.FLASH_COLOR = new THREE.Color(1.0, 0.12, 0.05);
    AveloraCreatures.ICE_COLOR   = new THREE.Color(0.25, 0.62, 1.0);
    AveloraCreatures.ICE_TINT   = new THREE.Color(0.58, 0.86, 1.0);
    AveloraCreatures.STUN_COLOR  = new THREE.Color(1.0, 0.95, 0.4);
    AveloraCreatures.WOUND_COLOR = new THREE.Color(0.55, 0.02, 0.02);
    AveloraCreatures.cloneSkinned = cloneSkinned;
    window.AveloraCreatures = AveloraCreatures;
})();
