/**
 * Medieval Character Controller: loads any of CHARACTER_CATALOG's models
 * (characters.js), with per-character animation-name mapping & optional
 * cosmetic gear attachment (soldier's cloak+staff only). Smooth animation
 * blending & path tracking are shared across all characters.
 */
// Seconds of standing idle before a "greeting" gesture plays (only for
// characters whose animMap defines a 'greeting' clip, e.g. the mage's wave).
const IDLE_GREETING_DELAY = 30;

/**
 * Procedural melee SWING (none of the rigs has an attack clip). Applied AFTER
 * mixer.update() as extra rotations on top of whatever clip is playing:
 * spine twist/lean + right shoulder/arm/forearm/hand. Every rotation is
 * expressed in the CHARACTER's world frame (forward / right / up) and converted
 * into each bone's local frame, so the same curve works on the warrior's rig
 * and on the Mixamo rigs regardless of their bone-axis conventions.
 * Keys: [u (0..1 of the swing), degrees]; wind-up -> strike -> recover.
 *   armPitch  + = upper arm swings forward/up (about the character's right axis)
 *   armOut    + = upper arm lifts outward (away from the body)
 *   forearm   + = elbow flexes (about the right axis)
 *   hand      + = wrist cocks back
 *   spineYaw  + = torso turns left (negative = right shoulder back = wind-up)
 *   spinePitch+ = torso leans back
 * Per-rig multipliers: characters.js `swing: { arm, forearm, spine, hand }`.
 */
const SWING_KEYS = {
    armPitch:   [[0, 0], [0.42, 150], [0.58, 30], [1, 0]],
    armOut:     [[0, 0], [0.42, 20], [0.58, 6], [1, 0]],
    forearm:    [[0, 0], [0.42, 80], [0.58, 8], [1, 0]],
    hand:       [[0, 0], [0.42, 25], [0.58, -25], [1, 0]],
    spineYaw:   [[0, 0], [0.42, -24], [0.58, 16], [1, 0]],
    spinePitch: [[0, 0], [0.42, 9], [0.58, -13], [1, 0]]
};
// STAFF thrust (weapon.style 'staff'): the arm reaches out horizontally (elbow slightly bent) and the
// hand is counter-rotated so the staff stays upright all the time; a short lightning zap leaves the tip.
const STAFF_KEYS = {
    armPitch:   [[0, 0], [0.3, 86], [0.78, 86], [1, 0]],
    forearm:    [[0, 0], [0.3, 28], [0.78, 28], [1, 0]],
    spineYaw:   [[0, 0], [0.3, -6], [0.55, 4], [1, 0]],
    spinePitch: [[0, 0], [0.3, -4], [0.78, -4], [1, 0]]
};
// HERB / PLANT GATHER (weapon.style 'gather'): gentle downward bend to pick herbs with bare hands
const GATHER_KEYS = {
    spinePitch: [[0, 0], [0.38, -26], [0.62, -28], [1, 0]],
    spineYaw:   [[0, 0], [0.38, 10],  [0.62, 8],   [1, 0]],
    armPitch:   [[0, 0], [0.38, 32],  [0.62, 34],  [1, 0]],
    armOut:     [[0, 0], [0.38, 8],   [0.62, 6],   [1, 0]],
    forearm:    [[0, 0], [0.38, 28],  [0.62, 32],  [1, 0]],
    hand:       [[0, 0], [0.38, -15], [0.62, -10], [1, 0]]
};
// BOW shot (weapon.style 'bow'): the right (bow) arm reaches out toward the target with the bow kept upright
// (belly toward the target), the left arm swings out and the forearm is drawn back to the cheek (string pulled);
// at u = 0.55 the string is released (combat.js fires the arrow at that moment) and the left hand snaps forward.
const BOW_KEYS = {
    armPitch:  [[0, 0], [0.25, 88], [0.8, 88], [1, 0]],
    forearm:   [[0, 0], [0.25, 6], [0.8, 6], [1, 0]],
    lArmPitch: [[0, 0], [0.25, 80], [0.8, 80], [1, 0]],
    lArmOut:   [[0, 0], [0.25, 28], [0.55, 28], [0.62, 20], [0.8, 20], [1, 0]],
    lPull:     [[0, 0], [0.25, 0], [0.55, 118], [0.62, 12], [0.8, 12], [1, 0]],
    spineYaw:  [[0, 0], [0.25, -16], [0.8, -16], [1, 0]]
};
// Fraction of the swing at which the weapon connects (end of the strike).
const SWING_HIT_FRAC = 0.55;
const DEG = Math.PI / 180;

// Rider pose (applyMountPose): unit-ish direction [forward, outward, up] for each limb segment in the
// rider's frame, plus torso lean (deg). Tuned for the mage on the riding wolf (mount_wolf, scale 1.45).
const RIDER_POSE = {
    thigh: [0.62, 0.62, -0.48],     // hip -> knee: forward and wide around the wolf's ribs
    shin: [-0.12, 0.30, -0.95],     // knee -> ankle: down the flank, a little out and back
    foot: [0.92, 0.18, -0.34],      // ankle -> toes: toes forward
    upperArm: [0.42, 0.14, -0.90],  // shoulder -> elbow: elbows close to the body, a bit forward
    forearm: [0.80, -0.28, -0.52],  // elbow -> wrist: hands forward and together over the withers
    lean: 7,                        // torso lean at rest (deg)
    gallopLean: 9                   // extra lean while running
};

/** Keyframe value at u: smoothstep between keys (the strike segment accelerates: ease-in). */
function swingKey(keys, u) {
    if (u <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
        const a = keys[i - 1], b = keys[i];
        if (u <= b[0]) {
            let t = (u - a[0]) / (b[0] - a[0]);
            // wind-up->strike segment: accelerate into the hit
            t = a[0] === 0.42 ? t * t : t * t * (3 - 2 * t);
            return a[1] + (b[1] - a[1]) * t;
        }
    }
    return keys[keys.length - 1][1];
}

