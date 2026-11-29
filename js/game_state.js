/**
 * Avelora — Persistent per-character game state (inventory, hotbar, collected
 * pickups, equipment)
 *
 * Deliberately SEPARATE from the position save (save.js, `avelora_save_<id>`,
 * written every 20 s): that format stays untouched so existing players' saves
 * keep working. This one lives under its own key:
 *
 *   avelora_state_<characterId> = {
 *     version: 1, characterId,
 *     inventory: Array(32) of {item, count} | null,
 *     hotbar:    Array(24) of {type: 'skill'|'item', id} | null,
 *     pickupsTaken: { <locationId>: { <pickupId>: takenCount } },
 *     equipped:  { right: itemId | null, head, neck, cloak, body, hands, ring, ring2, legs, feet },
 *     // --- optional since the combat/harvest milestone (still version 1: a
 *     // --- state without them loads as "nothing dropped/killed/felled, 0 s") ---
 *     ground:   { <locationId>: [{ uid, item, count, x, z, r }] },  // dynamic piles
 *     killed:   { <locationId>: { <creatureSpawnId>: playTimeAtDeath } },
 *     felled:   { <locationId>: { <treeObjectId>: playTimeAtFell } },
 *     playTime: seconds of PLAYED (unpaused, in-world) time — respawn/regrow clock
 *     returnTo: locationId the player teleported home ("Возвращение домой") from, or null
 *     xp: accumulated experience (level is derived, see hero.js)
 *     returnPos: { x, z, r } exact spot in that location (or null)
 *   }
 *
 * WRITE-ON-CHANGE: the state is written immediately whenever something in it
 * changes (pickup, bag/hotbar rearrange, equip) — it's tiny, so this is cheap —
 * plus once on beforeunload as a safety net. There is no periodic timer.
 *
 * Loading never crashes: missing / corrupt / unknown-version state -> a fresh
 * empty state; known state is sanitized (unknown items/skills dropped, counts
 * clamped to stackMax, skills the character doesn't have removed from the bar).
 * A player with an old position save and no state key simply starts with an
 * empty bag and sees all pickups in the world.
 */
