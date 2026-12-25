/**
 * Realistic Three.js Water Surface (lake / coast / island)
 *
 * ONE THREE.Water instance lives for the whole game session (its reflection render
 * target and shader are created once). On location change `setLocation()` only swaps
 * the plane geometry, position and shore foam. For `waterBody.type === 'none'`
 * the water is hidden, so its expensive reflection pass is skipped entirely.
 */
// Профили ряби по типам водоёма (озеро / море / река). Водопад — отдельная геометрия со своими шейдерами (waterfall.js),
// эти профили на него не влияют. Профиль применяется в setLocation, поэтому типы не влияют друг на друга.
const WATER_RIPPLE = {
    lake:  { normalScale: 0.55, size: 0.45, distortionScale: 1.4, timeSpeed: 0.12 },   // спокойное лесное озеро: крупная медленная рябь
    sea:   { normalScale: 1.5,  size: 1.0,  distortionScale: 3.2, timeSpeed: 0.35 },   // море/острова: прежняя волна
    river: { normalScale: 1.5,  size: 1.0,  distortionScale: 3.2, timeSpeed: 0.35 }
};

class LakesideWater {
    constructor(scene, sunLight, location = null) {
        this.scene = scene;
        this.sunLight = sunLight;
        this.water = null;
        this.foamMesh = null;
        this.elapsed = 0;
        this.timeSpeed = 0.35;

        this.createWater();
        this.setLocation(location || window.CURRENT_LOCATION || {});
    }

    createWater() {
        const texLoader = new THREE.TextureLoader();
        const waterNormals = texLoader.load(window.GAME_ASSETS.textures.waterNormals);
        waterNormals.wrapS = THREE.RepeatWrapping;
        waterNormals.wrapT = THREE.RepeatWrapping;

        const sunDir = this.sunLight.position.clone().normalize();

        const buf = (window.GFX && window.GFX.waterBuf) || 512;   // телефон: 256 (gfx_profile.js MOBILE)
        this.water = new THREE.Water(new THREE.PlaneGeometry(1, 1), {
            textureWidth: buf,
            textureHeight: buf,
            waterNormals: waterNormals,
            sunDirection: sunDir,
            sunColor: 0xfff6e6,
            waterColor: 0x0a3338,
            distortionScale: 3.2,
            fog: true,
            alpha: 0.92
        });
        this.water.rotation.x = -Math.PI / 2;
        this.scene.add(this.water);

        this.foamMat = new THREE.MeshBasicMaterial({
            color: 0xddeeff,
            transparent: true,
            opacity: 0.22,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        });
    }