class MedievalCharacter {
    constructor(scene, terrain, characterConfig, onLoaded) {
        this.scene = scene;
        this.terrain = terrain;
        this.config = characterConfig || window.getCharacterConfig('mage');
        this.onLoaded = onLoaded;

        this.mesh = null;
        this.mixer = null;
        this.actions = {};
        this.currentAction = null;

        const spawn = (window.CURRENT_LOCATION && window.CURRENT_LOCATION.playerSpawn) || { x: 15, z: 8 };
        this.position = new THREE.Vector3(spawn.x, 0, spawn.z);
        this.position.y = this.terrain.getHeightAt(this.position.x, this.position.z);
        // facingOffset corrects for a rig whose local forward is +Z instead of
        // the soldier's -Z (see characters.js). target/currentRotation stay in
        // a character-independent "design" domain (same numbers mean the same
        // world-facing direction for every character, matching how spawn.r in
        // world_data.js and saved-progress 'r' are authored/persisted) — the
        // offset is applied only where currentRotation is written onto the
        // actual mesh (see mesh.rotation.y assignments below and in teleport()).
        this.facingOffset = this.config.facingOffset || 0;
        this.targetRotation = Math.PI;
        this.currentRotation = Math.PI;

        this.path = [];
        this.currentWaypointIdx = 0;
        this.moveSpeed = 5.0; // m/s (пешком, любой герой)
        this.isMoving = false;

        // Idle "greeting" gesture: after standing still for IDLE_GREETING_DELAY
        // seconds, play the character's greeting clip once (if it has one via
        // animMap.greeting) then return to normal idle. Timer runs on game
        // time (delta), so it naturally pauses with the rest of gameplay.
        this.idleTimer = 0;
        this.isGreeting = false;
        this.isCasting = false;
        this.isAttacking = false;
        // Held channel (skills.js home_recall): the cast clip is frozen at its peak pose until
        // stopChannel(); any movement / attack / death ends it (skills.js polls this flag).
        this.isChanneling = false;
        this.channelAction = null;
        this.greetingMixerListener = null;

        // Turn-in-place (e.g. casting a skill toward a target while standing):
        // currentRotation normally only eases while walking; faceTowards() sets
        // isTurning so update() keeps easing toward targetRotation when idle.
        this.isTurning = false;
        this.isMounted = false;
        this.mountRideHeight = 0.92;
        this.mountBones = null;

        // Right-hand bone + hand-held item (items.js/ui_hotbar.js equip). The
        // item is parented to the bone; `handItemPending` holds an item that was
        // equipped before the model finished loading.
        this.rightHandBone = null;
        this.handItem = null;
        this.handItemPending = null;
        this.travelerStaff = null; // warrior's cosmetic staff — hidden while a real item is held

        // Procedural swing overlay (combat.js / harvest.js) — see SWING_KEYS
        this.swing = null;          // { t, d } seconds
        this.swingBones = null;     // { spine: [..], shoulder, arm, forearm, hand } (resolved on load)
        this.overlaySaved = [];     // [{ bone, q }] quaternions before the overlay (restored next frame)
        // Death fall (combat.js): seconds since the fall started, -1 = alive
        this.deathT = -1;
        this._q1 = new THREE.Quaternion();
        this._q2 = new THREE.Quaternion();
        this._q3 = new THREE.Quaternion();
        this._axis = new THREE.Vector3();
        this._fwd = new THREE.Vector3();
        this._right = new THREE.Vector3();
        this._up = new THREE.Vector3(0, 1, 0);

        this.init();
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

    init() {
        // модель героя подгружается своим файлом (asset_loader.js)
        const modelKey = this.config.modelKey;
        if (window.AveloraAssets && !(window.GAME_ASSETS.models[modelKey])) {
            window.AveloraAssets.ensure(modelKey).then(() => { if (!this._disposed) this.initNow(); });
            return;
        }
        if (window.AveloraAssets) window.AveloraAssets.ensure(modelKey);
        this.initNow();
    }

    initNow() {
        const loader = new THREE.GLTFLoader();
        const modelKey = this.config.modelKey;
        const b64 = window.GAME_ASSETS.models[modelKey];
        if (!b64) {
            console.error(`[Avelora] no model "${modelKey}" in GAME_ASSETS for character "${this.config.id}"`);
            return;
        }
        const buffer = this.base64ToArrayBuffer(b64);

        loader.parse(buffer, '', (gltf) => {
            this.mesh = gltf.scene;
            if (window.AveloraColor) window.AveloraColor.srgb(this.mesh, 1.0);
            if (this.config.id === 'mage' && !this.config.noNavyLift && window.AveloraColor) window.AveloraColor.liftNavyFabric(this.mesh);

            // Character scale & initial orientation
            const s = this.config.scale || 1.0;
            this.mesh.scale.set(s, s, s);
            this.mesh.position.copy(this.position);

            const hideNodes = this.config.hideNodes || [];
            this.mesh.traverse(child => {
                if (hideNodes.includes(child.name)) {
                    child.visible = false;
                }
                if (child.isMesh) {
                    child.castShadow = true;
                    child.receiveShadow = true;
                    if (child.material) {
                        // Магу и Ариссе задаём те же ограничения PBR, что в превью выбора персонажа:
                        // у glTF без metallicFactor значение по умолчанию = 1, из-за чего синяя ткань темнеет.
                        if (this.config.id === 'mage' || this.config.id === 'archer') {
                            child.material.roughness = Math.max(0.35, child.material.roughness || 0.6);
                            child.material.metalness = 0.0;
                        }
                        // Воину оставляем отдельную настройку матовости.
                        if (this.config.id === 'warrior') {
                            child.material.roughness = 0.8;
                            child.material.metalness = 0.05;
                        }
                    }
                }
            });

            // Cosmetic traveler gear (cloak + staff) — soldier reskin only;
            // Arissa/AzureArchmage already come with their own gear baked in.
            if (this.config.hasTravelerGear) {
                this.attachMedievalTravelerGear();
            }

            // Setup Animation Mixer
            this.mixer = new THREE.AnimationMixer(this.mesh);
            // Хват (config.gripFingers {RightHandMiddle1: [x,y,z,w], ...}): пальцы правой кисти сжимаются костями, пока в руке предмет (applyGrip)
            this._gripBones = []; this.gripW = 0;
            if (this.config.gripFingers) {
                const gf = this.config.gripFingers;
                this.mesh.traverse(o => {
                    if (!o.isBone) return;
                    const q = gf[o.name.replace(/^mixamorig:?/, '')];
                    if (q) this._gripBones.push({ b: o, q: new THREE.Quaternion(q[0], q[1], q[2], q[3]), rest: o.quaternion.clone() });
                });
            }
            // Хват формой кисти: у моделей без пальцев-костей (старый маг) кулак лежит в morph-target 'grip' меша, включается тем же applyGrip
            this._gripMorphs = [];
            this.mesh.traverse(o => {
                if (o.morphTargetDictionary && o.morphTargetInfluences && o.morphTargetDictionary.grip !== undefined) this._gripMorphs.push({ m: o, i: o.morphTargetDictionary.grip });
            });
            gltf.animations.forEach(clip => {
                const action = this.mixer.clipAction(clip);
                this.actions[clip.name] = action;
            });

            // When one-shot gestures (greeting, cast, attack) finish, cross-fade back to idle (or run if moving).
            this.mixer.addEventListener('finished', (e) => {
                if (this.isGreeting && e.action === this.actions[(this.config.animMap || {}).greeting]) {
                    this.isGreeting = false;
                    this.idleTimer = 0;
                    if (!this.isMoving) this.fadeToLogical('idle', 0.35);
                }
                if (this.isCasting && e.action === this.actions[(this.config.animMap || {}).cast]) {
                    this.isCasting = false;
                    this.idleTimer = 0;
                    if (!this.isMoving) this.fadeToLogical('idle', 0.25);
                    else this.fadeToLogical('run', 0.2);
                }
                if (this.isAttacking && (e.action === this.actions[(this.config.animMap || {}).attack] || e.action === this._atkAct)) {
                    this.isAttacking = false;
                    this.idleTimer = 0;
                    if (this._hideHandItemForGather) {
                        this._hideHandItemForGather = false;
                        this.setHandItemVisible(true);
                    }
                    if (!this.isMoving) this.fadeToLogical('idle', 0.25);
                    else this.fadeToLogical('run', 0.2);
                }
            });

            // Start in Idle (or a frozen frame of the run clip if no Idle yet)
            const idleAction = this.resolveAction('idle');
            if (idleAction) {
                this.currentAction = idleAction;
                idleAction.reset().play();
            } else {
                const runAction = this.resolveAction('run');
                if (runAction) {
                    runAction.reset().play();
                    runAction.paused = true;
                    this.currentAction = runAction;
                }
            }

            this.scene.add(this.mesh);

            this.rightHandBone = this.findRightHandBone();
            this.swingBones = this.findSwingBones();
            this.mountBones = this.findMountBones();
            if (this.handItemPending) {
                const pending = this.handItemPending;
                this.handItemPending = null;
                this.setHandItem(pending);
            }

            if (this.onLoaded) {
                this.onLoaded(this);
            }
        });
    }

    /** Logical name ('idle' | 'run') -> THREE.AnimationAction, with idleFallback support. Null if nothing usable. */
    resolveAction(logicalName) {
        const map = this.config.animMap || {};
        const wanted = map[logicalName];
        if (wanted && this.actions[wanted]) return this.actions[wanted];

        if (logicalName === 'idle' && this.config.idleFallback) {
            const fallback = map[this.config.idleFallback];
            if (fallback && this.actions[fallback]) return this.actions[fallback];
        }
        return null;
    }

    attachMedievalTravelerGear() {
        // Find skeleton bones for attaching props
        let spineBone = null;
        let rightHandBone = null;

        this.mesh.traverse(child => {
            if (child.isBone) {
                if (child.name.includes('Spine2') || child.name.includes('Spine1')) {
                    spineBone = child;
                } else if (child.name.includes('RightHand') && !child.name.includes('Thumb') && !child.name.includes('Index')) {
                    rightHandBone = child;
                }
            }
        });

        // Traveler's Cloak / Cape
        const capeGeo = new THREE.PlaneGeometry(0.55, 1.1, 4, 8);
        capeGeo.translate(0, -0.55, 0); // Origin at shoulders
        const capeMat = new THREE.MeshStandardMaterial({
            color: 0x362b24, // Weathered dark peat brown wool
            roughness: 0.9,
            metalness: 0.05,
            side: THREE.DoubleSide
        });

        // Dynamic cape sway in vertex shader
        capeMat.onBeforeCompile = (shader) => {
            shader.uniforms.uSpeed = { value: 0 };
            shader.uniforms.uTime = { value: 0 };
            this.capeSpeedUniform = shader.uniforms.uSpeed;
            this.capeTimeUniform = shader.uniforms.uTime;
            shader.vertexShader = `
                uniform float uSpeed;
                uniform float uTime;
                ${shader.vertexShader}
            `;
            shader.vertexShader = shader.vertexShader.replace(
                '#include <begin_vertex>',
                `
                #include <begin_vertex>
                float sway = sin(uTime * 6.0 + position.y * 3.0) * (0.05 + uSpeed * 0.15) * (-position.y);
                transformed.z += (0.08 + uSpeed * 0.22) * (-position.y) + sway;
                `
            );
        };

        const capeMesh = new THREE.Mesh(capeGeo, capeMat);
        capeMesh.castShadow = true;
        // Model faces local -Z (rotation = atan2(dx, dz) + PI), so the back is +Z
        capeMesh.position.set(0, 1.35, 0.15); // Upper back
        this.mesh.add(capeMesh);
        this.capeMesh = capeMesh;

        // Traveler's Wooden Walking Staff
        const staffGeo = new THREE.CylinderGeometry(0.025, 0.035, 1.95, 8);
        staffGeo.translate(0, 0.45, 0);
        const staffMat = new THREE.MeshStandardMaterial({
            color: 0x4a3728, // Dark oiled ash wood
            roughness: 0.85
        });
        const staffMesh = new THREE.Mesh(staffGeo, staffMat);
        staffMesh.castShadow = true;
        staffMesh.rotation.x = Math.PI / 12;

        // V6.2: Магическое навершие посоха с кристаллом и мягким ореолом
        const tipGroup = new THREE.Group();
        tipGroup.position.set(0, 1.42, 0);

        const gemGeo = new THREE.OctahedronGeometry(0.065, 0);
        const gemMat = new THREE.MeshStandardMaterial({
            color: 0x64c8ff,
            emissive: 0x1f75fe,
            emissiveIntensity: 0.85,
            roughness: 0.15,
            metalness: 0.1
        });
        const gemMesh = new THREE.Mesh(gemGeo, gemMat);
        tipGroup.add(gemMesh);

        // Легкий светящийся спрайт ореола (мягкое свечение)
        const glowCanvas = document.createElement('canvas');
        glowCanvas.width = 64; glowCanvas.height = 64;
        const gCtx = glowCanvas.getContext('2d');
        const grad = gCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
        grad.addColorStop(0, 'rgba(160, 230, 255, 0.9)');
        grad.addColorStop(0.35, 'rgba(64, 160, 255, 0.45)');
        grad.addColorStop(1, 'rgba(0, 80, 255, 0)');
        gCtx.fillStyle = grad; gCtx.fillRect(0, 0, 64, 64);
        const glowTex = new THREE.CanvasTexture(glowCanvas);
        const glowMat = new THREE.SpriteMaterial({
            map: glowTex,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });
        const glowSprite = new THREE.Sprite(glowMat);
        glowSprite.scale.set(0.42, 0.42, 1.0);
        tipGroup.add(glowSprite);

        staffMesh.add(tipGroup);
        this.staffTipGroup = tipGroup;
        this.staffGlowSprite = glowSprite;

        if (rightHandBone) {
            rightHandBone.add(staffMesh);
            staffMesh.position.set(0.05, 0.0, 0.0);
        } else {
            staffMesh.position.set(0.35, 0.9, 0.1);
            this.mesh.add(staffMesh);
        }
        this.travelerStaff = staffMesh;
    }

    /** The rig's right-hand bone (Mixamo `mixamorig:RightHand` / `mixamorigRightHand`, or any '...RightHand'). */
    findRightHandBone() {
        let best = null;
        if (!this.mesh) return null;
        this.mesh.traverse(o => {
            if (!o.isBone || best) return;
            if (/RightHand$/.test(o.name)) best = o;
        });
        if (!best) {
            this.mesh.traverse(o => {
                if (!best && o.isBone && o.name.includes('RightHand') && !/Thumb|Index|Middle|Ring|Pinky/.test(o.name)) best = o;
            });
        }
        return best;
    }

    /** First bone whose (sanitized) name ends with `suffix` (e.g. 'RightForeArm'). */
    findBone(suffix) {
        let best = null;
        if (!this.mesh) return null;
        const re = new RegExp(suffix + '$');
        this.mesh.traverse(o => { if (!best && o.isBone && re.test(o.name)) best = o; });
        return best;
    }

    /** Bones used by the procedural swing; missing ones are simply skipped. */
    findSwingBones() {
        let spine = [this.findBone('Spine1'), this.findBone('Spine2')].filter(Boolean);
        if (!spine.length) spine = [this.findBone('Spine')].filter(Boolean);
        const b = {
            spine,
            shoulder: this.findBone('RightShoulder'),
            arm: this.findBone('RightArm'),
            forearm: this.findBone('RightForeArm'),
            hand: this.rightHandBone,
            lShoulder: this.findBone('LeftShoulder'),
            lArm: this.findBone('LeftArm'),
            lForearm: this.findBone('LeftForeArm'),
            lHand: this.findBone('LeftHand'),
            head: this.findBone('Head')
        };
        b.all = spine.concat([b.shoulder, b.arm, b.forearm, b.hand, b.lShoulder, b.lArm, b.lForearm]).filter(Boolean); // pre-built: no per-frame arrays
        return b;
    }

    /** Starts one procedural weapon swing lasting `duration` s (restarts if one is running). */
    startSwing(duration, style) {
        this._endChannel();
        this.swing = { t: 0, d: Math.max(0.25, duration || 0.8), style: style || null };
        this.idleTimer = 0;
        if (this.isGreeting) {
            this.isGreeting = false;
            this.fadeToLogical('idle', 0.15);
        }
    }

    /** Plays the character's 'cast' animation clip if available, otherwise falls back to procedural startSwing. */
    playCast(duration = 0.6) {
        this.idleTimer = 0;
        if (this.isGreeting) {
            this.isGreeting = false;
        }
        const castAction = this.resolveAction('cast');
        if (castAction && this.currentAction) {
            this.isCasting = true;
            castAction.reset();
            castAction.setLoop(THREE.LoopOnce, 1);
            castAction.clampWhenFinished = true;
            const clipDur = castAction.getClip().duration || 1.0;
            castAction.timeScale = Math.max(0.6, Math.min(2.5, clipDur / Math.max(0.2, duration)));
            castAction.fadeIn(0.12).play();
            if (this.currentAction !== castAction) {
                this.currentAction.fadeOut(0.12);
            }
            this.currentAction = castAction;
        } else {
            this.startSwing(duration);
        }
    }

    /**
     * Long held cast (home_recall, several seconds): plays the 'cast' clip up to its peak pose
     * (config.channelHoldTime, s) and HOLDS it until stopChannel(); characters without a cast
     * clip simply keep standing in idle. Movement, attacks, swings and death end it.
     */
    startChannel() {
        this.idleTimer = 0;
        this.isGreeting = false;
        this.isChanneling = true;
        this.channelAction = null;
        const castAction = this.resolveAction('cast');
        if (castAction && this.currentAction) {
            castAction.reset();
            castAction.paused = false;
            castAction.setLoop(THREE.LoopOnce, 1);
            castAction.clampWhenFinished = true;
            castAction.timeScale = 1;
            castAction.fadeIn(0.2).play();
            if (this.currentAction !== castAction) this.currentAction.fadeOut(0.2);
            this.currentAction = castAction;
            this.channelAction = castAction;
        }
    }

    /** Ends the channel WITHOUT choosing the next animation (callers that start their own one). */
    _endChannel() {
        if (!this.isChanneling) return;
        this.isChanneling = false;
        if (this.channelAction) { this.channelAction.paused = false; this.channelAction = null; }
    }

    /** Ends the channel and lowers the arm back to idle. */
    stopChannel() {
        if (!this.isChanneling) return;
        this._endChannel();
        if (!this.isMoving && this.deathT < 0) this.fadeToLogical('idle', 0.3);
    }

    /** Plays the character's 'attack' animation clip if available, otherwise falls back to procedural startSwing. */
    playAttack(duration = 0.8, style) {
        if (style === 'staff') { this.startSwing(duration, 'staff'); return; }
        this._endChannel();
        this.idleTimer = 0;
        if (this.isGreeting) {
            this.isGreeting = false;
        }
        // безоружный удар (animMap.unarmed, например бокс у Чародейки) — только когда в руке ничего нет; с оружием/посохом остаётся прежняя анимация
        const unarmedAction = (!this.handItem && !style) ? this.resolveAction('unarmed') : null;
        const attackAction = unarmedAction || this.resolveAction('attack');
        this._atkAct = attackAction || null;
        if (attackAction && this.currentAction) {
            this.isAttacking = true;
            attackAction.reset();
            attackAction.setLoop(THREE.LoopOnce, 1);
            attackAction.clampWhenFinished = true;
            const clipDur = attackAction.getClip().duration || 1.0;
            attackAction.timeScale = Math.max(0.6, Math.min(2.5, clipDur / Math.max(0.2, duration)));
            attackAction.fadeIn(0.1).play();
            if (this.currentAction !== attackAction) {
                this.currentAction.fadeOut(0.1);
            }
            this.currentAction = attackAction;
        } else {
            this.startSwing(duration);
        }
    }

    get isSwinging() { return !!this.swing || this.isAttacking; }

    /** Fraction of a swing at which the hit lands (combat.js schedules damage with it). */
    static get SWING_HIT_FRAC() { return SWING_HIT_FRAC; }

    /** Rotate `bone` by `angle` about a WORLD axis (pivot = the bone itself). */
    rotateBoneWorld(bone, axis, angle) {
        if (!bone || !bone.parent || Math.abs(angle) < 1e-5) return;
        const qp = this._q1, qw = this._q2;
        bone.parent.getWorldQuaternion(qp);
        qw.setFromAxisAngle(axis, angle);
        // local = parent^-1 * world * parent
        this._q3.copy(qp).invert();
        qw.premultiply(this._q3).multiply(qp);
        bone.quaternion.premultiply(qw);
    }

    saveOverlayBone(bone) {
        if (!bone) return;
        const slot = this.overlaySaved.find(e => e.bone === bone);
        if (slot) { slot.q.copy(bone.quaternion); slot.used = true; }
        else this.overlaySaved.push({ bone, q: bone.quaternion.clone(), used: true });
    }

    /** Undo last frame's overlay (a bone without an animation track would otherwise accumulate it). */
    findMountBones() {
        const b = {
            hips: this.findBone('Hips'),
            lUpLeg: this.findBone('LeftUpLeg'),
            rUpLeg: this.findBone('RightUpLeg'),
            lLeg: this.findBone('LeftLeg'),
            rLeg: this.findBone('RightLeg'),
            lFoot: this.findBone('LeftFoot'),
            rFoot: this.findBone('RightFoot'),
            lToe: this.findBone('LeftToeBase'),
            rToe: this.findBone('RightToeBase'),
            lArm: this.findBone('LeftArm'),
            rArm: this.findBone('RightArm'),
            lForearm: this.findBone('LeftForeArm'),
            rForearm: this.findBone('RightForeArm'),
            lHand: this.findBone('LeftHand'),
            rHand: this.findBone('RightHand'),
            spine: this.findBone('Spine'),
            spine1: this.findBone('Spine1'),
            neck: this.findBone('Neck'),
            head: this.findBone('Head')
        };
        b.all = Object.keys(b).map(k => b[k]).filter(Boolean);
        return b;
    }

    /** Rotate `bone` by the WORLD rotation `qw` (pivot = the bone itself). */
    rotateBoneWorldQ(bone, qw) {
        if (!bone || !bone.parent) return;
        const qp = this._q1, ql = this._q2;
        bone.parent.getWorldQuaternion(qp);
        ql.copy(qp).invert().multiply(qw).multiply(qp);   // local = parent^-1 * world * parent
        bone.quaternion.premultiply(ql);
    }

    /**
     * Turns `bone` so that the segment bone -> child points along the WORLD direction
     * `dir` (unit). Minimal-arc rotation (keeps the bone's twist), blended by `w`.
     */
    aimBoneWorld(bone, child, dir, w) {
        if (!bone || !child || !bone.parent || w <= 0) return;
        const p0 = this._mv1 || (this._mv1 = new THREE.Vector3());
        const p1 = this._mv2 || (this._mv2 = new THREE.Vector3());
        const q = this._mq1 || (this._mq1 = new THREE.Quaternion());
        bone.updateMatrixWorld(true);
        p0.setFromMatrixPosition(bone.matrixWorld);
        p1.setFromMatrixPosition(child.matrixWorld).sub(p0);
        if (p1.lengthSq() < 1e-10) return;
        p1.normalize();
        q.setFromUnitVectors(p1, dir);
        if (w < 1) q.slerp(this._mqI || (this._mqI = new THREE.Quaternion()), 1 - w);
        this.rotateBoneWorldQ(bone, q);
        bone.updateMatrixWorld(true);
    }

    /**
     * Rider pose on a mount (mount.js). Works in the rider's own yaw frame; mount.js then tilts the
     * whole mesh with the mount's back bone, so the pose stays glued to the saddle on slopes and
     * in the gallop. Directions: f = forward, s = outward (per side), u = up.
     * `this.riderPose` (characters.js `riderPose` / skill `riderPose`) may override any value.
     */
    applyMountPose(delta) {
        const b = this.mountBones;
        if (!b || !this.mesh) return;
        const P = Object.assign({}, RIDER_POSE, this.config.riderPose || {}, this.riderPose || {});

        // blend in over ~0.35 s after mounting (mount.js resets mountPoseW to 0)
        this.mountPoseW = Math.min(1, (this.mountPoseW || 0) + delta / 0.35);
        const w = this.mountPoseW * this.mountPoseW * (3 - 2 * this.mountPoseW);

        for (let i = 0; i < b.all.length; i++) this.saveOverlayBone(b.all[i]);
        this.mesh.updateMatrixWorld(true);

        const r = this.currentRotation;
        const f = this._fwd.set(-Math.sin(r), 0, -Math.cos(r));
        const rt = this._right.set(Math.cos(r), 0, -Math.sin(r));
        const d = this._mv3 || (this._mv3 = new THREE.Vector3());
        const dirOf = (fw, side, up, sideSign) => d.set(0, 0, 0)
            .addScaledVector(f, fw).addScaledVector(rt, side * sideSign).addScaledVector(this._up, up).normalize();

        // gallop: the rider leans into the run (eased)
        const gal = this.isMoving ? (this.mountGaitLean !== undefined ? this.mountGaitLean : 1) : 0;
        this.mountGallop = (this.mountGallop || 0) + (gal - (this.mountGallop || 0)) * Math.min(1, delta * 4);
        const lean = (P.lean + P.gallopLean * this.mountGallop) * DEG * w;
        // (+angle about `right` swings a hanging limb forward, i.e. tips an upright torso BACK -> negative = lean forward)
        if (b.spine) this.rotateBoneWorld(b.spine, rt, -lean * 0.6);
        if (b.spine1) this.rotateBoneWorld(b.spine1, rt, -lean * 0.4);
        if (b.neck) this.rotateBoneWorld(b.neck, rt, lean * 0.7);   // eyes stay on the road

        // legs: thigh forward + wide around the barrel, shin down the flank, toes forward
        const legs = [[b.lUpLeg, b.lLeg, b.lFoot, b.lToe, -1], [b.rUpLeg, b.rLeg, b.rFoot, b.rToe, 1]];
        for (let i = 0; i < 2; i++) {
            const [up, low, foot, toe, sg] = legs[i];
            this.aimBoneWorld(up, low, dirOf(P.thigh[0], P.thigh[1], P.thigh[2], sg), w);
            this.aimBoneWorld(low, foot, dirOf(P.shin[0], P.shin[1], P.shin[2], sg), w);
            this.aimBoneWorld(foot, toe, dirOf(P.foot[0], P.foot[1], P.foot[2], sg), w);
        }

        // arms: elbows by the body, hands forward over the withers (as if on the reins / the scruff).
        // Not while a cast clip owns the arms.
        if (!this.isCasting && !this.isChanneling && !this.isAttacking) {
            const arms = [[b.lArm, b.lForearm, b.lHand, -1], [b.rArm, b.rForearm, b.rHand, 1]];
            for (let i = 0; i < 2; i++) {
                const [ua, fa, hand, sg] = arms[i];
                this.aimBoneWorld(ua, fa, dirOf(P.upperArm[0], P.upperArm[1], P.upperArm[2], sg), w);
                this.aimBoneWorld(fa, hand, dirOf(P.forearm[0], P.forearm[1], P.forearm[2], sg), w);
            }
        }
    }

    restoreOverlay() {
        for (let i = 0; i < this.overlaySaved.length; i++) {
            const e = this.overlaySaved[i];
            if (e.used) { e.bone.quaternion.copy(e.q); e.used = false; }
        }
    }

    applySwingOverlay(delta) {
        const sw = this.swing;
        const b = this.swingBones;
        if (!sw || !b || !this.mesh) return;
        sw.t += delta;
        const u = sw.t / sw.d;
        if (u >= 1) {
            this.swing = null;
            if (this._hideHandItemForGather) {
                this._hideHandItemForGather = false;
                this.setHandItemVisible(true);
            }
            return;
        }
        if (sw.style === 'gather') { this.applyGatherOverlay(u); return; }
        if (sw.style === 'staff') {
            // посох в кулаке (staffGrip): атака посохом выглядит как обычный каст — позу и вертикаль посоха ставит applyCarryUpright
            if (this.handItem && this.handItem.userData && this.handItem.userData.staffGrip) return;
            this.applyStaffOverlay(u); return;
        }
        if (sw.style === 'bow') { this.applyBowOverlay(u); return; }
        const k = this.config.swing || {};
        const kArm = k.arm !== undefined ? k.arm : 1, kFore = k.forearm !== undefined ? k.forearm : 1;
        const kSpine = k.spine !== undefined ? k.spine : 1, kHand = k.hand !== undefined ? k.hand : 1;

        this.mesh.updateMatrixWorld(true);
        for (let i = 0; i < b.all.length; i++) this.saveOverlayBone(b.all[i]);

        // Character frame (design heading: rotation = atan2(dx,dz)+PI -> forward = (-sin r, -cos r))
        const r = this.currentRotation;
        const yaw = swingKey(SWING_KEYS.spineYaw, u) * DEG * kSpine;
        const pitch = swingKey(SWING_KEYS.spinePitch, u) * DEG * kSpine;
        this._fwd.set(-Math.sin(r), 0, -Math.cos(r));
        this._right.set(Math.cos(r), 0, -Math.sin(r));
        const n = b.spine.length || 1;
        for (let i = 0; i < b.spine.length; i++) {
            this.rotateBoneWorld(b.spine[i], this._up, yaw / n);
            this.rotateBoneWorld(b.spine[i], this._right, pitch / n);
        }
        // The arm works in the twisted torso's frame
        this._fwd.applyAxisAngle(this._up, yaw);
        this._right.applyAxisAngle(this._up, yaw);

        const armPitch = swingKey(SWING_KEYS.armPitch, u) * DEG * kArm;
        const armOut = swingKey(SWING_KEYS.armOut, u) * DEG * kArm;
        this.rotateBoneWorld(b.shoulder, this._right, armPitch * 0.12);
        this.rotateBoneWorld(b.arm, this._right, armPitch * 0.88);
        // + about forward would swing a hanging arm inward (to the left) -> outward is negative
        this.rotateBoneWorld(b.arm, this._fwd, -armOut);
        this.rotateBoneWorld(b.forearm, this._right, swingKey(SWING_KEYS.forearm, u) * DEG * kFore);
        this.rotateBoneWorld(b.hand, this._right, swingKey(SWING_KEYS.hand, u) * DEG * kHand);
    }

    /**
     * Посох в руке держится вертикально с небольшим наклоном вперёд — стоя, на бегу, при касте и верхом (кисть доворачивается,
     * посох не «продолжение руки»). При касте рука согнута в локте: плечо вниз-вперёд, предплечье вперёд-вверх.
     * Верхом (вне каста) посох лежит горизонтально поперёк, перед всадником, вместе с поводьями. Удар посохом выглядит как каст.
     */
    /** Хват на предмет: плавно сжимает пальцы правой кисти в позу config.gripFingers, пока в руке предмет.
     *  Без предмета пальцы ведёт клип (расслабленная открытая кисть, кулак в боксе и т.д.). */
    applyGrip(delta) {
        const hi = this.handItem;
        const target = (hi && hi.visible !== false) ? 1 : 0;
        this.gripW += (target - this.gripW) * Math.min(1, delta * 10);
        if (Math.abs(target - this.gripW) < 0.01) this.gripW = target;
        const w = this.gripW;
        if (w > 0) for (const f of this._gripBones) { if (w >= 1) f.b.quaternion.copy(f.q); else f.b.quaternion.slerp(f.q, w); }
        for (const g of this._gripMorphs) g.m.morphTargetInfluences[g.i] = w;
    }

    applyCarryUpright(delta) {
        const it = this.handItem, b = this.rightHandBone;
        const obj = it && it.children[0];
        // config.bowCarryUpright: на ходу лук держится вертикально (как посох без staffGrip), иначе кисть из клипа бега тянет его наискось через корпус
        const bowCarry = !!(obj && obj.userData && obj.userData.weaponStyle === 'bow' && this.config.bowCarryUpright);
        if (!obj || !obj.userData || !(obj.userData.upright || bowCarry) || !b || !b.parent || (it.userData && it.userData.bowStowed)) { this.carryW = 0; this.castBendW = 0; return; }
        const grip = !!(it.userData && it.userData.staffGrip);
        const staffSwing = grip && !!this.swing && this.swing.style === 'staff';   // удар посохом = поза каста
        const alive = this.deathT < 0 && (!this.swing || staffSwing);
        // без staffGrip (старое крепление) — как раньше: только на ходу
        const want = (grip || bowCarry) ? alive : (this.isMoving && !this.isCasting && !this.isChanneling && !this.isAttacking && alive);
        this.carryW = (this.carryW || 0) + ((want ? 1 : 0) - (this.carryW || 0)) * Math.min(1, delta * 10);
        const casting = grip && alive && (this.isCasting || this.isChanneling || staffSwing);
        this.castBendW = (this.castBendW || 0) + ((casting ? 1 : 0) - (this.castBendW || 0)) * Math.min(1, delta * 9);
        const rideW = (grip && this.isMounted) ? (this.mountPoseW || 0) : 0;
        if (this.carryW < 0.01) return;
        this.mesh.updateMatrixWorld(true);
        const r = this.currentRotation, sb = this.swingBones;
        const fwd = this._cv3 || (this._cv3 = new THREE.Vector3()), rgt = this._cv4 || (this._cv4 = new THREE.Vector3());
        fwd.set(-Math.sin(r), 0, -Math.cos(r)); rgt.set(Math.cos(r), 0, -Math.sin(r));
        if (this.castBendW > 0.01 && sb && sb.arm && sb.forearm && sb.hand) {
            const d = this._cv5 || (this._cv5 = new THREE.Vector3());
            this.saveOverlayBone(sb.arm); this.saveOverlayBone(sb.forearm);
            d.set(0, -0.78, 0).addScaledVector(fwd, 0.55).addScaledVector(rgt, 0.30).normalize();
            this.aimBoneWorld(sb.arm, sb.forearm, d, this.castBendW * 0.9);
            d.set(0, 0.55, 0).addScaledVector(fwd, 0.82).addScaledVector(rgt, -0.06).normalize();
            this.aimBoneWorld(sb.forearm, sb.hand, d, this.castBendW * 0.9);
            this.mesh.updateMatrixWorld(true);
        }
        this.saveOverlayBone(b);
        const qO = this._q1, qd = this._q2, qb = this._q3;
        obj.getWorldQuaternion(qO);
        const shaft = this._cv1 || (this._cv1 = new THREE.Vector3());
        const want_d = this._cv2 || (this._cv2 = new THREE.Vector3());
        shaft.set(0, 1, 0).applyQuaternion(qO);
        const tilt = (grip ? 8 : bowCarry ? (this.config.bowCarryTilt !== undefined ? this.config.bowCarryTilt : 10) : 6) * DEG;                          // верх посоха чуть вперёд
        want_d.set(0, 1, 0).addScaledVector(fwd, Math.tan(tilt)).normalize();
        const horizW = rideW * (1 - this.castBendW);
        const full = this._q4 || (this._q4 = new THREE.Quaternion());
        full.setFromUnitVectors(shaft, want_d);
        qd.identity().slerp(full, this.carryW);
        b.getWorldQuaternion(qb);
        qb.premultiply(qd);
        // верхом (не в касте): из вертикального хвата посох наклоняется влево-поперёк, перед всадником, вместе с поводьями —
        // как если бы всадник, садясь, положил посох: навершие влево, кулак ладонью вниз
        if (horizW > 0.001) {
            const hz = this._cv6 || (this._cv6 = new THREE.Vector3());
            hz.copy(rgt).multiplyScalar(-1).addScaledVector(fwd, 0.04); hz.y = 0.07; hz.normalize();
            const tip = this._q5 || (this._q5 = new THREE.Quaternion());
            tip.setFromUnitVectors(want_d, hz);
            qd.identity().slerp(tip, horizW * this.carryW);
            qb.premultiply(qd);
        }
        // верхом посох лежит симметрично: сдвигается в кулаке вдоль древка так, чтобы его середина была над серединой седла
        if (grip) {
            if (it.userData.shaftMid === undefined) {   // середина посоха вдоль древка в системе предмета (м), считается один раз
                const bx = new THREE.Box3(), inv = new THREE.Matrix4(), m4 = new THREE.Matrix4(), bb = new THREE.Box3();
                obj.updateMatrixWorld(true); inv.copy(obj.matrixWorld).invert();
                obj.traverse(o => {
                    if (!o.isMesh || !o.geometry) return;
                    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
                    bb.copy(o.geometry.boundingBox).applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld)); bx.union(bb);
                });
                it.userData.shaftMid = bx.isEmpty() ? 0 : (bx.min.y + bx.max.y) * 0.5;
            }
            let slide = 0;
            if (horizW > 0.001) {
                const hp = this._cv7 || (this._cv7 = new THREE.Vector3());
                b.getWorldPosition(hp);
                const lat = (hp.x - this.position.x) * rgt.x + (hp.z - this.position.z) * rgt.z;   // кисть правее середины на lat
                slide = (lat - it.userData.shaftMid) * horizW;                                      // навершие смотрит влево (-right)
            }
            obj.position.y = slide;
        }
        b.parent.getWorldQuaternion(qO);
        b.quaternion.copy(qO).invert().multiply(qb);
    }

    /** Herb gathering: gentle forward lean with bare hand reaching down to pick the plant. */
    applyGatherOverlay(u) {
        const b = this.swingBones;
        this.mesh.updateMatrixWorld(true);
        for (let i = 0; i < b.all.length; i++) this.saveOverlayBone(b.all[i]);
        const r = this.currentRotation;
        this._fwd.set(-Math.sin(r), 0, -Math.cos(r));
        this._right.set(Math.cos(r), 0, -Math.sin(r));
        const yaw = swingKey(GATHER_KEYS.spineYaw, u) * DEG;
        const pitch = swingKey(GATHER_KEYS.spinePitch, u) * DEG;
        const n = b.spine.length || 1;
        for (let i = 0; i < b.spine.length; i++) {
            this.rotateBoneWorld(b.spine[i], this._up, yaw / n);
            this.rotateBoneWorld(b.spine[i], this._right, pitch / n);
        }
        this._fwd.applyAxisAngle(this._up, yaw);
        this._right.applyAxisAngle(this._up, yaw);

        const ap = swingKey(GATHER_KEYS.armPitch, u) * DEG;
        const ao = swingKey(GATHER_KEYS.armOut, u) * DEG;
        if (b.shoulder) this.rotateBoneWorld(b.shoulder, this._right, ap * 0.15);
        if (b.arm) {
            this.rotateBoneWorld(b.arm, this._right, ap * 0.85);
            this.rotateBoneWorld(b.arm, this._fwd, -ao);
        }
        if (b.forearm) this.rotateBoneWorld(b.forearm, this._right, swingKey(GATHER_KEYS.forearm, u) * DEG);
        if (b.hand) this.rotateBoneWorld(b.hand, this._right, swingKey(GATHER_KEYS.hand, u) * DEG);
    }

    /** Staff thrust: arm out forward, hand counter-rotated so the staff keeps its upright pose. */
    applyStaffOverlay(u) {
        const b = this.swingBones;
        this.mesh.updateMatrixWorld(true);
        for (let i = 0; i < b.all.length; i++) this.saveOverlayBone(b.all[i]);
        const keep = this._q4 || (this._q4 = new THREE.Quaternion());
        if (b.hand) b.hand.getWorldQuaternion(keep);
        const r = this.currentRotation;
        this._fwd.set(-Math.sin(r), 0, -Math.cos(r));
        this._right.set(Math.cos(r), 0, -Math.sin(r));
        const yaw = swingKey(STAFF_KEYS.spineYaw, u) * DEG, pitch = swingKey(STAFF_KEYS.spinePitch, u) * DEG;
        const n = b.spine.length || 1;
        for (let i = 0; i < b.spine.length; i++) {
            this.rotateBoneWorld(b.spine[i], this._up, yaw / n);
            this.rotateBoneWorld(b.spine[i], this._right, pitch / n);
        }
        this._fwd.applyAxisAngle(this._up, yaw);
        this._right.applyAxisAngle(this._up, yaw);
        const ap = swingKey(STAFF_KEYS.armPitch, u) * DEG;
        this.rotateBoneWorld(b.shoulder, this._right, ap * 0.12);
        this.rotateBoneWorld(b.arm, this._right, ap * 0.88);
        this.rotateBoneWorld(b.forearm, this._right, swingKey(STAFF_KEYS.forearm, u) * DEG);
        if (b.hand && b.hand.parent) { // wrist: back to the pre-swing world orientation (staff stays vertical)
            const qp = this._q1;
            b.hand.parent.getWorldQuaternion(qp);
            b.hand.quaternion.copy(qp).invert().multiply(keep);
        }
    }

    /** Bow shot: aim arm out, bow upright with its belly toward the target, other arm draws the string back. */
    applyBowOverlay(u) {
        const b = this.swingBones;
        this.mesh.updateMatrixWorld(true);
        for (let i = 0; i < b.all.length; i++) this.saveOverlayBone(b.all[i]);
        const obj = this.handItem && this.handItem.children[0];
        // config.bowDrawHold [rx,ry,rz]: pose of the bow in the hand at full draw. The carry pose (item.json hold) is vertical at the side,
        // but with the arm raised the wrist solver below would have to bend the hand ~90deg (skin deformation) - so the bow is turned in the
        // hand together with the arm raise; restoreOverlay() returns it next frame (derive: temp_work/rig/tools, docs/CHARACTERS.md 6.4).
        if (obj && this.config.bowDrawHold) {
            this.saveOverlayBone(obj);
            const dh = this.config.bowDrawHold;
            const qd = this._qDrawHold || (this._qDrawHold = new THREE.Quaternion());
            qd.setFromEuler(new THREE.Euler(dh[0], dh[1], dh[2], 'XYZ'));
            const wd = Math.max(0, Math.min(1, swingKey(BOW_KEYS.armPitch, u) / 88));
            obj.quaternion.slerp(qd, wd);
            obj.updateMatrixWorld(true);
        }
        // bow orientation relative to the hand (constant: the bow is a child of the hand)
        const rel = this._q4 || (this._q4 = new THREE.Quaternion());
        const qH = this._q1, qO = this._q2;
        let haveBow = false;
        if (obj && b.hand) {
            b.hand.getWorldQuaternion(qH); obj.getWorldQuaternion(qO);
            rel.copy(qH).invert().multiply(qO);
            haveBow = true;
        }
        const r = this.currentRotation;
        this._fwd.set(-Math.sin(r), 0, -Math.cos(r));
        this._right.set(Math.cos(r), 0, -Math.sin(r));
        const yaw = swingKey(BOW_KEYS.spineYaw, u) * DEG;
        const n = b.spine.length || 1;
        for (let i = 0; i < b.spine.length; i++) this.rotateBoneWorld(b.spine[i], this._up, yaw / n);
        this._fwd.applyAxisAngle(this._up, yaw);
        this._right.applyAxisAngle(this._up, yaw);

        const ap = swingKey(BOW_KEYS.armPitch, u) * DEG;
        this.rotateBoneWorld(b.shoulder, this._right, ap * 0.12);
        this.rotateBoneWorld(b.arm, this._right, ap * 0.88);
        this.rotateBoneWorld(b.forearm, this._right, swingKey(BOW_KEYS.forearm, u) * DEG);
        // string arm: raised forward, out to the left, forearm folded back toward the face
        const lp = swingKey(BOW_KEYS.lArmPitch, u) * DEG, lo = swingKey(BOW_KEYS.lArmOut, u) * DEG;
        const pull = swingKey(this.config.bowPullKeys || BOW_KEYS.lPull, u) * DEG;
        this.rotateBoneWorld(b.lShoulder, this._right, lp * 0.12);
        this.rotateBoneWorld(b.lArm, this._right, lp * 0.88);
        this.rotateBoneWorld(b.lArm, this._up, lo);
        if (this.config.bowDrawToFace && b.lForearm) {
            const hand = b.lHand, head = b.head;
            if (hand && head) {
                this.mesh.updateMatrixWorld(true);
                const elbow = this._cv1 || (this._cv1 = new THREE.Vector3());
                const target = this._cv2 || (this._cv2 = new THREE.Vector3());
                b.lForearm.getWorldPosition(elbow);
                head.getWorldPosition(target);
                target.addScaledVector(this._fwd, 0.16).addScaledVector(this._up, -0.16).sub(elbow).normalize();
                this.aimBoneWorld(b.lForearm, hand, target, Math.min(1, pull / (118 * DEG)));
            }
        } else {
            this.rotateBoneWorld(b.lForearm, this._up, -pull);
        }
        // wrist: bow long axis up, belly (model -X) toward the target
        if (haveBow && b.hand && b.hand.parent) {
            const X = this._cv1 || (this._cv1 = new THREE.Vector3()), Z = this._cv2 || (this._cv2 = new THREE.Vector3());
            X.copy(this._fwd).multiplyScalar(-1);                 // model +X (string side) -> back toward the archer
            Z.crossVectors(X, this._up);
            const m = this._m4 || (this._m4 = new THREE.Matrix4());
            m.makeBasis(X, this._up, Z);
            const want = this._q3.setFromRotationMatrix(m);       // desired world orientation of the bow
            const newH = want.multiply(rel.clone().invert());
            const qp = this._q1;
            b.hand.parent.getWorldQuaternion(qp);
            b.hand.quaternion.copy(qp).invert().multiply(newH);
        }
    }

    /** Small lightning zap from the staff crystal toward (x, z); lives ~0.22 s. */
    staffZap(tx, tz) {
        if (!this.handItem || !this.scene) return;
        if (!this._zapBox) this._zapBox = new THREE.Box3();
        this.scene.updateMatrixWorld(true);
        const bb = this._zapBox.setFromObject(this.handItem);
        if (bb.isEmpty()) return;
        const tip = new THREE.Vector3((bb.min.x + bb.max.x) / 2, bb.max.y - 0.05, (bb.min.z + bb.max.z) / 2);
        const end = new THREE.Vector3(tx, this.terrain ? this.terrain.getHeightAt(tx, tz) + 0.7 : tip.y - 0.4, tz);
        const dir = end.clone().sub(tip);
        const len = dir.length();
        if (len > 2.4) end.copy(tip).addScaledVector(dir, 2.4 / len);
        const SEG = 7, BOLTS = 3;
        const arr = new Float32Array(BOLTS * SEG * 2 * 3);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        const mat = new THREE.LineBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
        const lines = new THREE.LineSegments(geo, mat);
        lines.frustumCulled = false;
        this.scene.add(lines);
        const fx = { lines, geo, mat, tip, end, age: 0, next: 0, SEG, BOLTS };
        (this.zaps || (this.zaps = [])).push(fx);
        this._zapJitter(fx);
    }

    _zapJitter(fx) {
        const a = fx.geo.attributes.position.array, { tip, end, SEG, BOLTS } = fx;
        let o = 0;
        for (let k = 0; k < BOLTS; k++) {
            let px = tip.x, py = tip.y, pz = tip.z;
            for (let i = 1; i <= SEG; i++) {
                const t = i / SEG, j = i === SEG ? 0 : 0.16 * (1 - t * 0.4);
                const nx = tip.x + (end.x - tip.x) * t + (Math.random() - 0.5) * j;
                const ny = tip.y + (end.y - tip.y) * t + (Math.random() - 0.5) * j;
                const nz = tip.z + (end.z - tip.z) * t + (Math.random() - 0.5) * j;
                a[o++] = px; a[o++] = py; a[o++] = pz; a[o++] = nx; a[o++] = ny; a[o++] = nz;
                px = nx; py = ny; pz = nz;
            }
        }
        fx.geo.attributes.position.needsUpdate = true;
    }

    updateZaps(delta) {
        const z = this.zaps;
        if (!z || !z.length) return;
        for (let i = z.length - 1; i >= 0; i--) {
            const f = z[i];
            f.age += delta; f.next -= delta;
            if (f.next <= 0) { f.next = 0.04; this._zapJitter(f); }
            f.mat.opacity = Math.max(0, 1 - f.age / 0.22);
            if (f.age >= 0.22) {
                this.scene.remove(f.lines); f.geo.dispose(); f.mat.dispose(); z.splice(i, 1);
            }
        }
    }

    // ---------------------------------------------------------------
    // Death fall (no death clip on any rig): tip over backwards around
    // the feet with an accelerating fall + tiny bounce, then lie still.
    // ---------------------------------------------------------------
    startDeathFall() {
        this._endChannel();
        this.deathT = 0;
        this.swing = null;
        this.isCasting = false;
        this.isAttacking = false;
        if (this._hideHandItemForGather) {
            this._hideHandItemForGather = false;
            this.setHandItemVisible(true);
        }
        if (this.isMoving) this.stopMovement();
        this.isTurning = false;
        this.isGreeting = false;
    }

    resetDeathPose() {
        this.deathT = -1;
        // rotation.set(0, y, 0), НЕ quaternion.setFromAxisAngle: кватернион с углом > 90° раскладывается
        // в Euler (PI, PI - y, PI), и дальнейшие rotation.y = ... зеркалят модель («бег задом/боком»).
        if (this.mesh) this.mesh.rotation.set(0, this.currentRotation + this.facingOffset, 0);
    }

    get isDeadPose() { return this.deathT >= 0; }

    applyDeathPose(delta) {
        this.deathT += delta;
        const FALL = 0.75;
        let a;
        if (this.deathT < FALL) {
            const t = this.deathT / FALL;
            a = t * t * 84;                      // accelerating
        } else {
            const t = Math.min(1, (this.deathT - FALL) / 0.35);
            a = 84 - Math.sin(t * Math.PI) * 7 * (1 - t * 0.5); // small bounce
        }
        const rad = a * DEG;
        const r = this.currentRotation;
        this._right.set(Math.cos(r), 0, -Math.sin(r));
        // Yaw first, then tip about the (world) right axis: + tips the head backwards
        this._q1.setFromAxisAngle(this._up, r + this.facingOffset);
        this._q2.setFromAxisAngle(this._right, rad);
        this.mesh.quaternion.copy(this._q1).premultiply(this._q2);
        // Lift a little so the back doesn't sink through the ground when lying
        this.mesh.position.y = this.position.y + Math.sin(rad) * 0.14;
    }

    /** World position of the right hand (skill projectiles start here). False if the rig has no such bone. */
    getRightHandWorldPosition(out) {
        if (!this.rightHandBone) return false;
        this.rightHandBone.getWorldPosition(out);
        return true;
    }

    /**
     * Puts `object` (an item model with its origin at the grip, shaft along +Y)
     * into the right hand, or clears the hand with null. The previous item is
     * detached and disposed.
     *
     * Scale: the hand bone's WORLD scale is compensated so the item keeps its
     * real-world size — characters.js `scale` can be ~93 (AzureArchmage) and
     * FBX-derived rigs may carry 0.01 bone scales; dividing by the bone's world
     * scale undoes whatever the chain accumulates.
     * Orientation/offset: characters.js `handGrip: { position:[x,y,z] (meters,
     * in the hand's frame), rotation:[x,y,z] (radians, Euler XYZ) }` per rig.
     */
    setHandItem(object) {
        if (!this.mesh) { // model still loading — attach when it arrives
            if (this.handItemPending && this.handItemPending !== object) MedievalCharacter.disposeObject(this.handItemPending);
            this.handItemPending = object;
            return;
        }
        if (this.handItem) {
            if (this.handItem.parent) this.handItem.parent.remove(this.handItem);
            MedievalCharacter.disposeObject(this.handItem);
            this.handItem = null;
        }
        if (this.travelerStaff) this.travelerStaff.visible = !object;
        this.heldStaffGlow = null;
        this.heldStaffCrystalMesh = null;
        if (!object) return;

        // Magic staff detection & aura attachment
        const isStaff = (object.userData && object.userData.upright) || (object.name === 'staff');
        let staffCrystal = null;
        object.traverse(c => {
            if (c.isMesh && c.material) {
                const mats = Array.isArray(c.material) ? c.material : [c.material];
                mats.forEach(m => {
                    if (m.name === 'staff_crystal' || (m.emissive && (m.emissive.r > 0 || m.emissive.g > 0 || m.emissive.b > 0))) {
                        staffCrystal = c;
                    }
                });
            }
        });
        // item.json `glow`: false = no aura; {color:'#hex', y: height on the staff (m)} = own colour / place on the model
        const glowCfg = object.userData ? object.userData.glow : undefined;
        if ((isStaff || staffCrystal) && glowCfg !== false) {
            this.heldStaffCrystalMesh = staffCrystal;
            if (staffCrystal && staffCrystal.material) {
                const cm = Array.isArray(staffCrystal.material) ? staffCrystal.material[0] : staffCrystal.material;
                cm.emissive = (glowCfg && glowCfg.color) ? new THREE.Color(glowCfg.color) : new THREE.Color(0x38bdf8);
                cm.emissiveIntensity = 1.35;
            }
            if (typeof document !== 'undefined') {
                const glowCanvas = document.createElement('canvas');
                glowCanvas.width = 64; glowCanvas.height = 64;
                const gCtx = glowCanvas.getContext('2d');
                const grad = gCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
                let gc = [56, 189, 248];
                if (glowCfg && glowCfg.color) { const cc = new THREE.Color(glowCfg.color); gc = [Math.round(cc.r * 255), Math.round(cc.g * 255), Math.round(cc.b * 255)]; }
                grad.addColorStop(0, `rgba(${Math.min(255, gc[0] + 130)}, ${Math.min(255, gc[1] + 60)}, ${Math.min(255, gc[2] + 50)}, 0.95)`);
                grad.addColorStop(0.35, `rgba(${gc[0]}, ${gc[1]}, ${gc[2]}, 0.5)`);
                grad.addColorStop(1, `rgba(${gc[0]}, ${gc[1]}, ${gc[2]}, 0)`);
                gCtx.fillStyle = grad; gCtx.fillRect(0, 0, 64, 64);
                const glowTex = new THREE.CanvasTexture(glowCanvas);
                const glowMat = new THREE.SpriteMaterial({
                    map: glowTex,
                    transparent: true,
                    blending: THREE.AdditiveBlending,
                    depthWrite: false
                });
                const glowSprite = new THREE.Sprite(glowMat);
                glowSprite.scale.set(0.42, 0.42, 1.0);
                // the aura sits on the inner model itself along its upright shaft axis
                const glowHost = (object.children && object.children[0]) || object;
                const posY = (glowCfg && glowCfg.y !== undefined) ? glowCfg.y : 0.64;
                glowSprite.position.set(0, posY, 0);
                glowHost.add(glowSprite);
                this.heldStaffGlow = glowSprite;
            }
        }

        const bone = this.rightHandBone;
        const grip = this.config.handGrip || {};
        const holder = new THREE.Group();
        holder.name = 'hand-item';
        holder.add(object);
        if (bone) {
            this.mesh.updateMatrixWorld(true);
            const ws = new THREE.Vector3();
            bone.getWorldScale(ws);
            holder.scale.set(1 / (ws.x || 1), 1 / (ws.y || 1), 1 / (ws.z || 1));
            const gp = grip.position || [0, 0, 0];
            // Offset is authored in meters: convert into the bone's (scaled) local space
            holder.position.set(gp[0] / (ws.x || 1), gp[1] / (ws.y || 1), gp[2] / (ws.z || 1));
            const gr = grip.rotation || [0, 0, 0];
            holder.rotation.set(gr[0], gr[1], gr[2]);
            // Посох у рига с кулаком (characters.js staffGrip {position (м), axis}): древко лежит поперёк ладони, поза предмета (item.json hold) не нужна
            const sg = (object.userData && object.userData.upright) ? this.config.staffGrip : null;
            if (sg && sg.axis) {
                const sp = sg.position || [0, 0, 0];
                holder.position.set(sp[0] / (ws.x || 1), sp[1] / (ws.y || 1), sp[2] / (ws.z || 1));
                holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(sg.axis[0], sg.axis[1], sg.axis[2]).normalize());
                object.rotation.set(0, 0, 0); object.position.set(0, 0, 0);
                holder.userData.staffGrip = true;
            }
            bone.add(holder);
        } else {
            // No hand bone: carry it at the side (still real size: undo the root scale)
            const s = this.config.scale || 1;
            holder.scale.setScalar(1 / s);
            holder.position.set(0.3 / s, 0.9 / s, 0);
            this.mesh.add(holder);
        }
        this.handItem = holder;
    }

    /** Temporarily show or hide the equipped right-hand item mesh (e.g. while gathering herbs with bare hands). */
    setHandItemVisible(visible) {
        if (this.handItem) {
            this.handItem.visible = !!visible;
        }
        if (this.travelerStaff) {
            this.travelerStaff.visible = !!visible && !this.handItem;
        }
    }

    static disposeObject(obj) {
        if (!obj) return;
        const geos = new Set(), mats = new Set();
        obj.traverse(o => {
            if (o.geometry) geos.add(o.geometry);
            if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => mats.add(m));
        });
        mats.forEach(m => {
            Object.keys(m).forEach(k => { if (m[k] && m[k].isTexture) m[k].dispose(); });
            m.dispose();
        });
        geos.forEach(g => g.dispose());
    }

    /**
     * Turn (smoothly, in place) to face a world point — used when casting.
     * Also interrupts the idle greeting gesture and resets its timer.
     */
    faceTowards(x, z) {
        const dx = x - this.position.x, dz = z - this.position.z;
        if (dx * dx + dz * dz < 1e-6) return;
        this.targetRotation = Math.atan2(dx, dz) + Math.PI;
        if (!this.isMoving) this.isTurning = true; // при движении поворот идёт через ветку isMoving
        this.idleTimer = 0;
        if (this.isGreeting) {
            this.isGreeting = false;
            this.fadeToLogical('idle', 0.2);
        }
    }

    // Location change: new terrain + spawn point
    setTerrain(terrain) {
        this.terrain = terrain;
    }

    teleport(x, z, rotation) {
        this.path = [];
        this.currentWaypointIdx = 0;
        if (this.isMoving) this.stopMovement();
        this.position.set(x, this.terrain.getHeightAt(x, z), z);
        if (rotation !== undefined) {
            this.currentRotation = rotation;
            this.targetRotation = rotation;
        }
        if (this.mesh) {
            this.mesh.position.copy(this.position);
            this.mesh.rotation.set(0, this.currentRotation + this.facingOffset, 0); // x/z всегда 0 — см. resetDeathPose()
        }
    }

    setPath(waypoints) {
        if (!waypoints || waypoints.length === 0) return;
        this._endChannel();
        this.path = waypoints;
        this.currentWaypointIdx = 0;
        this.isMoving = true;
        this.isTurning = false;
        this.idleTimer = 0;
        this.isGreeting = false;
        if (this.isCasting) {
            this.isCasting = false;
            const castAction = this.resolveAction('cast');
            if (castAction) castAction.fadeOut(0.15);
        }
        if (this.isAttacking) {
            this.isAttacking = false;
            const attackAction = this._atkAct || this.resolveAction('attack');
            if (attackAction) attackAction.fadeOut(0.15);
        }
        this.fadeToLogical('run', 0.2);
    }

    stopMovement() {
        this.isMoving = false;
        this.path = [];
        this.currentWaypointIdx = 0;
        this.idleTimer = 0;
        this.fadeToLogical('idle', 0.25);
    }

    /**
     * Direct (non-path) movement for first person. Separate from setPath()/update():
     * the path-following code is untouched; with an empty path update() ignores isMoving.
     * vx/vz — velocity in m/s (world); isBlocked(x,z) — true if the point is not walkable.
     * Stops at obstacles (slides along them per axis); the player steers around himself.
     */
    driveStep(delta, vx, vz, isBlocked) {
        const want = (vx * vx + vz * vz) > 1e-6 && !this.isCasting && !this.isAttacking && this.deathT < 0;
        if (!want) {
            if (this.driving) { this.driving = false; if (this.isMoving) this.stopMovement(); }
            return;
        }
        if (!this.driving || !this.isMoving) {
            this.driving = true;
            this._endChannel();
            this.path = [];
            this.currentWaypointIdx = 0;
            this.isMoving = true;
            this.isTurning = false;
            this.idleTimer = 0;
            this.isGreeting = false;
            this.fadeToLogical('run', 0.2);
        }
        const px = this.position.x, pz = this.position.z;
        const nx = px + vx * delta, nz = pz + vz * delta;
        if (!isBlocked) {
            this.position.x = nx; this.position.z = nz;
        } else {
            const blockedN = isBlocked(nx, nz);
            const blockedP = isBlocked(px, pz);
            if (!blockedN) {
                this.position.x = nx; this.position.z = nz;
            } else if (!isBlocked(nx, pz)) {
                this.position.x = nx;
            } else if (!isBlocked(px, nz)) {
                this.position.z = nz;
            } else if (blockedP) {
                this.position.x = nx; this.position.z = nz;
            }
        }
        this.resolveObstacleCollisions(0.15);
    }

    _belowCellar(id) {
        const g = this.game || window.game, cs = g && g.cellars;
        if (!cs) return false;
        for (let i = 0; i < cs.length; i++) if (cs[i].cfg && cs[i].cfg.id === id) return !!cs[i].below;
        return false;
    }

    /** Continuous cylinder-cylinder obstacle resolution (smooth slide along rocks, trees, pillars). */
    resolveObstacleCollisions(playerRadius = 0.15) {
        // Перила процедурных мостиков (terrain.bridges): непрерывный зажим, чтобы герой не пролезал сквозь, даже если оказался в заблокированной клетке сетки
        const brs = this.game && this.game.terrain && this.game.terrain.bridges || (window.game && window.game.terrain && window.game.terrain.bridges);
        if (brs && this.position.y > 0.35) {
            for (let i = 0; i < brs.length; i++) {
                const b = brs[i];
                if (Math.abs(this.position.z - b.z) >= b.length / 2) continue;
                const lim = 1.1, dx = this.position.x - b.x;
                if (Math.abs(dx) > lim && Math.abs(dx) < b.width / 2 + 0.4) this.position.x = b.x + Math.sign(dx) * lim;
            }
        }
        const pf = (this.game && this.game.pathfinder) || (window.game && window.game.pathfinder);
        if (!pf || !pf.obstacles || pf.obstacles.length === 0) return;
        const px = this.position.x, pz = this.position.z;
        const obs = pf.obstacles;
        for (let i = 0; i < obs.length; i++) {
            const ob = obs[i];
            if (ob.under && !this._belowCellar(ob.under)) continue;   // препятствие на полу подвала: наверху не действует
            if (ob.over && this._belowCellar(ob.over)) continue;      // препятствие здания над подвалом: внизу не действует
            const dx = px - ob.x, dz = pz - ob.z;
            if (ob.type === 'polygon') {
                const points = ob.points;
                let area = 0;
                for (let k = 0, j = points.length - 1; k < points.length; j = k++) area += points[j].x * points[k].z - points[k].x * points[j].z;
                let inside = false, bestD2 = Infinity, closestX = 0, closestZ = 0, normalX = 0, normalZ = 0;
                for (let k = 0, j = points.length - 1; k < points.length; j = k++) {
                    const a = points[j], b = points[k];
                    if ((a.z > pz) !== (b.z > pz) && px < (b.x - a.x) * (pz - a.z) / (b.z - a.z) + a.x) inside = !inside;
                    const ex = b.x - a.x, ez = b.z - a.z;
                    const t = Math.max(0, Math.min(1, ((px - a.x) * ex + (pz - a.z) * ez) / (ex * ex + ez * ez || 1e-9)));
                    const qx = a.x + ex * t, qz = a.z + ez * t;
                    const qdx = px - qx, qdz = pz - qz, d2 = qdx * qdx + qdz * qdz;
                    if (d2 < bestD2) {
                        bestD2 = d2; closestX = qx; closestZ = qz;
                        const sign = area >= 0 ? 1 : -1;
                        const len = Math.hypot(ex, ez) || 1;
                        normalX = sign * ez / len; normalZ = -sign * ex / len;
                    }
                }
                const minDist = (ob.padding || 0) + playerRadius;
                const dist = Math.sqrt(bestD2);
                if (inside) {
                    this.position.x += normalX * (dist + minDist);
                    this.position.z += normalZ * (dist + minDist);
                } else if (dist < minDist) {
                    const nx = dist > 1e-6 ? (px - closestX) / dist : normalX;
                    const nz = dist > 1e-6 ? (pz - closestZ) / dist : normalZ;
                    this.position.x += nx * (minDist - dist);
                    this.position.z += nz * (minDist - dist);
                }
                continue;
            }
            const distSq = dx * dx + dz * dz;
            const minDist = ob.r + playerRadius;
            if (distSq < minDist * minDist && distSq > 1e-6) {
                const dist = Math.sqrt(distSq);
                const push = minDist - dist;
                this.position.x += (dx / dist) * push;
                this.position.z += (dz / dist) * push;
            }
        }
    }

    /** Plays the character's 'greeting' clip once (if it has one), then returns to idle. */
    playGreeting() {
        const greetingAction = this.resolveAction('greeting');
        if (!greetingAction || !this.currentAction) return;

        this.isGreeting = true;
        greetingAction.reset();
        greetingAction.setLoop(THREE.LoopOnce, 1);
        greetingAction.clampWhenFinished = true;
        greetingAction.fadeIn(0.25).play();
        this.currentAction.fadeOut(0.25);
        this.currentAction = greetingAction;
    }

    /** Cross-fade to the action for a logical name ('idle' | 'run'), honoring idleFallback. */
    fadeToLogical(logicalName, duration = 0.2) {
        if (this.isMounted && logicalName === 'run') logicalName = 'idle';
        const nextAction = this.resolveAction(logicalName);
        if (!nextAction || nextAction === this.currentAction) return;

        nextAction.paused = false;
        nextAction.reset().fadeIn(duration).play();
        if (this.currentAction) {
            this.currentAction.fadeOut(duration);
        }
        this.currentAction = nextAction;
    }

    update(delta) {
        this.restoreOverlay();
        // Верхом оружие и инструмент (лук, посох, кирка, топор…) в руке не держим: прячем, при спешивании возвращаем.
        const hi0 = this.handItem;
        if (hi0) {
            if (this.isMounted) { if (!hi0.userData.bowStowed) { hi0.userData.bowStowed = true; hi0.visible = false; } }
            else if (hi0.userData.bowStowed) { hi0.userData.bowStowed = false; hi0.visible = true; }
        }
        if (this.mixer) {
            this.mixer.update(delta);
            if ((this._gripBones && this._gripBones.length) || (this._gripMorphs && this._gripMorphs.length)) this.applyGrip(delta);
        }
        if (this.isChanneling && this.channelAction && !this.channelAction.paused) {
            const hold = this.config.channelHoldTime !== undefined ? this.config.channelHoldTime : 0.4;
            if (this.channelAction.time >= hold) { this.channelAction.time = hold; this.channelAction.paused = true; }
        }

        // Dead: no movement/turning; lie down procedurally (combat.js respawns)
        if (this.deathT >= 0) {
            this.position.y = this.terrain.getHeightAt(this.position.x, this.position.z, this.position.y);
            if (this.mesh) {
                this.mesh.position.copy(this.position);
                this.applyDeathPose(delta);
            }
            return;
        }

        // Idle "greeting" gesture (e.g. the mage's wave) after standing still
        // for a while — only for characters with a mapped 'greeting' clip.
        if (!this.isMoving && !this.isGreeting && !this.isMounted && (this.config.animMap || {}).greeting) {
            this.idleTimer += delta;
            if (this.idleTimer >= IDLE_GREETING_DELAY) {
                this.playGreeting();
            }
        }

        if (this.isMoving && this.path.length > 0 && this.currentWaypointIdx < this.path.length) {
            const targetPt = this.path[this.currentWaypointIdx];
            const dx = targetPt.x - this.position.x;
            const dz = targetPt.z - this.position.z;
            const dist = Math.sqrt(dx * dx + dz * dz);

            if (dist < 0.35) {
                // Waypoint reached
                this.currentWaypointIdx++;
                if (this.currentWaypointIdx >= this.path.length) {
                    this.stopMovement();
                    return;
                }
            } else {
                // =========================================================================
                // !!! ВНИМАНИЕ: СТРОГО ЗАПРЕЩЕНО МЕНЯТЬ ЭТИ СТРОКИ И ЛОГИКУ ДВИЖЕНИЯ/ПОВОРОТА !!!
                // Любые изменения этой формулы (this.targetRotation = Math.atan2(dx, dz) + Math.PI)
                // или сглаживания currentRotation приводят к критическому багу «бега задом» у персонажей!
                // Поправка ориентации моделей настраивается ИСКЛЮЧИТЕЛЬНО через facingOffset в js/characters.js!
                // =========================================================================
                this.targetRotation = Math.atan2(dx, dz) + Math.PI;
                // Angular shortest path
                let diff = this.targetRotation - this.currentRotation;
                while (diff < -Math.PI) diff += Math.PI * 2;
                while (diff > Math.PI) diff -= Math.PI * 2;

                // Энергичный и четкий поворот лицом к направлению движения
                const turnSpeed = 24.0;
                this.currentRotation += diff * Math.min(1.0, turnSpeed * delta);

                // Движение строго к цели по вектору вейпоинта
                const moveDist = Math.min(dist, this.moveSpeed * delta);
                this.position.x += (dx / dist) * moveDist;
                this.position.z += (dz / dist) * moveDist;
                this.resolveObstacleCollisions(0.15);
            }
        }

        // Turning in place toward a skill target (faster than the walking ease)
        if (!this.isMoving && this.isTurning) {
            let diff = this.targetRotation - this.currentRotation;
            while (diff < -Math.PI) diff += Math.PI * 2;
            while (diff > Math.PI) diff -= Math.PI * 2;
            if (Math.abs(diff) < 0.01) {
                this.currentRotation = this.targetRotation;
                this.isTurning = false;
            } else {
                this.currentRotation += diff * Math.min(1.0, 22.0 * delta);
            }
        }

        // Stick character to terrain surface + procedural step-up over fallen logs and stumps
        const groundHeight = this.terrain.getHeightAt(this.position.x, this.position.z, this.position.y);
        let stepUpTarget = 0;
        const wo = window.game && window.game.worldObjects;
        if (wo && wo.props) {
            for (let i = 0; i < wo.props.length; i++) {
                const p = wo.props[i];
                const dx = this.position.x - p.x, dz = this.position.z - p.z;
                const scale = p.s || 1.0;

                if (p.prop === 'stump') {
                    // Точные размеры модели пня: радиус среза 0.44м, высота 0.44м
                    const rStump = 0.44 * scale;
                    const hStump = 0.44 * scale;
                    const dist = Math.hypot(dx, dz);
                    if (dist <= rStump) {
                        stepUpTarget = Math.max(stepUpTarget, hStump);
                    } else if (dist < rStump + 0.12) {
                        const factor = 1.0 - (dist - rStump) / 0.12;
                        stepUpTarget = Math.max(stepUpTarget, hStump * factor);
                    }
                } else if (p.prop === 'fallen_log') {
                    // Точные размеры модели бревна: длина ствола 1.32м (halfLen = 0.66 * scale), радиус ствола 0.16 * scale, высота 0.26 * scale
                    const rotY = p.rotY || 0;
                    const cosR = Math.cos(rotY), sinR = Math.sin(rotY);
                    const lx = Math.abs(dx * cosR - dz * sinR);
                    const lz = Math.abs(dx * sinR + dz * cosR);
                    const halfLen = 0.66 * scale;
                    const radius = 0.16 * scale;
                    const hLog = 0.26 * scale;

                    // Бревно ориентировано как вытянутая капсула: along — вдоль ствола, cross — поперёк
                    const along = Math.max(lx, lz);
                    const cross = Math.min(lx, lz);

                    if (along <= halfLen + 0.12 && cross <= radius) {
                        const normCross = cross / radius;
                        const arcH = hLog * Math.sqrt(Math.max(0, 1.0 - normCross * normCross));
                        const endFactor = along <= halfLen ? 1.0 : Math.max(0, 1.0 - (along - halfLen) / 0.12);
                        stepUpTarget = Math.max(stepUpTarget, arcH * endFactor);
                    }
                }
            }
        }
        // Процедурный подъем на рудные валуны (ores): куполообразная форма камня
        const env = window.game && window.game.environment;
        if (env && env.oreNodes) {
            const ores = env.oreNodes;
            for (let i = 0; i < ores.length; i++) {
                const o = ores[i];
                const dx = this.position.x - o.x, dz = this.position.z - o.z;
                if (Math.abs(dx) > 1.4 || Math.abs(dz) > 1.4) continue;

                if (env.objects) {
                    const entry = env.objects.get(o.id);
                    if (entry && entry.visible === false) continue;
                }

                const scale = o.s || 1.5;
                const rOre = 0.46 * scale;
                const hOreMax = 0.36 * scale;
                const dist = Math.hypot(dx, dz);

                if (dist <= rOre) {
                    const norm = dist / rOre;
                    const h = hOreMax * Math.sqrt(Math.max(0, 1.0 - norm * norm));
                    stepUpTarget = Math.max(stepUpTarget, h);
                } else if (dist < rOre + 0.15) {
                    const factor = 1.0 - (dist - rOre) / 0.15;
                    stepUpTarget = Math.max(stepUpTarget, (hOreMax * 0.18) * factor);
                }
            }
        }

        this._stepUpY = THREE.MathUtils.lerp(this._stepUpY || 0, stepUpTarget, Math.min(1.0, delta * 20));
        this.position.y = groundHeight + this._stepUpY + (this.isMounted ? (this.mountRideHeight || 0.65) : 0);

        if (this.mesh) {
            this.mesh.position.copy(this.position);
            // !!! НЕ ТРОГАТЬ: расчет рыскания меша жестко привязан к currentRotation и facingOffset !!!
            this.mesh.rotation.set(0, this.currentRotation + this.facingOffset, 0); // x/z всегда 0 — см. resetDeathPose()
            if (this.isMounted && this.deathT < 0) this.applyMountPose(delta);
            if (this.swing) this.applySwingOverlay(delta);
            this.applyCarryUpright(delta);
        }
        if (this.zaps && this.zaps.length) this.updateZaps(delta);

        // Cape sway clock (game time: freezes on pause)
        if (this.capeTimeUniform) {
            this.capeTimeUniform.value += delta;
        }

        // V6.2: Пульсация магического навершия посоха
        if (this.staffGlowSprite) {
            this._staffPulse = (this._staffPulse || 0) + delta * 3.5;
            const pulse = 0.38 + 0.08 * Math.sin(this._staffPulse);
            this.staffGlowSprite.scale.set(pulse, pulse, 1.0);
            if (this.staffTipGroup && this.staffTipGroup.children[0]) {
                this.staffTipGroup.children[0].rotation.y += delta * 1.8;
                this.staffTipGroup.children[0].rotation.z += delta * 0.9;
            }
        }
        if (this.heldStaffGlow) {
            this._heldStaffPulse = (this._heldStaffPulse || 0) + delta * 3.2;
            const pulse = 0.42 + 0.1 * Math.sin(this._heldStaffPulse);
            this.heldStaffGlow.scale.set(pulse, pulse, 1.0);
            if (this.heldStaffCrystalMesh && this.heldStaffCrystalMesh.material) {
                const cm = Array.isArray(this.heldStaffCrystalMesh.material) ? this.heldStaffCrystalMesh.material[0] : this.heldStaffCrystalMesh.material;
                cm.emissiveIntensity = 1.3 + 0.7 * Math.sin(this._heldStaffPulse);
            }
        }

        // Update cape movement speed
        if (this.capeSpeedUniform) {
            const targetSpeed = this.isMoving ? 1.0 : 0.0;
            this.capeSpeedUniform.value += (targetSpeed - this.capeSpeedUniform.value) * 8.0 * delta;
        }
    }

    /** Releases the mesh/materials/mixer — call when switching to a different character. */
    dispose() {
        this._disposed = true;
        if (this.handItemPending) { MedievalCharacter.disposeObject(this.handItemPending); this.handItemPending = null; }
        this.handItem = null; // lives under the bone -> disposed with the mesh below
        this.heldStaffGlow = null;
        this.heldStaffCrystalMesh = null;
        this.rightHandBone = null;
        if (this.mixer) {
            this.mixer.stopAllAction();
            this.mixer = null;
        }
        if (this.mesh) {
            const geos = new Set();
            const mats = new Set();
            this.mesh.traverse(o => {
                if (o.geometry) geos.add(o.geometry);
                if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => mats.add(m));
            });
            mats.forEach(m => {
                Object.keys(m).forEach(k => { if (m[k] && m[k].isTexture) m[k].dispose(); });
                m.dispose();
            });
            geos.forEach(g => g.dispose());
            this.scene.remove(this.mesh);
            this.mesh = null;
        }
        this.actions = {};
        this.currentAction = null;
    }
}

window.MedievalCharacter = MedievalCharacter;