(function () {
    'use strict';

    const STATE_VERSION = 1;
    const KEY_PREFIX = 'avelora_state_';
    const HOTBAR_SIZE = 24; // 12 slots on each of 2 pages

    function keyFor(characterId) { return KEY_PREFIX + characterId; }

    // Skills EVERY character has, regardless of content/characters/<id>/skills.json.
    // They are always appended LAST: combat skills are added to a character's skills.json
    // and therefore always come before these.
    const UNIVERSAL_SKILLS = ['home_recall', 'mount_wolf', 'mount_horse', 'mount_snowfang', 'portal_gazebo', 'portal_savanna', 'portal_runelands', 'portal_frost'];   // телепорты учат все классы (маны не требуют)

    // Skills that every save made before skills had to be learned already owns
    const LEGACY_SKILLS = [];

    function resolveClassId(id) {
        if (!id) return 'mage';
        if (id === 'mage' || id === 'archer' || id === 'warrior') return id;
        if (window.AveloraSlots && window.AveloraSlots.getClassForSaveId) {
            const cls = window.AveloraSlots.getClassForSaveId(id);
            if (cls) return cls;
        }
        return 'mage';
    }

    /** Every skill this character CAN learn (content/characters/<id>/skills.json + universal skills like home_recall). */
    function skillCatalog(characterId) {
        const chars = (window.GAME_CONTENT && window.GAME_CONTENT.characters) || {};
        const skills = (window.GAME_CONTENT && window.GAME_CONTENT.skills) || {};
        const classKey = resolveClassId(characterId);
        const cfg = chars[classKey] || chars[characterId] || chars.mage;
        let own = (cfg && Array.isArray(cfg.skills)) ? cfg.skills.filter(id => Object.prototype.hasOwnProperty.call(skills, id)) : [];
        UNIVERSAL_SKILLS.forEach(u => {
            if (Object.prototype.hasOwnProperty.call(skills, u) && !own.includes(u)) own.push(u);
        });
        return own;
    }

    /**
     * Skill ids this character may use now: ONLY the skills it has LEARNED (no free unearned skills).
     */
    function characterSkills(characterId, learned) {
        const skills = (window.GAME_CONTENT && window.GAME_CONTENT.skills) || {};
        const has = id => Object.prototype.hasOwnProperty.call(skills, id);
        const cat = skillCatalog(characterId);
        if (!Array.isArray(learned)) return cat.filter(has);
        return learned.filter(id => cat.includes(id) && has(id));
    }

    function sanitizeLearnedRecipes(raw) {
        if (!Array.isArray(raw)) return [];
        const all = (window.GAME_CONTENT && window.GAME_CONTENT.recipes) || {};
        return raw.filter(id => typeof id === 'string' && Object.prototype.hasOwnProperty.call(all, id));
    }

    function sanitizeInventory(raw) {
        const Items = window.AveloraItems;
        const out = new Array(Items.INVENTORY_SIZE).fill(null);
        if (!Array.isArray(raw)) return out;
        for (let i = 0; i < out.length && i < raw.length; i++) {
            const c = raw[i];
            if (!c || typeof c !== 'object' || !Items.get(c.item)) continue;
            const n = Math.floor(Number(c.count));
            if (!(n >= 1)) continue;
            const entry = { item: c.item, count: Math.min(n, Items.stackMax(c.item)) };
            if (c.up) {
                const up = parseInt(c.up, 10);
                if (up > 0) entry.up = up;
            }
            if (Array.isArray(c.gems) && c.gems.length > 0) {
                entry.gems = c.gems.filter(g => g && Items.get(g));
            }
            out[i] = entry;
        }
        return out;
    }

    /** Chest contents: { "<locationId>/<propId>": [ {item,count} | null, ... ] } (length = the chest's slots). */
    function sanitizeChests(raw) {
        const Items = window.AveloraItems;
        const out = {};
        if (!raw || typeof raw !== 'object') return out;
        Object.keys(raw).forEach(key => {
            const arr = raw[key];
            if (!Array.isArray(arr)) return;
            const cells = new Array(Math.min(arr.length, 96)).fill(null);
            for (let i = 0; i < cells.length; i++) {
                const c = arr[i];
                if (!c || typeof c !== 'object' || !Items.get(c.item)) continue;
                const n = Math.floor(Number(c.count));
                if (n >= 1) {
                    const entry = { item: c.item, count: Math.min(n, Items.stackMax(c.item)) };
                    if (c.up) {
                        const up = parseInt(c.up, 10);
                        if (up > 0) entry.up = up;
                    }
                    if (Array.isArray(c.gems) && c.gems.length > 0) {
                        entry.gems = c.gems.filter(g => g && Items.get(g));
                    }
                    cells[i] = entry;
                }
            }
            out[key] = cells;
        });
        return out;
    }

    /** Player buildings: { "<locationId>": [ {uid, type, x, z, r} ] } (building.js). */
    function sanitizeBuildings(raw) {
        const out = {};
        if (!raw || typeof raw !== 'object') return out;
        Object.keys(raw).forEach(loc => {
            const arr = raw[loc];
            if (!Array.isArray(arr)) return;
            const list = [];
            arr.forEach(b => {
                if (!b || typeof b.type !== 'string') return;
                const x = Number(b.x), z = Number(b.z), r = Number(b.r), uid = Math.floor(Number(b.uid));
                if (!Number.isFinite(x) || !Number.isFinite(z) || !(uid >= 1)) return;
                const item = { uid, type: b.type, x, z, r: Number.isFinite(r) ? r : 0 };
                if (b.y !== undefined && Number.isFinite(Number(b.y))) item.y = Number(b.y);
                list.push(item);
            });
            if (list.length) out[loc] = list.slice(0, 1000);
        });
        return out;
    }

    function sanitizeHotbar(raw, characterId, learned) {
        const out = new Array(HOTBAR_SIZE).fill(null);
        const skills = characterSkills(characterId, learned);
        if (Array.isArray(raw)) {
            // Older saves stored 10 slots per page. Insert the two new first-page
            // slots before page 2 so existing page-2 bindings keep their positions.
            const shiftLegacyPageTwo = raw.length <= 22;
            for (let i = 0; i < raw.length; i++) {
                const targetIndex = shiftLegacyPageTwo && i >= 10 ? i + 2 : i;
                if (targetIndex >= HOTBAR_SIZE) continue;
                const e = raw[i];
                if (!e || typeof e !== 'object' || typeof e.id !== 'string') continue;
                if (e.type === 'skill' && skills.includes(e.id)) out[targetIndex] = { type: 'skill', id: e.id };
                else if (e.type === 'item' && window.AveloraItems.canHotbar(e.id)) out[targetIndex] = { type: 'item', id: e.id };
            }
        }
        // If hotbar has no skills, populate slots with learned skills:
        // Slot 0 is reserved for basic weapon/fist attack, so combat skills fill slots 1..4,
        // and utility/universal skills (like home_recall) go to slot 5 (utility slot).
        const hasAnySkill = out.some(e => e && e.type === 'skill');
        if (!hasAnySkill && skills.length > 0) {
            skills.forEach(skillId => {
                if (UNIVERSAL_SKILLS.includes(skillId)) {
                    // Place universal/utility skills in slot 5 (or first free utility slot 5..9)
                    if (!out[5]) {
                        out[5] = { type: 'skill', id: skillId };
                    } else {
                        const freeIdx = [6, 7, 8, 9, 1, 2, 3, 4].find(i => !out[i]);
                        if (freeIdx !== undefined) out[freeIdx] = { type: 'skill', id: skillId };
                    }
                } else {
                    // Combat skills start at slot 1 so slot 0 stays free for basic attack
                    const freeIdx = [1, 2, 3, 4, 5, 6, 7, 8, 9].find(i => !out[i]);
                    if (freeIdx !== undefined) out[freeIdx] = { type: 'skill', id: skillId };
                }
            });
        }
        return out;
    }

    /** ground: {loc: [{uid,item,count,x,z,r}]} — unknown items / bad numbers dropped. */
    function sanitizeGround(raw, playTime) {
        const out = {};
        if (!raw || typeof raw !== 'object') return out;
        const now = Math.floor(Date.now() / 1000);
        Object.keys(raw).forEach(locId => {
            const list = raw[locId];
            if (!Array.isArray(list)) return;
            const clean = [];
            const seen = new Set();
            list.forEach(g => {
                if (!g || typeof g !== 'object' || !window.AveloraItems.get(g.item)) return;
                const n = Math.floor(Number(g.count));
                const x = Number(g.x), z = Number(g.z), r = Number(g.r);
                if (!(n >= 1) || !Number.isFinite(x) || !Number.isFinite(z)) return;
                let uid = typeof g.uid === 'string' && g.uid ? g.uid : newUid();
                while (seen.has(uid)) uid = newUid();
                seen.add(uid);
                let born = Number(g.born);
                if (Number.isFinite(born) && born >= 0) {
                    // Legacy migration: convert in-game playTime (< 1e9) to real wall-clock timestamp
                    if (born < 1e9) {
                        const elapsed = Math.max(0, (Number(playTime) || 0) - born);
                        born = now - elapsed;
                    }
                } else {
                    born = null;
                }
                clean.push({ uid, item: g.item, count: Math.min(n, 9999), x, z, r: Number.isFinite(r) ? r : 0, born });
            });
            if (clean.length) out[locId] = clean;
        });
        return out;
    }

    /** {loc: {id: number}} with finite, non-negative numbers only (killed / felled). */
    function sanitizeCounts(raw) {
        const out = {};
        if (!raw || typeof raw !== 'object') return out;
        Object.keys(raw).forEach(id => { const n = Math.floor(Number(raw[id])); if (n > 0) out[id] = Math.min(n, 9999); });
        return out;
    }

    function sanitizeSlain(raw) {
        const out = {};
        if (!raw || typeof raw !== 'object') return out;
        Object.keys(raw).forEach(loc => {
            if (!raw[loc] || typeof raw[loc] !== 'object') return;
            const ids = Object.keys(raw[loc]).filter(id => raw[loc][id] === true);
            if (ids.length) { out[loc] = {}; ids.forEach(id => { out[loc][id] = true; }); }
        });
        return out;
    }

    function sanitizeQuests(raw) {
        const out = {};
        if (!raw || typeof raw !== 'object') return out;
        Object.keys(raw).forEach(id => { if (raw[id] === 'active' || raw[id] === 'done') out[id] = raw[id]; });
        return out;
    }

    function sanitizeTimeMap(raw, playTime) {
        const out = {};
        if (!raw || typeof raw !== 'object') return out;
        const now = Math.floor(Date.now() / 1000);
        Object.keys(raw).forEach(locId => {
            const m = raw[locId];
            if (!m || typeof m !== 'object') return;
            const clean = {};
            Object.keys(m).forEach(id => {
                let t = Number(m[id]);
                if (Number.isFinite(t) && t >= 0) {
                    // Legacy migration: convert in-game playTime (< 1e9) to real wall-clock timestamp
                    if (t < 1e9) {
                        const elapsed = Math.max(0, (Number(playTime) || 0) - t);
                        t = now - elapsed;
                    }
                    clean[id] = t;
                }
            });
            if (Object.keys(clean).length) out[locId] = clean;
        });
        return out;
    }

    let uidCounter = 0;
    /** Ground-drop id: unique enough for one character's save (not gameplay timing). */
    function newUid() {
        uidCounter = (uidCounter + 1) % 1296;
        return 'g' + Date.now().toString(36) + uidCounter.toString(36) + Math.floor(Math.random() * 1296).toString(36);
    }

    function sanitizeTaken(raw) {
        const out = {};
        if (!raw || typeof raw !== 'object') return out;
        Object.keys(raw).forEach(locId => {
            const m = raw[locId];
            if (!m || typeof m !== 'object') return;
            const clean = {};
            Object.keys(m).forEach(pid => {
                const n = Math.floor(Number(m[pid]));
                if (n > 0) clean[pid] = n;
            });
            if (Object.keys(clean).length) out[locId] = clean;
        });
        return out;
    }

    class CharacterState {
        constructor(characterId, data, classId) {
            data = data || {};
            this.characterId = characterId;
            this.classId = classId || data.classId || resolveClassId(characterId);
            this.inventory = new window.AveloraItems.Inventory(sanitizeInventory(data.inventory), () => this.save());
            // Learned skills (bought from NPCs, dialog.js). A new character knows none; an older save keeps what it had.
            const cat = skillCatalog(this.classId);
            if (Array.isArray(data.learnedSkills)) this.learnedSkills = data.learnedSkills.filter(id => cat.includes(id));
            else this.learnedSkills = data.version ? LEGACY_SKILLS.filter(id => cat.includes(id)) : [];
            this.learnedRecipes = sanitizeLearnedRecipes(data.learnedRecipes);
            this.questFlags = (data.questFlags && typeof data.questFlags === 'object') ? Object.assign({}, data.questFlags) : {};
            this.hotbar = sanitizeHotbar(data.hotbar, this.classId, this.learnedSkills);
            this.pickupsTaken = sanitizeTaken(data.pickupsTaken);
            const eq = (data.equipped && typeof data.equipped === 'object') ? data.equipped : {};
            const eqUp = (data.equippedUpgrades && typeof data.equippedUpgrades === 'object') ? data.equippedUpgrades : {};
            const eqGems = (data.equippedGems && typeof data.equippedGems === 'object') ? data.equippedGems : {};
            this.equipped = { right: null, head: null, neck: null, cloak: null, body: null, hands: null, ring: null, ring2: null, legs: null, feet: null };
            this.equippedUpgrades = { right: 0, head: 0, neck: 0, cloak: 0, body: 0, hands: 0, ring: 0, ring2: 0, legs: 0, feet: 0 };
            this.equippedGems = { right: [], head: [], neck: [], cloak: [], body: [], hands: [], ring: [], ring2: [], legs: [], feet: [] };
            ['head', 'neck', 'cloak', 'body', 'hands', 'ring', 'ring2', 'legs', 'feet'].forEach(slot => {
                const reqSlot = (slot === 'ring2') ? 'ring' : slot;
                if (window.AveloraItems.isEquippable(eq[slot]) && window.AveloraItems.equipSlot(eq[slot]) === reqSlot) {
                    this.equipped[slot] = eq[slot];
                    const u = parseInt(eqUp[slot], 10);
                    if (u > 0) this.equippedUpgrades[slot] = u;
                    if (Array.isArray(eqGems[slot])) {
                        this.equippedGems[slot] = eqGems[slot].filter(g => g && window.AveloraItems.get(g));
                    }
                }
            });
            // An item in the hand (state.equipped) does NOT occupy a bag cell. Saves from before
            // that change (no equipV2 flag) kept the item in the bag too: move it out of the bag.
            if (window.AveloraItems.isEquippable(eq.right)) {
                if (data.equipV2) {
                    this.equipped.right = eq.right;
                    const u = parseInt(eqUp.right, 10);
                    if (u > 0) this.equippedUpgrades.right = u;
                    if (Array.isArray(eqGems.right)) {
                        this.equippedGems.right = eqGems.right.filter(g => g && window.AveloraItems.get(g));
                    }
                } else if (this.inventory.count(eq.right) > 0) {
                    this.equipped.right = eq.right;
                    const cb = this.inventory.onChange;
                    this.inventory.onChange = null;          // (save() would run on a half-built state)
                    this.inventory.remove(eq.right, 1);
                    this.inventory.onChange = cb;
                }
            }
            const pt = Number(data.playTime);
            // Accumulated PLAYED seconds (main.js adds the unpaused in-world delta every frame).
            this.playTime = Number.isFinite(pt) && pt >= 0 ? pt : 0;
            this.ground = sanitizeGround(data.ground, this.playTime);
            this.killed = sanitizeTimeMap(data.killed, this.playTime);
            this.felled = sanitizeTimeMap(data.felled, this.playTime);
            // Location the player teleported home FROM (skills.js home_recall uses it to go back)
            this.returnTo = (typeof data.returnTo === 'string' && window.LOCATIONS && window.LOCATIONS[data.returnTo]) ? data.returnTo : null;
            const rp = data.returnPos;
            this.returnPos = (this.returnTo && rp && Number.isFinite(rp.x) && Number.isFinite(rp.z)) ? { x: rp.x, z: rp.z, r: Number.isFinite(rp.r) ? rp.r : 0, under: (typeof rp.under === 'string') ? rp.under : null } : null;
            // Experience (hero.js computes the level from it)
            const xv = Math.floor(Number(data.xp));
            this.xp = Number.isFinite(xv) && xv > 0 ? Math.min(xv, 99999999) : 0;
            // Gold coins (a counter, not a bag item): dropped by creatures, spent at NPC shops (dialog.js)
            const gd = Math.floor(Number(data.gold));
            this.gold = Number.isFinite(gd) && gd > 0 ? Math.min(gd, 999999999) : 0;
            // Storage chests (world_objects.js props with a `container` block), saved per chest
            this.chestData = sanitizeChests(data.chests);
            // Buildings placed by the player (building.js), per location
            this.buildings = sanitizeBuildings(data.buildings);
            // Quests: { questId: 'active' | 'done' } (content/quests, taken from NPCs in dialog.js)
            this.quests = sanitizeQuests(data.quests);
            this.questKills = sanitizeCounts(data.questKills);   // kills counted while a kill quest is active
            this.slain = sanitizeSlain(data.slain);               // creatures killed for good by a quest (never respawn)
            this.chestInvs = {};
            this.discarded = false;
            this.listeners = [];
        }

        /** UI/world subscribe here to redraw after any change. */
        onChange(fn) { this.listeners.push(fn); }

        /** Persist now + notify listeners. Call after every mutation. */
        save() {
            if (this.discarded) return;
            try {
                window.localStorage.setItem(keyFor(this.characterId), JSON.stringify(this.toJSON()));
            } catch (e) {
                console.warn('[Avelora] could not write state for "' + this.characterId + '"', e);
            }
            this.listeners.forEach(fn => { try { fn(this); } catch (err) { console.error(err); } });
        }

        /** "Начать заново" for the character that's currently playing: never write this object again. */
        discard() { this.discarded = true; this.listeners = []; }

        getTaken(locationId, pickupId) {
            const m = this.pickupsTaken[locationId];
            return (m && m[pickupId]) || 0;
        }

        addTaken(locationId, pickupId, n) {
            if (!this.pickupsTaken[locationId]) this.pickupsTaken[locationId] = {};
            this.pickupsTaken[locationId][pickupId] = this.getTaken(locationId, pickupId) + n;
        }

        // -----------------------------------------------------------
        // Ground drops (dynamic piles, world_objects.js)
        // -----------------------------------------------------------
        groundOf(locationId) { return this.ground[locationId] || []; }

        /**
         * Adds a dropped stack at (x, z). A same-item drop within `mergeRadius`
         * is merged into (count added, position kept) to keep the number of
         * piles per location sane. Returns the (new or merged) entry. Saves.
         */
        addGround(locationId, itemId, count, x, z, r, mergeRadius) {
            if (!window.AveloraItems.get(itemId) || !(count > 0)) return null;
            const list = this.ground[locationId] || (this.ground[locationId] = []);
            const mr = mergeRadius === undefined ? 0.8 : mergeRadius;
            let best = null, bestD = mr * mr;
            list.forEach(g => {
                if (g.item !== itemId) return;
                const d = (g.x - x) * (g.x - x) + (g.z - z) * (g.z - z);
                if (d <= bestD) { best = g; bestD = d; }
            });
            const now = Math.floor(Date.now() / 1000);
            if (best) {
                best.count += count;
                best.born = now;
                this.save();
                return best;
            }
            const entry = { uid: newUid(), item: itemId, count, x, z, r: r || 0, born: now };
            list.push(entry);
            this.save();
            return entry;
        }

        /**
         * Removes ground piles of items with `despawnMinutes` (monster loot) that lay longer than that
         * (real wall-clock time). Returns the removed uids so world_objects can drop their meshes.
         */
        expireGround(locationId) {
            const list = this.ground[locationId];
            if (!list || !list.length) return [];
            const now = Math.floor(Date.now() / 1000);
            const gone = [];
            for (let i = list.length - 1; i >= 0; i--) {
                const g = list[i];
                const def = window.AveloraItems.get(g.item);
                const m = def && Number(def.despawnMinutes);
                if (!(m > 0)) continue;
                if (g.born === null || g.born === undefined) { g.born = now; continue; }
                const bornTime = (g.born < 1e9) ? (now - Math.max(0, this.playTime - g.born)) : g.born;
                if (now - bornTime >= m * 60) { gone.push(g.uid); list.splice(i, 1); }
            }
            if (gone.length) { if (!list.length) delete this.ground[locationId]; this.save(); }
            return gone;
        }

        /** Takes up to n from a ground entry; removes it at 0. Does NOT save (caller batches with inventory.add). */
        takeGround(locationId, uid, n) {
            const list = this.ground[locationId];
            if (!list) return 0;
            const i = list.findIndex(g => g.uid === uid);
            if (i < 0) return 0;
            const g = list[i];
            const k = Math.min(n, g.count);
            g.count -= k;
            if (g.count <= 0) list.splice(i, 1);
            if (!list.length) delete this.ground[locationId];
            return k;
        }

        // -----------------------------------------------------------
        // Killed creatures / felled trees (respawn & regrow on real wall-clock time)
        // -----------------------------------------------------------
        getKilled(locationId, id) {
            const m = this.killed[locationId];
            return m && Object.prototype.hasOwnProperty.call(m, id) ? m[id] : null;
        }
        setKilled(locationId, id, time) {
            if (!this.killed[locationId]) this.killed[locationId] = {};
            this.killed[locationId][id] = (time !== undefined && time !== null) ? time : Math.floor(Date.now() / 1000);
            this.save();
        }
        clearKilled(locationId, id) {
            const m = this.killed[locationId];
            if (!m || !Object.prototype.hasOwnProperty.call(m, id)) return;
            delete m[id];
            if (!Object.keys(m).length) delete this.killed[locationId];
            this.save();
        }
        getFelled(locationId, id) {
            const m = this.felled[locationId];
            return m && Object.prototype.hasOwnProperty.call(m, id) ? m[id] : null;
        }
        setFelled(locationId, id, time) {
            if (!this.felled[locationId]) this.felled[locationId] = {};
            this.felled[locationId][id] = (time !== undefined && time !== null) ? time : Math.floor(Date.now() / 1000);
            this.save();
        }
        clearFelled(locationId, id) {
            const m = this.felled[locationId];
            if (!m || !Object.prototype.hasOwnProperty.call(m, id)) return;
            delete m[id];
            if (!Object.keys(m).length) delete this.felled[locationId];
            this.save();
        }

        setHotbar(index, entry) {
            if (index < 0 || index >= HOTBAR_SIZE) return;
            this.hotbar[index] = entry ? { type: entry.type, id: entry.id } : null;
            this.save();
        }

        swapHotbar(a, b) {
            if (a === b) return;
            const t = this.hotbar[a];
            this.hotbar[a] = this.hotbar[b];
            this.hotbar[b] = t;
            this.save();
        }

        setEquipped(hand, itemId) {
            this.equipped[hand] = itemId || null;
            this.save();
        }

        /** How many of an item the hero owns: bag + the one in the hand. */
        ownedCount(itemId) {
            let eqCount = 0;
            for (const k of Object.keys(this.equipped)) if (this.equipped[k] === itemId) eqCount++;
            return this.inventory.count(itemId) + eqCount;
        }

        /** The slot an item is worn/held in right now, or null. */
        equippedSlotOf(itemId) {
            for (const k of Object.keys(this.equipped)) if (this.equipped[k] === itemId) return k;
            return null;
        }

        /** All slots an item is worn/held in right now. */
        equippedSlotsOf(itemId) {
            const slots = [];
            for (const k of Object.keys(this.equipped)) if (this.equipped[k] === itemId) slots.push(k);
            return slots;
        }

        /**
         * Takes one `itemId` from the bag into the equipment slot; whatever was in the slot goes to the bag.
         * Preserves and swaps upgrade levels.
         * Returns 'ok' | 'invalid' | 'missing' | 'full'.
         */
        equipFromBag(itemId, preferredSlot, fromCellIndex) {
            if (!window.AveloraItems.isEquippable(itemId)) return 'invalid';
            if (this.inventory.count(itemId) <= 0) return 'missing';
            let slot = preferredSlot || window.AveloraItems.equipSlot(itemId);
            if (window.AveloraItems.equipSlot(itemId) === 'ring') {
                if (preferredSlot === 'ring' || preferredSlot === 'ring2') {
                    slot = preferredSlot;
                } else if (!this.equipped.ring) {
                    slot = 'ring';
                } else if (!this.equipped.ring2) {
                    slot = 'ring2';
                } else {
                    slot = 'ring';
                }
            }
            const prev = this.equipped[slot];
            const prevUp = (this.equippedUpgrades && this.equippedUpgrades[slot]) || 0;
            const prevGems = (this.equippedGems && this.equippedGems[slot]) || [];

            let cellUp = 0;
            let cellGems = [];
            if (fromCellIndex !== undefined && fromCellIndex >= 0 && this.inventory.cells[fromCellIndex] && this.inventory.cells[fromCellIndex].item === itemId) {
                cellUp = this.inventory.cells[fromCellIndex].up || 0;
                cellGems = this.inventory.cells[fromCellIndex].gems || [];
                this.inventory.removeAt(fromCellIndex);
            } else {
                for (let i = this.inventory.cells.length - 1; i >= 0; i--) {
                    const c = this.inventory.cells[i];
                    if (c && c.item === itemId) {
                        cellUp = c.up || 0;
                        cellGems = c.gems || [];
                        this.inventory.removeAt(i);
                        break;
                    }
                }
            }

            if (prev) {
                if (this.inventory.addWithUpgrade(prev, 1, prevUp, prevGems) < 1) {
                    this.inventory.addWithUpgrade(itemId, 1, cellUp, cellGems);   // roll back
                    return 'full';
                }
            }
            this.equipped[slot] = itemId;
            this.equippedUpgrades[slot] = cellUp;
            this.equippedGems[slot] = cellGems;
            this.save();
            return 'ok';
        }

        /** Slot (default: right hand) -> bag, preserving upgrade level and gems. Returns 'ok' | 'empty' | 'full'. */
        unequipToBag(slot) {
            slot = slot || 'right';
            const prev = this.equipped[slot];
            if (!prev) return 'empty';
            const prevUp = (this.equippedUpgrades && this.equippedUpgrades[slot]) || 0;
            const prevGems = (this.equippedGems && this.equippedGems[slot]) || [];
            if (this.inventory.addWithUpgrade(prev, 1, prevUp, prevGems) < 1) return 'full';
            this.equipped[slot] = null;
            if (this.equippedUpgrades) this.equippedUpgrades[slot] = 0;
            if (this.equippedGems) this.equippedGems[slot] = [];
            this.save();
            return 'ok';
        }

        /**
         * Upgrades equipped gear in `slot`.
         * Returns { success: boolean, reason?: string, newUp?: number }
         */
        upgradeEquipped(slot) {
            const itemId = this.equipped[slot];
            if (!itemId) return { success: false, reason: 'Слот пуст' };
            const curUp = (this.equippedUpgrades && this.equippedUpgrades[slot]) || 0;
            const cost = window.AveloraItems.upgradeCost(itemId, curUp);
            if (!cost) return { success: false, reason: 'Достигнут максимальный уровень усиления' };

            const crystals = this.inventory.count(cost.item);
            if (crystals < cost.count) return { success: false, reason: `Не хватает кристаллов: нужно ${cost.count}` };
            if (cost.extraItem) {
                const extra = this.inventory.count(cost.extraItem);
                if (extra < cost.extraCount) return { success: false, reason: 'Нужно Первородное ядро для финального усиления' };
            }
            if (this.gold < cost.gold) return { success: false, reason: `Не хватает золота: нужно ${cost.gold}` };

            // Deduct
            this.inventory.remove(cost.item, cost.count);
            if (cost.extraItem) this.inventory.remove(cost.extraItem, cost.extraCount);
            this.gold -= cost.gold;

            this.equippedUpgrades[slot] = cost.nextUp;
            this.save();
            return { success: true, newUp: cost.nextUp };
        }

        /**
         * Upgrades an item in inventory cell `index`.
         * Returns { success: boolean, reason?: string, newUp?: number }
         */
        upgradeInventory(index) {
            const c = this.inventory.cells[index];
            if (!c) return { success: false, reason: 'Ячейка пуста' };
            const curUp = c.up || 0;
            const cost = window.AveloraItems.upgradeCost(c.item, curUp);
            if (!cost) return { success: false, reason: 'Достигнут максимальный уровень усиления' };

            const crystals = this.inventory.count(cost.item);
            if (crystals < cost.count) return { success: false, reason: `Не хватает кристаллов: нужно ${cost.count}` };
            if (cost.extraItem) {
                const extra = this.inventory.count(cost.extraItem);
                if (extra < cost.extraCount) return { success: false, reason: 'Нужно Первородное ядро для финального усиления' };
            }
            if (this.gold < cost.gold) return { success: false, reason: `Не хватает золота: нужно ${cost.gold}` };

            // Deduct
            this.inventory.remove(cost.item, cost.count);
            if (cost.extraItem) this.inventory.remove(cost.extraItem, cost.extraCount);
            this.gold -= cost.gold;

            c.up = cost.nextUp;
            this.inventory.changed();
            this.save();
            return { success: true, newUp: cost.nextUp };
        }

        /**
         * Dismantles/resets an equipped item's upgrade and returns 100% invested crystals to bag.
         */
        dismantleEquipped(slot) {
            const itemId = this.equipped[slot];
            if (!itemId) return { success: false, reason: 'Слот пуст' };
            const curUp = (this.equippedUpgrades && this.equippedUpgrades[slot]) || 0;
            if (curUp <= 0) return { success: false, reason: 'Предмет не заточен' };

            const inv = window.AveloraItems.upgradeInvested(itemId, curUp);
            if (inv.crystals > 0) this.inventory.add('element_crystal', inv.crystals);
            if (inv.cores > 0) this.inventory.add('primordial_core', inv.cores);

            this.equippedUpgrades[slot] = 0;
            this.save();
            return { success: true, refund: inv };
        }

        /**
         * Dismantles/resets an inventory item's upgrade and returns 100% invested crystals to bag.
         */
        dismantleInventory(index) {
            const c = this.inventory.cells[index];
            if (!c || !c.up) return { success: false, reason: 'Предмет не заточен' };
            const inv = window.AveloraItems.upgradeInvested(c.item, c.up);
            if (inv.crystals > 0) this.inventory.add('element_crystal', inv.crystals);
            if (inv.cores > 0) this.inventory.add('primordial_core', inv.cores);

            c.up = 0;
            this.inventory.changed();
            this.save();
            return { success: true, refund: inv };
        }

        // =========================================================================
        // 💎 GEM SOCKETING, EXTRACTION, DISENCHANT & SYNTHESIS
        // =========================================================================

        /** Inserts a gem into an equipped item's socket */
        insertGemEquipped(slot, socketIndex, gemId) {
            const itemId = this.equipped[slot];
            if (!itemId) return { success: false, reason: 'Слот пуст' };
            const max = window.AveloraItems.maxSockets(itemId);
            if (socketIndex < 0 || socketIndex >= max) return { success: false, reason: 'Недопустимый номер гнезда' };
            if (!this.equippedGems[slot]) this.equippedGems[slot] = [];
            if (this.equippedGems[slot][socketIndex]) return { success: false, reason: 'Гнездо уже занято' };
            if (this.inventory.count(gemId) <= 0) return { success: false, reason: 'Камень отсутствует в сумке' };

            this.inventory.remove(gemId, 1);
            this.equippedGems[slot][socketIndex] = gemId;
            this.save();
            return { success: true };
        }

        /** Inserts a gem into an inventory item's socket */
        insertGemInventory(cellIndex, socketIndex, gemId) {
            const c = this.inventory.cells[cellIndex];
            if (!c) return { success: false, reason: 'Ячейка пуста' };
            const max = window.AveloraItems.maxSockets(c.item);
            if (socketIndex < 0 || socketIndex >= max) return { success: false, reason: 'Недопустимый номер гнезда' };
            if (!Array.isArray(c.gems)) c.gems = [];
            if (c.gems[socketIndex]) return { success: false, reason: 'Гнездо уже занято' };
            if (this.inventory.count(gemId) <= 0) return { success: false, reason: 'Камень отсутствует в сумке' };

            this.inventory.remove(gemId, 1);
            c.gems[socketIndex] = gemId;
            this.inventory.changed();
            this.save();
            return { success: true };
        }

        /** Extracts a gem from an equipped item back to inventory */
        extractGemEquipped(slot, socketIndex) {
            const itemId = this.equipped[slot];
            if (!itemId) return { success: false, reason: 'Слот пуст' };
            if (!this.equippedGems[slot] || !this.equippedGems[slot][socketIndex]) {
                return { success: false, reason: 'В этом гнезде нет камня' };
            }
            const gemId = this.equippedGems[slot][socketIndex];
            if (this.inventory.spaceFor(gemId) < 1) return { success: false, reason: 'Сумка переполнена' };

            this.equippedGems[slot][socketIndex] = null;
            // Trim trailing nulls
            while (this.equippedGems[slot].length > 0 && !this.equippedGems[slot][this.equippedGems[slot].length - 1]) {
                this.equippedGems[slot].pop();
            }
            this.inventory.add(gemId, 1);
            this.save();
            return { success: true, gem: gemId };
        }

        /** Extracts a gem from an inventory item back to inventory */
        extractGemInventory(cellIndex, socketIndex) {
            const c = this.inventory.cells[cellIndex];
            if (!c) return { success: false, reason: 'Ячейка пуста' };
            if (!Array.isArray(c.gems) || !c.gems[socketIndex]) {
                return { success: false, reason: 'В этом гнезде нет камня' };
            }
            const gemId = c.gems[socketIndex];
            if (this.inventory.spaceFor(gemId) < 1) return { success: false, reason: 'Сумка переполнена' };

            c.gems[socketIndex] = null;
            while (c.gems.length > 0 && !c.gems[c.gems.length - 1]) {
                c.gems.pop();
            }
            this.inventory.add(gemId, 1);
            this.inventory.changed();
            this.save();
            return { success: true, gem: gemId };
        }

        /** Disenchants an equipped item: refunds any inserted gems, gives arcane_dust, removes item */
        disenchantEquipped(slot) {
            const itemId = this.equipped[slot];
            if (!itemId) return { success: false, reason: 'Слот пуст' };
            const dustYield = window.AveloraItems.disenchantYield(itemId);
            if (dustYield <= 0) return { success: false, reason: 'Этот предмет нельзя распылить' };

            // Return gems if any
            const gems = this.equippedGems[slot] || [];
            gems.forEach(g => { if (g) this.inventory.add(g, 1); });

            // Return crystals if upgraded
            const curUp = (this.equippedUpgrades && this.equippedUpgrades[slot]) || 0;
            if (curUp > 0) {
                const inv = window.AveloraItems.upgradeInvested(itemId, curUp);
                if (inv.crystals > 0) this.inventory.add('element_crystal', inv.crystals);
                if (inv.cores > 0) this.inventory.add('primordial_core', inv.cores);
            }

            this.inventory.add('arcane_dust', dustYield);
            this.equipped[slot] = null;
            this.equippedUpgrades[slot] = 0;
            this.equippedGems[slot] = [];
            this.save();
            return { success: true, dust: dustYield };
        }

        /** Disenchants an inventory item: refunds any inserted gems, gives arcane_dust, removes item */
        disenchantInventory(cellIndex) {
            const c = this.inventory.cells[cellIndex];
            if (!c) return { success: false, reason: 'Ячейка пуста' };
            const dustYield = window.AveloraItems.disenchantYield(c.item);
            if (dustYield <= 0) return { success: false, reason: 'Этот предмет нельзя распылить' };

            const gems = c.gems || [];
            const up = c.up || 0;
            const itemId = c.item;

            // Remove the item cell first to guarantee space for dust/gems
            this.inventory.removeAt(cellIndex);

            gems.forEach(g => { if (g) this.inventory.add(g, 1); });

            if (up > 0) {
                const inv = window.AveloraItems.upgradeInvested(itemId, up);
                if (inv.crystals > 0) this.inventory.add('element_crystal', inv.crystals);
                if (inv.cores > 0) this.inventory.add('primordial_core', inv.cores);
            }

            this.inventory.add('arcane_dust', dustYield);
            this.save();
            return { success: true, dust: dustYield };
        }

        /** Synthesizes a gem: tier 1 (5 crystals + 25g), tier 2 (3 tier1 + 1 dust + 50g), tier 3 (3 tier2 + 1 core + 150g) */
        synthesizeGem(type, targetTier) {
            const cfg = (window.AVELORA_PROGRESSION && window.AVELORA_PROGRESSION.socket && window.AVELORA_PROGRESSION.socket.synth) || {
                tier1: { costCrystals: 5, gold: 25 },
                tier2: { needGems: 3, dust: 1, gold: 50 },
                tier3: { needGems: 3, core: 1, gold: 150 }
            };

            const targetGemId = `gem_${type}_${targetTier}`;
            if (!window.AveloraItems.get(targetGemId)) return { success: false, reason: 'Неизвестный камень' };

            if (targetTier === 1) {
                const cost = cfg.tier1;
                if (this.inventory.count('element_crystal') < cost.costCrystals) {
                    return { success: false, reason: `Не хватает кристаллов стихий: нужно ${cost.costCrystals}` };
                }
                if (this.gold < cost.gold) {
                    return { success: false, reason: `Не хватает золота: нужно ${cost.gold}` };
                }
                this.inventory.remove('element_crystal', cost.costCrystals);
                this.gold -= cost.gold;
                this.inventory.add(targetGemId, 1);
                this.save();
                return { success: true, gem: targetGemId };
            } else if (targetTier === 2) {
                const cost = cfg.tier2;
                const prevGemId = `gem_${type}_1`;
                if (this.inventory.count(prevGemId) < cost.needGems) {
                    return { success: false, reason: `Нужно 3 огранённых камня для сияющего` };
                }
                if (this.inventory.count('arcane_dust') < cost.dust) {
                    return { success: false, reason: `Нужен чародейский порошок: ${cost.dust} шт.` };
                }
                if (this.gold < cost.gold) {
                    return { success: false, reason: `Не хватает золота: нужно ${cost.gold}` };
                }
                this.inventory.remove(prevGemId, cost.needGems);
                this.inventory.remove('arcane_dust', cost.dust);
                this.gold -= cost.gold;
                this.inventory.add(targetGemId, 1);
                this.save();
                return { success: true, gem: targetGemId };
            } else if (targetTier === 3) {
                const cost = cfg.tier3;
                const prevGemId = `gem_${type}_2`;
                if (this.inventory.count(prevGemId) < cost.needGems) {
                    return { success: false, reason: `Нужно 3 сияющих камня для безупречного` };
                }
                if (this.inventory.count('primordial_core') < cost.core) {
                    return { success: false, reason: `Нужно первородное ядро: ${cost.core} шт.` };
                }
                if (this.gold < cost.gold) {
                    return { success: false, reason: `Не хватает золота: нужно ${cost.gold}` };
                }
                this.inventory.remove(prevGemId, cost.needGems);
                this.inventory.remove('primordial_core', cost.core);
                this.gold -= cost.gold;
                this.inventory.add(targetGemId, 1);
                this.save();
                return { success: true, gem: targetGemId };
            }

            return { success: false, reason: 'Неверный ранг камня' };
        }

        /**
         * Inventory of one chest (same API as the bag: add/remove/move/...), created on first use.
         * key = "<locationId>/<propId>". Changes save the whole character state.
         */
        chestInventory(key, slots) {
            let inv = this.chestInvs[key];
            if (inv && inv.cells.length >= slots) return inv;
            const stored = inv ? inv.toJSON() : (this.chestData[key] || []);
            const n = Math.max(slots, stored.length);
            const cells = new Array(n).fill(null);
            for (let i = 0; i < stored.length; i++) cells[i] = stored[i] || null;
            inv = new window.AveloraItems.Inventory(null, () => this.save());
            inv.cells = cells;
            this.chestInvs[key] = inv;
            return inv;
        }

        addQuestKill(id) { this.questKills[id] = (this.questKills[id] || 0) + 1; this.save(); }
        isSlain(locationId, id) { return !!(this.slain[locationId] && this.slain[locationId][id]); }
        slay(locationId, id) { (this.slain[locationId] || (this.slain[locationId] = {}))[id] = true; this.save(); }

        questStatus(id) { return this.quests[id] || null; }
        startQuest(id) {
            if (this.quests[id]) return false;
            if (this.questFlags && id === 'spark_trial') delete this.questFlags.spark_hit_creature;
            if (this.questFlags && id === 'archer_trial') { delete this.questFlags.archer_arrow_hit_creature; delete this.questFlags.archer_aimed_hit_creature; }
            if (this.questFlags && id === 'warrior_trial') delete this.questFlags.warrior_strike_hit_creature;
            this.quests[id] = 'active'; this.save(); return true;
        }
        completeQuest(id) { if (this.quests[id] !== 'active') return false; this.quests[id] = 'done'; this.save(); return true; }
        abandonQuest(id) {
            if (this.quests[id] !== 'active') return false;
            delete this.quests[id];
            if (this.questKills && this.questKills[id]) delete this.questKills[id];
            if (id === 'spark_trial' && this.questFlags) {
                delete this.questFlags['spark_hit_creature'];
            }
            if (id === 'archer_trial' && this.questFlags) {
                delete this.questFlags['archer_arrow_hit_creature']; delete this.questFlags['archer_aimed_hit_creature'];
            }
            if (id === 'warrior_trial' && this.questFlags) {
                delete this.questFlags['warrior_strike_hit_creature'];
            }
            if (id === 'potion_trial' && this.questFlags) {
                delete this.questFlags['potion_health_small_crafted'];
                delete this.questFlags['potion_health_small_drank'];
            }
            this.save();
            return true;
        }

        knowsSkill(id) { return this.learnedSkills.includes(id); }

        learnSkill(id) {
            if (!skillCatalog(this.characterId).includes(id) || this.knowsSkill(id)) return false;
            this.learnedSkills.push(id);
            this.save();
            return true;
        }

        knowsRecipe(id) { return this.learnedRecipes.includes(id); }

        learnRecipe(id) {
            const all = (window.GAME_CONTENT && window.GAME_CONTENT.recipes) || {};
            if (!Object.prototype.hasOwnProperty.call(all, id) || this.knowsRecipe(id)) return false;
            this.learnedRecipes.push(id);
            this.save();
            return true;
        }

        getQuestFlag(k) { return !!(this.questFlags && this.questFlags[k]); }

        setQuestFlag(k, v) {
            this.questFlags[k] = !!v;
            this.save();
        }

        /** Adds experience (capped at `cap` = the XP of the max level) and saves. */
        addXp(n, cap) {
            if (!(n > 0)) return;
            this.xp = Math.min(cap || 99999999, this.xp + Math.floor(n));
            this.save();
        }

        addGold(n) {
            n = Math.floor(n);
            if (!(n > 0)) return;
            this.gold = Math.min(this.gold + n, 999999999);
            this.save();
        }

        /** Takes `n` gold if the character has it. Returns true on success. */
        spendGold(n) {
            n = Math.floor(n);
            if (!(n >= 0) || this.gold < n) return false;
            this.gold -= n;
            this.save();
            return true;
        }

        /** Remember where "Возвращение домой" should bring the player back to (null = forget). */
        setReturnTo(locationId, pos) {
            this.returnTo = locationId || null;
            this.returnPos = (locationId && pos) ? { x: pos.x, z: pos.z, r: pos.r || 0, under: (typeof pos.under === 'string') ? pos.under : null } : null;
            this.save();
        }

        buildingsOf(locationId) { return this.buildings[locationId] || []; }

        addBuilding(locationId, type, x, z, r, y) {
            const list = this.buildings[locationId] || (this.buildings[locationId] = []);
            let uid = 1;
            list.forEach(b => { if (b.uid >= uid) uid = b.uid + 1; });
            const b = { uid, type, x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, r: Math.round(r * 1000) / 1000 };
            if (y !== undefined && Number.isFinite(y)) b.y = Math.round(y * 100) / 100;
            list.push(b);
            this.save();
            return b;
        }

        removeBuilding(locationId, uid) {
            const list = this.buildings[locationId];
            if (!list) return false;
            const i = list.findIndex(b => b.uid === uid);
            if (i < 0) return false;
            list.splice(i, 1);
            if (!list.length) delete this.buildings[locationId];
            this.save();
            return true;
        }

        /** Forget a chest's contents (demolished storage). */
        dropChest(key) { delete this.chestData[key]; delete this.chestInvs[key]; }

        chestsJSON() {
            const out = {};
            Object.keys(this.chestData).forEach(k => { out[k] = this.chestData[k]; });
            Object.keys(this.chestInvs).forEach(k => { out[k] = this.chestInvs[k].toJSON(); });
            Object.keys(out).forEach(k => { if (!out[k].some(c => c)) delete out[k]; });
            return out;
        }

        toJSON() {
            return {
                version: STATE_VERSION,
                characterId: this.characterId,
                classId: this.classId,
                inventory: this.inventory.toJSON(),
                hotbar: this.hotbar.map(e => (e ? { type: e.type, id: e.id } : null)),
                pickupsTaken: this.pickupsTaken,
                equipped: Object.keys(this.equipped).reduce((o, k) => { o[k] = this.equipped[k] || null; return o; }, {}),
                equippedUpgrades: Object.keys(this.equippedUpgrades).reduce((o, k) => { if (this.equippedUpgrades[k]) o[k] = this.equippedUpgrades[k]; return o; }, {}),
                equippedGems: Object.keys(this.equippedGems).reduce((o, k) => { if (this.equippedGems[k] && this.equippedGems[k].length) o[k] = this.equippedGems[k].slice(); return o; }, {}),
                equipV2: 1,
                ground: this.ground,
                killed: this.killed,
                felled: this.felled,
                returnTo: this.returnTo || null,
                returnPos: this.returnPos || null,
                chests: this.chestsJSON(),
                buildings: JSON.parse(JSON.stringify(this.buildings)),
                gold: this.gold,
                xp: this.xp,
                learnedSkills: this.learnedSkills.slice(),
                learnedRecipes: this.learnedRecipes.slice(),
                questFlags: Object.assign({}, this.questFlags),
                quests: Object.assign({}, this.quests),
                questKills: Object.assign({}, this.questKills),
                slain: JSON.parse(JSON.stringify(this.slain)),
                playTime: Math.round(this.playTime * 10) / 10
            };
        }
    }

    function load(characterId, classId) {
        let data = null;
        try {
            const raw = window.localStorage.getItem(keyFor(characterId));
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.version === STATE_VERSION && parsed.characterId === characterId) {
                    data = parsed;
                } else {
                    console.warn('[Avelora] state for "' + characterId + '" has an unknown format, starting empty');
                }
            }
        } catch (e) {
            console.warn('[Avelora] state for "' + characterId + '" is unreadable, starting empty', e);
        }
        try {
            return new CharacterState(characterId, data, classId);
        } catch (e) {
            console.warn('[Avelora] state for "' + characterId + '" failed to sanitize, starting empty', e);
            return new CharacterState(characterId, null, classId);
        }
    }

    function deleteState(characterId) {
        try { window.localStorage.removeItem(keyFor(characterId)); } catch (e) { /* ignore */ }
    }

    window.AveloraState = { STATE_VERSION, HOTBAR_SIZE, load, deleteState, characterSkills, skillCatalog, CharacterState };
})();