    setLocation(location) {
        const locTerrain = location.terrain || {};
        const waterConfig = locTerrain.waterBody || locTerrain.lake || { type: 'lake', x: -14, z: 2, radius: 24 };
        const locWater = location.water || {};

        // Remove previous shore foam
        if (this.foamMesh) {
            this.scene.remove(this.foamMesh);
            this.foamMesh.geometry.dispose();
            this.foamMesh = null;
        }

        const wType = waterConfig.type || 'lake';
        const ripple = WATER_RIPPLE[wType === 'lake' ? 'lake' : (wType === 'river' ? 'river' : 'sea')];
        const U = this.water.material.uniforms;
        U['normalScale'].value = ripple.normalScale;
        U['size'].value = ripple.size;
        U['distortionScale'].value = ripple.distortionScale;
        this.timeSpeed = ripple.timeSpeed;
        this._probe = null;          // точки воды пересчитываются по рельефу новой локации (updateMirrorActive)
        this._probeTerrain = null;
        this.water.mirrorActive = true;
        this.water.mirrorPrep = (cam) => this.mirrorPrep(cam);
        if (wType === 'none' || /[?&]nowater\b/.test(window.location.search)) {   // ?nowater — отладка нагрузки GPU
            this.water.visible = false;
            return;
        }
        this.water.visible = true;

        const mapSize = (locTerrain.size || 120) + 2 * ((locTerrain.border !== undefined) ? locTerrain.border : 28);

        let posX = 0;
        let posZ = 0;
        let sizeX = locWater.size || 160;
        let sizeZ = locWater.size || 160;

        if (wType === 'coast') {
            // Sea / ocean covering entire edge
            const side = waterConfig.side || 'west';
            const shoreLine = (waterConfig.shoreLine !== undefined) ? waterConfig.shoreLine : -10.0;
            const seaSpan = mapSize * 1.5;

            if (side === 'west') {
                sizeX = mapSize * 1.2; sizeZ = seaSpan;
                posX = shoreLine - sizeX / 2 + 2; posZ = 0;
            } else if (side === 'east') {
                sizeX = mapSize * 1.2; sizeZ = seaSpan;
                posX = shoreLine + sizeX / 2 - 2; posZ = 0;
            } else if (side === 'north') {
                sizeX = seaSpan; sizeZ = mapSize * 1.2;
                posX = 0; posZ = shoreLine - sizeZ / 2 + 2;
            } else if (side === 'south') {
                sizeX = seaSpan; sizeZ = mapSize * 1.2;
                posX = 0; posZ = shoreLine + sizeZ / 2 - 2;
            }
            // oceanExtent: вода от берега до края карты и ещё на E метров за край (в тумане края воды не видно)
            if (waterConfig.oceanExtent !== undefined) {
                const hx = (locTerrain.sizeX || mapSize) / 2, hz = (locTerrain.sizeZ || mapSize) / 2, E = waterConfig.oceanExtent;
                if (side === 'north')      { sizeX = 2 * hx + 2 * E; sizeZ = (shoreLine + 2) + hz + E; posX = 0; posZ = ((shoreLine + 2) - hz - E) / 2; }
                else if (side === 'south') { sizeX = 2 * hx + 2 * E; sizeZ = hz + E - (shoreLine - 2); posX = 0; posZ = ((shoreLine - 2) + hz + E) / 2; }
                else if (side === 'west')  { sizeZ = 2 * hz + 2 * E; sizeX = (shoreLine + 2) + hx + E; posZ = 0; posX = ((shoreLine + 2) - hx - E) / 2; }
                else                       { sizeZ = 2 * hz + 2 * E; sizeX = hx + E - (shoreLine - 2); posZ = 0; posX = ((shoreLine - 2) + hx + E) / 2; }
            }
        } else if (wType === 'coast_lake') {
            // Вода закрывает ровно карту (озеро внутри) + океан ЗА краем только со стороны берега (side), остальные края — туман (фон сцены).
            // Раньше плоскость торчала на 70–90 м за все края и «океан» был виден с горной стороны.
            const hx = (locTerrain.sizeX || 300) / 2, hz = (locTerrain.sizeZ || 200) / 2;
            const E = waterConfig.oceanExtent !== undefined ? waterConfig.oceanExtent : 500.0;   // длина океана за краем (в тумане далеко не виден край воды)
            const sd = waterConfig.side || 'east';
            let poly;   // контур в мировых (x, z)
            if (sd === 'east') poly = [[-hx, -hz], [hx, -hz], [hx, -hz - E], [hx + E, -hz - E], [hx + E, hz + E], [hx, hz + E], [hx, hz], [-hx, hz]];
            else if (sd === 'west') poly = [[hx, -hz], [hx, hz], [-hx, hz], [-hx, hz + E], [-hx - E, hz + E], [-hx - E, -hz - E], [-hx, -hz - E], [-hx, -hz]];
            else if (sd === 'north') poly = [[-hx, hz], [-hx, -hz], [-hx - E, -hz], [-hx - E, -hz - E], [hx + E, -hz - E], [hx + E, -hz], [hx, -hz], [hx, hz]];
            else poly = [[-hx, -hz], [hx, -hz], [hx, hz], [hx + E, hz], [hx + E, hz + E], [-hx - E, hz + E], [-hx - E, hz], [-hx, hz]];
            // плоскость воды повёрнута rotation.x = -PI/2: локальная y = -z мира
            const shape = new THREE.Shape(poly.map(p => new THREE.Vector2(p[0], -p[1])));
            this.water.geometry.dispose();
            this.water.geometry = new THREE.ShapeGeometry(shape);
            this.water.position.set(0, 0.0, 0);
            return;
        } else if (wType === 'island') {
            sizeX = mapSize * 1.8;
            sizeZ = mapSize * 1.8;
        } else if (wType === 'river') {
            // one plane over the whole map at Y = 0: only the carved channel lies below it
            sizeX = sizeZ = (locTerrain.size || 120) + 6;
        } else {
            // Lake basin
            posX = (waterConfig.x !== undefined) ? waterConfig.x : -14.0;
            posZ = (waterConfig.z !== undefined) ? waterConfig.z : 2.0;
            const rad = waterConfig.radius || 24.0;
            sizeX = Math.max(locWater.size || 0, rad * 3.5);
            sizeZ = sizeX;
        }

        this.water.geometry.dispose();
        this.water.geometry = new THREE.PlaneGeometry(sizeX, sizeZ);
        this.water.position.set(posX, 0.0, posZ);

        // Shore foam effect (none for rivers: a ring/line would not follow the channel)
        if (wType === 'river') {
            return;
        }
        if (wType === 'coast' && waterConfig.foam === false) {
            return;   // foam: false — без полосы пены у берега (порт: вертикальная стенка набережной)
        }
        if (wType === 'coast') {
            const side = waterConfig.side || 'west';
            const shoreLine = (waterConfig.shoreLine !== undefined) ? waterConfig.shoreLine : -10.0;
            const isHorizontal = (side === 'north' || side === 'south');
            const foamGeo = new THREE.PlaneGeometry(
                isHorizontal ? ((waterConfig.oceanExtent !== undefined) ? (locTerrain.sizeX || mapSize) : mapSize * 1.3) : 8.0,
                isHorizontal ? 8.0 : ((waterConfig.oceanExtent !== undefined) ? (locTerrain.sizeZ || mapSize) : mapSize * 1.3)
            );
            foamGeo.rotateX(-Math.PI / 2);
            this.foamMesh = new THREE.Mesh(foamGeo, this.foamMat);
            if (side === 'west' || side === 'east') {
                this.foamMesh.position.set(shoreLine, 0.02, 0);
            } else if (waterConfig.endX !== undefined && isHorizontal) {
                // пена только вдоль берега западнее endX: от края карты до endX
                const hxF = (locTerrain.sizeX || mapSize) / 2;
                this.foamMesh.geometry.dispose();
                this.foamMesh.geometry = new THREE.PlaneGeometry(waterConfig.endX + hxF, 8.0).rotateX(-Math.PI / 2);
                this.foamMesh.position.set((waterConfig.endX - hxF) / 2, 0.02, shoreLine);
            } else {
                this.foamMesh.position.set(0, 0.02, shoreLine);
            }
        } else if (wType === 'coast_lake') {
            return;
        } else if (wType === 'island') {
            // Island shoreline ring (для озера и реки кольцо пены отключено — давало видимый круг на воде)
            const foamRadius = (waterConfig.radius || 24.0);
            const foamGeo = new THREE.RingGeometry(Math.max(0.5, foamRadius - 2.0), foamRadius + 4.0, 48);
            foamGeo.rotateX(-Math.PI / 2);
            this.foamMesh = new THREE.Mesh(foamGeo, this.foamMat);
            this.foamMesh.position.set(posX, 0.02, posZ);
        }
        if (this.foamMesh) this.scene.add(this.foamMesh);
    }

    /**
     * Перед отражением (Water.js): деревья — только лёгкие (<ключ>_far) и до MIRROR_TREE_R м от камеры, люди и звери — до MIRROR_BODY_R м.
     * Предел 50 м у самой камеры отражения дальние участки не отсекает: косая плоскость отсечения по воде портит дальнюю грань пирамиды.
     * Возвращает функцию, которая ставит всё как было.
     */
    mirrorPrep(cam) {
        const MIRROR_TREE_R = 70, MIRROR_BODY_R = 30;
        const g = window.game, saved = this._mirrorSaved || (this._mirrorSaved = []);
        saved.length = 0;
        if (!g || !cam) return null;
        const px = cam.position.x, pz = cam.position.z;
        const set = (o, v) => { if (o && o.visible !== v) { saved.push(o); o.visible = v; } };
        const far2 = (x, z, r) => (x - px) * (x - px) + (z - pz) * (z - pz) > r * r;
        const lod = g.environment && g.environment.lodMeshes;
        if (lod) for (const c of lod) {
            if (c.r) continue;   // кусты в отражение не попадают (слой 1)
            set(c.near, false); set(c.vfar, false);
            set(c.far, !far2(c.x, c.z, MIRROR_TREE_R));
        }
        const props = g.worldObjects && g.worldObjects.props;
        if (props) for (const p of props) if (p.skins && p.skins.length && far2(p.x, p.z, MIRROR_BODY_R)) for (const m of p.skins) set(m, false);
        const cr = g.creatures && g.creatures.list;
        if (cr) for (const r of cr) if (r.group && r.group.visible && far2(r.x, r.z, MIRROR_BODY_R)) set(r.group, false);
        return this._mirrorDone || (this._mirrorDone = () => { for (const o of this._mirrorSaved) o.visible = !o.visible; this._mirrorSaved.length = 0; });
    }

    /**
     * Отражение рисуется, только когда настоящая вода (рельеф ниже уровня воды) есть в кадре рядом с камерой.
     * Плоскость воды больше самого озера и почти всегда в кадре, поэтому проверяем по точкам рельефа, а не по плоскости.
     * Точки воды строятся один раз на локацию (сетка 3 м), проверка — раз в 0,2 с. Без координат в коде: всё из рельефа.
     */
    updateMirrorActive(delta) {
        const w = this.water;
        if (!w || !w.visible) return;
        const g = window.game;
        const T = g && g.terrain, cam = g && g.camera;
        if (!T || !cam || !T.getHeightAt) { w.mirrorActive = true; return; }
        if (this._probeTerrain !== T) {
            this._probeTerrain = T;
            const pts = [];
            const hx = (T.halfX !== undefined ? T.halfX : 60) + 6, hz = (T.halfZ !== undefined ? T.halfZ : 60) + 6;
            const step = 3;
            const gp = w.geometry.parameters || {};
            const wx = (gp.width || 1e6) / 2, wz = (gp.height || 1e6) / 2;   // плоскость повернута: её height — это ось Z
            for (let x = -hx; x <= hx; x += step) {
                if (Math.abs(x - w.position.x) > wx) continue;
                for (let z = -hz; z <= hz; z += step) {
                    if (Math.abs(z - w.position.z) > wz) continue;
                    if (T.getHeightAt(x, z) < w.position.y - 0.05) pts.push(x, z);
                }
            }
            this._probe = new Float32Array(pts);
            this._probeT = 1;
        }
        this._probeT = (this._probeT || 0) + delta;
        if (this._probeT < 0.2) return;
        this._probeT = 0;
        const P = this._probe;
        if (!P || !P.length) { w.mirrorActive = false; return; }
        const VIS = 90, NEAR = 18;    // м: дальше 90 м вода в тумане и мелкая; ближе 18 м к герою — всегда
        if (!this._frustum) { this._frustum = new THREE.Frustum(); this._pm = new THREE.Matrix4(); this._sph = new THREE.Sphere(new THREE.Vector3(), 2.5); }
        cam.updateMatrixWorld();
        this._pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        this._frustum.setFromProjectionMatrix(this._pm);
        const cx = cam.position.x, cz = cam.position.z;
        const tx = g.cameraTarget ? g.cameraTarget.x : cx, tz = g.cameraTarget ? g.cameraTarget.z : cz;
        const y = w.position.y, c = this._sph.center;
        let active = false;
        for (let i = 0; i < P.length; i += 2) {
            const x = P[i], z = P[i + 1];
            const dtx = x - tx, dtz = z - tz;
            if (dtx * dtx + dtz * dtz < NEAR * NEAR) { active = true; break; }
            const dx = x - cx, dz = z - cz;
            if (dx * dx + dz * dz > VIS * VIS) continue;
            c.set(x, y, z);
            if (this._frustum.intersectsSphere(this._sph)) { active = true; break; }
        }
        w.mirrorActive = active;
    }

    update(delta) {
        this.updateMirrorActive(delta);
        this.elapsed += delta; // game time (stops on pause)
        if (this.water && this.water.material && this.water.material.uniforms['time']) {
            this.water.material.uniforms['time'].value += delta * this.timeSpeed;
        }
        if (this.foamMesh) {
            this.foamMat.opacity = 0.18 + Math.sin(this.elapsed * 2.0) * 0.06;
        }
    }
}

window.LakesideWater = LakesideWater;
