/**
 * AVELORA - WORLD & LOCATION DATA REGISTRY
 *
 * Здесь задаются ВСЕ локации игры. Подробная инструкция: world_data_help.txt
 *
 * Каждая локация — это:
 *   terrain      — размер, seed рельефа, водоём, холмы
 *   atmosphere   — цвет неба / плотность тумана (необязательно)
 *   spawns       — точки появления персонажа (default + точки прихода из других локаций)
 *   exits        — проходы в другие локации (светящийся круг на земле + подпись)
 *   clearings    — места, где группы НЕ ставят объекты (тропы, поляны)
 *   groups       — ГРУППЫ объектов: лес, заросли камыша, камни, луг (одной строкой)
 *   decorations  — объекты, расставленные вручную по одному { x, z, s, r }
 *   pickups      — кучки предметов на земле, которые можно подобрать:
 *                  { id, item, count, x, z, y?, r?, rotation? }
 *                  item — id из content/items; y — высота над землёй (м);
 *                  rotation — [x, y, z] в радианах (для одиночного предмета).
 *                  Подобранное запоминается для каждого персонажа отдельно (по id).
 *   props        — статичные объекты из content/props: { id, prop, x, z, r?, s? }
 *                  (пень и т.п.; радиус препятствия берётся из prop.json)
 *   creatures    — существа из content/creatures: { id, type, x, z, r? }
 *                  x, z — «дом» (там появляется и туда возвращается), r — поворот.
 *                  id уникален в локации: по нему запоминается, кто убит
 *                  (возрождение через respawnMinutes сыгранного времени).
 *
 * Высота Y везде рассчитывается АВТОМАТИЧЕСКИ по рельефу.
 * Для быстрого теста локации: откройте index.html#savanna (имя локации после #).
 */

// Вспомогательная функция: группа объектов в радиусе (для decorations).
// Детерминированная: при каждом запуске раскладка одинаковая (seed можно менять).
function createCluster(centerX, centerZ, radius, count, scaleMin, scaleMax, seed = 1) {
    let a = (seed * 2654435761) >>> 0;
    const rnd = () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const list = [];
    for (let i = 0; i < count; i++) {
        const angle = rnd() * Math.PI * 2;
        const dist = Math.sqrt(rnd()) * radius;
        list.push({
            x: Math.round((centerX + Math.cos(angle) * dist) * 10) / 10,
            z: Math.round((centerZ + Math.sin(angle) * dist) * 10) / 10,
            s: Math.round((scaleMin + rnd() * (scaleMax - scaleMin)) * 100) / 100,
            r: Math.round(rnd() * Math.PI * 2 * 100) / 100
        });
    }
    return list;
}

// Локация, с которой начинается игра
window.START_LOCATION = 'forestEdge';

window.LOCATIONS = {
    // -------------------------------------------------------------
    // ЛОКАЦИЯ: Лесная опушка (стартовая)
    // Поляна, окружённая лесом, лесной пруд с камышом на северо-западе,
    // каменистый холм, проход на запад — в Золотую саванну.
    // -------------------------------------------------------------
    forestEdge: {
        id: 'forestEdge',
        name: 'Лесная опушка',

        terrain: {
            sizeX: 300,         // 300 м с запада на восток (от -150 до +150)
            sizeZ: 200,         // 200 м с севера на юг (от -100 до +100) — соотношение 3:2 landscape
            seed: 9127,
            biome: 'forest',
            segmentsX: 300,
            segmentsZ: 200,
            border: 0,          // без лишнего внешнего бордюра, горы доходят ровно до границы карты
            baseHeight: 1.7,
            landFloor: 0.85, groundSet: 'baseForest',    // комбинированное покрытие: moss2 как база + лес/трава по реальным деревьям (маска uForestMap)

            // Естественный горный барьер по периметру (высота 6м, пики до 9м)
            mountainRim: { width: 16.0, height: 6.0 },
            // Горный перевал (ущелье) на запад в Золотую саванну
            mountainPasses: [],
            westCover: { z: 8.0, cutX: -149.0, cx: -145.0, R: 9.5 },   // горки у среза западного ущелья (terrain.js)
            // Ровная площадка под порталом (радиус 4.5 м, дальше 5 м плавно возвращается к рельефу)
            rimDip: [{ x: 0.0, k0: 0.85, w: 30.0, cragK: 0.0 }, { side: 'west', axis: 'z', z: 8.0, k0: 0.85, w: 30.0, cragK: 0.0 }],
            rockTint: { x: 0.0, z: 94.0, tintRadius: 26.0, tintStrength: 0.9 },
            flatSpots: [{ x: 32.0, z: 19.0, radius: 6.0, blend: 4.0, hFrom: [32.0, 25.0] }, { x: 32.0, z: 25.0, radius: 6.0, blend: 4.0, hFrom: [32.0, 25.0] }, { x: 32.0, z: 31.0, radius: 6.0, blend: 4.0, hFrom: [32.0, 25.0] }, { x: -130.0, z: 8.0, radius: 2.2, blend: 2.5, hFrom: [-120.0, 8.0] }, { x: -136.5, z: 8.0, radius: 2.2, blend: 3.0, hFrom: [-120.0, 8.0], dh: 0.0 }, { x: -140.5, z: 8.0, radius: 2.2, blend: 3.5, hFrom: [-120.0, 8.0], dh: 0.22 }, { x: -144.0, z: 8.0, radius: 2.2, blend: 4.0, hFrom: [-120.0, 8.0], dh: 0.60 }, { x: -147.0, z: 8.0, radius: 2.0, blend: 4.5, hFrom: [-120.0, 8.0], dh: 0.60 }, { x: 70.0, z: -15.0, radius: 4.6, blend: 5.0 }, { x: 61.0, z: 27.3, radius: 3.8, blend: 4.0, hFrom: [63.0, 27.0] }, { x: 65.1, z: 27.4, radius: 3.8, blend: 4.0, hFrom: [63.0, 27.0] }, { x: 61.5, z: 10.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: -0.102 }, { x: 61.5, z: 11.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: -0.073 }, { x: 61.5, z: 12.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: -0.018 }, { x: 61.5, z: 13.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: 0.056 }, { x: 61.5, z: 14.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: 0.145 }, { x: 61.5, z: 15.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: 0.244 }, { x: 61.5, z: 16.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: 0.349 }, { x: 61.5, z: 17.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: 0.453 }, { x: 61.5, z: 18.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: 0.552 }, { x: 61.5, z: 19.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: 0.641 }, { x: 61.5, z: 20.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: 0.716 }, { x: 61.5, z: 21.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: 0.770 }, { x: 61.5, z: 22.0, radius: 1.3, blend: 3.0, hFrom: [61.5, 9.5], dh: 0.800 }, { x: 61.5, z: 22.8, radius: 2.2, blend: 4.0, hFrom: [63.0, 27.0] }, { x: 25.5, z: -20.1, radius: 3.4, blend: 4.0 }, { x: 64.3, z: -12.3, radius: 3.8, blend: 4.0 }, { x: 65.0, z: -4.8, radius: 3.8, blend: 4.0, hFrom: [64.3, -12.3] }, { x: 37.5, z: -7.0, radius: 5.0, blend: 4.0, hFrom: [40.0, 2.82], road: true }, { x: 42.5, z: -7.0, radius: 5.0, blend: 4.0, hFrom: [40.0, 2.82], road: true }, { x: 56.0, z: -3.0, radius: 4.0, blend: 4.0, hFrom: [56.0, 5.43], road: true }, { x: 0.0, z: 86.0, radius: 2.2, blend: 3.0, hFrom: [0.0, 79.0], dh: 0.07 }, { x: 0.0, z: 89.5, radius: 2.2, blend: 3.0, hFrom: [0.0, 79.0], dh: 0.1 }, { x: 0.0, z: 93.0, radius: 2.2, blend: 4.5, hFrom: [0.0, 79.0], dh: 0.0 }, { x: 0.0, z: 95.3, radius: 1.6, blend: 6.5, hFrom: [0.0, 79.0], dh: -0.11 }, { x: -80.0, z: 60.0, radius: 4.8, blend: 5.0 }, { x: 52.0, z: 12.1, radius: 4.0, blend: 4.0, hFrom: [52.0, 17.6], dh: -0.35, road: true }, { x: 52.0, z: 16.6, radius: 4.5, blend: 4.0, hFrom: [52.0, 17.6], dh: -0.35, road: true }, { x: 50.0, z: 21.1, radius: 3.5, blend: 4.0, hFrom: [52.0, 17.6], dh: -0.35, road: true }, { x: 54.0, z: 21.1, radius: 3.5, blend: 4.0, hFrom: [52.0, 17.6], dh: -0.35, road: true }],   // 2-й: под домиком кузнеца, 3-4-й и далее: под домиком швеи (дом, лавка), цепочка ровного подъёма тропинки от уровня дороги к двери, двор у двери, далее беседка, кузня
            // Арочный вырез в восточном горном барьере для грота (севернее водопада)
            caves: [
                { x: 139.5, z: -18.0, minX: 134.0, maxX: 143.5, radiusZ: 3.5, backLen: 1.0, tintRadius: 26.0, tintStrength: 0.85 }
            ],

            waterBody: {
                type: 'lake',
                x: -20.0,
                z: -18.0,
                radius: 20.0,
                depth: -1.2,
                beachWidth: 18.0,
                shoreSmooth: true
            },
            hills: { amplitude: 1.6, inclineX: 0.2, inclineZ: -0.15 },
            stoneTexture: 'pebbleTrailDiff',   // покрытие центральной дороги: речная галька (Poly Haven ganges_river_pebbles)
            // Дороги локации:
            // 1. Грунтовая дорожка от точки старта до водопада и Лираэль
            // 2. Каменная мостовая от водопада (120, 4) к озеру в центре (-18, -16)
            paths: [
                {
                    type: 'dirt',
                    width: 2.6,
                    points: [
                        [127.0, 76.0], [124.5, 66.0], [126.5, 55.0], [124.0, 44.0],
                        [127.0, 33.0], [128.0, 25.0]
                    ]
                },
                {
                    type: 'stone',
                    width: 2.8,
                    smooth: { width: 3.0, blend: 7.0, win: 4 },   // рельеф вдоль дороги сглажен (профиль высот усреднён)
                    points: [
                        [120.0, 4.0], [98.0, 5.0], [75.0, 7.5], [52.0, 5.0],
                        [30.0, 1.0], [15.0, -2.0]
                    ]
                },
                {   // тонкая тропинка от каменной дороги к домику (70, -15), вход на юг
                    type: 'dirt', thin: true, width: 1.2, clearMargin: 1.4,
                    points: [[73.4, 4.9], [73.4, 2.0], [72.2, -2.0], [70.8, -7.0], [70.0, -11.9]]
                },
                {   // прямая ровная тропинка от каменной дороги к домику швеи (63, 27), дверь на север; начинается у южного края дороги, на дорогу не заходит
                    type: 'dirt', thin: true, width: 1.2, clearMargin: 1.4,
                    points: [[61.5, 6.0], [61.5, 8.8], [61.5, 12.0], [61.5, 18.0], [61.5, 24.3]]
                },
                {   // тропинки от каменной дороги к крыльцу домиков (2026-11-20): домик (56, −3) дверь x 56.75; дом (40, −7) дверь x 38.25. Начало — у края полотна, дорогу не трогают
                    type: 'dirt', thin: true, width: 1.2, clearMargin: 0.6,
                    points: [[56.75, 5.45], [56.75, 2.0], [56.75, -0.2]]
                },
                {
                    type: 'dirt', thin: true, width: 1.2, clearMargin: 0.6,
                    points: [[38.25, 2.5], [38.25, -0.8], [38.25, -2.9]]
                },
                {   // ответвление от тропинки к домику швеи (x 61.5) на запад к двери деревенской таверны (town villageTavern, дверь z 19.3, ступень x 56.0)
                    type: 'dirt', thin: true, width: 1.6, clearMargin: 0.6,
                    points: [[61.5, 18.25], [59.0, 18.25], [56.9, 18.25]]
                },
                {   // тропинка от каменной дороги к тренировочному полигону (32; 22)
                    type: 'dirt', thin: true, width: 1.4, clearMargin: 0.8,
                    points: [[34.0, 1.9], [34.0, 8.0], [33.4, 14.0], [32.6, 17.6]]
                },
                {   // утоптанная площадка манекенов (мишени стоят на траве)
                    type: 'dirt', width: 5.0, clearMargin: 0.6,
                    points: [[27.0, 19.3], [37.0, 19.3]]
                }
            ]
        },

        atmosphere: { sky: 0xc6dbe3, skyTop: 0x4a8fc9, fogDensity: 0.0055 },
        // тяжёлый лес: деревья рисуются упрощёнными с 40 м и бросают тень до 22 м (профиль high: 55 / 30); keep у крупных лесов — прореживание 25%
        gfx: { treeLodR: 40, treeShadowR: 22 },
        // Процедурная таверна «Деревянная кружка» (town.js, villageTavern; текстуры сняты с Meshy Timber Tankard Inn): южнее дороги, западнее тропинки швеи.
        // r = π/2: навес (локальный +x) с вывеской — на север к дороге (столбы z ≈ 10.2, вне полотна сглаженной дороги — там площадка не действует), дверь (фасад +Z) — на восток, к ответвлению от тропинки швеи.
        // prep: false — площадка (flatSpots) и тропинка заданы вручную, clearings не нужны (иначе пересоберётся лес).
        cameraAngle: 0.0,           // на старте камера смотрит на север (по тропе к Лираэль)
        // Зоны без папоротников (поляна барсуков): эллипсы {x, z, rx, rz}
        noFerns: [{ x: -80.0, z: 58.0, rx: 8.0, rz: 8.0 }, { x: 72.0, z: 62.0, rx: 32.0, rz: 28.0 }, { x: 24.5, z: -16.5, rx: 6.5, rz: 8.5 }, { x: 64.3, z: -12.3, rx: 6.5, rz: 6.5 }, { x: 65.0, z: -4.8, rx: 5.5, rz: 5.5 }, { x: 63.0, z: 26.0, rx: 8.0, rz: 6.5 }, { x: 40.0, z: -7.0, rx: 7.0, rz: 6.0 }, { x: 56.0, z: -3.0, rx: 5.0, rz: 5.0 }, { x: 0.0, z: 89.0, rx: 10.0, rz: 10.0 }],   // 2-й: беседка и подход к ней

        // Вырезка уже сгенерированного леса (location_groups.js, removeZones): гора у (-135,-7), озеро у (-72,-22), (2,30), одиночные деревья под яблони (135.4,38.3) и (69,-4.1)
        removeBoxes: [{ x0: -160.0, x1: -137.0, z0: -110.0, z1: 110.0 }, { x0: -160.0, x1: 160.0, z0: 87.0, z1: 110.0 }, { x0: 137.0, x1: 160.0, z0: -110.0, z1: -30.0 }, { x0: -160.0, x1: 160.0, z0: -110.0, z1: -87.0 }],   // запад x < −137, юг z > 87, север z < −87, восток x > 137 у медведей (до z −30, водопад и грот не трогаем) — только горы, ущелья и порталы (2026-11-20)
        removeZones: [{ x: -135.0, z: -7.0, r: 19.0 }, { x: -72.0, z: -22.0, r: 20.0 }, { x: 2.0, z: 30.0, r: 11.0 }, { x: 135.4, z: 38.3, r: 0.8, kinds: ['trees'] }, { x: 69.0, z: -4.1, r: 0.8, kinds: ['trees'] }, { x: 54.4, z: -11.4, r: 3.5 }, { x: 40.0, z: -7.0, r: 7.0 }, { x: 56.0, z: -3.0, r: 5.0 }, { x: 40.0, z: -7.0, r: 6.5, kinds: ['grass'] }, { x: 56.0, z: -3.0, r: 4.5, kinds: ['grass'] }],

        spawns: {
            default:   { x: 127.0,  z: 77.5, r: 0.0 },   // новая игра: юго-восток долины, лицом на север к тропе (r: поворот модели = atan2+π, север = 0)
            camp:      { x: 6.0,    z: 12.0 },
            fromRuneLands: { x: -80.0, z: 52.0, r: 0.0 },   // выход из рунного портала (47, 16): перед ступенями, лицом на север к каменной дороге
            fromSavanna:  { x: -128.0, z: 8.0, r: 4.71 },  // выход из портала: в 14 м от рунного вепря (aggro 9), лицом на восток в долину
            waterfall: { x: 104.0,  z: 6.0, r: 4.71 },  // с видом на восточный каскадный водопад
            fromPrimeval: { x: 0.0, z: 78.5, r: 0.0 },    // выход из горного прохода на юге (лицом на север)
            fromFrost:    { x: 0.0, z: 78.5, r: 0.0 },    // выход из Морозного хребта (лицом на север)
            fromDungeon: { x: 135.0, z: -18.0, r: 1.57 } // площадка перед входом в пещеру (лицом на запад к долине)
        },

        waterfalls: [
            {
                id: 'east_stonewatch_falls',
                modelKey: 'waterfall_cliffs',   // Stonewatch Cliffs: скалы-подкова, вода строится в waterfall.js
                x: 134.5,                       // спина скал (x ~146) утоплена в восточный горный обод
                z: 6.0,
                scale: 16.0,
                rotationY: -Math.PI / 2         // чаша (локальный +Z) смотрит на запад
            }
        ],

        // Компактный грот-пещера в скалах за водопадом (вход на запад)
        grottos: [
            {
                id: 'torchlit_grotto',
                modelKey: 'torchlit_grotto',
                x: 139.5,
                z: -18.0,
                y: 3.44,                        // пол модели = 1.50, на 0.1 м выше земли внутри (terrain.caves: 1.40) — без мерцания
                scale: 4.55,
                rotationY: -Math.PI / 2         // вход смотрит на запад
            }
        ],

        exits: [
            // Рунный портал (47, 16) в Рунные земли: вход в центре арки (ступени смотрят на север)
            { id: 'toRuneLands', x: -80.0, z: 60.0, radius: 1.5, to: 'runeLands', spawn: 'fromForest', label: 'Рунные земли', color: 0x6be3c0, height: 4.6, track: true, minLevel: 5 },
            // Проход в Золотую саванну через горный каньон на западе
            { id: 'toLake', x: -146.0, z: 8.0, radius: 2.0, to: 'savanna', spawn: 'fromForest', label: 'Золотая саванна', color: 0xffd285, height: 5.0, track: true, noRing: true, r: -Math.PI / 2, fog: { w: 3.4, h: 7.0, dz: 0.5, from: 6.5, n: 1, density: 0.25, color: 0xdec08a }, minLevel: 5 },
            // Каменный проход в горах на юге, за лесом: в Морозный хребет (в конце ущелья — дымка)
            { id: 'toFrost', x: 0.0, z: 95.0, radius: 1.4, to: 'frostRidge', spawn: 'fromForest', label: 'Морозный хребет', color: 0xcfe8ff, height: 5.0, track: true, noRing: true, fog: { w: 3.4, h: 7.0, dz: 0.5, from: 6.5, n: 1, density: 0.2, color: 0xb4c2cc } },
            // Тайный рунический портал в глубине пещеры (переход в подземелье)
            {
                id: 'toDungeon',
                x: 140.0,
                z: -17.7,
                y: 1.52,          // каменный пол грота
                radius: 1.3,
                height: 2.2,      // световой луч под сводом пещеры
                color: 0x6e8fff,  // мистический сине-фиолетовый рунный свет
                to: 'ancientCatacombs',
                spawn: 'entrance',
                label: 'В глубины подземелья',
                minLevel: 5
            }
        ],

            // Тропы и поляны (свободные от плотных деревьев)
        clearings: [
            { x: -80.0, z: 58.0, radius: 9.0 },  // рунный портал в юго-западном лесу и подход к нему
            { x: -144.5, z: 8.0, radius: 10.0 },
            { x: -136.5, z: 8.0, radius: 8.0 },
            { x: -122.0, z: 8.0, radius: 8.0 },
            { x: -108.0, z: 8.0, radius: 7.0 },
            { x: -80.0,  z: 8.0, radius: 7.0 },
            // Просветы в новом лесу (по просьбе): убраны куски леса
            { x: -10.0, z: 25.0, radius: 11.0 }, { x: -30.0, z: 25.0, radius: 11.0 }, { x: -130.0, z: -10.0, radius: 11.0 }, { x: -130.0, z: 23.0, radius: 14.0 },
            { x: -48.0,  z: 8.0, radius: 6.0 },
            { x: -38.0,  z: 7.0, radius: 5.0 },
            { x: -28.0,  z: 6.0, radius: 5.0 },
            { x: 124.0,  z: 6.0, radius: 18.0 },  // чаша горного озера у водопада
            { x: 135.0,  z: 10.0, radius: 22.0 }, // скалы, чаша и каменные уступы водопада Stonewatch Falls
            // Просека вдоль грунтовой тропы от точки появления к Лираэль (лес не растёт на тропе)
            { x: 127.0, z: 75.0, radius: 6.0 }, { x: 124.5, z: 66.0, radius: 5.0 }, { x: 126.5, z: 55.0, radius: 5.0 },
            { x: 124.0, z: 44.0, radius: 5.0 }, { x: 127.0, z: 33.0, radius: 5.0 }, { x: 128.0, z: 25.0, radius: 6.0 },
            { x: 129.0, z: 19.5, radius: 6.0 },
            { x: 72.0, z: 55.0, radius: 12.0 },  // открытая поляна барсуков
            { x: 30.0, z: 51.0, radius: 18.0 },  // поляна петухов (к западу от барсуков)
            // Синие пауки: небольшие прогалины среди леса юго-запада (шаг 10 м, чтобы не толпились)
            { x: -124.0, z: 47.0, radius: 2.6 }, { x: -114.0, z: 47.0, radius: 2.6 }, { x: -104.0, z: 47.0, radius: 2.6 }, { x: -94.0, z: 47.0, radius: 2.6 }, { x: -129.0, z: 56.0, radius: 2.6 }, { x: -119.0, z: 56.0, radius: 2.6 }, { x: -109.0, z: 56.0, radius: 2.6 }, { x: -99.0, z: 56.0, radius: 2.6 }, { x: -124.0, z: 65.0, radius: 2.6 }, { x: -114.0, z: 65.0, radius: 2.6 }, { x: -104.0, z: 65.0, radius: 2.6 }, { x: -129.0, z: 74.0, radius: 2.6 }, { x: -119.0, z: 74.0, radius: 2.6 }, { x: -109.0, z: 74.0, radius: 2.6 }, { x: -99.0, z: 74.0, radius: 2.6 },
            { x: 72.0, z: 72.0, radius: 11.0 }, { x: 55.0, z: 64.0, radius: 8.0 }, { x: 90.0, z: 64.0, radius: 8.0 },
            { x: 107.0, z: 67.5, radius: 6.5 },  // стартовый лагерь: пень с топором, брёвна, камни, посох
            { x: 70.0, z: -14.0, radius: 8.0 },  // домик и наковальня (70, -15)
            { x: 61.0, z: 27.2, radius: 5.2 }, { x: 65.1, z: 27.4, radius: 4.6 },   // домик швеи (63, 27) западнее пчелиной поляны (x 76–103): её цветы и траву не трогаем
            { x: 64.3, z: -12.3, radius: 6.8 },  // кузня Торвальда
            { x: 64.0, z: -4.8, radius: 5.5 },   // пильня южнее кузницы
            { x: 25.5, z: -20.1, radius: 4.5 },  // беседка между четырьмя дубами
            // Каменный проход в горах на юге и подход к нему сквозь лес
            { x: 0.0, z: 93.0, radius: 10.0 }, { x: 0.0, z: 78.0, radius: 8.0 }, { x: 0.0, z: 68.0, radius: 5.5 }
        ],

        groups: [
            // Горные леса у подножия хребта
            { id: 'north_rim_forest', type: 'forest', maxH: 3.0, keep: 0.75, x: 0.0,    z: -78.0, rx: 110.0, rz: 14.0, count: 45, seed: 11 },
            { id: 'south_rim_forest', type: 'forest', maxH: 3.0, keep: 0.75, x: 0.0,    z: 78.0,  rx: 110.0, rz: 14.0, count: 45, seed: 14 },
            // (восточный горный массив включён в единый северо-восточный бор ниже)
            { id: 'east_south_forest',type: 'forest', maxH: 3.0, keep: 0.75, x: 116.0,  z: 48.0,  rx: 14.0,  rz: 24.0, count: 18, spacing: 10.0, seed: 16 },
            { id: 'west_north_forest',type: 'forest', maxH: 3.0, keep: 0.75, x: -115.0, z: -56.0, rx: 24.0,  rz: 31.0, count: 42, seed: 17, types: ['evergreen', 'fir_a', 'evergreen', 'fir_b', 'evergreen', 'fir_c'] },
            // Юго-запад: обычный лес от (-135,18)–(-65,20) до (-12,60) и до западного и южного краёв
            // Лес на запад от озера: закрывает поляну до (-30,-30)
            { id: 'sw_forest_a', type: 'forest', maxH: 3.0, minGap: 8, x: -110.0, z: 58.0, rx: 40.0, rz: 34.0, count: 52, spacing: 7.0, seed: 181 },
            { id: 'sw_forest_b', type: 'forest', maxH: 3.0, minGap: 8, x: -62.0,  z: 62.0, rx: 32.0, rz: 28.0, count: 34, spacing: 7.0, seed: 182 },
            { id: 'sw_forest_c', type: 'forest', maxH: 3.0, minGap: 8, x: -92.0,  z: 32.0, rx: 38.0, rz: 14.0, count: 32, spacing: 6.0, seed: 183 },
            { id: 'sw_forest_d', type: 'forest', maxH: 3.0, minGap: 8, x: -34.0,  z: 66.0, rx: 24.0, rz: 22.0, count: 24, spacing: 6.0, seed: 184 },
            // Лес вдоль дороги с юга до (6, 50) (кусок леса у ворот gate_forest_s возле -130 23 убран)
            { id: 'road_south_forest', type: 'forest', maxH: 3.0, minGap: 8, x: -72.0, z: 27.0, rx: 74.0, rz: 11.0, count: 52, spacing: 6.0, seed: 193 },
            { id: 'road_south_east', type: 'forest', maxH: 3.0, minGap: 8, x: -17.0, z: 30.0, rx: 22.0, rz: 11.0, count: 16, spacing: 6.0, seed: 195 },
            { id: 'sw_forest_f', type: 'forest', maxH: 3.0, minGap: 8, x: -14.0, z: 43.0, rx: 22.0, rz: 8.0, count: 10, spacing: 6.0, seed: 196 },
            { id: 'lake_nw_forest', type: 'forest', x: -37.0, z: -36.0, rx: 13.0, rz: 10.0, count: 9, spacing: 6.0, seed: 197 },
            { id: 'sw_forest_e', type: 'forest', maxH: 3.0, minGap: 8, x: -8.0,   z: 52.0, rx: 22.0, rz: 12.0, count: 12,  spacing: 7.0, seed: 185 },

            // Лесочек вокруг поляны барсуков (без подлеска — папоротники здесь не растут)
            { id: 'badger_wood', type: 'forest', maxH: 3.0, keep: 0.75, x: 72.0, z: 62.0, rx: 38.0, rz: 30.0, count: 30, seed: 91 },

            // Рощи внутри просторной долины
            { id: 'oak_grove',   type: 'forest', x: 26.0,  z: -20.0, radius: 11.0, count: 12, seed: 21 },
            { id: 'birch_copse', type: 'forest', x: -12.0, z: 32.0,  radius: 8.0,  count: 8,  seed: 22, undergrowth: true },
            { id: 'west_grove',  type: 'forest', x: -65.0, z: -25.0, radius: 10.0, count: 9,  seed: 23 },

            // Лесной пруд: двойные заросли на берегу перед игроком + куртины по периметру озера (все строго на кромке воды)
            { id: 'pond_reeds_1', type: 'reeds', x: -8.8, z: -6.8, radius: 3.2, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 31 },
            { id: 'pond_reeds_2', type: 'reeds', x: -27.9, z: -2.6, radius: 3.2, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 48 },
            { id: 'pond_reeds_3', type: 'reeds', x: -41.6, z: -21.4, radius: 3.2, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 65 },
            { id: 'pond_reeds_4', type: 'reeds', x: -23.5, z: -40.0, radius: 3.2, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 82 },
            { id: 'pond_reeds_5', type: 'reeds', x: -3.3, z: -26.5, radius: 3.2, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 99 },

            // Каменистые холмы и валуны
            { id: 'stone_hill',     type: 'rocks', x: 16.0,  z: 20.0,  radius: 5.5, count: 4, seed: 41 },   // перенесены с (30;22): там тренировочный полигон
            { id: 'pond_rocks',     type: 'rocks', x: -9.0,  z: -27.0, radius: 4.0, count: 3, seed: 42 },

            // Заросли папоротника для сбора целебных трав
            { id: 'camp_ferns',  type: 'fernPatch', x: 15.0, z: 16.0, radius: 8.0, count: 14, seed: 71 },
            { id: 'grove_ferns', type: 'fernPatch', x: 28.0, z: -16.0, radius: 7.0, count: 10, seed: 72 },
            // Поляна папоротников на юго-востоке: цель квеста Лираэль «Принеси 10 папоротника»
            { id: 'quest_ferns', type: 'fernPatch', x: 97.5, z: 77.5, radius: 7.0, count: 18, seed: 73 },

            // Луговая поляна в центре и тропа
            { id: 'glade',       type: 'meadow', x: 4.0,   z: 4.0,  radius: 26.0, count: 120, flowers: 20, seed: 51 },
            { id: 'path_meadow', type: 'meadow', x: -34.0, z: 14.0, radius: 10.0, count: 35,  flowers: 5,  seed: 52 },
            { id: 'east_meadow', type: 'meadow', x: 80.0,  z: 6.0,  radius: 18.0, count: 60,  flowers: 10, seed: 53 },

            // === СЕВЕРО-ВОСТОЧНЫЙ ЛЕСНОЙ МАССИВ (просторное редколесье, шаг стволов ~10м) ===
            // 1. Северная горная кайма (у подножия северных скал Z: -61..-90, закрывает угол X: 126, Z: -78.5)
            { id: 'ne_mountain_rim_forest', type: 'forest', grass: false, x: 105.0, z: -76.0, rx: 34.0, rz: 15.0, count: 18, spacing: 10.0, types: ['tree', 'small'], undergrowth: true, shrubs: 8, seed: 301 },

            // 2. Северо-западные скалистые склоны (стыкуется с центральным северным хребтом)
            { id: 'ne_northwest_highlands', type: 'forest', grass: false, x: 68.0, z: -74.0, rx: 18.0, rz: 14.0, count: 10, spacing: 10.0, types: ['tree', 'small'], undergrowth: true, shrubs: 6, seed: 302 },

            // 3. Восточная горная стена (вдоль скалистого обрыва от водопада до севера, X: 114..140, Z: -33..-77)
            { id: 'ne_east_mountain_wall', type: 'forest', grass: false, x: 128.0, z: -55.0, rx: 14.0, rz: 22.0, count: 12, spacing: 10.0, types: ['tree', 'small'], undergrowth: true, shrubs: 6, seed: 303 },

            // 4. Центрально-северная чаща (заделывает просеку между холмами, X: 77..127, Z: -32..-68)
            { id: 'ne_north_mid_forest', type: 'forest', grass: false, x: 102.0, z: -50.0, rx: 25.0, rz: 18.0, count: 15, spacing: 10.0, types: ['tree', 'small'], undergrowth: true, shrubs: 8, seed: 304 },

            // 5. Лиственный бор на холмах лисиц (X: 56..96, Z: -22..-58)
            { id: 'ne_fox_hills_woods', type: 'forest', grass: false, x: 76.0, z: -40.0, rx: 20.0, rz: 18.0, count: 12, spacing: 10.0, types: ['tree', 'small'], undergrowth: true, shrubs: 6, seed: 305 },

            // 6. Центральная чаща буков (высокие кроны, свободный шаг между стволами 10м, X: 80..132, Z: -9..-41)
            { id: 'ne_central_beech_woods', type: 'forest', grass: false, x: 106.0, z: -25.0, rx: 26.0, rz: 16.0, count: 16, spacing: 10.0, types: ['tree', 'small'], undergrowth: true, shrubs: 8, seed: 306 },

            // 7. Лесистый гребень над водопадом (X: 114..138, Z: -12..-36)
            { id: 'ne_waterfall_ridge', type: 'forest', grass: false, x: 127.0, z: -24.0, rx: 13.0, rz: 15.0, count: 10, spacing: 10.0, types: ['tree', 'small'], undergrowth: true, shrubs: 5, seed: 307 },

            // 8. Редколесье вдоль каменной дороги (деревья отступают минимум на 6м от края полотна дороги)
            { id: 'ne_roadside_forest', type: 'forest', grass: false, x: 85.0, z: -9.0, rx: 34.0, rz: 6.0, count: 12, spacing: 10.0, scaleMin: 0.9, scaleMax: 1.35, types: ['tree', 'small'], undergrowth: true, shrubs: 6, seed: 308 },

            // 9. Разновысокие проходимые кусты подлеска (растут естественными лесными куртинами)
            { id: 'ne_shrubs_central', type: 'shrubCluster', x: 104.0, z: -28.0, radius: 16.0, count: 10, seed: 310 },
            { id: 'ne_shrubs_north', type: 'shrubCluster', x: 105.0, z: -62.0, radius: 18.0, count: 12, seed: 311 },
            { id: 'ne_shrubs_fox', type: 'shrubCluster', x: 75.0, z: -35.0, radius: 14.0, count: 8, seed: 312 },
            { id: 'ne_shrubs_slope', type: 'shrubCluster', x: 124.0, z: -36.0, radius: 12.0, count: 8, seed: 313 },

            // 10. Декоративные замшелые камни (масштаб 0.10 .. 0.20)
            { id: 'ne_ores_1', type: 'oreCluster', x: 112.0, z: -22.0, radius: 12.0, count: 6, seed: 314 },
            { id: 'ne_ores_2', type: 'oreCluster', x: 82.0, z: -30.0, radius: 10.0, count: 5, seed: 315 },
            { id: 'ne_ores_north', type: 'oreCluster', x: 110.0, z: -65.0, radius: 14.0, count: 7, seed: 316 },
            { id: 'west_ores', type: 'oreCluster', x: -85.0, z: -35.0, radius: 12.0, count: 6, seed: 320 },

            // 11. Декоративные сухие ветки и сучья на лесной подстилке
            { id: 'ne_forest_branches_1', type: 'branches', x: 98.0, z: -28.0, radius: 18.0, count: 16, seed: 317 },
            { id: 'ne_forest_branches_2', type: 'branches', x: 108.0, z: -55.0, radius: 20.0, count: 18, seed: 318 },

            // === Юго-восточный сектор (Z 5..35, лагерь Лираэль и крысы): аккуратные перелески ===
            { id: 'lirael_east_woods', type: 'forest', x: 136.0, z: 34.0, rx: 5.0, rz: 6.0, count: 6, spacing: 10.0, types: ['tree', 'small'], undergrowth: true, seed: 141 },
            { id: 'lirael_west_copse', type: 'forest', x: 106.0, z: 20.0, radius: 8.0, count: 8, types: ['tree', 'small'], undergrowth: true, seed: 142 },

            // === ТРАВА СЕВЕРО-ВОСТОЧНОГО ЛЕСА: отдельный слой, одиночные кустики 4 видов (grass_set), БЕЗ куч ===
            // Те же эллипсы, что у лесных групп выше; rng у всех свой. Плотность — кустиков на 100 м² (density), минимум 2.6 м между кустиками.
            // Группы стоят после всех ne_* лесов и кустов, чтобы кустики обходили стволы (≥1.3 м) и кустарник (≥1.2 м). Остальные леса и луга не тронуты.
            { id: 'mountain_rim_forest_grass', type: 'grassland', x: 105.0, z: -76.0, rx: 34.0, rz: 15.0, density: 6, spacing: 2.6, scaleMin: 1.0, scaleMax: 1.5, seed: 401 },
            { id: 'northwest_highlands_grass', type: 'grassland', x: 68.0, z: -74.0, rx: 18.0, rz: 14.0, density: 6, spacing: 2.6, scaleMin: 1.0, scaleMax: 1.5, seed: 402 },
            { id: 'east_mountain_wall_grass', type: 'grassland', x: 128.0, z: -55.0, rx: 14.0, rz: 22.0, density: 6, spacing: 2.6, scaleMin: 1.0, scaleMax: 1.5, seed: 403 },
            { id: 'north_mid_forest_grass', type: 'grassland', x: 102.0, z: -50.0, rx: 25.0, rz: 18.0, density: 6, spacing: 2.6, scaleMin: 1.0, scaleMax: 1.5, seed: 404 },
            { id: 'fox_hills_woods_grass', type: 'grassland', x: 76.0, z: -40.0, rx: 20.0, rz: 18.0, density: 6, spacing: 2.6, scaleMin: 1.0, scaleMax: 1.5, seed: 405 },
            { id: 'central_beech_woods_grass', type: 'grassland', x: 106.0, z: -25.0, rx: 26.0, rz: 16.0, density: 6, spacing: 2.6, scaleMin: 1.0, scaleMax: 1.5, seed: 406 },
            { id: 'waterfall_ridge_grass', type: 'grassland', x: 127.0, z: -24.0, rx: 13.0, rz: 15.0, density: 6, spacing: 2.6, scaleMin: 1.0, scaleMax: 1.5, seed: 407 },
            { id: 'roadside_forest_grass', type: 'grassland', x: 85.0, z: -9.0, rx: 34.0, rz: 6.0, density: 6, spacing: 2.6, scaleMin: 1.0, scaleMax: 1.5, seed: 408 }
        ],

        // Существа в долине:
        // Вепрь-страж охраняет вход в горный каньон в Золотую саванну
        creatures: [
            // Тестовые новые звери: медведь и волк агрессивные (5 уровень, Элита)
            // 8 чёрных медведей в северо-восточном лесу (7 уровень, квест «Медведи в чаще»)
            // Зона X: 88..130, Z: -44..-75 — за лисицами и кабанами, до края локации
            { id: 'bear_1', type: 'bear', level: 7, x: 94.0,  z: -52.0, r: 1.1 },
            { id: 'bear_2', type: 'bear', level: 7, x: 108.0, z: -48.0, r: 3.8 },
            { id: 'bear_3', type: 'bear', level: 7, x: 118.0, z: -48.0, r: 0.4 },
            { id: 'bear_4', type: 'bear', level: 7, x: 128.0, z: -56.0, r: 2.5 },
            { id: 'bear_5', type: 'bear', level: 7, x: 96.0,  z: -64.0, r: 5.2 },
            { id: 'bear_6', type: 'bear', level: 7, x: 110.0, z: -60.0, r: 1.7 },
            { id: 'bear_7', type: 'bear', level: 7, x: 88.0,  z: -72.0, r: 4.0 },
            { id: 'bear_8', type: 'bear', level: 7, x: 122.0, z: -72.0, r: 2.9 },
            // Медведь-великан — крупный вожак чащи (7 уровень, Элита, квест «Медведь-великан»)
            { id: 'bear_boss', type: 'alpha_bear', level: 7, rank: 'elite', x: 120.0, z: -65.0, r: 0.0, scale: 1.4 },
            // 5 огненных лисиц на холмах к северу от водопада (3 уровень, квест Лираэль)
            { id: 'fox_1', type: 'fire_fox', level: 5, x: 88.0, z: -24.0, r: 1.0 },
            { id: 'fox_2', type: 'fire_fox', level: 5, x: 104.0, z: -28.0, r: 3.0 },
            { id: 'fox_3', type: 'fire_fox', level: 5, x: 93.0, z: -38.0, r: 5.0 },
            { id: 'fox_4', type: 'fire_fox', level: 5, x: 81.0, z: -33.0, r: 2.2 },
            { id: 'fox_5', type: 'fire_fox', level: 5, x: 100.0, z: -43.0, r: 4.1 },
            // 10 серых волков в юго-западном лесу около (-55, 65) (6 уровень, квест «Волчья стая»)
            { id: 'wolf_1',  type: 'wolf', level: 6, x: -55.0, z: 65.0, r: 1.2 },
            { id: 'wolf_2',  type: 'wolf', level: 6, x: -65.0, z: 62.0, r: 2.8 },
            { id: 'wolf_3',  type: 'wolf', level: 6, x: -45.0, z: 63.0, r: 4.5 },
            { id: 'wolf_4',  type: 'wolf', level: 6, x: -58.0, z: 54.0, r: 0.6 },
            { id: 'wolf_5',  type: 'wolf', level: 6, x: -44.0, z: 52.0, r: 3.3 },
            { id: 'wolf_6',  type: 'wolf', level: 6, x: -64.0, z: 73.0, r: 5.1 },
            { id: 'wolf_7',  type: 'wolf', level: 6, x: -43.0, z: 73.0, r: 1.9 },
            { id: 'wolf_8',  type: 'wolf', level: 6, x: -35.0, z: 65.0, r: 3.7 },
            { id: 'wolf_9',  type: 'wolf', level: 6, x: -56.0, z: 73.0, r: 0.2 },
            { id: 'wolf_10', type: 'wolf', level: 6, x: -68.0, z: 48.0, r: 4.8 },
            // Царь волков у южных скал в глубине леса (-52, 82) (7 уровень, Элита, квест «Царь волков»)
            { id: 'forest_wolf', type: 'alpha_wolf', level: 7, rank: 'elite', x: -52.0, z: 82.0, r: 0.0, scale: 1.1 },
            // 10 янтарных стрекоз на северо-западе: летают над лугом (8 уровень, квест Оленихи)
            { id: 'dragonfly_1', type: 'dragonfly', level: 8, x: -66.0, z: -58.0, r: 1.70 },
            { id: 'dragonfly_2', type: 'dragonfly', level: 8, x: -48.1, z: -54.5, r: 3.40 },
            { id: 'dragonfly_3', type: 'dragonfly', level: 8, x: -76.2, z: -37.3, r: 5.10 },
            { id: 'dragonfly_4', type: 'dragonfly', level: 8, x: -83.0, z: -54.0, r: 0.60 },
            { id: 'dragonfly_5', type: 'dragonfly', level: 8, x: -57.7, z: -41.0, r: 2.30 },
            { id: 'dragonfly_6', type: 'dragonfly', level: 8, x: -86.3, z: -28.4, r: 4.00 },
            { id: 'dragonfly_7', type: 'dragonfly', level: 8, x: -57.2, z: -64.4, r: 5.70 },
            { id: 'dragonfly_8', type: 'dragonfly', level: 8, x: -79.4, z: -64.5, r: 1.20 },
            { id: 'dragonfly_9', type: 'dragonfly', level: 8, x: -36.4, z: -62.1, r: 2.90 },
            { id: 'dragonfly_10', type: 'dragonfly', level: 8, x: -69.0, z: -46.5, r: 4.60 },
            // 10 лесных пчел на поляне (1 уровень, расширенная зона клевера X: 76..103, Z: 12..31)
            { id: 'bee_1',  type: 'bee', level: 3, x: 80.0, z: 22.0, r: 0.4 },
            { id: 'bee_2',  type: 'bee', level: 3, x: 86.5, z: 15.5, r: 2.1 },
            { id: 'bee_3',  type: 'bee', level: 3, x: 92.0, z: 24.5, r: 4.3 },
            { id: 'bee_4',  type: 'bee', level: 3, x: 98.5, z: 12.0, r: 1.2 },
            { id: 'bee_5',  type: 'bee', level: 3, x: 103.0, z: 20.0, r: 3.5 },
            { id: 'bee_6',  type: 'bee', level: 3, x: 77.5, z: 28.5, r: 1.8 },
            { id: 'bee_7',  type: 'bee', level: 3, x: 82.0, z: 31.0, r: 4.9 },
            { id: 'bee_8',  type: 'bee', level: 3, x: 76.0, z: 25.0, r: 0.9 },
            { id: 'bee_9',  type: 'bee', level: 3, x: 84.5, z: 26.5, r: 2.7 },
            { id: 'bee_10', type: 'bee', level: 3, x: 79.5, z: 33.5, r: 5.3 },
            // Радужные барсуки в лесочке на юге (1 уровень, квест Лираэль)
            { id: 'badger_1', type: 'badger', level: 1, x: 83.8, z: 77.0, r: 3.99 },
            { id: 'badger_2', type: 'badger', level: 2, x: 59.1, z: 63.3, r: 4.98 },
            { id: 'badger_3', type: 'badger', level: 2, x: 79.1, z: 47.9, r: 3.17 },
            { id: 'badger_4', type: 'badger', level: 2, x: 72.1, z: 63.2, r: 2.33 },
            { id: 'badger_5', type: 'badger', level: 2, x: 65.7, z: 59.2, r: 4.98 },
            { id: 'badger_6', type: 'badger', level: 2, x: 73.5, z: 72.1, r: 0.27 },
            { id: 'badger_7', type: 'badger', level: 1, x: 96.1, z: 61.7, r: 5.5 },
            { id: 'badger_8', type: 'badger', level: 2, x: 62.6, z: 75.0, r: 0.73 },
            { id: 'badger_9', type: 'badger', level: 2, x: 88.2, z: 58.2, r: 0.97 },
            { id: 'badger_10', type: 'badger', level: 2, x: 76.1, z: 55.2, r: 5.83 },
            { id: 'badger_11', type: 'badger', level: 2, x: 52.1, z: 66.5, r: 2.15 },
            { id: 'badger_12', type: 'badger', level: 2, x: 74.3, z: 80.5, r: 1.31 },
            { id: 'badger_13', type: 'badger', level: 2, x: 72.7, z: 43.7, r: 3.65 },
            { id: 'badger_14', type: 'badger', level: 2, x: 51.0, z: 75.8, r: 2.43 },
            { id: 'badger_15', type: 'badger', level: 2, x: 80.4, z: 63.1, r: 4.51 },
            { id: 'waterfall_fawn', type: 'fawn', level: 5, rank: 'elite', x: 110.0, z: 12.0, r: 2.8 },
            // Рунный вепрь-страж у портала в Золотую саванну (10 уровень, Элита)
            { id: 'portal_rune_boar', type: 'rune_boar', level: 10, rank: 'elite', x: -118.0, z: 8.0, r: 1.57 },
            // 10 обычных вепрей на северо-востоке долины (4 уровень, квест «Охота на вепрей»)
            { id: 'boar_1', type: 'boar', level: 6, x: 66.0, z: -58.0, r: 1.20 },
            { id: 'boar_2', type: 'boar', level: 6, x: 52.0, z: -62.0, r: 4.00 },
            { id: 'boar_3', type: 'boar', level: 6, x: 78.0, z: -48.0, r: 2.50 },
            { id: 'boar_4', type: 'boar', level: 6, x: 54.0, z: -48.0, r: 0.60 },
            { id: 'boar_5', type: 'boar', level: 6, x: 66.0, z: -44.0, r: 5.10 },
            { id: 'boar_6', type: 'boar', level: 6, x: 42.0, z: -56.0, r: 3.30 },
            { id: 'boar_7', type: 'boar', level: 6, x: 64.0, z: -32.0, r: 1.90 },
            { id: 'boar_8', type: 'boar', level: 6, x: 52.0, z: -36.0, r: 4.40 },
            { id: 'boar_9', type: 'boar', level: 6, x: 38.0, z: -44.0, r: 2.80 },
            { id: 'boar_10', type: 'boar', level: 6, x: 82.0, z: -62.0, r: 0.30 },
            // Утки на мелководье озера у (-10, -30), 6 шт, вразброс (1 уровень, мирные)
            { id: 'lake_duck_1', type: 'duck', level: 1, x: -12, z: -34, r: 0.8 },
            { id: 'lake_duck_2', type: 'duck', level: 1, x: -6, z: -30.5, r: 2.4 },
            { id: 'lake_duck_3', type: 'duck', level: 1, x: -1, z: -28, r: 4.0 },
            { id: 'lake_duck_4', type: 'duck', level: 1, x: -16.5, z: -37.5, r: 5.5 },
            { id: 'lake_duck_5', type: 'duck', level: 1, x: -4, z: -25.5, r: 1.3 },
            { id: 'lake_duck_6', type: 'duck', level: 1, x: -14, z: -28.5, r: 3.4 },
            // Красная панда у таверны: неприкасаемая (passive), танцует на месте, лицом к дороге (север)
            { id: 'waterfall_red_panda', type: 'red_panda', level: 3, x: 52.0, z: 9.5, r: Math.PI, passive: true },
            // Оленёнок рядом с друидом
            { id: 'doe_fawn', type: 'spotted_fawn', level: 1, x: 8.0, z: 7.5, r: -2.30 },
            // Синие пауки на юго-западе долины (9 уровень, квест «Синие пауки»)
            { id: 'blue_spider_1', type: 'blue_spider', level: 9, x: -124.0, z: 47.0, r: 1.90 },
            { id: 'blue_spider_2', type: 'blue_spider', level: 9, x: -114.0, z: 47.0, r: 3.80 },
            { id: 'blue_spider_3', type: 'blue_spider', level: 9, x: -104.0, z: 47.0, r: 5.70 },
            { id: 'blue_spider_4', type: 'blue_spider', level: 9, x: -94.0, z: 47.0, r: 1.32 },
            { id: 'blue_spider_5', type: 'blue_spider', level: 9, x: -129.0, z: 56.0, r: 3.22 },
            { id: 'blue_spider_6', type: 'blue_spider', level: 9, x: -119.0, z: 56.0, r: 5.12 },
            { id: 'blue_spider_7', type: 'blue_spider', level: 9, x: -109.0, z: 56.0, r: 0.74 },
            { id: 'blue_spider_8', type: 'blue_spider', level: 9, x: -99.0, z: 56.0, r: 2.64 },
            { id: 'blue_spider_9', type: 'blue_spider', level: 9, x: -124.0, z: 65.0, r: 4.54 },
            { id: 'blue_spider_10', type: 'blue_spider', level: 9, x: -114.0, z: 65.0, r: 0.16 },
            { id: 'blue_spider_11', type: 'blue_spider', level: 9, x: -104.0, z: 65.0, r: 2.06 },
            { id: 'blue_spider_12', type: 'blue_spider', level: 9, x: -129.0, z: 74.0, r: 3.96 },
            { id: 'blue_spider_13', type: 'blue_spider', level: 9, x: -119.0, z: 74.0, r: 5.86 },
            { id: 'blue_spider_14', type: 'blue_spider', level: 9, x: -109.0, z: 74.0, r: 1.48 },
            { id: 'blue_spider_15', type: 'blue_spider', level: 9, x: -99.0, z: 74.0, r: 3.38 },
            // Рыжие петухи: поляна к западу от барсучьего луга (3 уровень)
            { id: 'rooster_1', type: 'rooster', level: 5, x: 18.0, z: 44.0, r: 0.00 },
            { id: 'rooster_2', type: 'rooster', level: 5, x: 28.0, z: 41.0, r: 1.70 },
            { id: 'rooster_3', type: 'rooster', level: 5, x: 38.0, z: 45.0, r: 3.40 },
            { id: 'rooster_4', type: 'rooster', level: 5, x: 22.0, z: 52.0, r: 5.10 },
            { id: 'rooster_5', type: 'rooster', level: 5, x: 32.0, z: 50.0, r: 0.52 },
            { id: 'rooster_6', type: 'rooster', level: 5, x: 42.0, z: 53.0, r: 2.22 },
            { id: 'rooster_7', type: 'rooster', level: 5, x: 17.0, z: 60.0, r: 3.92 },
            { id: 'rooster_8', type: 'rooster', level: 5, x: 26.0, z: 58.0, r: 5.62 },
            { id: 'rooster_9', type: 'rooster', level: 5, x: 35.0, z: 59.0, r: 1.04 },
            { id: 'rooster_10', type: 'rooster', level: 5, x: 44.0, z: 41.0, r: 2.74 },
            // Серые крысы у скал к северу от водопада (2 уровень)
            { id: 'grey_rat_1',  type: 'grey_rat', level: 4, x: 131.0, z: -27.5, r: 1.2 },
            { id: 'grey_rat_2',  type: 'grey_rat', level: 4, x: 128.5, z: -32.5, r: 3.4 },
            { id: 'grey_rat_3',  type: 'grey_rat', level: 4, x: 131.5, z: -35.0, r: 0.8 },
            { id: 'grey_rat_4',  type: 'grey_rat', level: 4, x: 122.0, z: -23.0, r: 2.1 },
            { id: 'grey_rat_5',  type: 'grey_rat', level: 4, x: 129.0, z: -23.5, r: 4.5 },
            { id: 'grey_rat_6',  type: 'grey_rat', level: 4, x: 123.5, z: -35.5, r: 5.2 },
            { id: 'grey_rat_7',  type: 'grey_rat', level: 4, x: 125.5, z: -39.0, r: 1.7 },
            { id: 'grey_rat_8',  type: 'grey_rat', level: 4, x: 120.5, z: -39.5, r: 3.9 },
            { id: 'grey_rat_9',  type: 'grey_rat', level: 4, x: 118.5, z: -41.5, r: 0.3 },
            { id: 'grey_rat_10', type: 'grey_rat', level: 4, x: 117.0, z: -43.0, r: 2.8 }
        ],

        pickups: [
            // Стартовые брёвна, камни и кинжал у пня убраны по запросу игрока
        ],

        props: [
            { id: 'start_stump', prop: 'stump', x: 107.0, z: 68.0, r: 0.4, s: 1.0 },
            // Рунный портал в Рунные земли (ступени смотрят на север, к каменной дороге)
            { id: 'forestEdge.rune_portal', prop: 'rune_portal', x: -80.0, z: 60.0, r: Math.PI, dy: -0.3 },
            // Домик (фасад с дверью смотрит на запад) и наковальня рядом
            { id: 'forestEdge.cottage', prop: 'cottage', x: 70.0, z: -15.0, r: 0.0 },
            // Домик швеи: фасад (дверь) на север к каменной дороге; лавка-навес уходит на восток, но пчёл не касается
            { id: 'forestEdge.tailor_cottage', prop: 'tailor_cottage', x: 63.6, z: 27.0, r: Math.PI, dy: -0.04 },
            // швея Эльвира (NPC, content/npcs/village_tailor): у прилавка под навесом домика, лицом к дороге; продаёт плащ путника, учит холщовой одежде
            { id: 'forestEdge.village_tailor', prop: 'npc_village_tailor', x: 65.4, z: 24.3, r: Math.PI },
            { id: 'forestEdge.smithy', prop: 'smithy', x: 64.3, z: -12.3, r: 1.45 },
            // Пильня южнее кузницы Торвальда
            { id: 'forestEdge.sawmill', prop: 'sawmill', x: 64.0, z: -4.8, r: Math.PI / 2 },
            // Тренировочный полигон на опушке (возвращён 2026-12-20; второй полигон — за казармой в Рунных землях)
            { id: 'forestEdge.tr_dummy1', prop: 'training_dummy', x: 28.2, z: 19.5, r: Math.PI + 0.1 },
            { id: 'forestEdge.tr_dummy2', prop: 'training_dummy_knight', x: 30.6, z: 19.5, r: Math.PI - 0.15 },
            { id: 'forestEdge.tr_dummy3', prop: 'training_dummy', x: 33.0, z: 19.5, r: Math.PI },
            { id: 'forestEdge.tr_dummy4', prop: 'training_dummy_knight', x: 35.4, z: 19.5, r: Math.PI + 0.2 },
            { id: 'forestEdge.tr_rack', prop: 'weapon_rack', x: 38.9, z: 20.0, r: -Math.PI / 2 },
            { id: 'forestEdge.tr_target1', prop: 'archery_target', x: 29.2, z: 31.2, r: Math.PI },
            { id: 'forestEdge.tr_target2', prop: 'archery_target', x: 32.0, z: 31.2, r: Math.PI },
            { id: 'forestEdge.tr_target3', prop: 'archery_target', x: 34.8, z: 31.2, r: Math.PI },
            // деревня у дороги (2026-11-20): домик Timber Hearth и дом из FBX; площадки — по уровню дороги (flatSpots road:true)
            { id: 'forestEdge.timber_cottage', prop: 'timber_cottage', x: 56.0, z: -3.0, r: 0.0 },
            { id: 'forestEdge.village_house', prop: 'village_house', x: 40.0, z: -7.0, r: 0.0, dy: -0.08 },   // dy: в модели Meshy низ ступенек на 5–7 см выше пола
            { id: 'forestEdge.village_tavern', prop: 'village_tavern', x: 52.85, z: 18.5, r: Math.PI / 2 },   // Timber Hearth Cottage (S=5.5): навес (+X модели) к дороге (север), дверь (+Z) на восток к тропе, порог мира x≈55.9 z≈18.24
            // навес: стойки на мировых x 50.25 / 52.85 / 55.45, z 12.45; стена таверны z 15.5. Два стола длинной стороной вдоль стены (r 0), между стойками (x 51.55 и 54.15),
            // лавки по бокам на 1.0 м от центра стола (зазор от края стола 0.27 м — можно сажать)
            { id: 'forestEdge.tavern_table1', prop: 'village_table', x: 51.55, z: 13.78, r: 0 },
            { id: 'forestEdge.tavern_bench1a', prop: 'village_bench', x: 51.55, z: 12.78, r: 0 },
            { id: 'forestEdge.tavern_bench1b', prop: 'village_bench', x: 51.55, z: 14.78, r: 0 },
            { id: 'forestEdge.tavern_table2', prop: 'village_table', x: 54.15, z: 13.78, r: 0 },
            { id: 'forestEdge.tavern_bench2a', prop: 'village_bench', x: 54.15, z: 12.78, r: 0 },
            { id: 'forestEdge.tavern_bench2b', prop: 'village_bench', x: 54.15, z: 14.78, r: 0 },
            // Вейра, наставница лучников (NPC content/npcs/archer_mentor, Meshy Emerald Ranger master): у восточного края полигона рядом со стойкой с оружием, лицом на северо-запад к тропе; учит «Огненную стрелу» (лучнице, teacherByClass)
            { id: 'forestEdge.archer_mentor', prop: 'npc_archer_mentor', x: 40.0, z: 18.0, r: Math.PI + 0.9 },
            { id: 'forestEdge.gazebo', prop: 'gazebo', x: 25.5, z: -20.1, r: -0.41 },
            // Каменный проход в Долину Забытых Эпох: ущелье встроено в южный горный пояс (вход с севера)
            { id: 'forestEdge.stone_pass', prop: 'stone_pass', x: 0.0, z: 93.0, r: Math.PI, dy: 0.26 },
            { id: 'forestEdge.twinstone_pass', prop: 'twinstone_pass', x: -145.0, z: 8.0, r: Math.PI / 2, yFrom: [-120.0, 8.0], dy: 0.10 },
            // пучки травы (грядки фиалок — в decorations.flowerbeds, их можно собирать) на пчелиной поляне
            { id: 'forestEdge.tuft_1', prop: 'grass_tuft', x: 81.5, z: 24, r: 0.2, s: 1.0 },
            { id: 'forestEdge.tuft_2', prop: 'grass_tuft', x: 87, z: 22.5, r: 1.5, s: 1.2 },
            { id: 'forestEdge.tuft_3', prop: 'grass_tuft', x: 92.5, z: 20.5, r: 2.9, s: 0.9 },
            { id: 'forestEdge.tuft_4', prop: 'grass_tuft', x: 97, z: 22, r: 4.1, s: 1.1 },
            { id: 'forestEdge.tuft_5', prop: 'grass_tuft', x: 78.5, z: 30, r: 5.5, s: 1.0 },
            { id: 'forestEdge.tuft_6', prop: 'grass_tuft', x: 94, z: 29.5, r: 0.8, s: 1.15 },
            { id: 'forestEdge.tuft_7', prop: 'grass_tuft', x: 101.5, z: 24, r: 3.6, s: 0.95 },
            { id: 'forestEdge.tuft_8', prop: 'grass_tuft', x: 85, z: 13.5, r: 2.2, s: 1.05 },
            // Кузнец Торвальд у нового домика, рядом с наковальней (лицом к ней)
            { id: 'forestEdge.blacksmith', prop: 'npc_blacksmith', x: 68.5, z: -11.5, r: 0.9 },
            // Лираэль, Хранительница Каменного Дозора (NPC у водопада)
            { id: 'forestEdge.lirael', prop: 'npc_lirael', x: 129.0, z: 19.5, r: 0.0 },   // модель — бывшая Ориэль (Sapphire Enchantress), 20.11
            // Олениха-друид (NPC): в тени одинокого большого дерева (14, 8.5), берёт отчёты по заданиям от Лираэль
            { id: 'forestEdge.doe_druid', prop: 'npc_doe_druid', x: 10.0, z: 5.0, r: 1.57 },
            // Гаррен, наставник воинов (NPC, content/npcs/warrior_mentor, Meshy Ironbound Wanderer): у таверны, между каменной дорогой (z≈5.5) и тропкой к швее (x 61.5); лицом к дороге; учит воинским навыкам, квест «Путь воина» берут у Лираэль
            { id: 'forestEdge.warrior_mentor', prop: 'npc_warrior_mentor', x: 58.0, z: 10.0, r: Math.PI },

            // Декоративные поваленные стволы в северном лесу (проходимые, персонаж переступает)
            { id: 'ne_log_1', prop: 'fallen_log', x: 106.0, z: -18.0, r: 0.8, s: 2.8, noObstacle: true },
            { id: 'ne_log_2', prop: 'fallen_log', x: 124.0, z: -26.0, r: -0.5, s: 2.6, noObstacle: true },
            { id: 'ne_log_3', prop: 'fallen_log', x: 88.0, z: -32.0, r: 1.3, s: 2.5, noObstacle: true },
            { id: 'ne_log_4', prop: 'fallen_log', x: 110.0, z: -56.0, r: 2.1, s: 2.7, noObstacle: true },
            { id: 'ne_log_5', prop: 'fallen_log', x: 96.0, z: -72.0, r: 0.4, s: 2.6, noObstacle: true },

            // Декоративные лесные пни в северном лесу (проходимые)
            { id: 'ne_stump_1', prop: 'stump', x: 114.0, z: -12.0, r: 0.4, s: 1.2, noObstacle: true },
            { id: 'ne_stump_2', prop: 'stump', x: 92.0, z: -22.0, r: 1.1, s: 1.3, noObstacle: true },
            { id: 'ne_stump_3', prop: 'stump', x: 104.0, z: -64.0, r: 1.8, s: 1.2, noObstacle: true }
        ],

        decorations: {
            // грядки фиалок на пчелиной поляне: собираемое растение (узел violet_bed → фиалки), исчезают и вырастают заново
            flowerbeds: [
                { id: 'forestEdge.violets_1', x: 79, z: 19, r: 0.4, s: 0.5 },
                { id: 'forestEdge.violets_2', x: 84, z: 20.5, r: 1.9, s: 0.6 },
                { id: 'forestEdge.violets_3', x: 90, z: 18, r: 3.1, s: 0.45 },
                { id: 'forestEdge.violets_4', x: 95, z: 27, r: 5.0, s: 0.55 },
                { id: 'forestEdge.violets_5', x: 88, z: 29, r: 2.4, s: 0.5 },
                { id: 'forestEdge.violets_6', x: 100, z: 16.5, r: 0.9, s: 0.575 },
                // барсучий лес: чуть фиалок
                { id: 'forestEdge.violets_7', x: 68, z: 52, r: 1.3, s: 0.5 },
                { id: 'forestEdge.violets_8', x: 73, z: 56, r: 4.1, s: 0.55 },
                { id: 'forestEdge.violets_9', x: 70, z: 74, r: 2.7, s: 0.5 }
            ],
            // Одинокое большое дерево на поляне (ставится вручную)
            trees: [
                { x: 14.0, z: 8.5, s: 1.6, r: 0.3 },
                { id: 'tree_spider_glade', x: -132.1, z: 28.6, r: 1.1, post: true },   // у пауков на краю поляны (2026-11-20); post — после групп, лес не сдвигается

                // === ВЫСТАВКА ДЕРЕВЬЕВ У ОЗЕРА (~ -65, 20) ===
                // Центральное эталонное дерево с пышными листьями
                // Безлистное дерево (Withered Sentinel, пересобрано из оригинала 14.10)

                // === НОВЫЕ ДЕРЕВЬЯ С ПЫШНЫМИ РОДНЫМИ ЛИСТЬЯМИ (Poly Haven) ===
                { id: 'tree_showcase_oak_wide', x: -65.0, z: 4.0, s: 1.5, r: 0.5, treeType: 'oak_wide' },
                { id: 'tree_showcase_oak_tall', x: -58.0, z: 4.0, s: 1.5, r: 1.2, treeType: 'oak_tall' },
                { id: 'tree_showcase_elm', x: -72.0, z: 4.0, s: 1.0, r: 2.3, treeType: 'elm' },
                { id: 'tree_showcase_poplar',   x: -56.0, z: -10.0, s: 1.5, r: 0.0, treeType: 'poplar' },
                // Яблоня возле озера (вечнозелёное дерево перенесено в северо-западный ельник)
                { id: 'tree_showcase_apple',     x: 115.0, z: 20.0, s: 1.0, r: 0.7, treeType: 'apple' },
                // яблони вместо одиночных деревьев лесных групп (те вырезаны removeZones)
                { id: 'tree_apple_road', x: 68.0, z: 0.0, s: 1.05, r: 2.1, treeType: 'apple' },
                { id: 'tree_apple_mountain', x: 135.4, z: 38.3, s: 1.05, r: 0.9, treeType: 'apple' }
            ],
            // Рудные валуны для добычи камня и железа вдоль тропы под восточными горами к водопаду
            ores: [
                { modelKey: 'ore_boulder_a', x: 134.5, z: 70.0, s: 1.50, r: 1.14, dy: 0.08 },
                { modelKey: 'ore_boulder_b', x: 135.0, z: 58.0, s: 1.45, r: 2.73, dy: 0.08 },
                { modelKey: 'ore_boulder_a', x: 133.8, z: 47.0, s: 1.55, r: 4.89, dy: 0.08 },
                { modelKey: 'ore_boulder_b', x: 135.5, z: 36.0, s: 1.50, r: 0.35, dy: 0.08 },
                { modelKey: 'ore_boulder_a', x: 119.5, z: 62.0, s: 1.50, r: 1.85, dy: 0.08 },
                { modelKey: 'ore_boulder_b', x: 120.0, z: 44.0, s: 1.48, r: 4.21, dy: 0.08 }
            ],
            boulders: [],
            shrubs: [
                // 4 отдельных кустика из shrub_01 (первые 2 и последние 2 по одному на опушке перед лесом)
                { x: 108.0, z: -15.0, s: 1.0, r: 0.4, shrubType: 'shrub_a' }, // первый 1 (густой)
                { x: 112.0, z: -16.0, s: 1.0, r: 1.8, shrubType: 'shrub_b' }, // первый 2 (густой)
                { x: 116.0, z: -15.0, s: 1.0, r: 2.7, shrubType: 'shrub_c' }, // последний 1 (компактный)
                { x: 120.0, z: -17.0, s: 1.0, r: 0.9, shrubType: 'shrub_d' }, // последний 2 (компактный)
                // Отдельные кусты в глубине леса у поваленных брёвен
                { x: 104.0, z: -20.0, s: 1.1, r: 1.2, shrubType: 'shrub_a' },
                { x: 92.0,  z: -26.0, s: 1.0, r: 2.1, shrubType: 'shrub_b' },
                { x: 122.0, z: -28.0, s: 1.1, r: 0.5, shrubType: 'shrub_c' },
                { x: 125.0, z: -32.0, s: 1.0, r: 1.6, shrubType: 'shrub_d' },
                // Композиция между беседкой и кузнецом
                { id: 'forestEdge.golden_green_1', x: 34.0, z: -18.0, s: 1.0, r: 0.8, shrubType: 'shrub_golden_green' },
                { id: 'forestEdge.golden_green_2', x: 43.0, z: -12.0, s: 1.0, r: 3.0, shrubType: 'shrub_golden_green' },
                { id: 'forestEdge.golden_green_3', x: 54.0, z: -19.0, s: 1.0, r: 1.8, shrubType: 'shrub_golden_green' },
                { id: 'forestEdge.golden_green_4', x: 59.0, z: -7.0, s: 1.0, r: 2.6, shrubType: 'shrub_golden_green' },
                { id: 'forestEdge.hibiscus_red_1', x: 31.0, z: -10.0, s: 1.0, r: 2.4, shrubType: 'shrub_scarlet_hibiscus' },
                { id: 'forestEdge.hibiscus_red_2', x: 48.0, z: -23.0, s: 1.0, r: 0.5, shrubType: 'shrub_scarlet_hibiscus' },
                { id: 'forestEdge.hibiscus_red_3', x: 61.0, z: -17.0, s: 1.0, r: 3.8, shrubType: 'shrub_scarlet_hibiscus' },
                { id: 'forestEdge.hibiscus_blue_1', x: 38.0, z: -24.0, s: 1.0, r: 4.0, shrubType: 'shrub_scarlet_hibiscus_blue' },
                { id: 'forestEdge.hibiscus_blue_2', x: 51.0, z: -7.0, s: 1.0, r: 1.2, shrubType: 'shrub_scarlet_hibiscus_blue' },
                { id: 'forestEdge.hibiscus_blue_3', x: 63.0, z: -23.0, s: 1.0, r: 5.2, shrubType: 'shrub_scarlet_hibiscus_blue' },
                // барсучий лес: чуть гибискуса
                { id: 'forestEdge.hibiscus_red_4', x: 72.0, z: 53.0, s: 1.0, r: 0.9, shrubType: 'shrub_scarlet_hibiscus' },
                { id: 'forestEdge.hibiscus_red_5', x: 69.0, z: 75.5, s: 1.0, r: 3.3, shrubType: 'shrub_scarlet_hibiscus' },
                { id: 'forestEdge.hibiscus_blue_4', x: 66.0, z: 55.0, s: 1.0, r: 2.1, shrubType: 'shrub_scarlet_hibiscus_blue' },
                { id: 'forestEdge.hibiscus_blue_5', x: 75.0, z: 60.0, s: 1.0, r: 4.6, shrubType: 'shrub_scarlet_hibiscus_blue' }
            ],
            ferns: [
                // Заметные кусты папоротника рядом с лагерем игрока для удобного сбора
                { x: 11.0, z: 15.0, s: 3.0, r: 0.4 },
                { x: 13.5, z: 17.0, s: 3.2, r: 1.2 },
                { x: 8.0,  z: 18.5, s: 2.8, r: 2.5 },
                { x: -7.0, z: 10.0, s: 3.0, r: 0.8 },
                { x: -4.0, z: 8.0,  s: 3.2, r: 1.7 },
                { x: 20.0, z: 13.0, s: 3.0, r: 2.1 }
            ],
            flowers: [
                // Пышный клевер на полянке у пчёл (flower_clover.glb)
                { x: 89.5, z: 18.0, s: 0.97, r: 1.4, flowerType: 'clover' },
                { x: 90.0, z: 12.0, s: 1.25, r: 0.55, flowerType: 'clover' },
                { x: 88.7, z: 19.7, s: 0.95, r: 3.17, flowerType: 'clover' },
                { x: 97.6, z: 19.6, s: 1.14, r: 3.42, flowerType: 'clover' },
                { x: 93.1, z: 25.4, s: 1.21, r: 0.04, flowerType: 'clover' },
                { x: 95.3, z: 12.3, s: 1.0, r: 0.98, flowerType: 'clover' },
                { x: 99.4, z: 17.7, s: 0.89, r: 0.61, flowerType: 'clover' },
                { x: 97.7, z: 13.6, s: 1.21, r: 4.58, flowerType: 'clover' },
                { x: 76.6, z: 17.1, s: 1.02, r: 3.47, flowerType: 'clover' },
                { x: 96.6, z: 13.1, s: 1.24, r: 3.63, flowerType: 'clover' },
                { x: 90.1, z: 17.3, s: 0.95, r: 1.82, flowerType: 'clover' },
                { x: 97.3, z: 21.0, s: 0.9, r: 1.75, flowerType: 'clover' },
                { x: 85.0, z: 15.1, s: 1.02, r: 1.32, flowerType: 'clover' },
                { x: 89.5, z: 27.2, s: 1.14, r: 3.83, flowerType: 'clover' },
                { x: 97.1, z: 25.4, s: 0.92, r: 2.38, flowerType: 'clover' },
                { x: 103.0, z: 18.6, s: 1.1, r: 4.3, flowerType: 'clover' },
                { x: 98.3, z: 12.8, s: 0.95, r: 0.2, flowerType: 'clover' },
                { x: 87.9, z: 23.0, s: 0.94, r: 5.92, flowerType: 'clover' },
                { x: 97.0, z: 15.7, s: 1.14, r: 2.48, flowerType: 'clover' },
                { x: 99.7, z: 16.1, s: 0.97, r: 1.55, flowerType: 'clover' },
                { x: 83.9, z: 17.4, s: 1.11, r: 5.64, flowerType: 'clover' },
                { x: 85.3, z: 21.4, s: 1.3, r: 3.2, flowerType: 'clover' },
                { x: 93.7, z: 20.0, s: 0.9, r: 3.94, flowerType: 'clover' },
                { x: 93.5, z: 13.7, s: 0.88, r: 2.4, flowerType: 'clover' },
                { x: 101.9, z: 18.8, s: 1.29, r: 5.41, flowerType: 'clover' },
                { x: 103.7, z: 19.5, s: 1.16, r: 3.37, flowerType: 'clover' },
                { x: 89.7, z: 25.8, s: 0.9, r: 2.73, flowerType: 'clover' },
                { x: 77.0, z: 21.4, s: 1.24, r: 1.65, flowerType: 'clover' },
                { x: 84.7, z: 19.0, s: 1.26, r: 5.47, flowerType: 'clover' },
                { x: 87.4, z: 25.5, s: 1.12, r: 0.96, flowerType: 'clover' },
                { x: 91.9, z: 12.8, s: 1.2, r: 3.33, flowerType: 'clover' },
                { x: 99.5, z: 19.0, s: 0.86, r: 5.83, flowerType: 'clover' },
                { x: 100.9, z: 13.6, s: 0.99, r: 0.36, flowerType: 'clover' },
                { x: 101.5, z: 13.3, s: 0.89, r: 3.05, flowerType: 'clover' },
                { x: 102.9, z: 22.1, s: 1.19, r: 0.81, flowerType: 'clover' },
                { x: 80.0, z: 20.0, s: 0.97, r: 5.48, flowerType: 'clover' },
                { x: 84.9, z: 20.8, s: 1.09, r: 4.58, flowerType: 'clover' },
                { x: 93.5, z: 23.5, s: 1.3, r: 4.08, flowerType: 'clover' },
                { x: 81.0, z: 21.3, s: 0.9, r: 1.41, flowerType: 'clover' },
                { x: 85.0, z: 24.5, s: 0.95, r: 1.38, flowerType: 'clover' },
                { x: 101.8, z: 21.9, s: 0.95, r: 5.69, flowerType: 'clover' },
                { x: 93.5, z: 17.3, s: 0.96, r: 4.2, flowerType: 'clover' },
                { x: 92.2, z: 22.0, s: 1.27, r: 3.59, flowerType: 'clover' },
                { x: 99.1, z: 22.2, s: 1.04, r: 2.93, flowerType: 'clover' },
                // Расширение поляны клевера в сторону 78 30
                { x: 75.5, z: 25.7, s: 1.03, r: 0.68, flowerType: 'clover' },
                { x: 83.1, z: 25.3, s: 1.09, r: 2.09, flowerType: 'clover' },
                { x: 82.7, z: 26.4, s: 1.0,  r: 2.1,  flowerType: 'clover' },
                { x: 77.2, z: 25.0, s: 1.05, r: 0.55, flowerType: 'clover' },
                { x: 80.4, z: 25.6, s: 0.99, r: 2.82, flowerType: 'clover' },
                { x: 83.1, z: 25.8, s: 0.91, r: 4.96, flowerType: 'clover' },
                { x: 75.2, z: 32.7, s: 1.11, r: 1.67, flowerType: 'clover' },
                { x: 82.5, z: 31.5, s: 1.0,  r: 5.03, flowerType: 'clover' },
                { x: 76.9, z: 30.2, s: 1.09, r: 5.08, flowerType: 'clover' },
                { x: 77.8, z: 28.4, s: 1.2,  r: 3.22, flowerType: 'clover' },
                { x: 81.2, z: 30.4, s: 1.15, r: 5.59, flowerType: 'clover' },
                { x: 79.4, z: 30.7, s: 1.02, r: 0.2,  flowerType: 'clover' },
                { x: 81.8, z: 26.5, s: 1.22, r: 5.74, flowerType: 'clover' },
                { x: 80.9, z: 26.4, s: 1.0,  r: 2.46, flowerType: 'clover' },
                { x: 75.7, z: 28.9, s: 1.11, r: 2.11, flowerType: 'clover' },
                { x: 76.7, z: 25.7, s: 1.13, r: 0.08, flowerType: 'clover' },
                { x: 78.2, z: 26.9, s: 1.09, r: 4.54, flowerType: 'clover' },
                { x: 83.2, z: 30.4, s: 1.3,  r: 6.05, flowerType: 'clover' },
                { x: 80.7, z: 27.0, s: 1.07, r: 1.12, flowerType: 'clover' },
                { x: 83.9, z: 28.8, s: 1.19, r: 0.28, flowerType: 'clover' }
            ],
            reeds: [],
            grass: [
                // Густая растительность на полянке у пчёл (grass_set.glb)
                { x: 89.2, z: 11.3, s: 1.39, r: 0.62, grassType: 'd' },
                { x: 89.0, z: 10.6, s: 0.95, r: 1.2, grassType: 'd' },
                { x: 95.5, z: 22.1, s: 1.13, r: 5.49, grassType: 'a' },
                { x: 76.7, z: 22.1, s: 1.18, r: 0.32, grassType: 'a' },
                { x: 106.6, z: 17.2, s: 1.32, r: 1.04, grassType: 'd' },
                { x: 75.8, z: 20.0, s: 1.35, r: 1.03, grassType: 'a' },
                { x: 99.5, z: 18.5, s: 1.29, r: 2.86, grassType: 'd' },
                { x: 86.4, z: 11.3, s: 1.29, r: 4.16, grassType: 'd' },
                { x: 96.1, z: 23.3, s: 1.38, r: 3.64, grassType: 'a' },
                { x: 90.9, z: 16.7, s: 1.19, r: 3.16, grassType: 'b' },
                { x: 102.0, z: 21.4, s: 1.33, r: 0.43, grassType: 'a' },
                { x: 87.4, z: 14.9, s: 0.96, r: 5.59, grassType: 'b' },
                { x: 88.1, z: 18.1, s: 0.94, r: 4.13, grassType: 'c' },
                { x: 97.8, z: 17.3, s: 1.26, r: 1.5, grassType: 'd' },
                { x: 100.0, z: 24.6, s: 1.13, r: 5.83, grassType: 'a' },
                { x: 104.0, z: 19.4, s: 1.18, r: 0.63, grassType: 'b' },
                { x: 85.0, z: 18.9, s: 1.07, r: 0.43, grassType: 'b' },
                { x: 86.5, z: 21.8, s: 1.32, r: 4.42, grassType: 'a' },
                { x: 84.9, z: 12.8, s: 1.37, r: 0.65, grassType: 'b' },
                { x: 89.6, z: 27.9, s: 1.27, r: 0.98, grassType: 'c' },
                { x: 79.9, z: 14.1, s: 1.0, r: 3.98, grassType: 'c' },
                { x: 82.7, z: 18.8, s: 1.35, r: 0.32, grassType: 'd' },
                { x: 92.7, z: 17.2, s: 1.07, r: 0.82, grassType: 'c' },
                { x: 96.8, z: 24.4, s: 1.25, r: 3.52, grassType: 'a' },
                { x: 104.8, z: 23.1, s: 1.35, r: 3.43, grassType: 'c' },
                { x: 85.5, z: 17.2, s: 0.96, r: 1.94, grassType: 'a' },
                { x: 97.1, z: 16.4, s: 1.02, r: 0.65, grassType: 'd' },
                { x: 105.1, z: 17.7, s: 1.36, r: 1.49, grassType: 'b' },
                { x: 105.7, z: 17.7, s: 1.34, r: 0.16, grassType: 'c' },
                { x: 93.1, z: 13.0, s: 1.23, r: 4.62, grassType: 'b' },
                { x: 89.5, z: 27.4, s: 0.95, r: 5.48, grassType: 'd' },
                { x: 93.6, z: 27.5, s: 1.13, r: 1.92, grassType: 'b' },
                { x: 93.3, z: 26.6, s: 1.1, r: 1.75, grassType: 'a' },
                { x: 99.5, z: 18.0, s: 1.22, r: 2.51, grassType: 'c' },
                { x: 96.2, z: 17.8, s: 1.39, r: 1.12, grassType: 'c' },
                { x: 103.4, z: 20.7, s: 1.07, r: 4.94, grassType: 'd' },
                { x: 81.7, z: 14.8, s: 1.09, r: 3.62, grassType: 'c' },
                { x: 101.5, z: 20.7, s: 1.16, r: 5.06, grassType: 'b' },
                { x: 88.1, z: 20.9, s: 1.23, r: 2.07, grassType: 'c' },
                { x: 88.0, z: 16.1, s: 1.35, r: 3.18, grassType: 'd' },
                { x: 84.7, z: 26.0, s: 1.18, r: 1.2, grassType: 'd' },
                { x: 84.1, z: 10.9, s: 1.21, r: 1.89, grassType: 'a' },
                { x: 88.5, z: 23.1, s: 1.29, r: 3.81, grassType: 'c' },
                { x: 80.3, z: 20.4, s: 1.01, r: 2.97, grassType: 'b' },
                { x: 86.2, z: 14.7, s: 1.23, r: 3.89, grassType: 'a' },
                { x: 97.0, z: 11.5, s: 1.24, r: 1.41, grassType: 'b' },
                { x: 93.1, z: 20.6, s: 1.39, r: 3.84, grassType: 'a' },
                { x: 76.1, z: 21.5, s: 1.19, r: 4.51, grassType: 'd' },
                { x: 82.9, z: 19.2, s: 1.23, r: 0.03, grassType: 'a' },
                { x: 92.4, z: 14.6, s: 1.3, r: 4.37, grassType: 'd' },
                { x: 98.8, z: 20.5, s: 1.32, r: 2.87, grassType: 'd' },
                { x: 82.9, z: 10.8, s: 1.2, r: 5.97, grassType: 'd' },
                { x: 80.4, z: 13.8, s: 1.15, r: 5.22, grassType: 'd' },
                { x: 102.4, z: 14.1, s: 1.14, r: 1.63, grassType: 'b' },
                { x: 95.6, z: 14.8, s: 1.29, r: 3.04, grassType: 'b' },
                { x: 90.3, z: 21.6, s: 1.04, r: 1.71, grassType: 'c' },
                { x: 94.7, z: 17.3, s: 0.98, r: 2.41, grassType: 'b' },
                { x: 89.9, z: 16.7, s: 1.1, r: 3.41, grassType: 'd' },
                { x: 104.9, z: 22.3, s: 1.09, r: 4.83, grassType: 'a' },
                { x: 100.0, z: 12.5, s: 1.09, r: 0.04, grassType: 'c' },
                { x: 87.9, z: 24.7, s: 1.35, r: 5.25, grassType: 'b' },
                { x: 82.4, z: 19.4, s: 1.14, r: 2.44, grassType: 'd' },
                { x: 88.6, z: 10.4, s: 1.36, r: 6.16, grassType: 'a' },
                { x: 101.6, z: 15.0, s: 1.23, r: 0.53, grassType: 'd' },
                { x: 98.4, z: 23.9, s: 0.93, r: 2.38, grassType: 'b' },
                // Расширение травы поляны в сторону 78 30 (grass_set.glb)
                { x: 75.5, z: 26.0, s: 1.03, r: 2.21, grassType: 'c' },
                { x: 84.5, z: 30.7, s: 0.9,  r: 3.88, grassType: 'c' },
                { x: 81.8, z: 24.9, s: 1.35, r: 5.0,  grassType: 'd' },
                { x: 74.8, z: 31.3, s: 1.1,  r: 6.19, grassType: 'c' },
                { x: 84.5, z: 24.3, s: 1.18, r: 2.6,  grassType: 'a' },
                { x: 81.0, z: 34.2, s: 1.34, r: 2.63, grassType: 'b' },
                { x: 78.1, z: 26.5, s: 0.94, r: 5.52, grassType: 'a' },
                { x: 82.3, z: 28.1, s: 1.05, r: 5.74, grassType: 'c' },
                { x: 82.5, z: 28.1, s: 0.96, r: 6.12, grassType: 'a' },
                { x: 80.9, z: 32.4, s: 1.09, r: 0.39, grassType: 'b' },
                { x: 79.0, z: 24.2, s: 1.12, r: 4.64, grassType: 'd' },
                { x: 77.3, z: 32.3, s: 0.91, r: 3.28, grassType: 'b' },
                { x: 77.8, z: 25.1, s: 1.26, r: 1.41, grassType: 'c' },
                { x: 75.0, z: 33.8, s: 1.02, r: 5.57, grassType: 'c' },
                { x: 78.4, z: 33.9, s: 0.94, r: 1.24, grassType: 'b' },
                { x: 82.3, z: 33.4, s: 0.91, r: 1.68, grassType: 'b' },
                { x: 74.9, z: 27.3, s: 1.07, r: 3.38, grassType: 'b' },
                { x: 82.6, z: 29.1, s: 1.27, r: 4.88, grassType: 'c' },
                { x: 81.9, z: 32.7, s: 1.33, r: 2.14, grassType: 'b' },
                { x: 83.2, z: 33.7, s: 1.2,  r: 0.04, grassType: 'd' },
                { x: 77.8, z: 30.1, s: 1.25, r: 2.26, grassType: 'd' },
                { x: 78.0, z: 31.0, s: 1.11, r: 2.25, grassType: 'd' },
                { x: 77.8, z: 31.9, s: 1.31, r: 1.13, grassType: 'a' },
                { x: 83.3, z: 27.9, s: 1.03, r: 5.81, grassType: 'd' },
                { x: 78.1, z: 33.7, s: 0.96, r: 1.67, grassType: 'c' }
            ]
        }
    },

    // -------------------------------------------------------------
    // ЛОКАЦИЯ: Золотая саванна (прежде тестовая локация Озёрный край)
    // -------------------------------------------------------------
    savanna: {
        id: 'savanna',
        name: 'Золотая саванна',

        // -------------------------------------------------------------
        // ЛОКАЦИЯ: Золотая саванна (бывший Озёрный край, id `savanna`)
        // 300×200 м, как стартовая. Развёрнута на 180° (опушка лежит к востоку): портал на востоке, дорога на запад (зеркало прежней раскладки):
        //   лужайка гиен у портала -> озеро и стоянка Ящера-отшельника -> вараны на берегах ->
        //   скалы пещерных львов на севере -> Круг стихий (4 элементаля) на северо-востоке ->
        //   лагерь ящеров (солдаты и командиры) на юго-востоке.
        // -------------------------------------------------------------
        terrain: {
            sizeX: 300,
            sizeZ: 200,
            seed: 6061,
            biome: 'forest',
            groundSet: 'savanna',          // золотая сухая трава, красная земля, зелень у воды
            segmentsX: 300,
            segmentsZ: 200,
            border: 0,
            baseHeight: 1.6,
            landFloor: 0.9,
            mountainRim: { width: 16.0, height: 6.0 },   // по периметру: рыжие скальные уступы
            mountainPasses: [],
            westCover: { z: 10.0, cutX: -149.0, cx: -145.0, R: 9.5 },   // горки у среза западного ущелья (terrain.js)
            coverFlip: true,   // разворот 180°: западное/северное ущелья (westCover/northCover/rimDip) считаются в осях (-x,-z) => физически на востоке/юге
            northCover: { x: -10.0, cutZ: -99.0, cz: -95.0, R: 9.5 },   // горки и подход у северного ущелья (terrain.js, зеркало westCover)
            rimDip: [{ side: 'west', axis: 'z', z: 10.0, k0: 0.85, w: 30.0, cragK: 0.0, flip: true }, { side: 'north', axis: 'x', x: -10.0, k0: 0.85, w: 30.0, cragK: 0.0, flip: true }],

            // Озеро — те же параметры, что у озера стартовой локации (пологий плавный берег)
            waterBody: {
                type: 'lake',
                x: 36.0,
                z: 12.0,
                radius: 20.0,
                depth: -1.2,
                beachWidth: 18.0,
                shoreSmooth: true
            },

            // Ровные площадки: портал, стоянка отшельника, Круг стихий, лагерь ящеров
            flatSpots: [
                { x: 130.0, z: -10.0, radius: 2.2, blend: 2.5, hFrom: [120.0, -10.0] }, { x: 136.5, z: -10.0, radius: 2.2, blend: 3.0, hFrom: [120.0, -10.0], dh: 0.0 }, { x: 140.5, z: -10.0, radius: 2.2, blend: 3.5, hFrom: [120.0, -10.0], dh: 0.22 }, { x: 144.0, z: -10.0, radius: 2.2, blend: 4.0, hFrom: [120.0, -10.0], dh: 0.60 }, { x: 147.0, z: -10.0, radius: 2.0, blend: 4.5, hFrom: [120.0, -10.0], dh: 0.60 },
                // южное ущелье в Выжженную землю (после разворота): площадки под проход (как у западного портала, в осях z)
                { x: 10.0, z: 80.0, radius: 2.2, blend: 2.5, hFrom: [10.0, 70.0] }, { x: 10.0, z: 86.5, radius: 2.2, blend: 3.0, hFrom: [10.0, 70.0], dh: 0.0 }, { x: 10.0, z: 90.5, radius: 2.2, blend: 3.5, hFrom: [10.0, 70.0], dh: 0.22 }, { x: 10.0, z: 94.0, radius: 2.2, blend: 4.0, hFrom: [10.0, 70.0], dh: 0.60 }, { x: 10.0, z: 97.0, radius: 2.0, blend: 4.5, hFrom: [10.0, 70.0], dh: 0.60 },
                { x: 80.0, z: 0.0, radius: 8.0, blend: 7.0 },
                { x: -74.0,   z: 42.0, radius: 15.0, blend: 9.0 },
                // врата Храма Стихий: ровно только площадка перед ступенями и проход под аркой; по бокам и сзади — родной склон гор (присыпает скалы ворот)
                { x: -100.0, z: 86.5, radius: 7.5, blend: 3.0, hFrom: [-100.0, 72.0] },
                { x: -100.0, z: 95.0, radius: 2.6, blend: 2.0, hFrom: [-100.0, 72.0] },
                // передние углы ворот: насыпь у стен начинается за ними и поднимается полого
                { x: -111.5, z: 85.0, radius: 2.0, blend: 10.0, hFrom: [-100.0, 72.0] }, { x: -88.5, z: 85.0, radius: 2.0, blend: 10.0, hFrom: [-100.0, 72.0] },
                // западный бок ворот: один плавный склон (естественный пояс тут ниже, чем на востоке)
                { x: -112.0, z: 100.5, radius: 0.0, blend: 9.0, hFrom: [-100.0, 72.0], dh: 7.0 },
                // просвет сквозь арку: проход ровный до самого края карты (как в ущелье)
                { x: -100.0, z: 99.0, radius: 2.4, blend: 2.0, hFrom: [-100.0, 72.0] },
                // за вратами: край локации чуть прикрыт горой только у углов ворот (середина за аркой не трогается)
                { x: -107.0, z: 100.5, radius: 2.0, blend: 4.0, hFrom: [-100.0, 72.0], dh: 7.0 }, { x: -93.0, z: 100.5, radius: 2.0, blend: 4.0, hFrom: [-100.0, 72.0], dh: 7.0 },
                { x: -106.0,  z: -46.0, radius: 25.0, blend: 9.0 },
                // южное расширение лагеря ящеров до z -84 (высота — как у лагеря)
                { x: -86.0,  z: -69.0, radius: 14.0, blend: 7.0, hFrom: [-106.0, -46.0] },
                { x: -106.0, z: -71.0, radius: 14.0, blend: 7.0, hFrom: [-106.0, -46.0] },
                { x: -126.0, z: -69.0, radius: 14.0, blend: 7.0, hFrom: [-106.0, -46.0] }
            ],
            hills: { amplitude: 2.6, inclineX: -0.25, inclineZ: 0.10 },
            paths: [
                // Главная тропа: портал -> стоянка отшельника -> южный берег озера -> центр -> подход к Кругу стихий (до (-65, 30))
                {
                    type: 'dirt', width: 2.6,
                    points: [
                        [132.0, -10.0], [118.0, -8.0], [102.0, -9.0], [86.0, -15.0], [68.0, -18.0], [56.0, -30.0], [32.0, -38.0],
                        [6.0, -34.0], [-22.0, -22.0], [-44.0, -8.0], [-58.0, 14.0], [-65.0, 30.0]
                    ]   // тропа кончается у входа в Круг стихий (до самого обелиска не ведём)
                },
                // Ответвление к стоянке отшельника
                { type: 'dirt', width: 2.2, points: [[86.0, -15.0], [85.0, -9.0], [82.0, -4.0]] },
                // Север: тропа к Колючей пади (дикобразы) от поворота главной тропы у озера
                { type: 'dirt', width: 2.2, points: [[32.0, -38.0], [40.0, -48.0], [52.0, -58.0], [62.0, -66.0]] },
                // Север: тропа к Павианьей скале от главной тропы (перед лагерем ящеров)
                { type: 'dirt', width: 2.2, points: [[-22.0, -22.0], [-20.0, -40.0], [-22.0, -52.0], [-22.0, -60.0]] },
                // Ответвление к лагерю ящеров
                {
                    type: 'dirt', width: 2.6,
                    points: [[-22.0, -22.0], [-50.0, -36.0], [-70.0, -45.5], [-80.0, -48.0]]   // тропа кончается у ворот лагеря, внутри лагеря троп нет
                }
            ]
        },

        atmosphere: { sky: 0xe9d9b6, skyTop: 0x5a96cc, fogColor: 0xe6d3a8, fogDensity: 0.0048 },
        lighting: { hemiSky: 0xffe6bd, hemiGround: 0x9c7c48, hemiIntensity: 1.75, sunColor: 0xffe2b4, sunIntensity: 0.95 },
        cameraAngle: 0.0,
        // Трава: почти вся сухая (солома), в открытых местах почти без проплешин
        foliage: { dryGrass: 0.85, openGap: 0.05 },
        noFerns: [{ x: 80.0, z: 0.0, rx: 12.0, rz: 12.0 }],   // стоянка отшельника: без папоротников
        // Локально убираем один валун у озёрной тропы и папоротник у камня на юго-востоке.
        removeZones: [
            { x: 28.82, z: -29.92, r: 1.2, kinds: ['boulders'] },
            { x: -55.06, z: -71.34, r: 1.2, kinds: ['ferns'] },
            { x: 72.63, z: 19.45, r: 1.0, kinds: ['ferns'] },
            { x: 74.25, z: 20.55, r: 1.0, kinds: ['ferns'] }
        ],

        spawns: {
            default:    { x: 83.5, z: -3.5, r: 1.57 },      // появление и воскрешение: у стоянки отшельника (перенесено с (128, -10))
            fromForest: { x: 128.0, z: -10.0, r: 1.57 },   // приход из лесной опушки: у портала toForest (146, -10), лицом на запад в саванну (как у всех межлокационных порталов). К стоянке отшельника ведёт только default / скилл «Телепорт: отшельник»
            fromBurnt:  { x: 10.0, z: 78.0, r: 0.00 },   // выход из южного ущелья (Выжженная земля), лицом на север
            fromTemple: { x: -100.0, z: 83.5, r: 0.00 }  // выход из Храма Стихий: перед вратами, лицом от них
        },

        // Процедурные здания (js/town.js): врата Храма Стихий у северной скалы
        town: { level: [-100.0, 72.0], buildings: [ { id: 'temple_veil', type: 'portalVeil', x: -100.0, z: 93.5, r: 0.0, W: 3.5, H: 6.5, ox: 0.2 } ] },   // фиолетовое полотно портала в проёме врат (проп runestone_gate, Meshy)

        exits: [
            { id: 'toBurnt', x: 10.0, z: 96.0, radius: 2.0, to: 'burntLands', spawn: 'fromSavanna', label: 'Выжженная земля', color: 0xffc9a0, height: 5.0, track: true, noRing: true, r: 0.00, fog: { w: 3.4, h: 7.0, dz: 0.5, from: 6.5, n: 1, density: 0.2, color: 0xcbb3a4 } },
            // Вход в Храм Стихий (ур. 10+): врата-пилоны (town.buildings templeGate), печать-портал между пилонами
            { id: 'toTemple', x: -99.8, z: 92.3, radius: 1.7, minLevel: 10, height: 0.2, to: 'elementTemple', spawn: 'entrance', label: 'Храм Стихий', color: 0xb78cff, noRing: true },
            { id: 'toForest', x: 146.0, z: -10.0, radius: 2.0, to: 'forestEdge', spawn: 'fromSavanna', label: 'Лесная опушка', color: 0xcfe8ff, height: 5.0, track: true, noRing: true, r: 1.57, fog: { w: 3.4, h: 7.0, dz: 0.5, from: 6.5, n: 1, density: 0.25, color: 0x9bc2a4 } }
        ],

        clearings: [
            { x: 131.0, z: -10.0, radius: 8.0 }, { x: 120.0, z: -10.0, radius: 7.0 },
            { x: 10.0, z: 84.0, radius: 9.0 }, { x: 10.0, z: 93.0, radius: 8.0 },          // северное ущелье
            { x: 80.0, z: 0.0, radius: 12.0 },                 // стоянка отшельника (перенесена на ровное место, 2026-11-18)
            { x: -74.0, z: 42.0, radius: 19.0 },                 // Круг стихий
            { x: -100.0, z: 90.0, radius: 13.0 },                 // подход к вратам Храма Стихий
            { x: -106.0, z: -46.0, radius: 26.0 },                 // расширенный лагерь ящеров
            { x: -86.0, z: -69.0, radius: 15.0 }, { x: -106.0, z: -71.0, radius: 15.0 }, { x: -126.0, z: -69.0, radius: 15.0 },   // южное расширение лагеря
            { x: -4.0, z: 68.0, radius: 6.0 }, { x: -22.0, z: 64.0, radius: 6.0 }   // логово львов (кости)
        ],

        groups: [
            // Редкие акации и колчанные деревья: острова тени посреди золотой травы
            { id: 'acacia_w_north', type: 'forest', grass: false, x: 96.0, z: 40.0, rx: 26.0, rz: 24.0, count: 9, spacing: 15.0, scaleMin: 0.85, scaleMax: 1.3, types: ['twisted','twisted','quiver','sentinel'], undergrowth: true, ferns: 0, shrubs: 3, seed: 700 },
            { id: 'acacia_w_south', type: 'forest', grass: false, x: 98.0, z: -50.0, rx: 26.0, rz: 22.0, count: 8, spacing: 15.0, scaleMin: 0.85, scaleMax: 1.3, types: ['twisted','twisted','quiver'], undergrowth: true, ferns: 0, shrubs: 3, seed: 713 },
            { id: 'acacia_lake_s', type: 'forest', grass: false, x: 22.0, z: -56.0, rx: 34.0, rz: 14.0, count: 8, spacing: 16.0, scaleMin: 0.85, scaleMax: 1.3, types: ['twisted','twisted','quiver','oak_wide'], undergrowth: true, ferns: 0, shrubs: 3, seed: 726 },
            { id: 'acacia_lake_n', type: 'forest', grass: false, x: 34.0, z: 60.0, rx: 34.0, rz: 14.0, count: 8, spacing: 16.0, scaleMin: 0.85, scaleMax: 1.3, types: ['twisted','sentinel','quiver'], undergrowth: true, ferns: 0, shrubs: 3, seed: 739 },
            { id: 'acacia_mid_n', type: 'forest', grass: false, x: -14.0, z: 38.0, rx: 24.0, rz: 18.0, count: 6, spacing: 16.0, scaleMin: 0.85, scaleMax: 1.3, types: ['twisted','oak_wide','quiver'], undergrowth: true, ferns: 0, shrubs: 3, seed: 752 },
            { id: 'acacia_mid_s', type: 'forest', grass: false, x: -16.0, z: -50.0, rx: 26.0, rz: 14.0, count: 6, spacing: 16.0, scaleMin: 0.85, scaleMax: 1.3, types: ['twisted','oak_wide','quiver'], undergrowth: true, ferns: 0, shrubs: 3, seed: 765 },
            { id: 'acacia_centre', type: 'forest', grass: false, x: -42.0, z: -6.0, rx: 22.0, rz: 18.0, count: 6, spacing: 16.0, scaleMin: 0.85, scaleMax: 1.3, types: ['twisted','oak_wide','sentinel'], undergrowth: true, ferns: 0, shrubs: 3, seed: 778 },
            { id: 'lion_cliffs', type: 'forest', grass: false, x: -20.0, z: 68.0, rx: 32.0, rz: 10.0, count: 8, spacing: 14.0, scaleMin: 0.85, scaleMax: 1.3, types: ['twisted','sentinel','twisted'], undergrowth: true, ferns: 0, shrubs: 3, seed: 791 },
            { id: 'circle_grove', type: 'forest', grass: false, x: -74.0, z: 42.0, rx: 38.0, rz: 32.0, count: 9, spacing: 15.0, scaleMin: 0.85, scaleMax: 1.3, types: ['sentinel','twisted','oak_wide','quiver'], undergrowth: true, ferns: 0, shrubs: 3, seed: 804 },
            { id: 'lizard_grove', type: 'forest', grass: false, x: -98.0, z: -46.0, rx: 34.0, rz: 28.0, count: 9, spacing: 15.0, scaleMin: 0.85, scaleMax: 1.3, types: ['twisted','oak_wide','quiver','sentinel'], undergrowth: true, ferns: 0, shrubs: 3, seed: 817 },
            { id: 'east_quivers', type: 'forest', grass: false, x: -124.0, z: 6.0, rx: 12.0, rz: 44.0, count: 9, spacing: 14.0, scaleMin: 0.85, scaleMax: 1.3, types: ['quiver','quiver','twisted'], undergrowth: true, ferns: 0, shrubs: 3, seed: 830 },
            { id: 'west_rim_trees', type: 'forest', grass: false, x: 126.0, z: 50.0, rx: 10.0, rz: 24.0, count: 5, spacing: 15.0, scaleMin: 0.85, scaleMax: 1.3, types: ['twisted','quiver'], undergrowth: true, ferns: 0, shrubs: 3, seed: 843 },

            // Пальмы-оазис: колчанные деревья (пальмы) по берегам озера и тень над стоянкой отшельника
            { id: 'palms_lake_n', type: 'forest', grass: false, x: 36.0, z: 40.0, rx: 24.0, rz: 8.0, count: 9, spacing: 6.0, scaleMin: 0.85, scaleMax: 1.2, types: ['quiver', 'quiver', 'quiver', 'palm_fan', 'palm_majesty'], undergrowth: false, seed: 1101 },
            { id: 'palms_lake_s', type: 'forest', grass: false, x: 30.0, z: -20.0, rx: 22.0, rz: 6.0, count: 7, spacing: 6.0, scaleMin: 0.85, scaleMax: 1.2, types: ['quiver', 'quiver', 'quiver', 'palm_fan', 'palm_majesty'], undergrowth: false, seed: 1102 },
            { id: 'palms_lake_w', type: 'forest', grass: false, x: 66.0, z: 10.0, rx: 7.0, rz: 16.0, count: 7, spacing: 6.0, scaleMin: 0.85, scaleMax: 1.2, types: ['quiver', 'quiver', 'quiver', 'palm_fan', 'palm_majesty'], undergrowth: false, seed: 1103 },
            { id: 'palms_lake_e', type: 'forest', grass: false, x: 6.0, z: 10.0, rx: 7.0, rz: 16.0, count: 7, spacing: 6.0, scaleMin: 0.85, scaleMax: 1.2, types: ['quiver', 'quiver', 'quiver', 'palm_fan', 'palm_majesty'], undergrowth: false, seed: 1104 },
            { id: 'palms_camp', type: 'forest', grass: false, x: 112.0, z: -33.0, rx: 8.0, rz: 5.0, count: 5, spacing: 6.0, scaleMin: 0.9, scaleMax: 1.2, types: ['quiver', 'quiver', 'quiver', 'palm_fan', 'palm_majesty'], undergrowth: false, seed: 1105 },

            // Сухая трава (grass_set, солома): сплошной ковёр, разрежённый подлеском у деревьев
            { id: 'grass_w', type: 'grassland', x: 96.0, z: 0.0, rx: 40.0, rz: 80.0, density: 6.0, spacing: 2.1, scaleMin: 1.0, scaleMax: 1.5, weights: { a: 0.55, b: 0.06, c: 0.33, d: 0.06 }, maxSlope: 0.38, seed: 800 },
            { id: 'grass_nw', type: 'grassland', x: 50.0, z: 62.0, rx: 50.0, rz: 24.0, density: 6.0, spacing: 2.1, scaleMin: 1.0, scaleMax: 1.5, weights: { a: 0.55, b: 0.06, c: 0.33, d: 0.06 }, maxSlope: 0.38, seed: 811 },
            { id: 'grass_sw', type: 'grassland', x: 52.0, z: -58.0, rx: 50.0, rz: 22.0, density: 6.0, spacing: 2.1, scaleMin: 1.0, scaleMax: 1.5, weights: { a: 0.55, b: 0.06, c: 0.33, d: 0.06 }, maxSlope: 0.38, seed: 822 },
            { id: 'grass_c', type: 'grassland', x: -10.0, z: -4.0, rx: 46.0, rz: 60.0, density: 6.0, spacing: 2.1, scaleMin: 1.0, scaleMax: 1.5, weights: { a: 0.55, b: 0.06, c: 0.33, d: 0.06 }, maxSlope: 0.38, seed: 833 },
            { id: 'grass_n', type: 'grassland', x: -40.0, z: 62.0, rx: 50.0, rz: 22.0, density: 6.0, spacing: 2.1, scaleMin: 1.0, scaleMax: 1.5, weights: { a: 0.55, b: 0.06, c: 0.33, d: 0.06 }, maxSlope: 0.38, seed: 844 },
            { id: 'grass_s', type: 'grassland', x: -50.0, z: -62.0, rx: 50.0, rz: 22.0, density: 6.0, spacing: 2.1, scaleMin: 1.0, scaleMax: 1.5, weights: { a: 0.55, b: 0.06, c: 0.33, d: 0.06 }, maxSlope: 0.38, seed: 855 },
            { id: 'grass_e', type: 'grassland', x: -100.0, z: 8.0, rx: 36.0, rz: 60.0, density: 6.0, spacing: 2.1, scaleMin: 1.0, scaleMax: 1.5, weights: { a: 0.55, b: 0.06, c: 0.33, d: 0.06 }, maxSlope: 0.38, seed: 866 },
            { id: 'grass_circle', type: 'grassland', x: -74.0, z: 42.0, rx: 22.0, rz: 20.0, density: 6.0, spacing: 2.1, scaleMin: 1.0, scaleMax: 1.5, weights: { a: 0.55, b: 0.06, c: 0.33, d: 0.06 }, maxSlope: 0.38, seed: 877 },

            // Пальмы вокруг озера (Meshy веерные пальмы, 2026-11-18)
            // Камни и скальные выходы (кладки у озера, холмы-копье)
            { id: 'rocks_lake_e', type: 'rocks', x: 6.0, z: 30.0, radius: 6.0, count: 4, scaleMin: 0.9, scaleMax: 2.2, seed: 900 },
            { id: 'rocks_lake_s', type: 'rocks', x: 30.0, z: -34.0, radius: 5.0, count: 3, scaleMin: 0.9, scaleMax: 2.2, seed: 907 },
            { id: 'rocks_lake_w', type: 'rocks', x: 74.0, z: 20.0, radius: 6.0, count: 3, scaleMin: 0.9, scaleMax: 2.2, seed: 914 },
            { id: 'kopje_north', type: 'rocks', x: -8.0, z: 70.0, radius: 9.0, count: 6, scaleMin: 0.9, scaleMax: 2.2, seed: 921 },
            { id: 'kopje_north2', type: 'rocks', x: -40.0, z: 74.0, radius: 8.0, count: 5, scaleMin: 0.9, scaleMax: 2.2, seed: 928 },
            { id: 'kopje_centre', type: 'rocks', x: -40.0, z: -22.0, radius: 7.0, count: 4, scaleMin: 0.9, scaleMax: 2.2, seed: 935 },
            { id: 'kopje_west', type: 'rocks', x: 100.0, z: -20.0, radius: 8.0, count: 4, scaleMin: 0.9, scaleMax: 2.2, seed: 942 },
            { id: 'kopje_se', type: 'rocks', x: -60.0, z: -66.0, radius: 8.0, count: 4, scaleMin: 0.9, scaleMax: 2.2, seed: 949 },
            // Север (2026-12-02): Павианья скала (3 каменных гряды вокруг стаи) и Колючая падь (камни среди дикобразов)
            { id: 'sv_baboon_rocks_w', type: 'rocks', x: -34.0, z: -78.0, radius: 4.0, count: 4, scaleMin: 1.0, scaleMax: 2.4, seed: 1301 },
            { id: 'sv_baboon_rocks_e', type: 'rocks', x: -6.0, z: -78.0, radius: 4.0, count: 4, scaleMin: 1.0, scaleMax: 2.4, seed: 1302 },
            { id: 'sv_baboon_rocks_n', type: 'rocks', x: -20.0, z: -80.0, radius: 3.0, count: 3, scaleMin: 1.2, scaleMax: 2.4, seed: 1303 },
            { id: 'sv_quill_rocks_1', type: 'rocks', x: 62.0, z: -72.0, radius: 4.0, count: 4, scaleMin: 0.9, scaleMax: 1.8, seed: 1304 },
            { id: 'sv_quill_rocks_2', type: 'rocks', x: 86.0, z: -62.0, radius: 4.0, count: 3, scaleMin: 0.9, scaleMax: 1.8, seed: 1305 },
            { id: 'kopje_east', type: 'rocks', x: -118.0, z: 48.0, radius: 9.0, count: 5, scaleMin: 0.9, scaleMax: 2.2, seed: 956 },
            { id: 'circle_rocks', type: 'rocks', x: -74.0, z: 70.0, radius: 10.0, count: 4, scaleMin: 0.9, scaleMax: 2.2, seed: 963 },

            // Рудные валуны для добычи (ores)
            { id: 'sv_ores_north', type: 'oreCluster', x: -12.0, z: 64.0, radius: 9.0, count: 5, seed: 1201 },
            { id: 'sv_ores_centre', type: 'oreCluster', x: -38.0, z: -28.0, radius: 8.0, count: 5, seed: 1202 },
            { id: 'sv_ores_west', type: 'oreCluster', x: 94.0, z: -24.0, radius: 8.0, count: 4, seed: 1203 },
            { id: 'sv_ores_east', type: 'oreCluster', x: -114.0, z: 42.0, radius: 9.0, count: 5, seed: 1204 },
            { id: 'sv_ores_se', type: 'oreCluster', x: -56.0, z: -62.0, radius: 8.0, count: 4, seed: 1205 },

            // Кусты и травянистые заросли
            { id: 'shrubs_w', type: 'shrubCluster', x: 80.0, z: 4.0, radius: 22.0, count: 9, spacing: 5.0, seed: 1000 },
            { id: 'shrubs_c', type: 'shrubCluster', x: 0.0, z: -20.0, radius: 24.0, count: 9, spacing: 5.0, seed: 1005 },
            { id: 'shrubs_e', type: 'shrubCluster', x: -60.0, z: -24.0, radius: 22.0, count: 9, spacing: 5.0, seed: 1010 },
            { id: 'shrubs_n', type: 'shrubCluster', x: 10.0, z: 48.0, radius: 20.0, count: 9, spacing: 5.0, seed: 1015 },
            { id: 'shrubs_se', type: 'shrubCluster', x: -110.0, z: -70.0, radius: 16.0, count: 9, spacing: 5.0, seed: 1020 },

            // Камыш у озера: куртины по периметру воды (только на мелководье и мокром берегу)
            { id: 'lake_reeds_1', type: 'reeds', x: 15.3, z: 8.4, radius: 5.5, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 600 },
            { id: 'lake_reeds_2', type: 'reeds', x: 21.4, z: -3.1, radius: 5.5, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 617 },
            { id: 'lake_reeds_3', type: 'reeds', x: 33.1, z: -8.8, radius: 5.5, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 634 },
            { id: 'lake_reeds_4', type: 'reeds', x: 45.9, z: -6.5, radius: 5.5, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 651 },
            { id: 'lake_reeds_5', type: 'reeds', x: 54.9, z: 2.8, radius: 5.5, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 668 },
            { id: 'lake_reeds_6', type: 'reeds', x: 56.7, z: 15.6, radius: 5.5, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 685 },
            { id: 'lake_reeds_7', type: 'reeds', x: 50.6, z: 27.1, radius: 5.5, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 702 },
            { id: 'lake_reeds_8', type: 'reeds', x: 38.9, z: 32.8, radius: 5.5, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 719 },
            { id: 'lake_reeds_9', type: 'reeds', x: 26.1, z: 30.5, radius: 5.5, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 736 },
            { id: 'lake_reeds_10', type: 'reeds', x: 17.1, z: 21.2, radius: 5.5, count: 26, spacing: 0.5, clumps: 3, clumpRadius: 1.6, seed: 753 }
        ],

        // Звери саванны: мирные пока не ударишь (behavior retaliate в content/creatures)
        creatures: [
            { id: 'sv_hyena_1', type: 'hyena', x: 98.0, z: 12.0, r: 3.54 },
            { id: 'sv_hyena_2', type: 'hyena', x: 90.0, z: 22.0, r: 5.24 },
            { id: 'sv_hyena_3', type: 'hyena', x: 104.0, z: 28.0, r: 0.66 },
            { id: 'sv_hyena_4', type: 'hyena', x: 96.0, z: -40.0, r: 2.36 },
            { id: 'sv_hyena_5', type: 'hyena', x: 88.0, z: -50.0, r: 4.06 },
            { id: 'sv_hyena_6', type: 'hyena', x: 106.0, z: -52.0, r: 5.76 },
            // Восточные луга у x≈122 (на месте прежней стоянки отшельника): стая гиен
            { id: 'sv_hyena_7', type: 'hyena', x: 118.0, z: -24.0, r: 1.2 },
            { id: 'sv_hyena_8', type: 'hyena', x: 126.0, z: -30.0, r: 3.9 },
            { id: 'sv_hyena_9', type: 'hyena', x: 110.0, z: -24.0, r: 5.1 },
            { id: 'sv_hyena_10', type: 'hyena', x: 126.0, z: 8.0, r: 2.4 },
            { id: 'sv_hyena_11', type: 'hyena', x: 120.0, z: 10.0, r: 0.7 },
            { id: 'sv_hyena_12', type: 'hyena', x: 128.0, z: 18.0, r: 4.4 },
            { id: 'sv_hyena_13', type: 'hyena', x: 114.0, z: -38.0, r: 2.9 },
            { id: 'sv_hyena_14', type: 'hyena', x: 124.0, z: -44.0, r: 5.6 },
            { id: 'sv_komodo_1', type: 'komodo', x: -4.0, z: 14.0, r: 4.14 },
            { id: 'sv_komodo_2', type: 'komodo', x: 10.0, z: -20.0, r: 5.84 },
            { id: 'sv_komodo_3', type: 'komodo', x: 78.0, z: 22.0, r: 1.26 },
            { id: 'sv_komodo_4', type: 'komodo', x: 60.0, z: -38.0, r: 2.96 },
            // Саркозухи: на мелководье озера (наполовину в воде), могут выползать на берег; не агрессивные (retaliate)
            { id: 'sv_sarco_1', type: 'sarcosuchus', x: 25.8, z: 9.3, r: 4.45 },
            { id: 'sv_sarco_2', type: 'sarcosuchus', x: 40.4, z: -4.5, r: 2.88 },
            { id: 'sv_sarco_3', type: 'sarcosuchus', x: 47.7, z: 15.1, r: 1.31 },
            { id: 'sv_sarco_4', type: 'sarcosuchus', x: 36.0, z: 26.6, r: 6.28 },
            { id: 'sv_lion_1', type: 'cave_lion', x: -18.0, z: 66.0, r: 5.14 },
            { id: 'sv_lion_2', type: 'cave_lion', x: -34.0, z: 72.0, r: 0.56 },
            { id: 'sv_lion_3', type: 'cave_lion', x: -4.0, z: 74.0, r: 2.26 },
            // Обычные носороги и вожак у северо-западной окраины саванны
            { id: 'sv_rhino_1', type: 'rhino', name: 'Носорог', x: 130.0, z: 72.0, r: 4.71, rank: 'normal', scale: 0.82 },
            { id: 'sv_rhino_2', type: 'rhino', name: 'Носорог', x: 110.0, z: 82.0, r: 5.24, rank: 'normal', scale: 0.82 },
            { id: 'sv_rhino_3', type: 'rhino', name: 'Носорог', x: 86.0, z: 84.0, r: 5.76, rank: 'normal', scale: 0.82 },
            { id: 'sv_rhino_4', type: 'rhino', name: 'Носорог', x: 60.0, z: 82.0, r: 6.28, rank: 'normal', scale: 0.82 },
            { id: 'sv_rhino_5', type: 'rhino', name: 'Носорог', x: 36.0, z: 76.0, r: 0.52, rank: 'normal', scale: 0.82 },
            { id: 'sv_rhino_leader', type: 'rhino', name: 'Вожак носорогов', x: 112.0, z: 76.0, r: 4.71, rank: 'elite', scale: 1.15 },
            // Ящеры-солдаты в лагере (расширены по всей восточной и юго-восточной части)
            { id: 'sv_soldier_1', type: 'lizard_soldier', x: -130.1, z: -45.4, r: 1.49, goldDrop: true },
            { id: 'sv_soldier_2', type: 'lizard_soldier', x: -85.9, z: -70.0, r: 3.42, goldDrop: true },
            { id: 'sv_soldier_3', type: 'lizard_soldier', x: -94.3, z: -32.6, r: 2.32, goldDrop: true },
            { id: 'sv_soldier_4', type: 'lizard_soldier', x: -115.5, z: -74.0, r: 3.79, goldDrop: true },
            { id: 'sv_soldier_5', type: 'lizard_soldier', x: -107.0, z: -52.2, r: 3.93, goldDrop: true },
            { id: 'sv_soldier_6', type: 'lizard_soldier', x: -131.5, z: -63.7, r: 0.41, goldDrop: true },
            { id: 'sv_soldier_7', type: 'lizard_soldier', x: -84.2, z: -47.2, r: 0.08, goldDrop: true },
            { id: 'sv_soldier_8', type: 'lizard_soldier', x: -113.6, z: -39.1, r: 5.26, goldDrop: true },
            { id: 'sv_soldier_9', type: 'lizard_soldier', x: -94.3, z: -58.9, r: 1.63, goldDrop: true },
            { id: 'sv_soldier_10', type: 'lizard_soldier', x: -120.3, z: -55.3, r: 1.47, goldDrop: true },
            { id: 'sv_soldier_11', type: 'lizard_soldier', x: -97.9, z: -75.9, r: 6.25, goldDrop: true },
            { id: 'sv_soldier_12', type: 'lizard_soldier', x: -94.3, z: -48.7, r: 2.95, goldDrop: true },
            { id: 'sv_soldier_13', type: 'lizard_soldier', x: -122.1, z: -64.5, r: 5.25, goldDrop: true },
            { id: 'sv_soldier_14', type: 'lizard_soldier', x: -84.8, z: -37.5, r: 2.99, goldDrop: true },
            { id: 'sv_soldier_15', type: 'lizard_soldier', x: -120.8, z: -46.0, r: 4.01, goldDrop: true },
            // Командиры ящеров
            { id: 'sv_commander_1', type: 'lizard', x: -102.2, z: -41.6, r: 0.95, goldDrop: true },
            { id: 'sv_commander_2', type: 'lizard', x: -131.5, z: -32.4, r: 3.99, goldDrop: true },
            { id: 'sv_commander_3', type: 'lizard', x: -110.5, z: -63.3, r: 5.45, goldDrop: true },
            { id: 'sv_fire_elemental', type: 'fire_elemental', x: -74.0, z: 52.0, r: 3.14 },
            { id: 'sv_stone_elemental', type: 'stone_elemental', x: -84.0, z: 42.0, r: 4.71 },
            { id: 'sv_water_elemental', type: 'water_elemental', x: -74.0, z: 32.0, r: 6.28 },
            { id: 'sv_air_elemental', type: 'air_elemental', x: -64.0, z: 42.0, r: 1.57 },
            // Обычные воздушные элементали дальше Круга стихий, у восточной окраины
            { id: 'sv_air_elemental_1', type: 'air_elemental', x: -96.0, z: 42.0, r: 3.64, rank: 'normal' },
            { id: 'sv_air_elemental_2', type: 'air_elemental', x: -112.0, z: 54.0, r: 5.34, rank: 'normal' },
            { id: 'sv_air_elemental_3', type: 'air_elemental', x: -126.0, z: 38.0, r: 0.76, rank: 'normal' },
            { id: 'sv_air_elemental_4', type: 'air_elemental', x: -116.0, z: 20.0, r: 2.46, rank: 'normal' },
            { id: 'sv_air_elemental_5', type: 'air_elemental', x: -130.0, z: 8.0, r: 4.16, rank: 'normal' },

            // Север: Колючая падь — дикобразы (дальники иглами, не агрессивные), квест sv_porcupines
            { id: 'sv_porcupine_1', type: 'porcupine', x: 46.0, z: -70.0, r: 1.2 },
            { id: 'sv_porcupine_2', type: 'porcupine', x: 54.0, z: -76.0, r: 4.2 },
            { id: 'sv_porcupine_3', type: 'porcupine', x: 66.0, z: -68.0, r: 2.6 },
            { id: 'sv_porcupine_4', type: 'porcupine', x: 72.0, z: -60.0, r: 5.4 },
            { id: 'sv_porcupine_5', type: 'porcupine', x: 80.0, z: -72.0, r: 0.4 },
            { id: 'sv_porcupine_6', type: 'porcupine', x: 64.0, z: -78.0, r: 3.3 },
            { id: 'sv_porcupine_7', type: 'porcupine', x: 58.0, z: -62.0, r: 5.9 },
            // Север: Павианья скала — стая (камни издали, укус вблизи) и вожак, квесты sv_baboons и sv_baboon_alpha (берутся вместе)
            { id: 'sv_baboon_1', type: 'baboon', x: -30.0, z: -66.0, r: 1.0 },
            { id: 'sv_baboon_2', type: 'baboon', x: -22.0, z: -62.0, r: 3.6 },
            { id: 'sv_baboon_3', type: 'baboon', x: -12.0, z: -64.0, r: 5.1 },
            { id: 'sv_baboon_4', type: 'baboon', x: -8.0, z: -68.0, r: 2.2 },
            { id: 'sv_baboon_5', type: 'baboon', x: -26.0, z: -72.0, r: 4.4 },
            { id: 'sv_baboon_6', type: 'baboon', x: -14.0, z: -72.0, r: 0.3 },
            { id: 'sv_baboon_alpha', type: 'baboon_alpha', x: -20.0, z: -70.0, r: 3.14 }
        ],

        pickups: [],

        // Стоянка отшельника, Круг стихий, лагерь ящеров, путевые камни
        props: [
            { id: 'savanna.hermit', prop: 'npc_lizard_hermit', x: 77.0, z: -2.5, r: 3.14 },
            { id: 'savanna.hermit_fire', prop: 'campfire', x: 80.0, z: 0.0, r: 3.14 },
            { id: 'savanna.hermit_hut', prop: 'lizard_tent_small', x: 88.0, z: -5.0, r: 5.33 },
            { id: 'savanna.hermit_rack', prop: 'drying_rack', x: 74.0, z: 5.0, r: 3.44 },
            { id: 'savanna.hermit_stump_1', prop: 'stump', x: 83.5, z: 2.0, r: 3.54 },
            { id: 'savanna.hermit_stump_2', prop: 'stump', x: 76.0, z: 2.0, r: 4.34 },
            { id: 'savanna.hermit_log', prop: 'fallen_log', x: 82.0, z: 5.0, r: 3.74, noObstacle: true, s: 2.4 },
            { id: 'savanna.twinstone_pass', prop: 'twinstone_pass', x: 145.0, z: -10.0, r: 4.71, yFrom: [120.0, -10.0], dy: 0.10 },
            { id: 'savanna.north_pass', prop: 'twinstone_pass', x: 10.0, z: 95.0, r: 3.14, yFrom: [10.0, 70.0], dy: 0.10 },   // северное ущелье в Выжженную землю
            { id: 'savanna.altar_fire', prop: 'elemental_altar_fire', x: -74.0, z: 48.0, r: 3.14 },
            { id: 'savanna.altar_stone', prop: 'elemental_altar_stone', x: -80.0, z: 42.0, r: 4.71 },
            { id: 'savanna.altar_water', prop: 'elemental_altar_water', x: -74.0, z: 36.0, r: 6.28 },
            { id: 'savanna.altar_air', prop: 'elemental_altar_air', x: -68.0, z: 42.0, r: 1.57 },
            { id: 'savanna.obelisk', prop: 'elemental_obelisk', x: -74.0, z: 42.0, r: 3.14 },
            // Врата Храма Стихий: у северного края (передний край z = 87.5, тыл z = 99.5), на полу площадки (flatSpot как у прежних процедурных врат)
            { id: 'savanna.temple_gate', prop: 'runestone_gate', x: -100.0, z: 93.5, r: 0.0, yFrom: [-100.0, 72.0], dy: 0.0 },

            // Центральный узел лагеря ящеров
            { id: 'savanna.lizard_totem', prop: 'lizard_totem', x: -92.0, z: -40.0, r: 3.64 },
            { id: 'savanna.lizard_totem_2', prop: 'lizard_totem_b', x: -118.0, z: -36.0, r: 3.14 },
            { id: 'savanna.lizard_fire', prop: 'campfire', x: -96.0, z: -46.0, r: 3.14 },
            { id: 'savanna.lizard_drum_1', prop: 'lizard_drum', x: -94.0, z: -42.5, r: 3.94 },
            { id: 'savanna.lizard_drum_2', prop: 'lizard_drum_b', x: -99.0, z: -43.5, r: 2.54 },
            { id: 'savanna.bones_1', prop: 'bone_pile_4', x: -98.0, z: -39.5, r: 3.54 },

            // Шатры (разнесены по всему лагерю, до z -80)
            { id: 'savanna.lizard_tent_1', prop: 'lizard_tent', x: -86.0, z: -56.0, r: 5.50 },
            { id: 'savanna.lizard_tent_2', prop: 'lizard_tent', x: -103.0, z: -69.0, r: 5.34 },
            { id: 'savanna.lizard_tent_3', prop: 'lizard_tent', x: -124.0, z: -73.0, r: 0.69 },
            { id: 'savanna.lizard_tent_4', prop: 'lizard_tent', x: -131.0, z: -54.0, r: 1.96 },
            { id: 'savanna.lizard_tent_5', prop: 'lizard_tent', x: -123.0, z: -36.0, r: 2.80 },
            { id: 'savanna.lizard_tent_6', prop: 'lizard_tent', x: -107.0, z: -33.0, r: 2.44 },
            { id: 'savanna.lizard_fire_2', prop: 'campfire', x: -114.0, z: -61.0, r: 3.14 },
            { id: 'savanna.lizard_drum_3', prop: 'lizard_drum', x: -109.0, z: -59.0, r: 1.94 },
            { id: 'savanna.lizard_totem_3', prop: 'lizard_totem', x: -112.0, z: -77.0, r: 0.0 },
            { id: 'savanna.bones_5', prop: 'bone_pile_2', x: -119.0, z: -64.5, r: 2.2 },
            // Север: кости у Павианьей скалы и Колючей пади
            { id: 'savanna.bones_baboon_1', prop: 'bone_pile_3', x: -17.0, z: -76.0, r: 1.9 },
            { id: 'savanna.bones_baboon_2', prop: 'bone_pile_1', x: -28.0, z: -68.5, r: 4.1 },
            { id: 'savanna.bones_porc_1', prop: 'bone_pile_5', x: 70.0, z: -68.0, r: 0.7 },
            { id: 'savanna.log_porc_1', prop: 'fallen_log', x: 50.0, z: -66.0, r: 0.5, noObstacle: true, s: 2.0 },

            // Знамёна
            { id: 'savanna.lizard_banner_1', prop: 'lizard_banner', x: -88.0, z: -36.0, r: 3.14 },
            { id: 'savanna.lizard_banner_2', prop: 'lizard_banner_b', x: -100.0, z: -34.0, r: 3.14 },
            { id: 'savanna.lizard_banner_3', prop: 'lizard_banner', x: -114.0, z: -46.0, r: 4.34 },
            { id: 'savanna.lizard_banner_4', prop: 'lizard_banner_b', x: -120.0, z: -28.0, r: 3.54 },
            { id: 'savanna.lizard_banner_5', prop: 'lizard_banner', x: -134.0, z: -44.0, r: 2.34 },
            { id: 'savanna.lizard_banner_6', prop: 'lizard_banner_b', x: -90.0, z: -74.0, r: 2.40 },
            { id: 'savanna.lizard_banner_7', prop: 'lizard_banner', x: -122.0, z: -80.0, r: 0.40 },

            // Частокол: северное крыло (вход с тропы свободен между x -88 и -97)
            { id: 'savanna.lizard_barricade_n1', prop: 'lizard_barricade', x: -82.0, z: -32.0, r: 3.59 },
            { id: 'savanna.lizard_barricade_n2', prop: 'lizard_barricade_b', x: -87.5, z: -29.5, r: 3.49 },
            { id: 'savanna.lizard_barricade_n3', prop: 'lizard_barricade', x: -105.0, z: -29.0, r: 2.99 },
            { id: 'savanna.lizard_barricade_n4', prop: 'lizard_barricade_b', x: -112.0, z: -28.0, r: 2.94 },
            { id: 'savanna.lizard_barricade_n5', prop: 'lizard_barricade', x: -127.0, z: -26.0, r: 2.84 },
            { id: 'savanna.lizard_barricade_w1', prop: 'lizard_barricade_b', x: -78.0, z: -37.0, r: 4.59 },
            { id: 'savanna.lizard_barricade_w2', prop: 'lizard_barricade', x: -77.0, z: -44.0, r: 4.69 },
            { id: 'savanna.lizard_barricade_w3', prop: 'lizard_barricade_b', x: -78.0, z: -52.0, r: 4.79 },
            { id: 'savanna.lizard_barricade_w4', prop: 'lizard_barricade', x: -78.0, z: -60.0, r: 4.79 },
            { id: 'savanna.lizard_barricade_w5', prop: 'lizard_barricade_b', x: -79.0, z: -68.0, r: 4.90 },
            { id: 'savanna.lizard_barricade_w6', prop: 'lizard_barricade', x: -82.0, z: -75.0, r: 5.50 },
            { id: 'savanna.lizard_barricade_s1', prop: 'lizard_barricade_b', x: -88.0, z: -80.5, r: 6.05 },
            { id: 'savanna.lizard_barricade_s2', prop: 'lizard_barricade', x: -95.0, z: -82.0, r: 6.20 },
            { id: 'savanna.lizard_barricade_s3', prop: 'lizard_barricade_b', x: -110.0, z: -82.5, r: 0.10 },
            { id: 'savanna.lizard_barricade_s4', prop: 'lizard_barricade', x: -117.0, z: -82.0, r: 0.15 },
            { id: 'savanna.lizard_barricade_s5', prop: 'lizard_barricade_b', x: -124.0, z: -81.0, r: 0.30 },
            { id: 'savanna.lizard_barricade_s6', prop: 'lizard_barricade', x: -131.0, z: -78.0, r: 0.55 },
            { id: 'savanna.lizard_barricade_e1', prop: 'lizard_barricade', x: -137.0, z: -70.0, r: 1.20 },
            // ЮЖНЫЙ ПРОХОД свободен между x -97 и -105

            // Кости в других зонах
            { id: 'savanna.bones_2', prop: 'bone_pile_1', x: -20.0, z: 62.0, r: 5.04 },
            { id: 'savanna.bones_3', prop: 'bone_pile_3', x: 8.0, z: 70.0, r: 3.84 },
            { id: 'savanna.bones_4', prop: 'bone_pile_2', x: 100.0, z: 18.0, r: 5.64 }
        ],

        decorations: {
            trees: [
                // Пальмы на пробу (2026-11-18): у стоянки отшельника и у озера, по одной каждого вида
                { id: 'savanna.palm_fan_hermit', x: 88.0, z: 6.0, s: 1.0, r: 0.6, treeType: 'palm_fan' },
                { id: 'savanna.palm_majesty_hermit', x: 72.0, z: -9.0, s: 1.0, r: 2.1, treeType: 'palm_majesty' },
                { id: 'savanna.palm_fan_lake', x: 62.0, z: 12.0, s: 1.0, r: 4.0, treeType: 'palm_fan' },
                { id: 'savanna.palm_majesty_lake', x: 58.0, z: 26.0, s: 1.0, r: 1.3, treeType: 'palm_majesty' }
            ],
            boulders: [],
            shrubs: [
                // Юкка и Golden Green группами у двух озёр; стоянка ящера остаётся свободной.
                { id: 'savanna.golden_yucca_1', x: 12.0, z: -20.0, s: 1.0, r: 1.4, shrubType: 'shrub_golden_yucca' },
                { id: 'savanna.golden_yucca_2', x: 18.0, z: -5.0, s: 1.0, r: 4.2, shrubType: 'shrub_golden_yucca' },
                { id: 'savanna.golden_yucca_3', x: 27.0, z: -16.0, s: 1.0, r: 0.7, shrubType: 'shrub_golden_yucca' },
                { id: 'savanna.golden_yucca_4', x: 9.0, z: -9.0, s: 1.0, r: 2.5, shrubType: 'shrub_golden_yucca' },
                { id: 'savanna.golden_yucca_5', x: 60.0, z: -4.5, s: 1.0, r: 3.3, shrubType: 'shrub_golden_yucca' },
                { id: 'savanna.golden_yucca_6', x: 58.0, z: 18.0, s: 1.0, r: 5.1, shrubType: 'shrub_golden_yucca' },
                { id: 'savanna.golden_yucca_7', x: 37.0, z: 34.0, s: 1.0, r: 0.2, shrubType: 'shrub_golden_yucca' },
                { id: 'savanna.golden_yucca_8', x: 18.0, z: 25.0, s: 1.0, r: 2.5, shrubType: 'shrub_golden_yucca' },
                { id: 'savanna.golden_green_1', x: 7.0, z: -15.0, s: 1.0, r: 2.2, shrubType: 'shrub_golden_green' },
                { id: 'savanna.golden_green_2', x: 22.0, z: -24.0, s: 1.0, r: 0.4, shrubType: 'shrub_golden_green' },
                { id: 'savanna.golden_green_3', x: 30.0, z: -7.0, s: 1.0, r: 3.1, shrubType: 'shrub_golden_green' },
                { id: 'savanna.golden_green_4', x: 17.0, z: -13.0, s: 1.0, r: 1.7, shrubType: 'shrub_golden_green' },
                { id: 'savanna.golden_green_5', x: 59.0, z: 26.0, s: 1.0, r: 0.7, shrubType: 'shrub_golden_green' },
                { id: 'savanna.golden_green_6', x: 57.0, z: 7.0, s: 1.0, r: 4.5, shrubType: 'shrub_golden_green' },
                { id: 'savanna.golden_green_7', x: 30.0, z: 33.0, s: 1.0, r: 2.2, shrubType: 'shrub_golden_green' },
                { id: 'savanna.golden_green_8', x: 10.0, z: 23.0, s: 1.0, r: 5.7, shrubType: 'shrub_golden_green' }
            ],
            ferns: [],
            reeds: [],
            grass: []
        }
    },

    // ------------------------------------------------------------------
    // Долина Забытых Эпох — затерянный мир, где от триаса до мела рядом живут динозавры
    // и драконы. Попасть сюда можно через рунный портал на юге Лесной опушки (x=0, z=74).
    // ------------------------------------------------------------------
    // -------------------------------------------------------------
    // ЛОКАЦИЯ: Морозный хребет (id `frostRidge`)
    // 300×200 м. Заснеженное высокогорье, вечные снега, ледяные перевалы.
    // Соединяет:
    //   - Север (z: -95): Лесная опушка (toForest)
    //   - Запад (x: -146): Выжженная земля (toBurnt)
    //   - Восток (x: 146): Долина Забытых Эпох (toValley)
    // -------------------------------------------------------------
    frostRidge: {
        id: 'frostRidge',
        name: 'Морозный хребет',

        terrain: {
            sizeX: 300,
            sizeZ: 200,
            seed: 8812,
            biome: 'forest',
            groundSet: 'snow',
            waterBody: { type: 'lake', x: 5000.0, z: 5000.0, radius: 10.0, depth: -1.0, beachWidth: 4.0 }, // жидкой воды нет
            segmentsX: 300,
            segmentsZ: 200,
            border: 0,
            baseHeight: 2.2,
            landFloor: 1.1,
            maxWalkH: 999.0,   // горы ходимы (крутые склоны держит порог уклона 0.36); край мира держит глобальный AVELORA_EDGE_MARGIN
            mountainRim: { width: 18.0, height: 7.5 },
            mountainPasses: [],
            westCover: { z: 0.0, cutX: -149.0, cx: -145.0, R: 9.5 },
            eastCover: { z: 0.0, cutX: -149.0, cx: -145.0, R: 9.5 },   // горки и подход у восточного ущелья в Долину (зеркало westCover, оси -x,-z)
            northCover: { x: 0.0, cutZ: -99.0, cz: -95.0, R: 9.5, hRef: [4.0, -77.0] },
            rimDip: [
                { side: 'north', axis: 'x', x: 0.0, k0: 0.85, w: 30.0, cragK: 0.0 },
                { side: 'west', axis: 'z', z: 0.0, k0: 0.85, w: 30.0, cragK: 0.0 },
                { side: 'west', axis: 'z', z: 0.0, k0: 0.85, w: 30.0, cragK: 0.0, flip: true }
            ],
            flatSpots: [
                // Северное ущелье (в Лесную опушку)
                { x: 0.0, z: -80.0, radius: 2.2, blend: 7.0, hFrom: [4.0, -77.0] }, { x: 0.0, z: -86.5, radius: 2.2, blend: 7.0, hFrom: [4.0, -77.0], dh: 0.0 }, { x: 0.0, z: -90.5, radius: 2.2, blend: 5.0, hFrom: [4.0, -77.0], dh: 0.22 }, { x: 0.0, z: -94.0, radius: 2.2, blend: 4.5, hFrom: [4.0, -77.0], dh: 0.6 }, { x: 0.0, z: -97.0, radius: 2.2, blend: 4.5, hFrom: [4.0, -77.0], dh: 0.6 },
                // Площадка под пещеру-логово громил
                { x: 112.0, z: -66.5, radius: 7.0, blend: 6.0 },
                // Стоянка охотника Эйрика: выровненная площадка под юрту, типи и весь лагерь
                { x: -108.0, z: -25.0, radius: 10.0, blend: 6.0 },
                // Западное ущелье (в Выжженную землю)
                { x: -130.0, z: 0.0, radius: 2.2, blend: 2.5, hFrom: [-120.0, 0.0] }, { x: -136.5, z: 0.0, radius: 2.2, blend: 3.0, hFrom: [-120.0, 0.0], dh: 0.00 }, { x: -140.5, z: 0.0, radius: 2.2, blend: 3.5, hFrom: [-120.0, 0.0], dh: 0.22 }, { x: -144.0, z: 0.0, radius: 2.2, blend: 4.0, hFrom: [-120.0, 0.0], dh: 0.60 }, { x: -147.0, z: 0.0, radius: 2.0, blend: 4.5, hFrom: [-120.0, 0.0], dh: 0.60 },
                // Восточное ущелье (в Долину Забытых Эпох)
                { x: 130.0, z: 0.0, radius: 2.2, blend: 2.5, hFrom: [120.0, 0.0] }, { x: 136.5, z: 0.0, radius: 2.2, blend: 3.0, hFrom: [120.0, 0.0], dh: 0.00 }, { x: 140.5, z: 0.0, radius: 2.2, blend: 3.5, hFrom: [120.0, 0.0], dh: 0.22 }, { x: 144.0, z: 0.0, radius: 2.2, blend: 4.0, hFrom: [120.0, 0.0], dh: 0.60 }, { x: 147.0, z: 0.0, radius: 2.0, blend: 4.5, hFrom: [120.0, 0.0], dh: 0.60 }
            ],
            // Замёрзшее озеро к северу от главной тропы: ровный лёд, по нему можно ходить
            iceLake: { x: -34.0, z: -50.0, rx: 25.0, rz: 13.0, depth: 0.30, bank: 0.24 },
            hills: { amplitude: 3.5, inclineX: 0.0, inclineZ: 0.15 },
            paths: [
                // Главная тропа: западное ущелье (первый вход, из Выжженной земли) -> центр -> северное ущелье; ветка на восток
                { type: 'dirt', width: 2.6, thin: true, points: [[0.0, -95.0], [0.0, -60.0], [-20.0, -30.0], [-60.0, -10.0], [-100.0, -5.0], [-146.0, 0.0]] },
                { type: 'dirt', width: 2.6, thin: true, points: [[-20.0, -30.0], [20.0, -20.0], [60.0, -10.0], [100.0, -5.0], [146.0, 0.0]] },
                // Стоянка Эйрика у западного входа
                { type: 'dirt', width: 2.0, thin: true, points: [[-116.0, -2.5], [-113.5, -9.0], [-110.5, -15.0], [-108.0, -20.0]] },
                // Охотничьи тропы: к мамонтам на юг, к медведям на юго-восток, к логову громил на северо-восток
                { type: 'dirt', width: 1.6, thin: true, points: [[-60.0, -10.0], [-56.0, 15.0], [-50.0, 38.0], [-48.0, 52.0]] },
                { type: 'dirt', width: 1.6, thin: true, points: [[60.0, -10.0], [72.0, 14.0], [86.0, 36.0], [94.0, 48.0]] },
                { type: 'dirt', width: 1.6, thin: true, points: [[60.0, -10.0], [74.0, -26.0], [88.0, -40.0]] },
                { type: 'dirt', width: 1.6, thin: true, points: [[-44.0, -18.0], [-40.0, -27.0], [-37.0, -34.0]] }   // к озеру
            ]
        },

        atmosphere: { sky: 0xd8e6f2, skyTop: 0x4a7eb5, fogColor: 0xcfe0ee, fogDensity: 0.0055 },
        lighting: { hemiSky: 0xebf4ff, hemiGround: 0x8aa2b8, hemiIntensity: 1.6, sunColor: 0xfff8f0, sunIntensity: 1.15 },
        cameraAngle: 0.0,
        weather: { type: 'snow', density: 1.0, fall: 1.5, wind: [1.8, 0.6], drift: true },   // снегопад и позёмка (js/weather.js)
        noFerns: [{ x: 0.0, z: 0.0, rx: 220.0, rz: 160.0 }],   // в снегу папоротники не растут (их сажает группа rocks)

        spawns: {
            default:    { x: 0.0, z: -78.0, r: Math.PI },
            fromForest: { x: 0.0, z: -78.0, r: Math.PI },
            fromBurnt:  { x: -128.0, z: 0.0, r: -Math.PI / 2 },
            fromValley: { x: 128.0, z: 0.0, r: Math.PI / 2 },
            fromHollow: { x: 104.8, z: -58.8, r: -0.75 }      // выход из логова: перед пещерой, лицом от входа
        },

        exits: [
            // Пещера на северо-востоке: вход в подземелье «Логово Хозяина хребта»
            { id: 'toHollow', x: 107.1, z: -61.2, radius: 1.5, height: 2.6, noRing: true, color: 0x6e8fff, to: 'frostHollow', spawn: 'entrance', label: 'Логово Хозяина хребта', minLevel: 22 },
            // Северный проход в Лесную опушку
            { id: 'toForest', x: 0.0, z: -96.0, radius: 2.0, to: 'forestEdge', spawn: 'fromFrost', label: 'Лесная опушка', color: 0xcfe8ff, height: 5.0, track: true, noRing: true, r: Math.PI, fog: { w: 3.4, h: 7.0, dz: 0.5, from: 6.5, n: 1, density: 0.25, color: 0x9bc2a4 } },
            // Западный проход в Выжженную землю
            { id: 'toBurnt', x: -146.0, z: 0.0, radius: 2.0, to: 'burntLands', spawn: 'fromFrost', label: 'Выжженная земля', color: 0xffc9a0, height: 5.0, track: true, noRing: true, r: -Math.PI / 2, fog: { w: 3.4, h: 7.0, dz: 0.5, from: 6.5, n: 1, density: 0.2, color: 0xcbb3a4 } },
            // Восточный проход в Долину Забытых Эпох
            { id: 'toValley', x: 146.0, z: 0.0, radius: 2.0, to: 'primevalValley', spawn: 'fromFrost', label: 'Долина Забытых Эпох', color: 0x8fe3c0, height: 5.0, track: true, noRing: true, r: Math.PI / 2, fog: { w: 3.4, h: 7.0, dz: 0.5, from: 6.5, n: 1, density: 0.2, color: 0xb4c2cc }, minLevel: 25 }
        ],

        clearings: [
            { x: 0.0, z: -84.0, radius: 9.0 },
            { x: 0.0, z: -93.0, radius: 8.0 },
            { x: -130.0, z: 0.0, radius: 9.0 },
            { x: 130.0, z: 0.0, radius: 9.0 },
            { x: -108.0, z: -22.0, radius: 11.0 },   // стоянка Эйрика
            { x: 31.0, z: -6.0, radius: 15.0 },     // круг Безмолвных стражей: без деревьев
            { x: 112.0, z: -66.5, radius: 9.0 },     // пещера
            // замёрзшее озеро: без деревьев и камней на льду
            { x: -50.0, z: -50.0, radius: 13.5 }, { x: -34.0, z: -50.0, radius: 14.0 }, { x: -18.0, z: -50.0, radius: 13.5 }
        ],

        groups: [
            // Хвойный лес: вечнозелёные ели со снегом вдоль горных склонов и хребтов
            // Северо-западный склон (между северным ущельем и западным)
            { id: 'fr_forest_nw_1', type: 'forest', x: -65.0, z: -68.0, rx: 42.0, rz: 16.0, count: 24, spacing: 8.0, treeType: 'evergreen', scaleMin: 0.85, scaleMax: 1.35, undergrowth: false, seed: 3101 },
            { id: 'fr_forest_nw_2', type: 'forest', x: -110.0, z: -50.0, rx: 25.0, rz: 22.0, count: 18, spacing: 8.0, treeType: 'evergreen', scaleMin: 0.85, scaleMax: 1.35, undergrowth: false, seed: 3102 },

            // Северо-восточный склон (между северным ущельем и восточным)
            { id: 'fr_forest_ne_1', type: 'forest', x: 65.0, z: -68.0, rx: 42.0, rz: 16.0, count: 24, spacing: 8.0, treeType: 'evergreen', scaleMin: 0.85, scaleMax: 1.35, undergrowth: false, seed: 3103 },
            { id: 'fr_forest_ne_2', type: 'forest', x: 111.7, z: -47.2, rx: 25.0, rz: 22.0, count: 18, spacing: 8.0, treeType: 'evergreen', scaleMin: 0.85, scaleMax: 1.35, undergrowth: false, seed: 3104 },

            // Западная горная стена к югу от западного прохода
            { id: 'fr_forest_sw', type: 'forest', x: -118.0, z: 45.0, rx: 22.0, rz: 34.0, count: 22, spacing: 8.5, treeType: 'evergreen', scaleMin: 0.85, scaleMax: 1.35, undergrowth: false, seed: 3105 },

            // Восточная горная стена к югу от восточного прохода
            { id: 'fr_forest_se', type: 'forest', x: 118.0, z: 45.0, rx: 22.0, rz: 34.0, count: 22, spacing: 8.5, treeType: 'evergreen', scaleMin: 0.85, scaleMax: 1.35, undergrowth: false, seed: 3106 },

            // Южная горная стена (задний план хребта)
            { id: 'fr_forest_s_1', type: 'forest', x: -50.0, z: 76.0, rx: 45.0, rz: 14.0, count: 26, spacing: 8.0, treeType: 'evergreen', scaleMin: 0.85, scaleMax: 1.35, undergrowth: false, seed: 3107 },
            { id: 'fr_forest_s_2', type: 'forest', x: 50.0, z: 76.0, rx: 45.0, rz: 14.0, count: 26, spacing: 8.0, treeType: 'evergreen', scaleMin: 0.85, scaleMax: 1.35, undergrowth: false, seed: 3108 },

            // Одиночные рощицы в центре у подножия холмов
            { id: 'fr_forest_mid_w', type: 'forest', x: -28.0, z: -12.0, rx: 14.0, rz: 14.0, count: 8, spacing: 8.0, treeType: 'evergreen', scaleMin: 0.85, scaleMax: 1.35, undergrowth: false, seed: 3109 },
            { id: 'fr_forest_mid_e', type: 'forest', x: 8.0, z: 14.0, rx: 12.0, rz: 10.0, count: 8, spacing: 8.0, treeType: 'evergreen', scaleMin: 0.85, scaleMax: 1.35, undergrowth: false, seed: 3110 },

            // Скальные валуны со снегом по хребту
            { id: 'fr_rocks_nw', type: 'rocks', x: -80.0, z: -40.0, radius: 9.0, count: 5, scaleMin: 1.1, scaleMax: 2.2, seed: 3201 },
            { id: 'fr_rocks_ne', type: 'rocks', x: 80.0, z: -40.0, radius: 9.0, count: 5, scaleMin: 1.1, scaleMax: 2.2, seed: 3202 },
            { id: 'fr_rocks_sw', type: 'rocks', x: -60.0, z: 35.0, radius: 8.0, count: 4, scaleMin: 1.0, scaleMax: 2.0, seed: 3203 },
            { id: 'fr_rocks_se', type: 'rocks', x: 60.0, z: 35.0, radius: 8.0, count: 4, scaleMin: 1.0, scaleMax: 2.0, seed: 3204 },
            { id: 'fr_rocks_c', type: 'rocks', x: 0.0, z: 10.0, radius: 7.0, count: 3, scaleMin: 1.0, scaleMax: 1.8, seed: 3205 },

            // Рощицы и камни по зонам зверей
            { id: 'fr_grove_wolves', type: 'forest', x: -84.0, z: 22.0, rx: 12.0, rz: 10.0, count: 8, spacing: 7.0, treeType: 'evergreen', scaleMin: 0.8, scaleMax: 1.25, undergrowth: false, seed: 3301 },
            { id: 'fr_grove_ox', type: 'forest', x: -78.0, z: -58.0, rx: 11.0, rz: 9.0, count: 6, spacing: 7.5, treeType: 'evergreen', scaleMin: 0.8, scaleMax: 1.25, undergrowth: false, seed: 3302 },
            { id: 'fr_grove_fang', type: 'forest', x: -4.0, z: 36.0, rx: 12.0, rz: 10.0, count: 8, spacing: 7.0, treeType: 'evergreen', scaleMin: 0.8, scaleMax: 1.3, undergrowth: false, seed: 3303 },
            { id: 'fr_grove_tiger', type: 'forest', x: 62.0, z: 26.0, rx: 12.0, rz: 10.0, count: 8, spacing: 7.0, treeType: 'evergreen', scaleMin: 0.8, scaleMax: 1.3, undergrowth: false, seed: 3304 },
            { id: 'fr_grove_ne', type: 'forest', x: 80.0, z: -18.0, rx: 10.0, rz: 9.0, count: 6, spacing: 7.5, treeType: 'evergreen', scaleMin: 0.8, scaleMax: 1.25, undergrowth: false, seed: 3305 },
            { id: 'fr_grove_n', type: 'forest', x: 14.0, z: -46.0, rx: 11.0, rz: 9.0, count: 7, spacing: 7.0, treeType: 'evergreen', scaleMin: 0.8, scaleMax: 1.25, undergrowth: false, seed: 3306 },
            { id: 'fr_grove_e', type: 'forest', x: 112.0, z: 18.0, rx: 10.0, rz: 9.0, count: 6, spacing: 7.5, treeType: 'evergreen', scaleMin: 0.8, scaleMax: 1.25, undergrowth: false, seed: 3307 },
            { id: 'fr_grove_mam', type: 'forest', x: -22.0, z: 62.0, rx: 10.0, rz: 8.0, count: 6, spacing: 7.5, treeType: 'evergreen', scaleMin: 0.9, scaleMax: 1.35, undergrowth: false, seed: 3308 },
            { id: 'fr_rocks_wolves', type: 'rocks', x: -102.0, z: 38.0, radius: 7.0, count: 4, scaleMin: 1.0, scaleMax: 2.0, seed: 3401 },
            { id: 'fr_rocks_brutes', type: 'rocks', x: 95.2, z: -49.4, radius: 12.0, count: 7, scaleMin: 1.3, scaleMax: 2.8, seed: 3402 },
            { id: 'fr_rocks_bears', type: 'rocks', x: 108.0, z: 60.0, radius: 9.0, count: 5, scaleMin: 1.1, scaleMax: 2.4, seed: 3403 },
            { id: 'fr_rocks_fang', type: 'rocks', x: -14.0, z: 14.0, radius: 7.0, count: 4, scaleMin: 1.0, scaleMax: 2.0, seed: 3404 },
            { id: 'fr_rocks_tiger', type: 'rocks', x: 52.0, z: 4.0, radius: 7.0, count: 4, scaleMin: 1.0, scaleMax: 2.0, seed: 3405 },
            { id: 'fr_rocks_rhino', type: 'rocks', x: 36.0, z: 74.0, radius: 7.0, count: 4, scaleMin: 1.0, scaleMax: 2.0, seed: 3406 },
            { id: 'fr_rocks_spiders', type: 'rocks', x: -114.0, z: 64.0, radius: 9.0, count: 5, scaleMin: 1.0, scaleMax: 2.2, seed: 3407 }
        ],

        props: [
            // Скальные арки ущелий
            { id: 'frostRidge.north_pass', prop: 'twinstone_pass', x: 0.0, z: -95.0, r: 0.0, yFrom: [4.0, -77.0], dy: 0.10, snow: true },
            { id: 'frostRidge.west_pass', prop: 'twinstone_pass', x: -145.0, z: 0.0, r: Math.PI / 2, yFrom: [-120.0, 0.0], dy: 0.10, snow: true },
            { id: 'frostRidge.east_pass', prop: 'twinstone_pass', x: 145.0, z: 0.0, r: 4.71, yFrom: [120.0, 0.0], dy: 0.10, snow: true },

            // Стоянка Эйрика у западного входа (первое, что видит герой, придя из Выжженной земли)
            { id: 'frostRidge.hunter_tent', prop: 'hide_yurt', x: -113.0, z: -25.5, r: 0.94, snow: 0.8 },
            { id: 'frostRidge.hunter_tent_2', prop: 'hide_tipi', x: -103.0, z: -28.5, r: -0.55, snow: 0.3 },
            { id: 'frostRidge.hunter_fire', prop: 'campfire', x: -107.5, z: -21.5, r: 0.0, s: 1.2 },
            { id: 'frostRidge.hunter_log', prop: 'fallen_log', x: -105.2, z: -19.6, r: 2.3, s: 1.8, snow: true },
            { id: 'frostRidge.hunter_log_2', prop: 'fallen_log', x: -110.2, z: -19.8, r: 0.9, s: 1.6, snow: true },
            { id: 'frostRidge.hunter_rack', prop: 'drying_rack', x: -114.0, z: -18.5, r: 0.5, snow: true },
            { id: 'frostRidge.hunter_rack_2', prop: 'drying_rack', x: -101.5, z: -23.0, r: 2.2, snow: true },
            { id: 'frostRidge.hunter_bones', prop: 'bone_pile_2', x: -115.5, z: -28.5, r: 1.2, snow: true },
            { id: 'frostRidge.hunter', prop: 'npc_frost_hunter', x: -108.2, z: -24.6, r: 0.15 },
            // Кости у логов хищников
            { id: 'frostRidge.bones_wolf_1', prop: 'bone_pile_1', x: -99.0, z: 33.0, r: 0.7, snow: true },
            { id: 'frostRidge.bones_wolf_2', prop: 'bone_pile_3', x: -90.0, z: 37.0, r: 2.9, snow: true },
            { id: 'frostRidge.bones_fang_1', prop: 'bone_pile_4', x: -18.0, z: 18.0, r: 1.9, snow: true },
            { id: 'frostRidge.bones_fang_2', prop: 'bone_pile_2', x: -30.0, z: 27.0, r: 4.4, snow: true },
            { id: 'frostRidge.bones_bear_1', prop: 'bone_pile_5', x: 103.0, z: 57.0, r: 0.3, snow: true },
            { id: 'frostRidge.bones_bear_2', prop: 'bone_pile_1', x: 92.0, z: 62.0, r: 3.6, snow: true },
            { id: 'frostRidge.bones_brute_1', prop: 'bone_pile_4', x: 100.0, z: -54.0, r: 1.1, snow: true },
            { id: 'frostRidge.bones_brute_2', prop: 'bone_pile_5', x: 108.0, z: -50.0, r: 2.6, snow: true },
            { id: 'frostRidge.bones_brute_3', prop: 'bone_pile_3', x: 102.0, z: -64.0, r: 4.9, snow: true },
            { id: 'frostRidge.bones_brute_4', prop: 'bone_pile_2', x: 96.0, z: -62.0, r: 5.8, snow: true },
            // Логово громил: пещера в скалах (вход смотрит на стаю), трофейный скелет
            { id: 'frostRidge.brute_cave', prop: 'frost_cave', x: 112.0, z: -66.5, r: -0.75, snow: 0.9 },
            { id: 'frostRidge.skeleton_den', prop: 'mammoth_skeleton', x: 80.0, z: -35.0, r: 2.2, snow: 0.7 },
            // Шаман Ульфгар рядом с кругом стражей (снаружи; портал portal_frost выводит в центр круга)
            { id: 'frostRidge.shaman', prop: 'npc_frost_shaman', x: 40.5, z: -3.0, r: -1.75 },
            // Скелет мамонта у охотничьей тропы на юг
            { id: 'frostRidge.skeleton_trail', prop: 'mammoth_skeleton', x: -45.0, z: 28.0, r: 0.5, snow: 0.7 },
            // Безмолвные стражи: круг менгиров на холме в центре хребта (ориентир)
            { id: 'frostRidge.sentinel_1', prop: 'sentinel_stone_1', x: 31.3, z: 0.4, r: 2.39, s: 1.01, snow: 0.8 },
            { id: 'frostRidge.sentinel_2', prop: 'sentinel_stone_3', x: 35.8, z: -3.0, r: 1.04, s: 1.18, snow: 0.8 },
            { id: 'frostRidge.sentinel_3', prop: 'sentinel_stone_4', x: 35.9, z: -8.7, r: 3.63, s: 1.12, snow: 0.8 },
            { id: 'frostRidge.sentinel_4', prop: 'sentinel_stone_2', x: 31.6, z: -12.3, r: 3.47, s: 1.05, snow: 0.8 },
            { id: 'frostRidge.sentinel_5', prop: 'sentinel_stone_5', x: 26.1, z: -11.2, r: 4.59, s: 1.09, snow: 0.8 },
            { id: 'frostRidge.sentinel_6', prop: 'sentinel_stone_3', x: 23.5, z: -6.2, r: 4.91, s: 1.12, snow: 0.8 },
            { id: 'frostRidge.sentinel_7', prop: 'sentinel_stone_1', x: 25.8, z: -1.0, r: 5.27, s: 1.06, snow: 0.8 },
            // Гнездо пауков: глыбы и кости
            { id: 'frostRidge.spider_ice_1', prop: 'ice_shard_1', x: -119.0, z: 55.0, r: 0.8, s: 1.2, snow: 0.45 },
            { id: 'frostRidge.spider_ice_2', prop: 'ice_shard_5', x: -104.0, z: 67.0, r: 3.1, s: 1.1, snow: 0.45 },
            { id: 'frostRidge.spider_ice_3', prop: 'ice_shard_3', x: -121.0, z: 69.0, r: 5.0, s: 1.0, snow: 0.45 },
            { id: 'frostRidge.spider_bones', prop: 'bone_pile_3', x: -107.0, z: 53.0, r: 2.0, snow: true },
            // Замёрзшее озеро: торосы по берегу и вмёрзшие в лёд
            { id: 'frostRidge.lake_ice_1', prop: 'ice_shard_6', x: -5.5, z: -45.4, r: 4.99, s: 1.37, snow: 0.45 },
            { id: 'frostRidge.lake_ice_2', prop: 'ice_shard_1', x: -23.1, z: -35.4, r: 5.28, s: 1.29, snow: 0.45 },
            { id: 'frostRidge.lake_ice_3', prop: 'ice_shard_1', x: -46.0, z: -36.3, r: 5.66, s: 0.96, snow: 0.45 },
            { id: 'frostRidge.lake_ice_4', prop: 'ice_shard_4', x: -62.6, z: -46.3, r: 2.39, s: 0.95, snow: 0.45 },
            { id: 'frostRidge.lake_ice_5', prop: 'ice_shard_4', x: -58.5, z: -58.0, r: 2.56, s: 0.99, snow: 0.45 },
            { id: 'frostRidge.lake_ice_6', prop: 'ice_shard_7', x: -37.4, z: -65.7, r: 1.00, s: 1.30, snow: 0.45 },
            { id: 'frostRidge.lake_ice_7', prop: 'ice_shard_8', x: -13.7, z: -60.5, r: 0.80, s: 0.90, snow: 0.45 },
            { id: 'frostRidge.lake_ice_c1', prop: 'ice_shard_5', x: -40.0, z: -52.0, r: 1.10, s: 1.30, snow: 0.3 },
            { id: 'frostRidge.lake_ice_c2', prop: 'ice_shard_8', x: -37.5, z: -53.5, r: 4.00, s: 1.10, snow: 0.3 },
            // Ледяные глыбы: у ущелий, логова, медведей и вдоль троп
            { id: 'frostRidge.ice_1', prop: 'ice_shard_2', x: -122.6, z: 17.2, r: 1.60, s: 1.10, snow: 0.45 },
            { id: 'frostRidge.ice_2', prop: 'ice_shard_4', x: -117.5, z: 11.2, r: 0.59, s: 0.86, snow: 0.45 },
            { id: 'frostRidge.ice_3', prop: 'ice_shard_1', x: -124.2, z: 12.4, r: 4.37, s: 0.98, snow: 0.45 },
            { id: 'frostRidge.ice_4', prop: 'ice_shard_1', x: -118.5, z: -8.0, r: 0.58, s: 1.03, snow: 0.45 },
            { id: 'frostRidge.ice_5', prop: 'ice_shard_5', x: -119.0, z: -13.9, r: 1.58, s: 0.96, snow: 0.45 },
            { id: 'frostRidge.ice_7', prop: 'ice_shard_8', x: 125.3, z: -56.4, r: 1.63, s: 0.97, snow: 0.45 },
            { id: 'frostRidge.ice_8', prop: 'ice_shard_8', x: 117.7, z: -60.2, r: 2.49, s: 1.28, snow: 0.45 },
            { id: 'frostRidge.ice_9', prop: 'ice_shard_7', x: 116.7, z: -56.9, r: 4.66, s: 1.19, snow: 0.45 },
            { id: 'frostRidge.ice_10', prop: 'ice_shard_7', x: 91.4, z: -35.8, r: 3.01, s: 0.90, snow: 0.45 },
            { id: 'frostRidge.ice_13', prop: 'ice_shard_1', x: 112.7, z: 53.9, r: 5.28, s: 1.24, snow: 0.45 },
            { id: 'frostRidge.ice_14', prop: 'ice_shard_3', x: 114.9, z: 48.7, r: 0.71, s: 1.08, snow: 0.45 },
            { id: 'frostRidge.ice_15', prop: 'ice_shard_4', x: 113.3, z: 43.1, r: 0.08, s: 0.96, snow: 0.45 },
            { id: 'frostRidge.ice_17', prop: 'ice_shard_8', x: 85.3, z: 70.3, r: 4.79, s: 0.87, snow: 0.45 },
            { id: 'frostRidge.ice_18', prop: 'ice_shard_6', x: 87.7, z: 65.4, r: 2.01, s: 0.86, snow: 0.45 },
            { id: 'frostRidge.ice_19', prop: 'ice_shard_7', x: 81.8, z: 64.7, r: 5.72, s: 1.12, snow: 0.45 },
            { id: 'frostRidge.ice_20', prop: 'ice_shard_1', x: -60.5, z: -71.1, r: 0.45, s: 1.12, snow: 0.45 },
            { id: 'frostRidge.ice_22', prop: 'ice_shard_7', x: -61.6, z: -76.2, r: 0.37, s: 1.13, snow: 0.45 },
            { id: 'frostRidge.ice_23', prop: 'ice_shard_3', x: 8.9, z: -66.2, r: 1.21, s: 0.87, snow: 0.45 },
            { id: 'frostRidge.ice_24', prop: 'ice_shard_4', x: 11.3, z: -73.3, r: 2.52, s: 0.87, snow: 0.45 },
            { id: 'frostRidge.ice_25', prop: 'ice_shard_3', x: 65.9, z: -31.5, r: 1.17, s: 1.19, snow: 0.45 },
            { id: 'frostRidge.ice_26', prop: 'ice_shard_2', x: 66.4, z: -36.7, r: 2.10, s: 1.32, snow: 0.45 },
            { id: 'frostRidge.ice_27', prop: 'ice_shard_1', x: -73.8, z: 61.3, r: 1.29, s: 1.26, snow: 0.45 },
            { id: 'frostRidge.ice_28', prop: 'ice_shard_3', x: -71.4, z: 55.0, r: 0.22, s: 1.10, snow: 0.45 },
            { id: 'frostRidge.ice_29', prop: 'ice_shard_6', x: -76.8, z: 54.1, r: 0.28, s: 1.28, snow: 0.45 },
            { id: 'frostRidge.ice_30', prop: 'ice_shard_8', x: 123.9, z: 14.9, r: 2.84, s: 1.28, snow: 0.45 },
            { id: 'frostRidge.ice_31', prop: 'ice_shard_8', x: 125.1, z: 8.6, r: 3.96, s: 1.25, snow: 0.45 },
            { id: 'frostRidge.ice_32', prop: 'ice_shard_6', x: -6.1, z: -4.8, r: 0.90, s: 0.86, snow: 0.45 },
            { id: 'frostRidge.ice_33', prop: 'ice_shard_8', x: -5.7, z: -10.2, r: 4.34, s: 1.15, snow: 0.45 }
        ],

        creatures: [
            // Северные волки: стая у западного входа (-95, 30) и вторая у северного (30, -58)
            { id: 'fr_wolf_1', type: 'frost_wolf', x: -95.3, z: 38.0, r: 5.80, level: 19 },
            { id: 'fr_wolf_2', type: 'frost_wolf', x: -88.4, z: 34.1, r: 3.69, level: 19 },
            { id: 'fr_wolf_3', type: 'frost_wolf', x: -87.6, z: 27.7, r: 3.96, level: 20 },
            { id: 'fr_wolf_4', type: 'frost_wolf', x: -96.2, z: 24.2, r: 1.91, level: 19 },
            { id: 'fr_wolf_5', type: 'frost_wolf', x: -101.3, z: 23.4, r: 4.35, level: 19 },
            { id: 'fr_wolf_6', type: 'frost_wolf', x: -104.7, z: 32.0, r: 6.06, level: 20 },
            { id: 'fr_wolf_alpha', type: 'frost_wolf_alpha', x: -96.0, z: 31.0, r: 0.60, level: 21 },
            { id: 'fr_wolf_n_1', type: 'frost_wolf', x: 29.9, z: -50.4, r: 4.19, level: 20 },
            { id: 'fr_wolf_n_2', type: 'frost_wolf', x: 34.2, z: -55.3, r: 2.35, level: 20 },
            { id: 'fr_wolf_n_3', type: 'frost_wolf', x: 35.8, z: -63.8, r: 4.34, level: 21 },
            { id: 'fr_wolf_n_4', type: 'frost_wolf', x: 25.4, z: -63.5, r: 4.15, level: 20 },
            { id: 'fr_wolf_n_5', type: 'frost_wolf', x: 23.3, z: -57.6, r: 1.02, level: 20 },
            // Стадо овцебыков на равнине к северу от тропы (-68, -42)
            { id: 'fr_musk_ox_1', type: 'musk_ox', x: -69.9, z: -31.0, r: 4.30, level: 20 },
            { id: 'fr_musk_ox_2', type: 'musk_ox', x: -60.1, z: -39.7, r: 1.45, level: 20 },
            { id: 'fr_musk_ox_3', type: 'musk_ox', x: -59.9, z: -44.3, r: 4.61, level: 21 },
            { id: 'fr_musk_ox_4', type: 'musk_ox', x: -65.4, z: -51.9, r: 1.34, level: 20 },
            { id: 'fr_musk_ox_5', type: 'musk_ox', x: -75.6, z: -48.0, r: 5.26, level: 20 },
            { id: 'fr_musk_ox_6', type: 'musk_ox', x: -74.0, z: -37.9, r: 1.73, level: 21 },
            // Морозные совы над северо-западным ельником (-62, -68)
            { id: 'fr_owl_1', type: 'frostwing_owl', x: -64.6, z: -58.8, r: 4.09, level: 21 },
            { id: 'fr_owl_2', type: 'frostwing_owl', x: -54.6, z: -68.0, r: 1.61, level: 21 },
            { id: 'fr_owl_3', type: 'frostwing_owl', x: -57.8, z: -76.3, r: 1.90, level: 22 },
            { id: 'fr_owl_4', type: 'frostwing_owl', x: -67.5, z: -73.8, r: 4.88, level: 21 },
            { id: 'fr_owl_5', type: 'frostwing_owl', x: -69.1, z: -67.7, r: 5.66, level: 21 },
            // Саблезубы в центре, к югу от тропы (-22, 22)
            { id: 'fr_frostfang_1', type: 'frostfang', x: -19.7, z: 28.8, r: 4.62, level: 22 },
            { id: 'fr_frostfang_2', type: 'frostfang', x: -12.7, z: 30.9, r: 0.11, level: 22 },
            { id: 'fr_frostfang_3', type: 'frostfang', x: -14.2, z: 14.1, r: 5.38, level: 23 },
            { id: 'fr_frostfang_4', type: 'frostfang', x: -24.9, z: 14.0, r: 2.12, level: 22 },
            { id: 'fr_frostfang_5', type: 'frostfang', x: -30.2, z: 18.8, r: 1.65, level: 22 },
            { id: 'fr_frostfang_6', type: 'frostfang', x: -33.5, z: 26.0, r: 5.49, level: 23 },
            // Снежные тигры на восточных холмах (48, 12)
            { id: 'fr_snow_tiger_1', type: 'snow_tiger', x: 47.0, z: 21.9, r: 2.62, level: 22 },
            { id: 'fr_snow_tiger_2', type: 'snow_tiger', x: 57.0, z: 15.3, r: 4.13, level: 23 },
            { id: 'fr_snow_tiger_3', type: 'snow_tiger', x: 55.8, z: 4.4, r: 0.06, level: 23 },
            { id: 'fr_snow_tiger_4', type: 'snow_tiger', x: 66.0, z: 8.0, r: 0.89, level: 22 },
            { id: 'fr_snow_tiger_5', type: 'snow_tiger', x: 40.1, z: 16.2, r: 4.96, level: 23 },
            // Стадо мамонтов на южном склоне (-48, 60)
            { id: 'fr_mammoth_1', type: 'snowbound_mammoth', x: -47.8, z: 72.8, r: 6.03, level: 24 },
            { id: 'fr_mammoth_2', type: 'snowbound_mammoth', x: -35.6, z: 61.8, r: 4.42, level: 24 },
            { id: 'fr_mammoth_3', type: 'snowbound_mammoth', x: -48.9, z: 51.7, r: 0.17, level: 24 },
            { id: 'fr_mammoth_4', type: 'snowbound_mammoth', x: -60.4, z: 59.0, r: 1.58, level: 24 },
            // Шерстистые носороги на юге (28, 66)
            { id: 'fr_woolly_rhino_1', type: 'woolly_rhino', x: 25.9, z: 75.1, r: 2.10, level: 23 },
            { id: 'fr_woolly_rhino_2', type: 'woolly_rhino', x: 36.1, z: 63.4, r: 3.10, level: 24 },
            { id: 'fr_woolly_rhino_3', type: 'woolly_rhino', x: 20.9, z: 61.7, r: 1.66, level: 23 },
            // Полярные медведи на юго-востоке (98, 54)
            { id: 'fr_polar_bear_1', type: 'polar_bear', x: 99.5, z: 65.7, r: 3.27, level: 24 },
            { id: 'fr_polar_bear_2', type: 'polar_bear', x: 107.0, z: 56.8, r: 6.26, level: 24 },
            { id: 'fr_polar_bear_3', type: 'polar_bear', x: 103.6, z: 48.3, r: 1.64, level: 25 },
            { id: 'fr_polar_bear_4', type: 'polar_bear', x: 94.0, z: 45.9, r: 1.68, level: 24 },
            { id: 'fr_polar_bear_5', type: 'polar_bear', x: 89.0, z: 54.4, r: 1.95, level: 24 },
            // Гнездо ледяных пауков на юго-западе (-112, 60)
            { id: 'fr_ice_spider_1', type: 'ice_spider', x: -113.5, z: 67.3, r: 3.99, level: 21 },
            { id: 'fr_ice_spider_2', type: 'ice_spider', x: -107.6, z: 62.6, r: 4.98, level: 21 },
            { id: 'fr_ice_spider_3', type: 'ice_spider', x: -107.0, z: 55.7, r: 3.17, level: 22 },
            { id: 'fr_ice_spider_4', type: 'ice_spider', x: -111.4, z: 56.0, r: 2.33, level: 21 },
            { id: 'fr_ice_spider_5', type: 'ice_spider', x: -115.9, z: 58.0, r: 4.98, level: 21 },
            { id: 'fr_ice_spider_6', type: 'ice_spider', x: -116.8, z: 61.8, r: 0.27, level: 22 },
            // Шаманы йети: по одному в группах племени
            { id: 'fr_yeti_shaman_1', type: 'frost_yeti_shaman', x: 89.0, z: -63.0, r: 1.25, level: 24, goldDrop: true },
            { id: 'fr_yeti_shaman_2', type: 'frost_yeti_shaman', x: 100.1, z: -45.6, r: 2.67, level: 24, goldDrop: true },
            { id: 'fr_yeti_shaman_3', type: 'frost_yeti_shaman', x: 118.4, z: -41.6, r: 1.49, level: 24, goldDrop: true },
            { id: 'fr_yeti_shaman_4', type: 'frost_yeti_shaman', x: 128.9, z: -68.2, r: 3.36, level: 24, goldDrop: true },
            { id: 'fr_yeti_shaman_5', type: 'frost_yeti_shaman', x: 113.3, z: -76.4, r: 5.89, level: 24, goldDrop: true },
            { id: 'fr_yeti_shaman_6', type: 'frost_yeti_shaman', x: 80.4, z: -76.2, r: 3.28, level: 24, goldDrop: true },
            { id: 'fr_yeti_shaman_7', type: 'frost_yeti_shaman', x: 91.6, z: -56.3, r: 4.61, level: 24, goldDrop: true },
            // Племя йети на северо-востоке: рядовые группами по скалам до краёв локации, 4 громилы-командира (босс будет в подземелье за пещерой)
            { id: 'fr_brute_1', type: 'frostfang_brute', x: 92.0, z: -45.0, r: 5.02, level: 25 },
            { id: 'fr_brute_2', type: 'frostfang_brute', x: 92.0, z: -50.0, r: 2.05, level: 25 },
            { id: 'fr_brute_3', type: 'frostfang_brute', x: 121.0, z: -52.0, r: 1.51, level: 25 },
            { id: 'fr_brute_4', type: 'frostfang_brute', x: 96.0, z: -70.0, r: 5.17, level: 25 },
            { id: 'fr_yeti_1', type: 'frost_yeti', x: 87.1, z: -58.5, r: 3.50, level: 23, goldDrop: true },
            { id: 'fr_yeti_2', type: 'frost_yeti', x: 82.0, z: -64.4, r: 3.96, level: 24, goldDrop: true },
            { id: 'fr_yeti_3', type: 'frost_yeti', x: 86.2, z: -67.2, r: 0.48, level: 23, goldDrop: true },
            { id: 'fr_yeti_4', type: 'frost_yeti', x: 94.1, z: -40.3, r: 4.65, level: 23, goldDrop: true },
            { id: 'fr_yeti_5', type: 'frost_yeti', x: 102.6, z: -40.2, r: 0.50, level: 24, goldDrop: true },
            { id: 'fr_yeti_6', type: 'frost_yeti', x: 104.4, z: -45.3, r: 0.22, level: 23, goldDrop: true },
            { id: 'fr_yeti_7', type: 'frost_yeti', x: 124.1, z: -42.7, r: 2.25, level: 23, goldDrop: true },
            { id: 'fr_yeti_8', type: 'frost_yeti', x: 123.8, z: -37.0, r: 6.19, level: 24, goldDrop: true },
            { id: 'fr_yeti_9', type: 'frost_yeti', x: 118.5, z: -36.3, r: 5.80, level: 23, goldDrop: true },
            { id: 'fr_yeti_10', type: 'frost_yeti', x: 127.8, z: -61.7, r: 4.78, level: 23, goldDrop: true },
            { id: 'fr_yeti_11', type: 'frost_yeti', x: 123.4, z: -65.9, r: 0.05, level: 24, goldDrop: true },
            { id: 'fr_yeti_12', type: 'frost_yeti', x: 127.0, z: -72.4, r: 0.85, level: 23, goldDrop: true },
            { id: 'fr_yeti_13', type: 'frost_yeti', x: 118.0, z: -78.4, r: 0.54, level: 23, goldDrop: true },
            { id: 'fr_yeti_14', type: 'frost_yeti', x: 110.5, z: -80.4, r: 0.12, level: 24, goldDrop: true },
            { id: 'fr_yeti_15', type: 'frost_yeti', x: 108.1, z: -75.9, r: 1.58, level: 23, goldDrop: true },
            { id: 'fr_yeti_16', type: 'frost_yeti', x: 79.2, z: -71.8, r: 5.39, level: 23, goldDrop: true },
            { id: 'fr_yeti_17', type: 'frost_yeti', x: 89.9, z: -78.9, r: 4.87, level: 24, goldDrop: true },
            { id: 'fr_yeti_18', type: 'frost_yeti', x: 83.3, z: -80.7, r: 2.51, level: 23, goldDrop: true },
            { id: 'fr_yeti_19', type: 'frost_yeti', x: 68.9, z: -45.2, r: 4.69, level: 23, goldDrop: true },
            { id: 'fr_yeti_20', type: 'frost_yeti', x: 69.9, z: -53.3, r: 1.94, level: 24, goldDrop: true },
            { id: 'fr_yeti_21', type: 'frost_yeti', x: 112.6, z: -25.1, r: 0.91, level: 23, goldDrop: true },
            { id: 'fr_yeti_22', type: 'frost_yeti', x: 107.3, z: -34.3, r: 4.25, level: 23, goldDrop: true }
        ]
    },

    // ==========================================================================================
    // ПОДЗЕМЕЛЬЕ: Логово Хозяина хребта (id `frostHollow`) — ледяные пещеры за пещерой на северо-востоке Морозного хребта.
    // Геометрия: js/depths.js, тема 'frost' (_layoutFrost): Ледяная глотка -> Ледяной грот (озеро) -> развилка (прямой ход / паучья жеода) -> Стойбище -> Чертог Хозяина.
    // ==========================================================================================
    frostHollow: {
        id: 'frostHollow',
        name: 'Логово Хозяина хребта',
        isDungeon: true,
        surfaceLocation: 'frostRidge',
        surfaceSpawn: 'fromHollow',
        noMount: true,

        terrain: { size: 350, seed: 9917, biome: 'forest', flat: true, hidden: true, segments: 4, waterBody: { type: 'none' }, hills: { amplitude: 0.0, inclineX: 0.0, inclineZ: 0.0 }, baseHeight: 0.0, border: 0 },
        atmosphere: { sky: 0x0a121a, skyTop: 0x05090e, fogColor: 0x101c28, fogDensity: 0.0075 },
        lighting: { hemiSky: 0x94a4b8, hemiGround: 0x8a9aae, hemiIntensity: 1.5, sunColor: 0x8090a0, sunIntensity: 0.08 },   // небо и «земля» света почти одного тона: иначе низ и верх стены красятся по-разному («бутерброд»)
        cameraAngle: Math.PI,
        cameraDistance: 9.5, minDistance: 3.8, maxDistance: 22.0, pitchZoomedIn: 0.24, pitchZoomedOut: 0.62,

        spawns: {
            default:  { x: 0.0, z: -85.0, r: Math.PI },
            entrance: { x: 0.0, z: -85.0, r: Math.PI }
        },
        exits: [
            { id: 'toSurface', x: 0.0, z: -91.5, y: 0.02, radius: 1.3, height: 2.4, color: 0x7fd4ff, to: 'frostRidge', spawn: 'fromHollow', label: 'Выход на хребет' }
        ],

        dungeon: { kind: 'depths', theme: 'frost', id: 'frost_hollow', minLevel: 22, resetSeconds: 60,
            bossId: 'fh_boss', bossArena: [-26.0, 66.0, 26.0, 118.0],
            bossExit: { id: 'bossExit', x: 0.0, z: 112.0, y: 0.02, radius: 1.3, height: 2.4, color: 0x7fd4ff, to: 'frostRidge', spawn: 'fromHollow', label: 'Выход из логова' } },
        // Антураж: стойбище йети и Чертог Хозяина (пропы из готовых моделей, без новых мешей; кострища — огонь без источников света)
        props: [
            // Стойбище
            { id: 'fh.camp_fire_1', prop: 'campfire', x: 9.5, z: 34.0, r: 0.0 },
            { id: 'fh.camp_fire_2', prop: 'campfire', x: 16.0, z: 31.0, r: 1.2 },
            { id: 'fh.camp_yurt', prop: 'hide_yurt', x: 23.0, z: 31.5, r: 3.9 },
            { id: 'fh.camp_bones_1', prop: 'bone_pile_2', x: 11.5, z: 31.5, r: 0.7 },
            { id: 'fh.camp_bones_2', prop: 'bone_pile_1', x: 14.5, z: 36.0, r: 2.3 },
            { id: 'fh.camp_bones_3', prop: 'bone_pile_5', x: 6.0, z: 31.5, r: 4.1 },
            // Чертог: трон Хозяина из ледяных глыб и костей
            { id: 'fh.throne_back', prop: 'ice_shard_1', x: 0.0, z: 106.6, r: 0.4, s: 1.3 },
            { id: 'fh.throne_wing_l', prop: 'ice_shard_5', x: -2.7, z: 105.8, r: 2.1, s: 1.0 },
            { id: 'fh.throne_wing_r', prop: 'ice_shard_5', x: 2.7, z: 105.8, r: 5.0, s: 1.0 },
            { id: 'fh.throne_arm_l', prop: 'ice_shard_7', x: -1.8, z: 104.3, r: 3.6, s: 0.8 },
            { id: 'fh.throne_arm_r', prop: 'ice_shard_7', x: 1.8, z: 104.3, r: 0.9, s: 0.8 },
            { id: 'fh.throne_bones', prop: 'bone_pile_4', x: 0.0, z: 102.4, r: 0.3 },
            { id: 'fh.hall_fire_l', prop: 'campfire', x: -7.5, z: 101.0, r: 0.0, s: 1.2 },
            { id: 'fh.hall_fire_r', prop: 'campfire', x: 7.5, z: 101.0, r: 0.0, s: 1.2 },
            { id: 'fh.hall_mammoth', prop: 'mammoth_skeleton', x: -11.0, z: 92.0, r: 0.15 },
            { id: 'fh.hall_bones_1', prop: 'bone_pile_3', x: 9.0, z: 96.5, r: 3.8 },
            { id: 'fh.hall_bones_2', prop: 'bone_pile_5', x: 5.5, z: 86.5, r: 5.6 },
            { id: 'fh.hall_bones_3', prop: 'bone_pile_2', x: -4.5, z: 87.0, r: 1.3 },
            { id: 'fh.hall_bones_4', prop: 'bone_pile_1', x: -8.0, z: 97.0, r: 2.6 }
        ],
        creatures: [
            // Ледяная глотка: цепные волки и дозор йети
            { id: 'fh_throat_wolf_1', type: 'frost_wolf', x: 0.5, z: -57.4, r: 2.32 },
            { id: 'fh_throat_wolf_2', type: 'frost_wolf', x: -5.7, z: -68.3, r: 0.41 },
            { id: 'fh_throat_wolf_3', type: 'frost_wolf', x: 0.4, z: -70.9, r: 1.89 },
            { id: 'fh_throat_yeti_1', type: 'frost_yeti', x: 6.5, z: -52.9, r: 2.97, goldDrop: true },
            { id: 'fh_throat_yeti_2', type: 'frost_yeti', x: -3.2, z: -50.7, r: 2.79, goldDrop: true },
            // Ледяной грот: йети у озера, шаман, пауки по краям
            { id: 'fh_grotto_yeti_1', type: 'frost_yeti', x: 14.6, z: -36.3, r: 0.61, goldDrop: true },
            { id: 'fh_grotto_yeti_2', type: 'frost_yeti', x: -10.5, z: -30.5, r: 2.20, goldDrop: true },
            { id: 'fh_grotto_yeti_3', type: 'frost_yeti', x: -13.0, z: -36.0, r: 1.33, goldDrop: true },
            { id: 'fh_grotto_yeti_4', type: 'frost_yeti', x: 6.3, z: -41.2, r: 1.79, goldDrop: true },
            { id: 'fh_grotto_shaman_1', type: 'frost_yeti_shaman', x: 12.5, z: -42.2, r: 3.26, goldDrop: true },
            { id: 'fh_grotto_spider_1', type: 'ice_spider', x: -20.6, z: -26.0, r: 3.84 },
            { id: 'fh_grotto_spider_2', type: 'ice_spider', x: -14.6, z: -25.9, r: 3.31 },
            { id: 'fh_grotto_spider_e_1', type: 'ice_spider', x: 16.0, z: -22.3, r: 0.34 },
            // Прямой ход: волки и йети
            { id: 'fh_pass_wolf_1', type: 'frost_wolf', x: 21.0, z: 4.0, r: 0.43 },
            { id: 'fh_pass_wolf_2', type: 'frost_wolf', x: 14.9, z: -0.5, r: 1.20 },
            { id: 'fh_pass_yeti_1', type: 'frost_yeti', x: 19.2, z: 19.5, r: 3.49, goldDrop: true },
            // Боковой ход и паучья жеода: ледяные пауки, в жеоде матка (элита)
            { id: 'fh_side_spider_1', type: 'ice_spider', x: -26.9, z: -10.2, r: 0.50 },
            { id: 'fh_side_spider_2', type: 'ice_spider', x: -30.6, z: -1.7, r: 3.91 },
            { id: 'fh_geode_queen', type: 'ice_spider', x: -36.7, z: 5.3, r: 4.61, rank: 'elite', scale: 1.7, name: 'Ледяная матка', leashRadius: 28 },
            { id: 'fh_geode_spider_1', type: 'ice_spider', x: -31.2, z: 15.4, r: 5.87 },
            { id: 'fh_geode_spider_2', type: 'ice_spider', x: -41.2, z: 1.9, r: 4.23 },
            { id: 'fh_geode_spider_3', type: 'ice_spider', x: -44.9, z: 15.0, r: 6.03 },
            { id: 'fh_geode_spider_4', type: 'ice_spider', x: -38.8, z: 18.6, r: 6.04 },
            { id: 'fh_side_spider_s_1', type: 'ice_spider', x: -21.7, z: 31.7, r: 2.21 },
            { id: 'fh_side_spider_s_2', type: 'ice_spider', x: -29.1, z: 26.6, r: 4.05 },
            // Стойбище: племя, шаманы, громила-командир, волки
            { id: 'fh_camp_brute', type: 'frostfang_brute', x: 12.8, z: 38.8, r: 5.59, rank: 'elite' },
            { id: 'fh_camp_yeti_1', type: 'frost_yeti', x: 19.8, z: 35.3, r: 2.08, goldDrop: true },
            { id: 'fh_camp_yeti_2', type: 'frost_yeti', x: 11.6, z: 25.1, r: 3.48, goldDrop: true },
            { id: 'fh_camp_yeti_3', type: 'frost_yeti', x: 11.3, z: 44.6, r: 0.43, goldDrop: true },
            { id: 'fh_camp_yeti_4', type: 'frost_yeti', x: -0.1, z: 34.1, r: 2.26, goldDrop: true },
            { id: 'fh_camp_yeti_5', type: 'frost_yeti', x: 5.6, z: 37.8, r: 4.83, goldDrop: true },
            { id: 'fh_camp_shaman_1', type: 'frost_yeti_shaman', x: 4.9, z: 44.3, r: 4.85, goldDrop: true },
            { id: 'fh_camp_shaman_2', type: 'frost_yeti_shaman', x: 18.1, z: 41.0, r: 4.89, goldDrop: true },
            { id: 'fh_camp_wolf_1', type: 'frost_wolf', x: -0.4, z: 40.0, r: 3.66 },
            { id: 'fh_camp_wolf_2', type: 'frost_wolf', x: 1.6, z: 28.5, r: 6.15 },
            // Стража у входа в чертог
            { id: 'fh_gate_brute_1', type: 'frostfang_brute', x: 17.6, z: 65.4, r: 1.01, rank: 'elite' },
            { id: 'fh_gate_brute_2', type: 'frostfang_brute', x: 13.5, z: 71.8, r: 3.30, rank: 'elite' },
            // Чертог Хозяина
            { id: 'fh_boss', type: 'frost_behemoth', x: -1.2, z: 93.7, r: 5.35, rank: 'boss', name: 'Хозяин хребта' },
            { id: 'fh_hall_shaman_1', type: 'frost_yeti_shaman', x: -9.5, z: 99.5, r: 5.57, goldDrop: true },
            { id: 'fh_hall_shaman_2', type: 'frost_yeti_shaman', x: 3.8, z: 81.8, r: 1.52, goldDrop: true },
            // Морозные совы: охотятся над озером грота, над стойбищем и в чертоге
            { id: 'fh_grotto_owl_1', type: 'frostwing_owl', level: 22, x: -7.0, z: -33.0, r: 1.10 },
            { id: 'fh_grotto_owl_2', type: 'frostwing_owl', level: 22, x: 14.0, z: -28.0, r: 3.90 },
            { id: 'fh_camp_owl_1', type: 'frostwing_owl', level: 23, x: 6.0, z: 27.0, r: 2.40 },
            { id: 'fh_gate_owl_1', type: 'frostwing_owl', level: 23, x: 21.0, z: 57.0, r: 5.10 },
            { id: 'fh_hall_owl_1', type: 'frostwing_owl', level: 23, x: -8.5, z: 87.5, r: 0.60 },
            { id: 'fh_hall_owl_2', type: 'frostwing_owl', level: 23, x: 9.0, z: 92.0, r: 3.70 }
        ]
    },

    primevalValley: {
        id: 'primevalValley',
        name: 'Долина Забытых Эпох',

        terrain: {
            sizeX: 300,
            sizeZ: 200,
            seed: 7719,
            biome: 'forest',
            groundSet: 'baseForest',
            segmentsX: 300,
            segmentsZ: 200,
            border: 0,
            baseHeight: 1.7,
            landFloor: 0.85,
            mountainRim: { width: 16.0, height: 6.5, noEast: true },
            mountainPasses: [],
            rimDip: [{ side: 'north', axis: 'x', x: 0.0, k0: 0.85, w: 30.0, cragK: 0.0 }, { side: 'west', axis: 'z', z: 0.0, k0: 0.85, w: 30.0, cragK: 0.0 }],
            rockTint: { x: 0.0, z: -94.0, tintRadius: 26.0, tintStrength: 0.9, north: true },
            westCover: { z: 0.0, cutX: -149.0, cx: -145.0, R: 9.5 },   // горки у среза западного ущелья в Выжженную землю (terrain.js)
            flatSpots: [
                { x: 0.0, z: -86.0, radius: 2.2, blend: 3.0, hFrom: [0.0, -79.0], dh: 0.07 },
                { x: 0.0, z: -89.5, radius: 2.2, blend: 3.0, hFrom: [0.0, -79.0], dh: 0.1 },
                { x: 0.0, z: -93.0, radius: 2.2, blend: 4.5, hFrom: [0.0, -79.0], dh: 0.0 },
                { x: 0.0, z: -95.3, radius: 1.6, blend: 6.5, hFrom: [0.0, -79.0], dh: -0.11 },
                // западное ущелье в Выжженную землю (те же площадки, что у западного прохода опушки)
                { x: -130.0, z: 0.0, radius: 2.2, blend: 2.5, hFrom: [-120.0, 0.0] }, { x: -136.5, z: 0.0, radius: 2.2, blend: 3.0, hFrom: [-120.0, 0.0], dh: 0.00 }, { x: -140.5, z: 0.0, radius: 2.2, blend: 3.5, hFrom: [-120.0, 0.0], dh: 0.22 }, { x: -144.0, z: 0.0, radius: 2.2, blend: 4.0, hFrom: [-120.0, 0.0], dh: 0.60 }, { x: -147.0, z: 0.0, radius: 2.0, blend: 4.5, hFrom: [-120.0, 0.0], dh: 0.60 },
                // стоянка охотницы Кайры у западного берега озера: ровная площадка под лагерь, далее естественный пологий спуск к воде
                { x: -57.5, z: 7.0, radius: 8.5, blend: 14.0 }
            ],
            flatKeepSea: true,
            waterBody: {
                type: 'coast_lake',
                shoreLine: 117.0, side: 'east',   // океан у восточного края (было 85: +32 м суши у берега)
                lakeX: -10.0,
                lakeZ: 5.0,
                radius: 22.0,
                depth: -2.2,
                beachWidth: 16.0,
                shoreSmooth: true
            },
            hills: { amplitude: 2.0, inclineX: -0.1, inclineZ: 0.1 },
            stoneTexture: 'pebbleTrailDiff',
            paths: [
                { type: 'dirt', width: 2.4, thin: true, clearMargin: 1.6, points: [[0.0, -78.0], [0.0, -70.0], [0.0, -50.0], [-6.0, -32.0], [-10.0, -18.0]] },
                { type: 'dirt', width: 2.4, thin: true, clearMargin: 1.6, points: [[0.0, -50.0], [18.0, -42.0], [42.0, -30.0], [68.0, -15.0], [84.0, -4.0], [100.0, -2.0]] },
                // Извилистая тропа от входа с Морозного хребта, огибающая рощу реликтовых деревьев к лагерю Кайры
                { type: 'dirt', width: 2.4, thin: true, clearMargin: 1.6, points: [[-146.0, 0.0], [-128.0, 0.0], [-112.0, 6.0], [-95.0, 14.0], [-76.0, 18.0], [-60.0, 15.0]] }
            ]
        },

        atmosphere: { sky: 0xd9e6c6, skyTop: 0x5a9ccf, fogDensity: 0.0065 },
        cameraAngle: Math.PI,
        noFerns: [{ x: 0.0, z: -89.0, rx: 10.0, rz: 10.0 }],
        decorations: {
            shrubs: [
                { id: 'primevalValley.desert_crown_1', x: -38.0, z: 6.0, s: 1.0, r: 0.8, shrubType: 'shrub_desert_crown' },
                { id: 'primevalValley.desert_crown_2', x: -10.0, z: 32.0, s: 1.0, r: 2.7, shrubType: 'shrub_desert_crown' },
                { id: 'primevalValley.desert_crown_3', x: 20.0, z: 4.0, s: 1.0, r: 4.1, shrubType: 'shrub_desert_crown' },
                { id: 'primevalValley.desert_crown_4', x: -9.0, z: -25.0, s: 1.0, r: 1.5, shrubType: 'shrub_desert_crown' },
                { id: 'primevalValley.desert_crown_5', x: -35.0, z: -13.0, s: 1.0, r: 3.1, shrubType: 'shrub_desert_crown' },
                { id: 'primevalValley.desert_crown_6', x: 15.0, z: 27.0, s: 1.0, r: 5.0, shrubType: 'shrub_desert_crown' },
                { id: 'primevalValley.golden_green_1', x: -40.0, z: -1.0, s: 1.0, r: 3.4, shrubType: 'shrub_golden_green' },
                { id: 'primevalValley.golden_green_2', x: -23.0, z: 30.0, s: 1.0, r: 0.6, shrubType: 'shrub_golden_green' },
                { id: 'primevalValley.golden_green_3', x: 22.0, z: -3.0, s: 1.0, r: 2.0, shrubType: 'shrub_golden_green' },
                { id: 'primevalValley.golden_green_4', x: 4.0, z: -29.0, s: 1.0, r: 5.0, shrubType: 'shrub_golden_green' },
                { id: 'primevalValley.golden_green_5', x: -32.0, z: 20.0, s: 1.0, r: 1.7, shrubType: 'shrub_golden_green' },
                { id: 'primevalValley.golden_green_6', x: 8.0, z: 34.0, s: 1.0, r: 4.4, shrubType: 'shrub_golden_green' }
            ]
        },

        spawns: {
            default:    { x: -128.0, z: 0.0, r: 4.71 },
            fromForest: { x: 0.0, z: -78.5, r: 3.14 },
            fromBurnt:  { x: -128.0, z: 0.0, r: 4.71 },     // выход из западного ущелья, лицом на восток в долину
            fromFrost:  { x: -128.0, z: 0.0, r: 4.71 }      // выход из Морозного хребта
        },

        exits: [
            // Портал в Лесную опушку временно заглушен (проход завален / закрыт)
            // { id: 'toForest', x: 0.0, z: -95.0, radius: 1.4, to: 'forestEdge', spawn: 'fromPrimeval', label: 'Лесная опушка' ... },
            // Западный проход в Морозный хребет
            { id: 'toFrost', x: -146.0, z: 0.0, radius: 2.0, to: 'frostRidge', spawn: 'fromValley', label: 'Морозный хребет', color: 0xcfe8ff, height: 5.0, track: true, noRing: true, r: -Math.PI / 2, fog: { w: 3.4, h: 7.0, dz: 0.5, from: 6.5, n: 1, density: 0.2, color: 0xb4c2cc } }
        ],

        clearings: [
            { x: 0.0, z: -93.0, radius: 10.0 },
            { x: 0.0, z: -78.0, radius: 8.0 },
            { x: 0.0, z: -68.0, radius: 5.5 },
            { x: 0.0, z: -50.0, radius: 6.0 },
            { x: -10.0, z: 5.0, radius: 26.0 },     // Озеро и пляж
            { x: -55.0, z: 7.5, radius: 16.0 },     // Стоянка Кайры
            { x: 105.0, z: 0.0, radius: 24.0 },   // Океанский берег и отмели
            { x: -65.0, z: 55.0, radius: 14.0 },    // Логово Громового Когтя
            { x: -88.0, z: -14.0, radius: 12.0 },     // Грот Яши
            { x: -108.0, z: 50.0, radius: 12.0 },   // Драконье плато
            { x: 68.0, z: 52.0, radius: 12.0 },   // Южный мыс
            { x: -42.0, z: -28.0, radius: 14.0 },     // Стадо анкилозавров
            { x: 30.0, z: -10.0, radius: 14.0 }     // Луг трицератопсов
        ],

        groups: [
            // Хвойный пояс на южных высотах
            { id: 'pv_south_conifers', type: 'forest', x: -15.0, z: 72.0, rx: 110.0, rz: 12.0, count: 44, seed: 5101, types: ['evergreen', 'fir_a', 'evergreen', 'fir_b', 'fir_c'] },
            // Южные хвойные рощи
            { id: 'pv_north_conifers_w', type: 'forest', x: 62.0, z: -72.0, rx: 44.0, rz: 10.0, count: 20, seed: 5102, types: ['evergreen', 'fir_a', 'fir_b'] },
            { id: 'pv_north_conifers_e', type: 'forest', x: -62.0, z: -72.0, rx: 44.0, rz: 10.0, count: 20, seed: 5103, types: ['evergreen', 'fir_b', 'fir_c'] },
            { id: 'pv_north_conifers_c', type: 'forest', x: 0.0, z: -78.0, rx: 18.0, rz: 5.0, count: 6, seed: 5104, types: ['evergreen', 'fir_a'] },
            // Восточные горные сосны
            { id: 'pv_west_conifers', type: 'forest', x: -125.0, z: 0.0, rx: 12.0, rz: 65.0, count: 32, seed: 5106, types: ['evergreen', 'fir_a', 'fir_b', 'fir_c'] },
            // Древние реликтовые деревья вокруг озера
            { id: 'pv_cycads_lake_n', type: 'forest', grass: false, x: -10.0, z: 30.0, rx: 24.0, rz: 8.0, count: 10, spacing: 6.0, scaleMin: 0.8, scaleMax: 1.2, types: ['quiver', 'quiver', 'quiver', 'palm_fan', 'palm_majesty'], undergrowth: false, seed: 5110 },
            { id: 'pv_cycads_lake_s', type: 'forest', grass: false, x: -10.0, z: -20.0, rx: 22.0, rz: 6.0, count: 9, spacing: 6.0, scaleMin: 0.8, scaleMax: 1.2, types: ['quiver', 'quiver', 'quiver', 'palm_fan', 'palm_majesty'], undergrowth: false, seed: 5111 },
            { id: 'pv_cycads_west', type: 'forest', grass: false, x: -65.0, z: -12.0, rx: 22.0, rz: 24.0, count: 12, spacing: 9.0, scaleMin: 0.8, scaleMax: 1.25, types: ['quiver', 'quiver', 'quiver', 'palm_fan', 'palm_majesty'], undergrowth: false, seed: 5112 },
            { id: 'pv_cycads_coast', type: 'forest', grass: false, x: 65.0, z: 10.0, rx: 16.0, rz: 26.0, count: 10, spacing: 9.0, scaleMin: 0.8, scaleMax: 1.25, types: ['quiver', 'quiver', 'quiver', 'palm_fan', 'palm_majesty'], undergrowth: false, seed: 5113 },
            // Меловые цветущие магнолии у воды (sakura в роли древней цветущей магнолии)
            // Пальмы у озера и побережья (Meshy веерные пальмы, 2026-11-18)
            { id: 'pv_magnolia_lake', type: 'forest', grass: false, x: 14.0, z: 6.0, rx: 12.0, rz: 14.0, count: 4, spacing: 7.0, scaleMin: 0.9, scaleMax: 1.15, treeType: 'sakura', undergrowth: false, seed: 5114 },
            // Папоротниковые ковры
            { id: 'pv_ferns_1', type: 'fernPatch', x: 45.0, z: -32.0, radius: 10.0, count: 18, seed: 5120 },
            { id: 'pv_ferns_2', type: 'fernPatch', x: 28.0, z: 28.0, radius: 12.0, count: 20, seed: 5121 },
            { id: 'pv_ferns_3', type: 'fernPatch', x: -38.0, z: 26.0, radius: 10.0, count: 16, seed: 5122 },
            { id: 'pv_ferns_4', type: 'fernPatch', x: -42.0, z: -14.0, radius: 12.0, count: 20, seed: 5123 },
            { id: 'pv_ferns_5', type: 'fernPatch', x: 68.0, z: -24.0, radius: 10.0, count: 16, seed: 5124 },
            { id: 'pv_ferns_lake', type: 'fernPatch', x: -10.0, z: -18.0, radius: 12.0, count: 22, seed: 5125 },
            // Камыши / хвощи у озера и океанских отмелей
            { id: 'pv_reeds_lake_e', type: 'reeds', x: 12.0, z: 5.0, rx: 4.0, rz: 18.0, count: 28, seed: 5130 },
            { id: 'pv_reeds_lake_w', type: 'reeds', x: -32.0, z: 4.0, rx: 4.0, rz: 18.0, count: 28, seed: 5131 },
            // Скалы и валуны
            { id: 'pv_rocks_coast', type: 'rocks', x: 106.0, z: 15.0, radius: 12.0, count: 7, scaleMin: 1.0, scaleMax: 2.4, seed: 5139 },
            { id: 'pv_rocks_coast_s', type: 'rocks', x: 103.0, z: -30.0, radius: 10.0, count: 6, scaleMin: 1.0, scaleMax: 2.2, seed: 5140 },
            { id: 'pv_rocks_1', type: 'rocks', x: -65.0, z: 55.0, radius: 12.0, count: 8, scaleMin: 0.9, scaleMax: 2.4, seed: 5141 },
            { id: 'pv_rocks_2', type: 'rocks', x: -88.0, z: -14.0, radius: 10.0, count: 6, scaleMin: 0.9, scaleMax: 2.4, seed: 5142 },
            { id: 'pv_rocks_3', type: 'rocks', x: -105.0, z: 45.0, radius: 12.0, count: 7, scaleMin: 1.0, scaleMax: 2.5, seed: 5143 },
            { id: 'pv_rocks_4', type: 'rocks', x: 20.0, z: -28.0, radius: 7.0, count: 4, scaleMin: 0.8, scaleMax: 1.9, seed: 5144 },

            // Рудные валуны для добычи (ores)
            { id: 'pv_ores_coast', type: 'oreCluster', x: 88.0, z: 10.0, radius: 10.0, count: 5, seed: 5201 },
            { id: 'pv_ores_southwest', type: 'oreCluster', x: -72.0, z: 50.0, radius: 11.0, count: 6, seed: 5202 },
            { id: 'pv_ores_west', type: 'oreCluster', x: -95.0, z: -10.0, radius: 10.0, count: 5, seed: 5203 },
            { id: 'pv_ores_lake_s', type: 'oreCluster', x: 14.0, z: -32.0, radius: 8.0, count: 4, seed: 5204 },
            // Кустарники и валежник
            { id: 'pv_shrubs_1', type: 'shrubCluster', x: -30.0, z: 0.0, radius: 20.0, count: 8, spacing: 5.0, seed: 5150 },
            { id: 'pv_shrubs_2', type: 'shrubCluster', x: 50.0, z: 0.0, radius: 20.0, count: 8, spacing: 5.0, seed: 5151 },
            { id: 'pv_branches', type: 'branches', x: -10.0, z: 10.0, radius: 45.0, count: 22, seed: 5152 }
        ],

        pickups: [],

        props: [
            { id: 'primevalValley.stone_pass', prop: 'stone_pass', x: 0.0, z: -93.0, r: 0.00, dy: 0.26 },
            { id: 'primevalValley.twinstone_pass', prop: 'twinstone_pass', x: -145.0, z: 0.0, r: Math.PI / 2, yFrom: [-120.0, 0.0], dy: 0.10 },
            { id: 'primevalValley.bones_1', prop: 'bone_pile_2', x: -60.0, z: 58.0, r: 3.84 },
            { id: 'primevalValley.bones_2', prop: 'bone_pile_5', x: -92.0, z: -8.0, r: 5.24 },
            { id: 'primevalValley.bones_3', prop: 'bone_pile_1', x: 88.0, z: -2.0, r: 0.86 },
            { id: 'primevalValley.bones_4', prop: 'bone_pile_4', x: -102.0, z: 40.0, r: 1.96 },
            { id: 'primevalValley.log_1', prop: 'fallen_log', x: -14.0, z: -30.0, r: 3.64 },
            { id: 'primevalValley.log_3', prop: 'fallen_log', x: -38.0, z: 12.0, r: 4.44 },
            // Лагерь охотницы на драконов Кайры на ровной поляне к западу от озера, входом к тропинке
            { id: 'primevalValley.kaira_shelter', prop: 'bonehide_shelter', x: -58.5, z: 4.5, r: 0.15, dy: -0.17 },
            { id: 'primevalValley.kaira_fire',    prop: 'campfire',         x: -56.0, z: 10.5, r: 0.0, s: 1.2 },
            { id: 'primevalValley.kaira_log',     prop: 'fallen_log',       x: -58.2, z: 11.2, r: 0.45, s: 1.4 },
            { id: 'primevalValley.kaira_sacks',   prop: 'cargo1_sacks',     x: -54.5, z: 6.2, r: 0.5 },
            { id: 'primevalValley.dragon_huntress', prop: 'npc_dragon_huntress', x: -54.2, z: 10.6, r: 0.25 },
            // Тарок, Страж Клыка (NPC, content/npcs/fangbound_warden, Meshy Fangbound Warden): западный берег озера, лицом на запад к тропе от входа; только диалог, без квестов
            { id: 'primevalValley.fangbound_warden', prop: 'npc_fangbound_warden', x: -30.0, z: 5.0, r: -Math.PI / 2 }
        ],

        creatures: [
            // Восточный берег океана и приливные отмели — гигантский эвриптерид (27 ур.)
            { id: 'pv_jaekelopterus_1', type: 'jaekelopterus', level: 27, x: 104.0, z: 6.0, r: 4.71 },
            { id: 'pv_jaekelopterus_2', type: 'jaekelopterus', level: 27, x: 104.0, z: -24.0, r: 5.94 },
            { id: 'pv_jaekelopterus_3', type: 'jaekelopterus', level: 27, x: 105.0, z: -9.0, r: 3.12 },
            { id: 'pv_jaekelopterus_4', type: 'jaekelopterus', level: 27, x: 103.0, z: 22.0, r: 1.85 },

            // Песчаный пляж внутреннего озера — древний крокодил Саркозух (25–26 ур.)
            { id: 'pv_sarcosuchus',   type: 'sarcosuchus', level: 25, x: -26.0, z: -6.0, r: 1.24 },
            { id: 'pv_sarcosuchus_2', type: 'sarcosuchus', level: 25, x: -21.0, z: 23.0, r: 4.20 },
            { id: 'pv_sarcosuchus_3', type: 'sarcosuchus', level: 26, x: 8.0,   z: 21.0, r: 2.65 },
            { id: 'pv_sarcosuchus_4', type: 'sarcosuchus', level: 26, x: 9.0,   z: -11.0, r: 5.40 },

            // Луг между озером и морем — стадо Трицератопсов (26 ур.)
            { id: 'pv_triceratops_1', type: 'triceratops', level: 26, x: 24.0, z: -12.0, r: 1.57 },
            { id: 'pv_triceratops_2', type: 'triceratops', level: 26, x: 36.0, z: 18.0, r: 3.74 },
            { id: 'pv_triceratops_3', type: 'triceratops', level: 26, x: 45.0, z: -5.0, r: 2.15 },
            { id: 'pv_triceratops_4', type: 'triceratops', level: 26, x: 54.0, z: 10.0, r: 4.82 },
            { id: 'pv_triceratops_5', type: 'triceratops', level: 26, x: 32.0, z: 4.0, r: 0.65 },
            { id: 'pv_triceratops_6', type: 'triceratops', level: 26, x: 50.0, z: -22.0, r: 5.50 },

            // Папоротниковая пойма — панцирные Анкилозавры (26–27 ур.)
            { id: 'pv_ankylo_1', type: 'ankylosaurus', level: 26, x: -38.0, z: -32.0, r: 5.14 },
            { id: 'pv_ankylo_2', type: 'ankylosaurus', level: 27, x: -52.0, z: -22.0, r: 0.86 },
            { id: 'pv_ankylo_3', type: 'ankylosaurus', level: 27, x: 28.0, z: -42.0, r: 4.14 },
            { id: 'pv_ankylo_4', type: 'ankylosaurus', level: 26, x: -24.0, z: -40.0, r: 2.40 },
            { id: 'pv_ankylo_5', type: 'ankylosaurus', level: 27, x: 10.0, z: -36.0, r: 1.15 },

            // Южные скалы и каньоны — Громовой Коготь (28 ур., босс)
            { id: 'pv_thunderclaw', type: 'thunderclaw', level: 28, rank: 'boss', x: -65.0, z: 55.0, r: 3.74 },

            // Западный горный грот — Медведь Яша (27 ур., босс)
            { id: 'pv_yasha', type: 'yasha', level: 27, rank: 'boss', x: -88.0, z: -14.0, r: 0.25 },

            // Южные утёсы и мыс — Драконы (29 и 30 ур., боссы)
            { id: 'pv_dragon', type: 'dragon', level: 29, rank: 'boss', x: -108.0, z: 50.0, r: 0.46 },
            { id: 'pv_red_dragon', type: 'red_dragon', level: 30, rank: 'boss', x: 68.0, z: 52.0, r: 4.34 },

            // Птеродактили в небе над морем, озером и скалами (25 ур.)
            { id: 'pv_ptero_1', type: 'pterodactyl', level: 25, x: 95.0, z: -5.0, r: 5.17 },
            { id: 'pv_ptero_2', type: 'pterodactyl', level: 25, x: -10.0, z: 10.0, r: 4.09 },
            { id: 'pv_ptero_3', type: 'pterodactyl', level: 25, x: -45.0, z: -20.0, r: 0.95 },
            { id: 'pv_ptero_4', type: 'pterodactyl', level: 25, x: 20.0, z: 35.0, r: 3.59 },
            { id: 'pv_ptero_5', type: 'pterodactyl', level: 25, x: -85.0, z: 25.0, r: 0.23 },
            { id: 'pv_ptero_6', type: 'pterodactyl', level: 25, x: 5.0, z: -25.0, r: 2.10 },
            { id: 'pv_ptero_7', type: 'pterodactyl', level: 25, x: 55.0, z: 20.0, r: 4.75 },

            // Бабочки над цветущими полянами
            { id: 'pv_butterfly_1', type: 'butterfly', level: 1, x: -11.2, z: 2.4, r: 0.05 },
            { id: 'pv_butterfly_2', type: 'butterfly', level: 1, x: 65.0, z: -18.1, r: 3.58 },
            { id: 'pv_butterfly_3', type: 'butterfly', level: 1, x: -33.5, z: 24.1, r: 2.05 },
            { id: 'pv_butterfly_4', type: 'butterfly', level: 1, x: 30.5, z: -32.3, r: 0.80 },
            { id: 'pv_butterfly_5', type: 'butterfly', level: 1, x: -27.5, z: -12.2, r: 5.63 },
            { id: 'pv_butterfly_6', type: 'butterfly', level: 1, x: 38.7, z: -7.3, r: 2.25 },
            { id: 'pv_butterfly_7', type: 'butterfly', level: 1, x: -39.1, z: 32.0, r: 3.88 },
            { id: 'pv_butterfly_8', type: 'butterfly', level: 1, x: 25.4, z: -48.9, r: 4.27 },
            { id: 'pv_butterfly_9', type: 'butterfly', level: 1, x: -17.3, z: -13.9, r: 5.48 },
            { id: 'pv_butterfly_10', type: 'butterfly', level: 1, x: 50.7, z: -7.8, r: 3.51 }
        ]
    },

    // ---------------------------------------------------------------------------------------------
    // Выжженная земля: мёртвое вулканическое плато (300×200). Вход из Золотой саваны через северное ущелье
    // (-10, -96) → южный каменный проход (0, 93). Уровень зверей 15+. Центр — вулканическая трещина (позже: вход в данж).
    // ---------------------------------------------------------------------------------------------
    burntLands: {
        id: 'burntLands',
        name: 'Выжженная земля',

        terrain: {
            sizeX: 300,
            sizeZ: 200,
            seed: 8831,
            biome: 'forest',
            groundSet: 'burnt',            // угольный щебень + обожжённая глина + пепел, лавовые жилы (terrain.js, Poly Haven)
            waterBody: { type: 'lake', x: 5000.0, z: 5000.0, radius: 10.0, depth: -1.0, beachWidth: 4.0 },   // воды нет: «озеро» далеко за картой (type 'none' отключает и горный пояс по краю)
            segmentsX: 300,
            segmentsZ: 200,
            border: 0,
            baseHeight: 1.7,
            landFloor: 0.85,
            mountainRim: { width: 16.0, height: 7.5 },
            mountainPasses: [],
            northCover: { x: 0.0, cutZ: -99.0, cz: -95.0, R: 9.5 },
            westCover: { z: 0.0, cutX: -149.0, cx: -145.0, R: 9.5, flip: true },   // горки у среза восточного ущелья в долину (оси -x,-z, terrain.js)   // горки и подход у северного ущелья в саванну (terrain.js)
            rimDip: [{ side: 'north', axis: 'x', x: 0.0, k0: 0.85, w: 30.0, cragK: 0.0 }, { side: 'west', axis: 'z', z: 0.0, k0: 0.85, w: 30.0, cragK: 0.0, flip: true }],
            flatSpots: [
                // площадка под цитадель (у западного края): ровно на уровне луга, чтобы замок не «парил», и без лавовых жил (terrain.lavaFree)
                { x: -126.0, z: -24.0, radius: 7.0, blend: 3.0, hFrom: [-100.0, 0.0] }, { x: -112.0, z: -24.0, radius: 8.0, blend: 6.0, hFrom: [-100.0, 0.0] }, { x: -126.0, z: -12.0, radius: 7.0, blend: 3.0, hFrom: [-100.0, 0.0] }, { x: -112.0, z: -12.0, radius: 8.0, blend: 6.0, hFrom: [-100.0, 0.0] }, { x: -126.0, z: 0.0, radius: 7.0, blend: 3.0, hFrom: [-100.0, 0.0] }, { x: -112.0, z: 0.0, radius: 8.0, blend: 6.0, hFrom: [-100.0, 0.0] }, { x: -126.0, z: 12.0, radius: 7.0, blend: 3.0, hFrom: [-100.0, 0.0] }, { x: -112.0, z: 12.0, radius: 8.0, blend: 6.0, hFrom: [-100.0, 0.0] }, { x: -126.0, z: 24.0, radius: 7.0, blend: 3.0, hFrom: [-100.0, 0.0] }, { x: -112.0, z: 24.0, radius: 8.0, blend: 6.0, hFrom: [-100.0, 0.0] },
                // центральная трещина: ровное плато под вулканическую расщелину
                { x: -13.0, z: 0.0, radius: 7.0, blend: 9.0, hFrom: [0.0, 0.0] }, { x: -6.5, z: 0.0, radius: 8.0, blend: 9.0, hFrom: [0.0, 0.0] }, { x: 0.0, z: 0.0, radius: 9.0, blend: 9.0, hFrom: [0.0, 0.0] }, { x: 6.5, z: 0.0, radius: 8.0, blend: 9.0, hFrom: [0.0, 0.0] }, { x: 13.0, z: 0.0, radius: 7.0, blend: 9.0, hFrom: [0.0, 0.0] },
                // северное ущелье в саванну (те же площадки, что были у южного прохода саванны до разворота)
                { x: 0.0, z: -80.0, radius: 2.2, blend: 2.5, hFrom: [0.0, -70.0] }, { x: 0.0, z: -86.5, radius: 2.2, blend: 3.0, hFrom: [0.0, -70.0], dh: 0.0 }, { x: 0.0, z: -90.5, radius: 2.2, blend: 3.5, hFrom: [0.0, -70.0], dh: 0.22 }, { x: 0.0, z: -94.0, radius: 2.2, blend: 4.5, hFrom: [0.0, -70.0], dh: 0.6 }, { x: 0.0, z: -97.0, radius: 2.2, blend: 4.5, hFrom: [0.0, -70.0], dh: 0.6 },
                // лагерь экспедиции (остатки отряда Малакара) на уровне входа из саванны
            { x: -45.0, z: -80.0, radius: 7.0, blend: 5.0, hFrom: [0.0, -70.0] }, { x: -39.0, z: -80.0, radius: 5.0, blend: 5.0, hFrom: [0.0, -70.0] }, { x: -51.0, z: -80.0, radius: 5.0, blend: 5.0, hFrom: [0.0, -70.0] },
            // восточное ущелье в Долину Забытых Эпох
                { x: 130.0, z: 0.0, radius: 2.2, blend: 2.5, hFrom: [120.0, 0.0] }, { x: 136.5, z: 0.0, radius: 2.2, blend: 3.0, hFrom: [120.0, 0.0], dh: 0.00 }, { x: 140.5, z: 0.0, radius: 2.2, blend: 3.5, hFrom: [120.0, 0.0], dh: 0.22 }, { x: 144.0, z: 0.0, radius: 2.2, blend: 4.0, hFrom: [120.0, 0.0], dh: 0.60 }, { x: 147.0, z: 0.0, radius: 2.0, blend: 4.5, hFrom: [120.0, 0.0], dh: 0.60 }
            ],
            lavaFree: [{ x: -122.0, z: 0.0, hx: 34.0, hz: 34.0 }, { x: -45.0, z: -80.0, hx: 14.0, hz: 12.0 }],
            // Лавовые реки (lava.js): точки идут по течению — с гор к озёрам. w — ширина, meander — изгибы, from/to — доля ширины в начале/конце.
            lavaRivers: [
                // западная река: с южного хребта вниз, мимо камней, в западное озеро
                { w: 5.2, meander: 1.9, seed: 11, from: 0.45, to: 1.0, points: [[-46.0, 101.0], [-50.0, 84.0], [-41.0, 66.0], [-46.0, 46.0], [-40.0, 30.0], [-36.0, 16.0], [-40.0, 2.0], [-38.0, -12.0], [-46.0, -22.0], [-50.0, -30.0]] },
                // восточная река: с южного хребта в восточное озеро
                { w: 4.8, meander: 1.9, seed: 23, from: 0.45, to: 1.0, points: [[54.0, 101.0], [50.0, 86.0], [56.0, 72.0], [50.0, 56.0], [40.0, 44.0], [34.0, 30.0], [30.0, 16.0], [38.0, 4.0], [32.0, -10.0], [36.0, -22.0], [39.0, -30.0]] },
                // перемычка между реками к югу от пещеры
                { w: 3.4, meander: 1.5, seed: 31, from: 0.9, to: 0.9, points: [[-41.0, 66.0], [-30.0, 60.0], [-16.0, 60.0], [-4.0, 64.0], [10.0, 58.0], [22.0, 46.0], [34.0, 42.0], [40.0, 44.0]] },
                // с восточных гор
                { w: 3.8, meander: 1.7, seed: 47, from: 0.4, to: 1.0, points: [[151.0, 32.0], [134.0, 34.0], [120.0, 28.0], [106.0, 34.0], [94.0, 24.0], [80.0, 22.0], [70.0, 30.0], [62.0, 42.0], [50.0, 56.0]] },
                // с юго-западных гор
                { w: 3.6, meander: 1.6, seed: 53, from: 0.4, to: 1.0, points: [[-96.0, 101.0], [-92.0, 86.0], [-78.0, 80.0], [-64.0, 84.0], [-50.0, 84.0]] },
                // северо-восточный поток у входа из саванны: первое, что видит герой
                { w: 4.0, meander: 1.6, seed: 61, from: 0.4, to: 1.0, points: [[62.0, -101.0], [56.0, -88.0], [42.0, -80.0], [32.0, -72.0], [34.0, -60.0], [28.0, -52.0]] },
                // короткие тупиковые рукава (сходят на нет)
                { w: 2.4, meander: 1.1, seed: 71, from: 1.0, to: 0.0, points: [[-36.0, 16.0], [-26.0, 20.0], [-20.0, 30.0], [-22.0, 38.0]] },
                { w: 2.4, meander: 1.1, seed: 73, from: 1.0, to: 0.0, points: [[38.0, 4.0], [48.0, 0.0], [58.0, 4.0], [64.0, -2.0]] },
                { w: 2.2, meander: 1.0, seed: 79, from: 1.0, to: 0.0, points: [[42.0, -80.0], [36.0, -86.0], [26.0, -86.0], [20.0, -82.0]] },
                // северо-восточный угол (около 115, -40): тонкие ручейки с гор сходятся в маленькое озерцо
                { w: 2.0, meander: 1.2, seed: 83, from: 0.7, to: 1.0, points: [[151.0, -58.0], [139.0, -54.0], [129.0, -47.0], [119.0, -42.0], [111.0, -36.0], [106.0, -31.0]] },
                { w: 1.8, meander: 1.2, seed: 89, from: 0.7, to: 1.0, points: [[127.0, -101.0], [124.0, -88.0], [130.0, -75.0], [124.0, -62.0], [121.0, -51.0], [119.0, -42.0]] },
                { w: 1.7, meander: 1.0, seed: 97, from: 0.7, to: 1.0, points: [[151.0, -29.0], [140.0, -31.0], [130.0, -37.0], [119.0, -42.0]] },
                { w: 1.6, meander: 0.9, seed: 101, from: 1.0, to: 0.0, points: [[124.0, -62.0], [115.0, -65.0], [108.0, -71.0], [100.0, -70.0]] },
                { w: 1.6, meander: 0.9, seed: 103, from: 1.0, to: 0.0, points: [[106.0, -31.0], [99.0, -36.0], [94.0, -44.0], [95.0, -52.0]] },
                // разлом у входа в недра: приток с восточной реки и расходящиеся трещины
                { w: 2.2, meander: 1.0, seed: 113, from: 1.0, to: 0.9, points: [[30.0, 16.0], [22.0, 14.0], [14.0, 15.0], [6.0, 13.0], [2.0, 12.0]] },
                { w: 1.1, meander: 0.6, seed: 127, from: 1.0, to: 0.0, points: [[-4.0, 15.0], [-9.0, 18.0], [-13.0, 17.0], [-17.0, 20.0]] },
                { w: 1.1, meander: 0.6, seed: 131, from: 1.0, to: 0.0, points: [[-2.0, 18.0], [-3.0, 23.0], [-1.0, 27.0]] },
                { w: 1.0, meander: 0.5, seed: 137, from: 1.0, to: 0.0, points: [[-4.0, 7.0], [-9.0, 3.0], [-14.0, 3.0], [-17.0, -1.0]] },
                { w: 1.0, meander: 0.5, seed: 139, from: 1.0, to: 0.0, points: [[4.0, 6.0], [8.0, 1.0], [13.0, 0.0], [15.0, -4.0]] },
                { w: 1.5, meander: 0.8, seed: 107, from: 1.0, to: 0.0, points: [[130.0, -37.0], [126.0, -28.0], [118.0, -22.0], [114.0, -14.0]] }
            ],
            lavaPools: [{ x: -51.0, z: -32.0, r: 6.5 }, { x: 40.0, z: -33.0, r: 5.5 }, { x: 27.0, z: -49.0, r: 4.5 }, { x: 105.0, z: -30.0, r: 3.0 }],
            // Разлом — вход в недра вулкана (вместо пещеры): яма с лавой на дне, лава течёт к порталу на северном краю
            // огненное кольцо портала в недра на ровном месте перед разломом: круг корки с трещинами (lavaCracks) + светящееся кольцо (lavaRing, рисует шейдер земли)
            lavaCracks: [{ x: 0.0, z: -7.0, rx: 2.7, rz: 2.7 }],
            lavaRing: { x: 0.0, z: -7.0, r: 1.9 },
            // поле застывшей корки (серо-синий базальт со швами, как на исходной картинке): всё за разломом до реки-перемычки на юге и до восточной реки
            lavaCrust: [{ soft: 3.0, points: [[-16.0, 14.0], [5.0, 15.0], [29.0, 17.0], [33.0, 30.0], [37.0, 41.0], [24.0, 46.0], [13.0, 56.0], [-2.0, 62.0], [-16.0, 58.0], [-23.0, 45.0], [-21.0, 28.0]] }],
            lavaPits: [{ x: 0.0, z: 11.0, rx: 2.9, rz: 7.2, depth: 2.7, wall: 2.3, lip: 0.42, flow: [0.0, -0.55] }],
            hills: { amplitude: 3.2, inclineX: 0.0, inclineZ: 0.1 },
            paths: [
                { type: 'dirt', width: 2.4, thin: true, clearMargin: 1.6, points: [[0.0, -78.0], [0.0, -60.0], [8.0, -40.0], [6.0, -28.0]] },
                { type: 'dirt', width: 2.2, thin: true, clearMargin: 1.4, points: [[-3.0, -77.0], [-14.0, -75.5], [-26.0, -76.5], [-33.0, -77.0], [-38.5, -76.5]] }
            ]
        },

        atmosphere: { sky: 0x7a3219, skyTop: 0x181113, fogColor: 0x46291f, fogDensity: 0.0080 },   // зарево у горизонта, тёмное дымное небо
        lighting: { hemiSky: 0xc9a28c, hemiGround: 0x3a1c12, hemiIntensity: 1.05, sunColor: 0xff9460, sunIntensity: 0.80 },
        cameraAngle: 0.0,
        noFerns: [{ x: 0.0, z: -89.0, rx: 10.0, rz: 10.0 }],
        spawns: {
            default:      { x: 0.0, z: -78.5, r: 3.14 },
            fromSavanna:  { x: 0.0, z: -78.5, r: 3.14 },
            fromValley:   { x: 128.0, z: 0.0, r: 1.57 },      // выход из восточного ущелья, лицом на запад      // выход из северного ущелья, лицом на юг
            fromFrost:    { x: 128.0, z: 0.0, r: 1.57 },      // выход из Морозного хребта
            fromForges:   { x: -125.0, z: -69.5, r: 3.14 },   // выход из Кузен Эмберстоуна, лицом на юг (от портала)
            fromDepths:   { x: 0.0, z: -11.5, r: 0.0 }      // подъём из недр у южного края трещины, лицом на юг (от трещины)
        },

        exits: [
            { id: 'toSavanna', x: 0.0, z: -96.0, radius: 2.0, to: 'savanna', spawn: 'fromBurnt', label: 'Золотая саванна', color: 0xffc9a0, height: 5.0, track: true, noRing: true, r: Math.PI, fog: { w: 3.4, h: 7.0, dz: 0.5, from: 6.5, n: 1, density: 0.2, color: 0xcbb3a4 } },
            // Восточный проход в Морозный хребет
            { id: 'toFrost', x: 146.0, z: 0.0, radius: 2.0, to: 'frostRidge', spawn: 'fromBurnt', label: 'Морозный хребет', color: 0xcfe8ff, height: 5.0, track: true, noRing: true, r: 1.57, fog: { w: 3.4, h: 7.0, dz: 0.5, from: 6.5, n: 1, density: 0.2, color: 0xb4c2cc } },
            // Спуск в недра вулкана у южного края трещины (заготовка под будущий данж: пока пустая локация-заглушка)
            { id: 'toDepths', x: 0.0, z: -7.0, radius: 1.5, height: 2.6, noRing: true, color: 0x6e8fff, to: 'volcanoDepths', spawn: 'entrance', label: 'Спуск в недра', minLevel: 15 },
            // Кузни Эмберстоуна (бывший данж «Недра вулкана», локация magmaDepths): чёрный ход цитадели на северо-западе
            { id: 'toForges', x: -125.0, z: -75.0, radius: 1.5, height: 2.6, color: 0x6e8fff, to: 'magmaDepths', spawn: 'entrance', label: 'Кузни Эмберстоуна', minLevel: 15 }
        ],

        clearings: [
            { x: 0.0, z: 0.0, radius: 22.0 },   // трещина
            { x: 0.0, z: -84.0, radius: 9.0 },
            { x: 0.0, z: -93.0, radius: 8.0 },
            { x: -125.0, z: 0.0, radius: 34.0 },   // цитадель у западного края
            { x: -45.0, z: -80.0, radius: 11.0 },   // лагерь экспедиции
            { x: -125.0, z: -73.0, radius: 8.0 }   // портал в Кузни Эмберстоуна
        ],

        groups: [
            // Камни и скальные выходы
            { id: 'bl_rocks_1', type: 'rocks', x: -48.0, z: 8.0, radius: 7.0, count: 4, scaleMin: 0.9, scaleMax: 2.4, seed: 2101 },
            { id: 'bl_rocks_2', type: 'rocks', x: 52.0, z: 12.0, radius: 7.0, count: 4, scaleMin: 0.9, scaleMax: 2.4, seed: 2102 },
            { id: 'bl_rocks_3', type: 'rocks', x: -34.0, z: 42.0, radius: 8.0, count: 5, scaleMin: 0.9, scaleMax: 2.4, seed: 2103 },
            { id: 'bl_rocks_4', type: 'rocks', x: 24.0, z: 40.0, radius: 6.0, count: 3, scaleMin: 0.9, scaleMax: 2.2, seed: 2104 },
            { id: 'bl_rocks_5', type: 'rocks', x: -92.0, z: -30.0, radius: 9.0, count: 5, scaleMin: 0.9, scaleMax: 2.4, seed: 2105 },
            { id: 'bl_rocks_6', type: 'rocks', x: 112.0, z: 12.0, radius: 9.0, count: 5, scaleMin: 0.9, scaleMax: 2.4, seed: 2106 },
            { id: 'bl_rocks_7', type: 'rocks', x: 20.0, z: -40.0, radius: 7.0, count: 3, scaleMin: 0.9, scaleMax: 2.2, seed: 2107 },
            // Рудные валуны у лагерей кобольдов-рудокопов
            { id: 'bl_ores_w', type: 'oreCluster', x: -72.0, z: -38.0, radius: 8.0, count: 5, seed: 2201 },
            { id: 'bl_ores_e', type: 'oreCluster', x: 68.0, z: -46.0, radius: 8.0, count: 5, seed: 2202 },
            { id: 'bl_ores_s', type: 'oreCluster', x: 36.0, z: 62.0, radius: 8.0, count: 4, seed: 2203 },
            { id: 'bl_nest_rocks', type: 'rocks', x: -116.0, z: 70.0, radius: 13.0, count: 6, scaleMin: 1.0, scaleMax: 2.6, seed: 2301 },
            { id: 'bl_harpy_rocks', type: 'rocks', x: 90.0, z: 54.0, radius: 15.0, count: 6, scaleMin: 1.0, scaleMax: 2.4, seed: 2302 }
        ],
        pickups: [],

        props: [
            // Цитадель Эмберстоун: задом к западному краю (тыл обрезан и уходит в горный пояс), фасадом на восток; низ — на уровне луга
            { id: 'burntLands.ember_citadel', prop: 'ember_citadel', x: -136.0, z: 0.0, r: Math.PI / 2, s: 28.0, yFrom: [-100.0, 0.0], dy: -0.2 },
            // Лагерь экспедиции (-45, -80): большой штабной шатёр (вход на +z, к костру), две малые палатки, костёр, брёвна; Малакар и Железнобородый перед шатром
            { id: 'burntLands.camp_tent_main', prop: 'camp_tent_main', x: -45.0, z: -83.0, r: 0.0 },
            { id: 'burntLands.camp_tent_1', prop: 'camp_tent_small', x: -54.0, z: -80.0, r: 1.05 },
            { id: 'burntLands.camp_fire', prop: 'campfire', x: -45.0, z: -74.5, r: 0.0, s: 1.3 },
            { id: 'burntLands.camp_log_1', prop: 'fallen_log', x: -48.6, z: -75.0, r: 1.57, s: 0.7 },
            { id: 'burntLands.camp_log_2', prop: 'fallen_log', x: -41.4, z: -75.0, r: 1.57, s: 0.7 },
            { id: 'burntLands.malakar', prop: 'npc_malakar', x: -46.6, z: -77.5, r: 0.25 },
            { id: 'burntLands.ironbeard', prop: 'npc_ironbeard', x: -43.4, z: -77.5, r: -0.25 },
            // Гнездо псевдодраконов: кости у кладок
            { id: 'burntLands.nest_bones_1', prop: 'bone_pile_4', x: -111.0, z: 66.0, r: 0.4 },
            { id: 'burntLands.nest_bones_2', prop: 'bone_pile_2', x: -121.0, z: 74.0, r: 2.1 },
            { id: 'burntLands.nest_bones_3', prop: 'bone_pile_5', x: -110.0, z: 76.0, r: 4.0 },
            { id: 'burntLands.nest_bones_4', prop: 'bone_pile_3', x: -122.0, z: 61.0, r: 5.2 },
            // Гнездо пепельных гарпий (юго-восток)
            { id: 'burntLands.harpy_bones_1', prop: 'bone_pile_4', x: 86.0, z: 58.0, r: 1.3 },
            { id: 'burntLands.harpy_bones_2', prop: 'bone_pile_1', x: 100.0, z: 62.0, r: 3.1 },
            { id: 'burntLands.harpy_bones_3', prop: 'bone_pile_2', x: 94.0, z: 44.0, r: 5.0 },
            { id: 'burntLands.harpy_bones_4', prop: 'bone_pile_5', x: 70.0, z: 58.0, r: 0.6 },

            { id: 'burntLands.dead_1', prop: 'charred_tree', x: -85.3, z: -24.5, r: 3.74, s: 1.62 },
            { id: 'burntLands.dead_2', prop: 'charred_tree', x: -94.9, z: -27.5, r: 4.86, s: 1.36 },
            { id: 'burntLands.dead_3', prop: 'charred_tree', x: -87.7, z: -17.3, r: 4.61, s: 1.41 },
            { id: 'burntLands.dead_4', prop: 'charred_tree', x: -85.8, z: -30.8, r: 1.07, s: 1.12 },
            { id: 'burntLands.dead_5', prop: 'charred_tree', x: -92.0, z: -33.5, r: 2.47, s: 1.15 },
            { id: 'burntLands.dead_6', prop: 'charred_tree', x: -94.2, z: 61.5, r: 1.55, s: 1.32 },
            { id: 'burntLands.dead_7', prop: 'charred_tree', x: -104.3, z: 64.0, r: 5.94, s: 1.17 },
            { id: 'burntLands.dead_8', prop: 'charred_tree', x: -100.7, z: 60.4, r: 1.01, s: 1.16 },
            { id: 'burntLands.dead_9', prop: 'charred_tree', x: -111.6, z: 45.7, r: 2.30, s: 1.56 },
            { id: 'burntLands.dead_10', prop: 'charred_tree', x: -85.9, z: 55.6, r: 4.31, s: 1.44 },
            { id: 'burntLands.dead_11', prop: 'charred_tree', x: 86.5, z: -15.1, r: 0.86, s: 1.69 },
            { id: 'burntLands.dead_12', prop: 'charred_tree', x: 85.2, z: -10.5, r: 1.47, s: 1.51 },
            { id: 'burntLands.dead_13', prop: 'charred_tree', x: 88.2, z: -6.8, r: 2.07, s: 1.35 },
            { id: 'burntLands.dead_14', prop: 'charred_tree', x: 85.5, z: -25.4, r: 4.08, s: 1.26 },
            { id: 'burntLands.dead_15', prop: 'charred_tree', x: 94.6, z: -25.3, r: 1.17, s: 1.51 },
            { id: 'burntLands.dead_16', prop: 'charred_tree', x: 104.4, z: 48.2, r: 6.16, s: 1.36 },
            { id: 'burntLands.dead_17', prop: 'charred_tree', x: 108.5, z: 60.7, r: 1.75, s: 1.69 },
            { id: 'burntLands.dead_18', prop: 'charred_tree', x: 88.6, z: 46.6, r: 5.79, s: 1.47 },
            { id: 'burntLands.dead_19', prop: 'charred_tree', x: 93.3, z: 58.8, r: 3.20, s: 1.21 },
            { id: 'burntLands.dead_20', prop: 'charred_tree', x: 97.8, z: 58.1, r: 4.89, s: 1.29 },
            { id: 'burntLands.dead_21', prop: 'charred_tree', x: 22.3, z: 53.2, r: 3.18, s: 1.20 },
            { id: 'burntLands.dead_22', prop: 'charred_tree', x: 26.2, z: 57.1, r: 1.29, s: 1.63 },
            { id: 'burntLands.dead_23', prop: 'charred_tree', x: 41.7, z: 64.9, r: 1.30, s: 1.69 },
            { id: 'burntLands.dead_24', prop: 'charred_tree', x: 32.7, z: 64.1, r: 3.38, s: 1.69 },
            { id: 'burntLands.dead_25', prop: 'charred_tree', x: 27.3, z: 73.2, r: 3.85, s: 1.56 },
            { id: 'burntLands.dead_26', prop: 'charred_tree', x: -19.9, z: -49.9, r: 1.75, s: 1.46 },
            { id: 'burntLands.dead_27', prop: 'charred_tree', x: -35.7, z: -50.8, r: 1.53, s: 1.44 },
            { id: 'burntLands.dead_28', prop: 'charred_tree', x: -29.2, z: -54.9, r: 4.97, s: 1.40 },
            { id: 'burntLands.dead_29', prop: 'charred_tree', x: -23.6, z: -43.5, r: 1.38, s: 1.22 },
            { id: 'burntLands.dead_30', prop: 'charred_tree', x: -34.8, z: -58.2, r: 3.50, s: 1.12 },
            { id: 'burntLands.dead_31', prop: 'charred_tree', x: 59.6, z: -22.0, r: 2.53, s: 1.17 },
            { id: 'burntLands.dead_32', prop: 'charred_tree', x: 69.2, z: -16.5, r: 4.96, s: 1.30 },
            { id: 'burntLands.dead_33', prop: 'charred_tree', x: 63.9, z: -14.9, r: 5.77, s: 1.29 },
            { id: 'burntLands.dead_34', prop: 'charred_tree', x: 61.8, z: -27.7, r: 1.42, s: 1.11 },
            { id: 'burntLands.dead_35', prop: 'charred_tree', x: 53.1, z: -23.0, r: 4.71, s: 1.39 },
            { id: 'burntLands.dead_36', prop: 'charred_tree', x: -49.7, z: 17.4, r: 5.85, s: 1.65 },
            { id: 'burntLands.dead_37', prop: 'charred_tree', x: -57.0, z: 22.4, r: 1.13, s: 1.60 },
            { id: 'burntLands.dead_38', prop: 'charred_tree', x: -63.6, z: 10.1, r: 6.12, s: 1.22 },
            { id: 'burntLands.dead_39', prop: 'charred_tree', x: -69.4, z: 23.6, r: 3.94, s: 1.40 },
            { id: 'burntLands.dead_40', prop: 'charred_tree', x: -59.5, z: 8.1, r: 4.73, s: 1.17 },
            // пещера ember_cavern убрана: вход в недра — разлом (terrain.lavaPits). Откат: { id: 'burntLands.cavern', prop: 'ember_cavern', x: 0.0, z: 3.2, r: 3.1416 }   // гигантская вулканическая трещина (позже — вход в данж)
            // Лавовые плиты (Meshy) по бокам от входа в недра
            // лавовые плиты-меши (lava_rift, lava_plateau) у пещеры убраны: вместо них пятна трещин в шейдере земли (terrain.lavaCracks)
            { id: 'burntLands.east_pass', prop: 'twinstone_pass', x: 145.0, z: 0.0, r: 4.71, yFrom: [120.0, 0.0], dy: 0.10 },
            { id: 'burntLands.north_pass', prop: 'twinstone_pass', x: 0.0, z: -95.0, r: 0.0, yFrom: [0.0, -70.0], dy: 0.10 }
        ],

        creatures: [
            // Гнездо изумрудных псевдодраконов (-116, 70)
            { id: 'bl_skywyrm_1', type: 'skywyrm', x: -111.7, z: 70.8, r: 0.00, level: 19 },
            { id: 'bl_skywyrm_2', type: 'skywyrm', x: -104.3, z: 60.0, r: 0.80, level: 20 },
            { id: 'bl_skywyrm_3', type: 'skywyrm', x: -102.3, z: 80.0, r: 1.60, level: 21 },
            { id: 'bl_skywyrm_4', type: 'skywyrm', x: -121.2, z: 61.5, r: 2.40, level: 19 },
            { id: 'bl_skywyrm_5', type: 'skywyrm', x: -121.0, z: 75.0, r: 3.20, level: 20 },
            { id: 'bl_skywyrm_6', type: 'skywyrm', x: -114.1, z: 50.4, r: 4.00, level: 21 },
            { id: 'bl_skywyrm_7', type: 'skywyrm', x: -94.7, z: 69.3, r: 4.80, level: 19 },
            { id: 'bl_skywyrm_8', type: 'skywyrm', x: -114.7, z: 80.5, r: 5.60, level: 20 },
            // Огненные элементали и драконорождённые у (-62, 63)
            { id: 'bl_fire_elemental_9', type: 'fire_elemental', x: -56.0, z: 55.0, r: 0.00, level: 17, rank: 'normal' },
            { id: 'bl_fire_elemental_10', type: 'fire_elemental', x: -68.0, z: 55.0, r: 1.30, level: 18, rank: 'normal' },
            { id: 'bl_fire_elemental_11', type: 'fire_elemental', x: -53.9, z: 72.0, r: 2.60, level: 17, rank: 'normal' },
            { id: 'bl_fire_elemental_12', type: 'fire_elemental', x: -70.1, z: 72.1, r: 3.90, level: 18, rank: 'normal' },
            { id: 'bl_fire_elemental_13', type: 'fire_elemental', x: -62.0, z: 48.0, r: 5.20, level: 17, rank: 'normal' },
            { id: 'bl_dragonborn_9', type: 'dragonborn_warrior', x: -50.0, z: 63.9, r: 0.00, level: 18, goldDrop: true },
            { id: 'bl_dragonborn_10', type: 'dragonborn_warrior', x: -74.1, z: 63.9, r: 2.10, level: 19, goldDrop: true },
            { id: 'bl_dragonborn_11', type: 'dragonborn_warrior', x: -62.0, z: 76.1, r: 4.20, level: 18, goldDrop: true },
            { id: 'bl_dragonborn_12', type: 'dragonborn_commander', x: -62.0, z: 64.0, r: 3.14, level: 20, rank: 'elite', goldDrop: true },
            // Полудраконы (10) и два голема между ними у (0, 60)
            { id: 'bl_wyrmguard_1', type: 'wyrmguard', x: -19.7, z: 52.6, r: 0.00, level: 21, goldDrop: true },
            { id: 'bl_wyrmguard_2', type: 'wyrmguard', x: -10.8, z: 46.0, r: 0.90, level: 22, goldDrop: true },
            { id: 'bl_wyrmguard_3', type: 'wyrmguard', x: -0.3, z: 49.3, r: 1.80, level: 23, goldDrop: true },
            { id: 'bl_wyrmguard_4', type: 'wyrmguard', x: 10.3, z: 46.1, r: 2.70, level: 21, goldDrop: true },
            { id: 'bl_wyrmguard_5', type: 'wyrmguard', x: 20.0, z: 51.8, r: 3.60, level: 22, goldDrop: true },
            { id: 'bl_wyrmguard_6', type: 'wyrmguard', x: -20.1, z: 67.5, r: 4.50, level: 23, goldDrop: true },
            { id: 'bl_wyrmguard_7', type: 'wyrmguard', x: -11.0, z: 73.8, r: 5.40, level: 21, goldDrop: true },
            { id: 'bl_wyrmguard_8', type: 'wyrmguard', x: -0.5, z: 70.2, r: 0.02, level: 22, goldDrop: true },
            { id: 'bl_wyrmguard_9', type: 'wyrmguard', x: 10.2, z: 73.1, r: 0.92, level: 23, goldDrop: true },
            { id: 'bl_wyrmguard_10', type: 'wyrmguard', x: 20.0, z: 64.7, r: 1.82, level: 21, goldDrop: true },
            { id: 'bl_magma_golem_7', type: 'magma_golem', x: -8.5, z: 59.9, r: 1.57, level: 20 },
            { id: 'bl_magma_golem_8', type: 'magma_golem', x: 8.1, z: 59.4, r: 4.71, level: 20 },
            // Лавовые пауки у (-30, -43)
            { id: 'bl_lava_spider_7', type: 'lava_spider', x: -30.7, z: -41.1, r: 0.00, level: 16 },
            { id: 'bl_lava_spider_8', type: 'lava_spider', x: -39.9, z: -37.0, r: 1.20, level: 17 },
            { id: 'bl_lava_spider_9', type: 'lava_spider', x: -21.5, z: -37.2, r: 2.40, level: 18 },
            { id: 'bl_lava_spider_10', type: 'lava_spider', x: -42.5, z: -49.5, r: 3.60, level: 16 },
            { id: 'bl_lava_spider_11', type: 'lava_spider', x: -20.0, z: -50.0, r: 4.80, level: 17 },
            // Каменные элементали на востоке равнины (разрежены)
            { id: 'bl_stone_elemental_1', type: 'stone_elemental', x: 84.0, z: -40.0, r: 0.00, level: 17, rank: 'normal' },
            { id: 'bl_stone_elemental_2', type: 'stone_elemental', x: 104.0, z: -56.0, r: 1.10, level: 18, rank: 'normal' },
            { id: 'bl_stone_elemental_3', type: 'stone_elemental', x: 100.0, z: -6.0, r: 2.20, level: 19, rank: 'normal' },
            { id: 'bl_stone_elemental_4', type: 'stone_elemental', x: 114.0, z: 22.0, r: 3.30, level: 17, rank: 'normal' },
            { id: 'bl_stone_elemental_5', type: 'stone_elemental', x: 62.0, z: -20.0, r: 4.40, level: 18, rank: 'normal' },
            { id: 'bl_stone_elemental_6', type: 'stone_elemental', x: 92.0, z: 30.0, r: 5.50, level: 19, rank: 'normal' },
            // Пепельные гончие, лавовые саламандры, обсидиановые скорпионы и стражи (разрежены)
            { id: 'bl_ash_hound_1', type: 'ash_hound', x: 54.0, z: -72.0, r: 0.00, level: 17 },
            { id: 'bl_ash_hound_2', type: 'ash_hound', x: 72.0, z: -60.0, r: 1.37, level: 18 },
            { id: 'bl_ash_hound_3', type: 'ash_hound', x: 90.0, z: -74.0, r: 2.74, level: 16 },
            { id: 'bl_ash_hound_4', type: 'ash_hound', x: 108.1, z: -64.2, r: 4.11, level: 17 },
            { id: 'bl_ash_hound_5', type: 'ash_hound', x: 66.0, z: -46.0, r: 5.48, level: 18 },
            { id: 'bl_lava_salamander_1', type: 'lava_salamander', x: 48.0, z: -8.0, r: 0.57, level: 16 },
            { id: 'bl_lava_salamander_2', type: 'lava_salamander', x: 69.5, z: 8.4, r: 1.94, level: 17 },
            { id: 'bl_lava_salamander_3', type: 'lava_salamander', x: 84.0, z: -24.0, r: 3.31, level: 15 },
            { id: 'bl_lava_salamander_4', type: 'lava_salamander', x: 56.0, z: 24.0, r: 4.68, level: 16 },
            { id: 'bl_lava_salamander_5', type: 'lava_salamander', x: 110.0, z: -34.0, r: 6.05, level: 17 },
            { id: 'bl_lava_salamander_6', type: 'lava_salamander', x: 40.0, z: -44.0, r: 1.14, level: 15 },
            { id: 'bl_ash_harpy_1', type: 'ash_harpy', x: 58.9, z: 52.2, r: 2.51, level: 18 },
            { id: 'bl_ash_harpy_2', type: 'ash_harpy', x: 78.0, z: 66.0, r: 3.88, level: 19 },
            { id: 'bl_ash_harpy_3', type: 'ash_harpy', x: 96.0, z: 50.0, r: 5.25, level: 17 },
            { id: 'bl_ash_harpy_4', type: 'ash_harpy', x: 112.0, z: 68.0, r: 0.34, level: 18 },
            { id: 'bl_ash_harpy_5', type: 'ash_harpy', x: 88.0, z: 40.0, r: 1.71, level: 19 },
            { id: 'bl_ash_harpy_6', type: 'ash_harpy', x: 106.0, z: 56.0, r: 4.40, level: 18 },
            { id: 'bl_obsidian_guardian_1', type: 'obsidian_guardian', x: -14.0, z: 22.0, r: 3.08, level: 21, rank: 'elite' },
            { id: 'bl_obsidian_guardian_2', type: 'obsidian_guardian', x: 14.7, z: 19.1, r: 4.45, level: 22, rank: 'elite' },
            { id: 'bl_obsidian_guardian_3', type: 'obsidian_guardian', x: -96.0, z: 26.0, r: 5.82, level: 20, rank: 'elite' },
            { id: 'bl_lava_spider_1', type: 'lava_spider', x: -30.0, z: -20.0, r: 0.00, level: 16 },
            { id: 'bl_lava_spider_2', type: 'lava_spider', x: 28.9, z: -25.9, r: 1.10, level: 17 },
            { id: 'bl_lava_spider_3', type: 'lava_spider', x: -36.2, z: 4.8, r: 2.20, level: 18 },
            { id: 'bl_lava_spider_4', type: 'lava_spider', x: 32.0, z: 4.0, r: 3.30, level: 16 },
            { id: 'bl_lava_spider_5', type: 'lava_spider', x: -32.5, z: -51.1, r: 4.40, level: 17 },
            { id: 'bl_lava_spider_6', type: 'lava_spider', x: 21.8, z: -52.5, r: 5.50, level: 18 },
            { id: 'bl_dragonborn_1', type: 'dragonborn_warrior', x: -88.3, z: 42.3, r: 1.0, level: 18, goldDrop: true },
            { id: 'bl_dragonborn_2', type: 'dragonborn_warrior', x: -79.3, z: 44.5, r: 2.4, level: 18, goldDrop: true },
            { id: 'bl_dragonborn_3', type: 'dragonborn_warrior', x: -92.9, z: 50.1, r: 0.3, level: 19, goldDrop: true },
            { id: 'bl_dragonborn_4', type: 'dragonborn_commander', x: -88.4, z: 57.9, r: 3.14, level: 20, rank: 'elite', goldDrop: true },
            { id: 'bl_kobold_1', type: 'kobold', x: -59.0, z: -46.0, r: 1.70, level: 15, goldDrop: true },
            { id: 'bl_kobold_2', type: 'kobold', x: -65.8, z: -42.5, r: 3.40, level: 15, goldDrop: true },
            { id: 'bl_kobold_3', type: 'kobold_pyromancer', x: -61.4, z: -53.4, r: 5.10, level: 16, goldDrop: true },
            { id: 'bl_kobold_4', type: 'kobold', x: -60.2, z: -43.6, r: 0.52, level: 16, goldDrop: true },
            { id: 'bl_kobold_5', type: 'kobold_pyromancer', x: -67.1, z: -46.9, r: 2.22, level: 16, goldDrop: true },
            { id: 'bl_kobold_11', type: 'kobold', x: -19.0, z: -62.0, r: 6.14, level: 15, goldDrop: true },
            { id: 'bl_kobold_12', type: 'kobold_pyromancer', x: -25.8, z: -58.5, r: 1.56, level: 15, goldDrop: true },
            { id: 'bl_kobold_13', type: 'kobold', x: 27.0, z: -66.0, r: 3.26, level: 15, goldDrop: true },
            { id: 'bl_kobold_14', type: 'kobold_pyromancer', x: 20.2, z: -62.5, r: 4.96, level: 15, goldDrop: true },
            { id: 'bl_fire_elemental_1', type: 'fire_elemental', x: -70.0, z: 20.0, r: 1.70, level: 17, rank: 'normal' },
            { id: 'bl_fire_elemental_2', type: 'fire_elemental', x: -48.0, z: 48.0, r: 3.40, level: 18, rank: 'normal' },
            { id: 'bl_fire_elemental_3', type: 'fire_elemental', x: -80.6, z: 53.4, r: 5.10, level: 17, rank: 'normal' },
            { id: 'bl_fire_elemental_4', type: 'fire_elemental', x: 72.0, z: 16.0, r: 0.52, level: 18, rank: 'normal' },
            { id: 'bl_fire_elemental_5', type: 'fire_elemental', x: 50.0, z: 50.0, r: 2.22, level: 17, rank: 'normal' },
            { id: 'bl_fire_elemental_7', type: 'fire_elemental', x: -30.1, z: 72.1, r: 5.62, level: 17, rank: 'normal' },
            { id: 'bl_fire_elemental_8', type: 'fire_elemental', x: 22.4, z: 75.5, r: 1.04, level: 18, rank: 'normal' },
            { id: 'bl_magma_golem_1', type: 'magma_golem', x: 23.1, z: -14.1, r: 1.70, level: 19 },
            { id: 'bl_magma_golem_2', type: 'magma_golem', x: -24.8, z: 11.2, r: 3.40, level: 19 },
            { id: 'bl_magma_golem_3', type: 'magma_golem', x: 12.0, z: 30.0, r: 5.10, level: 20 },
            { id: 'bl_magma_golem_4', type: 'magma_golem', x: -10.8, z: -29.8, r: 0.52, level: 20 },
            { id: 'bl_magma_golem_5', type: 'magma_golem', x: 42.0, z: 34.0, r: 2.22, level: 20 },
            { id: 'bl_magma_golem_6', type: 'magma_golem', x: -44.5, z: -24.8, r: 3.92, level: 19 }
        ]
    },


    // ------------------------------------------------------------------
    // Недра вулкана — ЗАГОТОВКА под будущий данж у центральной трещины Выжженной земли.
    // Пока пустая закрытая каверна без мобов: вход/выход по порталу. Не данж (isDungeon нет), чтобы не включались ступени мобов.
    // ------------------------------------------------------------------
    // ------------------------------------------------------------------
    // Недра вулкана (подземелье, js/temple.js, темы magma/obsidian). Вход: Выжженные земли (0, 8.6). Ступень мобов 20 (шаг 5).
    // Маршрут змейкой: Вестибюль → Шлаковая пещера → (восток) Озеро магмы → (север) Кузня Недр → (запад) Пепельная галерея → (север) Логово дракона.
    // ------------------------------------------------------------------
    magmaDepths: {
        id: 'magmaDepths',
        name: 'Кузни Эмберстоуна',   // бывшие «Недра вулкана»: id локации прежний (сохранения, счётчики убийств), новые недра — volcanoDepths
        isDungeon: true,
        surfaceLocation: 'burntLands',
        surfaceSpawn: 'fromForges',
        noMount: true,

        terrain: { size: 150, seed: 9901, biome: 'forest', flat: true, hidden: true, segments: 4, waterBody: { type: 'none' }, hills: { amplitude: 0.0, inclineX: 0.0, inclineZ: 0.0 }, baseHeight: 0.0, border: 0 },
        atmosphere: { sky: 0x120604, skyTop: 0x080303, fogColor: 0x1a0a06, fogDensity: 0.014 },
        lighting: { hemiSky: 0x7a4030, hemiGround: 0x2a1410, hemiIntensity: 1.1, sunColor: 0x804030, sunIntensity: 0.12 },
        cameraAngle: Math.PI,
        cameraDistance: 6.8, minDistance: 3.8, maxDistance: 8.5, pitchZoomedIn: 0.28, pitchZoomedOut: 0.52,

        spawns: {
            default:  { x: 0.0, z: -56.0, r: Math.PI },
            entrance: { x: 0.0, z: -56.0, r: Math.PI }
        },
        exits: [
            { id: 'toSurface', x: 0.0, z: -58.6, y: 0.02, radius: 1.2, height: 2.2, color: 0x6e8fff, to: 'burntLands', spawn: 'fromForges', label: 'Выход на поверхность' }
        ],

        dungeon: {
            kind: 'temple',
            id: 'magma_depths',
            minLevel: 15,
            // ступени мобов по 5 уровней: герой 14–18 → 15, 19–23 → 20 …
            bossId: 'md_boss_dragon',
            bossArena: [-26, 22, 22, 58],     // [x0, z0, x1, z1]: в этом прямоугольнике (Логово) босс держит бой без сброса
            bossExit: { id: 'bossExit', x: -1.0, z: 26.0, y: 0.02, radius: 1.2, height: 2.2, color: 0x6e8fff, to: 'burntLands', spawn: 'fromForges', label: 'Выход из кузен' },
            resetSeconds: 60,   // тест; до конца разработки не возвращать
            rooms: [
                { id: 'vestibule', x0: -4, z0: -60, x1: 4, z1: -50, h: 4.5, theme: 'magma', flames: [] },
                { id: 'ramp', x0: -2.5, z0: -50, x1: 2.5, z1: -40, h: 5, theme: 'magma', lights: [[0, 3.4, -45, 1.2, 14]] },
                { id: 'slag_cave', x0: -14, z0: -40, x1: 14, z1: -24, h: 7, theme: 'magma', ring: 6, cols: [[-9, -35], [9, -35], [-9, -29], [9, -29]], colR: 0.95, beams: 6,
                  flames: [[-12.5, -38.5], [12.5, -38.5], [-12.5, -25.5], [12.5, -25.5]], lights: [[0, 5.5, -32, 1.6, 24]] },
                { id: 'to_lake', x0: 14, z0: -35, x1: 24, z1: -29, h: 4.8, theme: 'obsidian', lights: [[19, 3.4, -32, 1.1, 13]] },
                { id: 'magma_lake', x0: 24, z0: -44, x1: 56, z1: -16, h: 9, theme: 'magma', beams: 8,
                  cols: [[34, -36], [50, -36], [34, -24], [50, -24]], colR: 1.0,
                  flames: [[26, -42], [54, -42], [26, -18], [54, -18]], lights: [[42, 6, -30, 2.4, 40], [30, 4, -36, 1.4, 20]] },
                { id: 'to_forge', x0: 38, z0: -16, x1: 44, z1: -6, h: 5, theme: 'obsidian', lights: [[41, 3.6, -11, 1.1, 13]] },
                { id: 'forge', x0: 26, z0: -6, x1: 58, z1: 16, h: 8, theme: 'obsidian', ring: 8, cols: [[31, -1], [53, -1], [31, 11], [53, 11]], colR: 1.0, beams: 8,
                  flames: [[28, -4], [56, -4], [28, 14], [56, 14]], lights: [[42, 6, 5, 2.0, 32]] },
                { id: 'to_gallery', x0: 14, z0: 3, x1: 26, z1: 9, h: 4.8, theme: 'obsidian', lights: [[20, 3.4, 6, 1.1, 13]] },
                { id: 'ash_gallery', x0: -22, z0: -2, x1: 14, z1: 14, h: 6.5, theme: 'magma', cols: [[-14, 2], [-14, 10], [-4, 2], [-4, 10], [6, 2], [6, 10]], colR: 0.9, beams: 6,
                  flames: [[-20.5, 0.5], [-20.5, 12.5], [12.5, 0.5], [12.5, 12.5]], lights: [[-4, 5, 6, 1.7, 30]] },
                { id: 'gate_corr', x0: -4, z0: 14, x1: 2, z1: 22, h: 5, theme: 'obsidian', lights: [[-1, 3.6, 18, 1.1, 13]] },
                { id: 'dragon_lair', x0: -26, z0: 22, x1: 22, z1: 58, h: 16, theme: 'magma', ring: 14, cols: [[-18, 30], [16, 30], [-18, 42], [16, 42], [-18, 52], [16, 52]], colR: 1.2, beams: 8,
                  flames: [[-24, 24.5], [20, 24.5], [-24, 55.5], [20, 55.5]], lights: [[-2, 11, 40, 2.6, 46], [-2, 6, 28, 1.3, 22]] }
            ],
            doors: [
                { x: 0, z: -40, axis: 'z', w: 5 },
                { x: 14, z: -32, axis: 'x', w: 6 },
                { x: 24, z: -32, axis: 'x', w: 6 },
                { x: 41, z: -16, axis: 'z', w: 6 },
                { x: 41, z: -6, axis: 'z', w: 6 },
                { x: 26, z: 6, axis: 'x', w: 6 },
                { x: 14, z: 6, axis: 'x', w: 6 },
                { x: -1, z: 14, axis: 'z', w: 6 },
                { x: -1, z: 22, axis: 'z', w: 6 }
            ]
        },

        creatures: [
            // --- Кузни Эмберстоуна: уровень мобов задаёт dungeonMobLevel (ступень 20) ---
            { id: 'md_cave_1', type: 'fire_elemental', x: -6, z: -33, r: 0.5, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_cave_2', type: 'fire_elemental', x: 6, z: -30, r: 3.6, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_cave_3', type: 'magma_golem', x: 0, z: -27, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_lake_1', type: 'magma_golem', x: 28, z: -38, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'md_lake_2', type: 'fire_elemental', x: 54, z: -38, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_lake_3', type: 'fire_elemental', x: 54, z: -22, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_lake_4', type: 'magma_golem', x: 42, z: -20, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'md_forge_1', type: 'fire_elemental', x: 33, z: 6, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'md_forge_2', type: 'fire_elemental', x: 51, z: 6, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'md_forge_boss', type: 'magma_golem', name: 'Горнило Недр', rank: 'boss', scale: 2.4, x: 42, z: 11, r: 3.14, behavior: 'aggressive', aggroRadius: 9.0, leashRadius: 26.0 },
            { id: 'md_cave_s1', type: 'lava_spider', x: -11, z: -27, r: 0.8, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_cave_s2', type: 'lava_spider', x: 11, z: -37, r: 2.4, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_lake_s1', type: 'lava_spider', x: 34, z: -40, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_lake_s2', type: 'lava_spider', x: 34, z: -20, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'md_gal_s1', type: 'lava_spider', x: 3, z: 11, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_gal_s2', type: 'lava_spider', x: -12, z: 0, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_lair_s1', type: 'lava_spider', x: -12, z: 32, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'md_lair_s2', type: 'lava_spider', x: 10, z: 32, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'md_gal_1', type: 'magma_golem', x: 8, z: 6, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_gal_2', type: 'fire_elemental', x: -2, z: 6, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_gal_3', type: 'magma_golem', x: -10, z: 6, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'md_gal_4', type: 'fire_elemental', x: -18, z: 6, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            // Босс: красный дракон в Логове
            { id: 'md_db_1', type: 'dragonborn_warrior', x: -8, z: 27, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal', goldDrop: true },
            { id: 'md_db_2', type: 'dragonborn_warrior', x: 6, z: 27, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal', goldDrop: true },
            { id: 'md_db_3', type: 'dragonborn_warrior', x: -14, z: 47, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal', goldDrop: true },
            { id: 'md_db_4', type: 'dragonborn_warrior', x: 10, z: 47, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal', goldDrop: true },
            { id: 'md_db_5', type: 'dragonborn_commander', x: -2, z: 53, r: 3.14, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite', goldDrop: true },
            { id: 'md_db_6', type: 'dragonborn_warrior', x: -8, z: 9, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal', goldDrop: true },
            { id: 'md_db_7', type: 'dragonborn_commander', x: 30, z: 0, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite', goldDrop: true },
            { id: 'md_boss_dragon', type: 'red_dragon', rank: 'boss', x: -2, z: 44, r: Math.PI, behavior: 'aggressive', aggroRadius: 14.0, leashRadius: 48.0 }
        ],
        decorations: [],
        groups: []
    },

    // Недра вулкана (новые): природные пещеры под разломом — depths.js (dungeon.kind 'depths'). Пока каркас: залы, лава, камера; мобов и босса ещё нет.
    volcanoDepths: {
        id: 'volcanoDepths',
        name: 'Недра вулкана',
        isDungeon: true,
        surfaceLocation: 'burntLands',
        surfaceSpawn: 'fromDepths',
        noMount: true,

        terrain: { size: 350, seed: 9911, biome: 'forest', flat: true, hidden: true, segments: 4, waterBody: { type: 'none' }, hills: { amplitude: 0.0, inclineX: 0.0, inclineZ: 0.0 }, baseHeight: 0.0, border: 0 },
        atmosphere: { sky: 0x140705, skyTop: 0x070303, fogColor: 0x1c0b07, fogDensity: 0.0075 },
        lighting: { hemiSky: 0x8a8084, hemiGround: 0x74645f, hemiIntensity: 1.5, sunColor: 0x806050, sunIntensity: 0.10 },
        cameraAngle: Math.PI,
        cameraDistance: 9.5, minDistance: 3.8, maxDistance: 22.0, pitchZoomedIn: 0.24, pitchZoomedOut: 0.62,

        spawns: {
            default:  { x: 0.0, z: -141.5, r: Math.PI },
            entrance: { x: 0.0, z: -141.5, r: Math.PI }
        },
        exits: [
            { id: 'toSurface', x: 0.0, z: -148.0, y: 0.02, radius: 1.3, height: 2.4, color: 0xff7a30, to: 'burntLands', spawn: 'fromDepths', label: 'Подъём на поверхность' }
        ],

        dungeon: { kind: 'depths', id: 'volcano_depths', minLevel: 15, resetSeconds: 60,
            bossId: 'vd_boss_emberlord', bossArena: [28.0, 104.0, 88.0, 162.0],
            bossExit: { id: 'bossExit', x: 57.2, z: 147.0, y: 0.02, radius: 1.3, height: 2.4, color: 0xff7a30, to: 'burntLands', spawn: 'fromDepths', label: 'Выход из недр' } },
        creatures: [
            // Босс: Владыка Расплавленной Короны (раньше Сердце горы) — в центре Печати (центр зала босса, depths.js _seal)
            { id: 'vd_boss_emberlord', type: 'infernal_emberlord', name: 'Владыка Расплавленной Короны', rank: 'boss', scale: 1.35, x: 57.2, z: 132.6, r: -1.85, behavior: 'aggressive', aggroRadius: 16, leashRadius: 44 },
            // «Горло»: магмовые големы-привратники
            { id: 'vd_throat_golem_1', type: 'magma_golem', x: -6.6, z: -107.8, r: 3.14, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'elite' },
            { id: 'vd_throat_golem_2', type: 'magma_golem', x: -2.7, z: -86.7, r: 3.14, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal' },
            // «Гнездовье»: псевдодраконы стерегут кладки, у остова — багровый полудракон (элита)
            { id: 'vd_nest_wyrm_1', type: 'skywyrm', x: -25.3, z: 111.8, r: 0.6, behavior: 'aggressive', aggroRadius: 10, leashRadius: 30, rank: 'elite' },
            // Детёныши у кладок; внутри данжа их уровень автоматически совпадает со ступенью уровня героя.
            { id: 'vd_nest_hatchling_1', type: 'emberwing', x: -11.2, z: 114.5, r: 0.4, behavior: 'aggressive', aggroRadius: 8, leashRadius: 20, wanderRadius: 0, rank: 'normal' },
            { id: 'vd_nest_hatchling_2', type: 'emberwing', x: -35.8, z: 98.1, r: 2.4, behavior: 'aggressive', aggroRadius: 8, leashRadius: 20, wanderRadius: 0, rank: 'normal' },
            { id: 'vd_nest_hatchling_3', type: 'emberwing', x: -22.1, z: 124.9, r: 5.2, behavior: 'aggressive', aggroRadius: 8, leashRadius: 20, wanderRadius: 0, rank: 'normal' },
            { id: 'vd_nest_wyrm_2', type: 'skywyrm', x: -14.6, z: 108.8, r: 3.9, behavior: 'aggressive', aggroRadius: 10, leashRadius: 30, rank: 'normal' },
            { id: 'vd_nest_wyrm_3', type: 'skywyrm', x: -17.9, z: 122.1, r: 2.2, behavior: 'aggressive', aggroRadius: 10, leashRadius: 30, rank: 'elite' },
            { id: 'vd_nest_wyrm_4', type: 'skywyrm', x: -39.7, z: 114.9, r: 5.1, behavior: 'aggressive', aggroRadius: 10, leashRadius: 30, rank: 'normal' },
            { id: 'vd_nest_guard', type: 'wyrmguard', x: -46.6, z: 118.4, r: 1.2, behavior: 'aggressive', aggroRadius: 10, leashRadius: 32, rank: 'elite', goldDrop: true },
            // «Гнездовье», у входа в зал: пара пепельных гарпий
            { id: 'vd_nest_harpy_1', type: 'ash_harpy', x: -17.9, z: 100.7, r: 3.5, behavior: 'aggressive', aggroRadius: 10, leashRadius: 28, rank: 'normal' },
            { id: 'vd_nest_harpy_2', type: 'ash_harpy', x: -42.7, z: 96.6, r: 0.4, behavior: 'aggressive', aggroRadius: 10, leashRadius: 28, rank: 'elite' },
            // «Столпы»: огнеклешневые скорпионы среди базальта, над залом кружит нетопырь
            { id: 'vd_pillar_scorp_1', type: 'ember_scorpion', x: 0.1, z: -72.9, r: 3.14, behavior: 'aggressive', aggroRadius: 9, leashRadius: 26, rank: 'normal' },
            { id: 'vd_pillar_scorp_2', type: 'ember_scorpion', x: 12.7, z: -41.7, r: 1.2, behavior: 'aggressive', aggroRadius: 9, leashRadius: 26, rank: 'elite' },
            { id: 'vd_pillar_scorp_3', type: 'ember_scorpion', x: -16.1, z: -41.9, r: 4.6, behavior: 'aggressive', aggroRadius: 9, leashRadius: 26, rank: 'normal' },
            { id: 'vd_pillar_bat_1', type: 'lava_bat', x: 12.3, z: -28.5, r: 2.0, behavior: 'aggressive', aggroRadius: 11, leashRadius: 28, rank: 'normal' },
            // «Огнепад»: нетопыри над лавой, скорпионы у воды
            { id: 'vd_fall_bat_1', type: 'lava_bat', x: 27.1, z: 23.2, r: 2.5, behavior: 'aggressive', aggroRadius: 11, leashRadius: 28, rank: 'normal' },
            { id: 'vd_fall_bat_2', type: 'lava_bat', x: 36.1, z: 20.6, r: 4.0, behavior: 'aggressive', aggroRadius: 11, leashRadius: 28, rank: 'normal' },
            { id: 'vd_fall_scorp_1', type: 'ember_scorpion', x: 22.3, z: 31.2, r: 1.0, behavior: 'aggressive', aggroRadius: 9, leashRadius: 26, rank: 'normal' },
            { id: 'vd_fall_scorp_2', type: 'ember_scorpion', x: 30.6, z: 12.7, r: 5.0, behavior: 'aggressive', aggroRadius: 9, leashRadius: 26, rank: 'elite' },
            // «Жеода»: хранитель — крупный скорпион-элита, рядом два нетопыря
            { id: 'vd_geode_scorp_elite', type: 'ember_scorpion', x: -41.6, z: 52.3, r: 0.8, behavior: 'aggressive', aggroRadius: 9, leashRadius: 32, rank: 'elite', scale: 1.9 },
            { id: 'vd_geode_bat_1', type: 'lava_bat', x: -30.5, z: 48.8, r: 5.5, behavior: 'aggressive', aggroRadius: 11, leashRadius: 28, rank: 'elite' },
            { id: 'vd_geode_bat_2', type: 'lava_bat', x: -48.5, z: 60.2, r: 1.5, behavior: 'aggressive', aggroRadius: 11, leashRadius: 28, rank: 'normal' },
            // ── Население (усиление): элитные мобы и дозоры ──
            // «Горло»: пауки в коридоре, один — элита
            { id: 'vd_throat_spider_1', type: 'lava_spider', x: 1.8, z: -125.0, r: 3.14, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal' },
            { id: 'vd_throat_spider_2', type: 'lava_spider', x: 9.4, z: -99.9, r: 3.14, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'elite' },
            { id: 'vd_throat_spider_3', type: 'lava_spider', x: 4.9, z: -94.1, r: 3.14, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal' },
            // «Столпы»: драконорождённый дозор с командиром, обсидиановый страж, ещё скорпион
            { id: 'vd_pillar_dbw_1', type: 'dragonborn_warrior', x: -27.3, z: -43.1, r: 0.5, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal', goldDrop: true },
            { id: 'vd_pillar_dbw_2', type: 'dragonborn_warrior', x: -21.1, z: -36.8, r: 0.5, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal', goldDrop: true },
            { id: 'vd_pillar_dbw_3', type: 'dragonborn_warrior', x: 20.0, z: -58.4, r: 4.0, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal', goldDrop: true },
            { id: 'vd_pillar_cmd', type: 'dragonborn_commander', x: 28.1, z: -40.3, r: 4.7, behavior: 'aggressive', aggroRadius: 10, leashRadius: 32, rank: 'elite', goldDrop: true },
            { id: 'vd_pillar_guard', type: 'obsidian_guardian', x: -8.6, z: -66.2, r: 1.0, behavior: 'aggressive', aggroRadius: 10, leashRadius: 30, rank: 'elite' },
            { id: 'vd_pillar_scorp_4', type: 'ember_scorpion', x: -17.9, z: -72.7, r: 2.0, behavior: 'aggressive', aggroRadius: 9, leashRadius: 26, rank: 'normal' },
            // между Столпами и Огнепадом — пауки
            { id: 'vd_mid_spider_1', type: 'lava_spider', x: 19.0, z: -10.7, r: 1.5, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal' },
            { id: 'vd_mid_spider_2', type: 'lava_spider', x: 13.6, z: -2.1, r: 3.0, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal' },
            // «Огнепад»: дозор у воды и страж у берега
            { id: 'vd_fall_dbw_1', type: 'dragonborn_warrior', x: 31.3, z: 37.6, r: 3.14, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal', goldDrop: true },
            { id: 'vd_fall_dbw_2', type: 'dragonborn_warrior', x: 20.7, z: 39.1, r: 3.14, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal', goldDrop: true },
            { id: 'vd_fall_guard', type: 'obsidian_guardian', x: 23.0, z: 13.8, r: 5.0, behavior: 'aggressive', aggroRadius: 10, leashRadius: 30, rank: 'elite' },
            // «Жеода»: пауки в кристаллах, один — элита
            { id: 'vd_geode_spider_1', type: 'lava_spider', x: -26.1, z: 67.7, r: 4.0, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal' },
            { id: 'vd_geode_spider_2', type: 'lava_spider', x: -49.4, z: 49.7, r: 1.0, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'normal' },
            { id: 'vd_geode_spider_3', type: 'lava_spider', x: -45.0, z: 69.9, r: 2.0, behavior: 'aggressive', aggroRadius: 9, leashRadius: 28, rank: 'elite' },
            // «Гнездовье»: страж у остова и ещё псевдодраконы
            { id: 'vd_nest_guard_2', type: 'wyrmguard', x: -34.2, z: 92.9, r: 1.5, behavior: 'aggressive', aggroRadius: 10, leashRadius: 32, rank: 'elite', goldDrop: true },
            { id: 'vd_nest_wyrm_5', type: 'skywyrm', x: -22.2, z: 133.5, r: 0.2, behavior: 'aggressive', aggroRadius: 10, leashRadius: 30, rank: 'normal' },
            { id: 'vd_nest_wyrm_6', type: 'skywyrm', x: -47.2, z: 125.0, r: 6.0, behavior: 'aggressive', aggroRadius: 10, leashRadius: 30, rank: 'normal' },
            // у входа в зал босса: два командира-часовых
            { id: 'vd_arena_cmd_1', type: 'dragonborn_commander', x: 25.1, z: 120.2, r: 4.7, behavior: 'aggressive', aggroRadius: 11, leashRadius: 34, rank: 'elite', goldDrop: true },
            { id: 'vd_arena_cmd_2', type: 'dragonborn_commander', x: 17.2, z: 125.6, r: 3.9, behavior: 'aggressive', aggroRadius: 11, leashRadius: 34, rank: 'elite', goldDrop: true }
        ],
        groups: [], pickups: [], props: []
    },

    homeCamp: {
        id: 'homeCamp',
        name: 'Домашний лагерь',
        noMount: true,   // верхом нельзя (как в подземелье): призыв запрещён, при входе спешивает

        terrain: {
            size: 160,
            seed: 7311,
            biome: 'forest',
            groundSet: 'baseForest',    // moss2 как база + лес/трава по реальным деревьям (прежний вариант: 'camp' — по координатам карты)
            segments: 240,
            baseHeight: 0.85,       // комфортная высота суши над водой
            groundNoise: 0.15,      // ровная удобная плоскость для строительства с естественной фактурой
            // РЕЧКА: русло вдоль сглаженной линии points [x, z]; вода (Y = 0) закрывает карту целиком,
            // но видна только там, где рельеф ниже нуля. Перейти вброд нельзя (глубина): через речку — мост.
            waterBody: {
                type: 'river',
                width: 5.5,
                depth: -0.9,
                beachWidth: 5.0,   // плавный берег с гравием (как у озера), без выхода камыша на сушу
                points: [[-84, -18], [-56, -26], [-30, -21], [-8, -25], [0, -25], [8, -25], [32, -30], [58, -23], [84, -28]]
            },
            // deckY подобран под высоту суши у торцов моста в зоне береговой зоны (beachWidth 5.0, baseHeight 0.85)
            bridges: [{ x: -48.0, z: -25.0, length: 12.0, width: 3.0, deckY: 0.65 }],   // прямой мостик (бывший центральный, 2026-11-14 поменян местами с выгнутым)
            hills: { amplitude: 0.0, inclineX: 0.0, inclineZ: 0.0 }
        },

        cameraAngle: 0.0,           // на старте камера смотрит на север по компасу (север = −Z)

        // Строительство (building.js): меню «Строить» (B) доступно везде для просмотра; ставить можно внутри area (метры)
        building: { types: ['sawmill', 'forge', 'storage', 'block_floor', 'block_wall', 'block_door', 'block_window', 'block_roof', 'block_stairs'], area: { x: 0.0, z: 10.0, hx: 38.0, hz: 30.0 } },   // z от −20 до 40

        atmosphere: { sky: 0xd6e6dc, skyTop: 0x4f97d6, fogDensity: 0.0045 },

        spawns: {
            default: { x: -10.0, z: -8.5, r: -1.7 }   // южный берег, слева от моста, лицом к костру
        },

        exits: [],

        clearings: [
            { x: -14.0, z: -9.0, radius: 4.0 },    // костровище
            { x: -10.0, z: -8.5, radius: 2.2 },    // точка появления
            { x: -18.5, z: -9.5, radius: 1.6 },    // сундук
            { x: -48.0, z: -16.0, radius: 3.5 },    // подход к прямому мосту (юг)
            { x: -48.0, z: -34.0, radius: 3.5 },    // подход к прямому мосту (север)
            { x: 0.0, z: -25.0, radius: 8.0 }      // выгнутый мостик (0, -25)
        ],

        groups: [
            // Южный берег: лес вдоль горного хребта
            { id: 'forest_s_w',   type: 'forest', x: -45.0, z: 54.0, rx: 24.0, rz: 10.0, count: 14, spacing: 8.0, shrubs: 6, seed: 401, types: ['evergreen', 'evergreen', 'tree', 'tree_small'] },
            { id: 'forest_s_mid', type: 'forest', x: 0.0,   z: 56.0, rx: 26.0, rz: 10.0, count: 16, spacing: 8.0, shrubs: 6, seed: 402, types: ['tree', 'evergreen', 'evergreen', 'tree_small'] },
            { id: 'forest_s_e',   type: 'forest', x: 45.0,  z: 54.0, rx: 24.0, rz: 10.0, count: 14, spacing: 8.0, shrubs: 6, seed: 403, types: ['evergreen', 'tree', 'evergreen', 'tree_small'] },

            // Западный фланг: лес от южных гор ДО САМОЙ РЕКИ
            { id: 'forest_sw_mid',   type: 'forest', x: -56.0, z: 32.0, rx: 14.0, rz: 16.0, count: 12, spacing: 8.0, shrubs: 4, seed: 404 },
            { id: 'forest_sw_river', type: 'forest', x: -54.0, z: -2.0, rx: 14.0, rz: 16.0, count: 12, spacing: 8.0, shrubs: 4, seed: 406 },

            // Восточный фланг: лес от южных гор ДО САМОЙ РЕКИ
            { id: 'forest_se_mid',   type: 'forest', x: 56.0,  z: 32.0, rx: 14.0, rz: 16.0, count: 12, spacing: 8.0, shrubs: 4, seed: 405 },
            { id: 'forest_se_river', type: 'forest', x: 54.0,  z: -2.0, rx: 14.0, rz: 16.0, count: 12, spacing: 8.0, shrubs: 4, seed: 407 },

            // Подлесок: скальные валуны и папоротники
            { id: 'rocks_s1',   type: 'rocks',  x: -36.0, z: 58.0, radius: 6.0, count: 4, seed: 411 },
            { id: 'rocks_s2',   type: 'rocks',  x: 36.0,  z: 58.0, radius: 6.0, count: 4, seed: 412 },
            { id: 'ferns_s1',   type: 'fernPatch', x: -22.0, z: 49.0, radius: 6.0, count: 10, seed: 421 },
            { id: 'ferns_s2',   type: 'fernPatch', x: 22.0,  z: 46.0, radius: 6.0, count: 10, seed: 422 },
            { id: 'ferns_sw',   type: 'fernPatch', x: -48.0, z: 14.0, radius: 6.0, count: 8, seed: 423 },
            { id: 'ferns_se',   type: 'fernPatch', x: 48.0,  z: 14.0, radius: 6.0, count: 8, seed: 424 },

            // Северный берег: луг, камни и лес
            { id: 'meadow_n1',  type: 'meadow', x: -28.0, z: -38.0, radius: 9.0, count: 35, flowers: 5, seed: 304 },
            { id: 'meadow_n2',  type: 'meadow', x: 26.0,  z: -42.0, radius: 9.0, count: 35, flowers: 5, seed: 305 },
            { id: 'rocks_n1',   type: 'rocks',  x: -40.0, z: -44.0, radius: 6.0, count: 4, seed: 321 },
            { id: 'rocks_n2',   type: 'rocks',  x: 42.0,  z: -38.0, radius: 6.0, count: 3, seed: 322 },
            { id: 'forest_n1',  type: 'forest', x: -34.0, z: -54.0, rx: 22.0, rz: 6.0, count: 12, seed: 331 },
            { id: 'forest_n2',  type: 'forest', x: 34.0,  z: -54.0, rx: 22.0, rz: 6.0, count: 12, seed: 332 },
            { id: 'ferns_n',    type: 'fernPatch', x: 12.0, z: -44.0, radius: 5.0, count: 10, seed: 311 },

            // Камыш вдоль речки
            { id: 'reeds_a',    type: 'reeds', x: -56.0, z: -26.0, radius: 6.0, count: 25, seed: 341 },
            { id: 'reeds_b',    type: 'reeds', x: -30.0, z: -21.0, radius: 6.0, count: 35, seed: 342 },
            { id: 'reeds_c',    type: 'reeds', x: -14.0, z: -25.0, radius: 4.0, count: 20, seed: 343 },
            { id: 'reeds_d',    type: 'reeds', x: 20.0,  z: -27.0, radius: 6.0, count: 30, seed: 344 },
            { id: 'reeds_e',    type: 'reeds', x: 56.0,  z: -24.0, radius: 6.0, count: 30, seed: 345 },
            // Рудные валуны для добычи (ores)
            { id: 'camp_ores', type: 'oreCluster', x: -38.0, z: -40.0, radius: 8.0, count: 4, seed: 350 }
        ],

        // Костровище: огонь и брёвна-сиденья (content/props/campfire, огонь — js/fire.js)
        props: [
            { id: 'homeCamp.campfire', prop: 'campfire', x: -14.0, z: -9.0, r: 0.5, s: 1.7 },
            // Сундук для излишков (содержимое хранится в сохранении персонажа)
            { id: 'homeCamp.chest1', prop: 'chest', x: -18.5, z: -9.5, r: 0.5 },
            // Выгнутый мостик через речку (ходимый настил из модели, walkSurface; длина по оси Z, концы на берегах z -31 и -19)
            { id: 'homeCamp.arch_bridge', prop: 'arched_bridge', x: 0.0, z: -25.0, r: 0.0, yFrom: [0.0, -18.0], dy: -0.19 }
        ],

        creatures: []   // Элиара переехала на сцену таверны в Рунных землях
    },

    // -------------------------------------------------------------
    // ЛОКАЦИЯ: Рунные земли (новая, пока пустая)
    // Размер как у Лесной опушки (300×200), горы по периметру.
    // В центре — рунный портал назад на опушку (к порталу у 47, 16).
    // -------------------------------------------------------------
    runeLands: {
        id: 'runeLands',
        name: 'Рунные земли',

        terrain: {
            sizeX: 300,
            sizeZ: 200,
            seed: 4471,
            biome: 'forest',
            groundSet: 'baseForest',
            segmentsX: 300,
            segmentsZ: 200,
            border: 0,
            baseHeight: 1.7,
            landFloor: 0.85,
            flatKeepSea: true,   // площадки (flatSpots) не поднимают дно моря: у угла порта они оставляли кусок суши
            // Ровное основание на уровне центральных дорог; горный край сохраняется.
            groundNoise: 0,
            mountainRim: { width: 16.0, height: 6.0, noNorth: true, noNorthX: 49.0, noNorthBlend: 24.0 },   // северного хребта нет только западнее x = 20 (там море), дальше на восток гора плавно возвращается
            mountainPasses: [],
            // Северное море только на северо-западе (x < endX = 21): ровный берег z = -51 (вершина сетки рельефа; склон в 1 м прячет стенка набережной), глубина -3.2 м сразу у стенки (bedSlope 1.6), горный край над морем гаснет (rimFade), без полосы пены, вода и за краем карты
            waterBody: { type: 'coast', side: 'north', shoreLine: -51.0, depth: -3.2, beachWidth: 0.8, bedSlope: 1.6, shoreNoise: 0, oceanExtent: 500, endX: 50.0, rimFade: 12.0, foam: false,
                // 2026-12-18 городской пляж: восточнее перешейка (x 50…60.5, дорога на север) снова море. Песок от стенки набережной (z −50.5, верх 0.5) до воды (z ≈ −62) — под стенками
                // rl_beach_quay / rl_beach_west / rl_beach_mole (обрыв рельефа спрятан в кладке); за молом (x > 115.5) — дикий пляж естественным склоном шириной wildWidth
                beach: { x0: 60.5, x1: 115.5, quayZ: -50.5, waterZ: -62.0, sandTop: 0.5, bedSlope: 22.0, wildShore: -62.5, wildWidth: 13.0 } },
            hills: { amplitude: 0.0, inclineX: 0.0, inclineZ: 0.0 },
            stoneTexture: 'pebbleTrailDiff',
            // мощёная улица от портала к входу в подвал и площадь (само мощение — просто дороги рельефа)
            // выравнивание застройки: дороги и участки вокруг на одной высоте с площадкой подвала (точка 71;0)
            flatSpots: [
                ...[-4, 8, 20, 32, 44, 56].map(x => ({ x, z: 0, radius: 12, blend: 8, hFrom: [71.0, 0.0] })),
                ...[-48, -36, -24, -12, 12, 24, 36, 48].map(z => ({ x: 57.1, z, radius: 12, blend: 8, hFrom: [71.0, 0.0] })),
                { x: -2, z: -17, radius: 17, blend: 8, hFrom: [71.0, 0.0] },   // рынок (2026-12-03)
                { x: -2, z: 18, radius: 17, blend: 8, hFrom: [71.0, 0.0] },    // площадь с фонтаном (2026-12-03)
                { x: -8, z: 38, radius: 16, blend: 8, hFrom: [71.0, 0.0] },    // мощение до южной стены (2026-12-03)
                { x: 70, z: -18, radius: 10, blend: 8, hFrom: [71.0, 0.0] },   // академия
                { x: 70, z: -38, radius: 10, blend: 8, hFrom: [71.0, 0.0] },   // Meshy-дом (сдвинут на север; с 2026-11-26 дом стоит на x 88.4, z −15)
                { x: 91.5, z: -15, radius: 11, blend: 8, hFrom: [71.0, 0.0] },   // Meshy-дом за академией (над подвалом; с 2026-12-02 основание пристройки на x 86)
                { x: 90.6, z: 14.4, radius: 11, blend: 8, hFrom: [71.0, 0.0] },   // казарма (над подвалом)
                { x: 70, z: 17, radius: 11, blend: 8, hFrom: [71.0, 0.0] },                                                    // конюшня (загон выравнивает town.js)                                                  // Meshy-дом
                { x: 42, z: -15, radius: 11, blend: 8, hFrom: [71.0, 0.0] },   // лавка портного
                { x: 44, z: -33, radius: 11, blend: 8, hFrom: [71.0, 0.0] },   // процедурный коттедж
                ...[-42, -30, -18, -6, 6, 18, 30, 42].map(z => ({ x: 78, z, radius: 12, blend: 8, hFrom: [71.0, 0.0] })),   // задняя дорога x = 78
                ...[14, 26, 38, 50, 62, 70].map(x => ({ x, z: 43, radius: 12, blend: 8, hFrom: [71.0, 0.0] })),                  // дорога вдоль южной стены z = 43
                ...[14, 26, 38].map(z => ({ x: 43, z, radius: 11, blend: 8, hFrom: [71.0, 0.0] }))                             // лавка и кузница
            ],
            // выемки без камня (terrain.js _buildPathDistTexture): загоны остаются с травой — внутренность ограды
            stoneHoles: [
                [64.25, 28.5, 75.25, 42.5],
                [87.5, 28.0, 100.5, 43.0],
                [95.4, 6.4, 110.0, 22.5],   // двор-полигон за казармой (2026-12-02): внутри ограды трава, без камня
                [-60.0, -37.0, -35.45, -6.5],   // 2026-12-03: за западной стеной (x < −35.45) камня нет — чистый край дороги по линии стены; проём ворот (|z| < 6.5) оставлен открытым
                [-60.0, 6.5, -35.45, 8.0],
                [-60.0, 8.0, -35.45, 62.0],   // 2026-12-03 (рынок/площадь): за западной стеной южнее ворот камня нет
                [-60.0, 50.0, 50.0, 62.0],    // 2026-12-03: за южной стеной западнее южных ворот камня нет (мощение площади доходит до стены)
                [115.0, -46.0, 135.0, -6.5],   // 2026-12-03: за восточной стеной (x > 115.45) камня нет; проём ворот (|z| < 6.5) открыт
                [115.0, 6.5, 135.0, 62.0],
                [115.35, -53.0, 135.0, -46.0],   // 2026-12-18: набережная пляжа замощена до мола; восточнее мола (x > 115.35) камня нет
                [62.0, 50.0, 135.0, 62.0]   // 2026-12-03: снаружи южной стены (от x 62, восточнее ворот) камня и каймы нет: конец восточной кромки задней дороги (x 82, z 47) вылезал за стену
            ],
            paths: [
                // ВНИМАНИЕ: шейдер рисует все каменные дороги одной шириной — width последней (не thin) дороги; узкие — только с thin: true
                // Главная улица — ось z = 0. Ширина 14 м (камень до 7 м от оси, кайма ещё ~1 м); основания зданий — в 6 м от оси, заходят на дорогу на 2 м.
                { type: 'stone', width: 14.0, points: [[-4.0, 0.0], [53.0, 0.0]] },     // от домиков (x≈7) до часовни
                { type: 'stone', width: 14.0, thin: true, points: [[-34.5, 0.0], [-4.0, 0.0]] },   // 2026-12-03: главная улица продлена на запад через западные ворота (x −35) с небольшой площадкой снаружи
                { type: 'stone', width: 14.0, points: [[53.0, 0.0], [77.0, 0.0]] },     // у входа и под всей часовней (задняя стена x≈75)
                { type: 'stone', width: 14.0, points: [[77.0, 0.0], [106.15, 0.0]] },     // продолжение главной улицы на восток за заднюю дорогу: сплошной камень до x 110.0 (затухает к 113.15)
                // 2026-12-03 восток: главная улица через восточные ворота (x 115) с площадкой снаружи; дорога вдоль южной стены (z 43) до угла; дорога вдоль восточной стены x = 108 от ворот до z −30
                { type: 'stone', width: 14.0, thin: true, points: [[106.15, 0.0], [114.5, 0.0]] },
                { type: 'stone', width: 14.0, thin: true, points: [[78.0, 43.0], [108.0, 43.0]] },   // кончается на x = 108: камень доходит до восточной стены (x 115) и не выходит наружу
                { type: 'stone', width: 14.0, thin: true, points: [[108.0, -35.15], [108.0, 43.0]] },   // вдоль восточной стены внутри города: от северо-восточной башни (z −39) через главную улицу и полигон до южной дороги (z 43)
                // 2026-12-03 (правки по скриншотам): как у западных дорог (ось в 7 м от стены, кайма под стеной), снаружи города камня нет.
                // промежуток между казармой/полигоном (z ≤ 22.5) и вторым загоном (z ≥ 28): от дороги x = 85 до дороги вдоль стены (x = 108); в оградах вырезано stoneHoles
                { type: 'stone', width: 14.0, thin: true, points: [[85.0, 25.5], [108.0, 25.5]] },
                // вдоль восточной ограды загона с конём (ограда x ≈ 100.5): закрывает полосу без камня между оградой и дорогой x = 108 (сплошной x 99.2…106.9)
                { type: 'stone', width: 14.0, thin: true, points: [[103.0, 28.5], [103.0, 43.0]] },
                // угол под юго-восточной угловой башней (115; 50) со стороны города: сплошной камень x 107…115, z 43…50 (за стеной срезан stoneHoles x ≥ 115 и z ≥ 50)
                { type: 'stone', width: 14.0, thin: true, points: [[111.0, 47.0], [113.5, 47.0]] },
                // 2026-12-03: западная дорога вдоль стены x = −35 (от порта до z −10) шириной от стены до процедурного склада (x −35.4…−26.7): две оси дают сплошной камень x −35.4…−25.9, края срезаны stoneHoles
                { type: 'stone', width: 14.0, thin: true, points: [[-31.5, -41.5], [-31.5, -10.0]] },
                { type: 'stone', width: 14.0, thin: true, points: [[-29.7, -41.5], [-29.7, -10.0]] },
                // 2026-12-03 мощение квартала рынка и площади сплошным камнем от западной стены (x −35) до таверны / каменного дома, без травяных щелей у главной улицы:
                // север — от главной улицы до склада (z −2…−27.9), юг — от главной улицы до южной стены (z 3.7…50; за стенами срезано stoneHoles). Оси через 7 м, thin 14: сплошной ±3.85.
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, -6.0], [15.0, -6.0]] },
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, -11.0], [15.0, -11.0]] },
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, -17.5], [15.0, -17.5]] },
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, -24.0], [15.0, -24.0]] },
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, 7.5], [45.5, 7.5]] },   // 2026-12-24: пять полос z 7.5…35.5 продлены с x 22 до 45.5 — площадь замощена до кузницы и лавки травницы (на месте убранного Meshy-коттеджа)
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, 14.5], [45.5, 14.5]] },
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, 21.5], [45.5, 21.5]] },
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, 28.5], [45.5, 28.5]] },
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, 35.5], [45.5, 35.5]] },
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, 42.5], [22.0, 42.5]] },
                { type: 'stone', width: 14.0, thin: true, points: [[-35.0, 46.5], [22.0, 46.5]] },
                // 2026-12-03 вдоль всей городской стены изнутри — без обочины: оси в 3.5 м от стены, сплошной камень доходит до линии стены (+0.35),
                // всё, что дальше, срезают stoneHoles за стенами (запад x < −35.45, юг z > 50, восток x > 115). Проёмы ворот не срезаны.
                { type: 'stone', width: 14.0, thin: true, points: [[-31.5, -10.0], [-31.5, 46.5]] },     // западная стена (севернее z −10 — оси −31.5 / −29.7 выше)
                { type: 'stone', width: 14.0, thin: true, points: [[-31.5, 46.5], [111.5, 46.5]] },      // южная стена от угловой башни до угловой башни
                { type: 'stone', width: 14.0, thin: true, points: [[111.5, -39.0], [111.5, 46.5]] },     // восточная стена от северо-восточной башни до юго-восточной
                // Порт: мощёная улица вдоль набережной (z -50…-41) и вдоль восточной стенки моря (x 22…30). Шейдер размывает камень к краям: сплошной он только на (width/2 − 3.15) от оси, исчезает на width/2 — поэтому ось и width подобраны так, чтобы сплошной камень доходил ПОД парапет (без песчаной обочины), а край улицы затухал ровно на z = -41 / x = 30
                { type: 'stone', width: 15.4, thin: true, points: [[-133.0, -45.55], [111.0, -45.55]] },   // 2026-12-18: до x 111 — набережная пляжа замощена до мола (x 115); за ним срезано stoneHoles   // северная дорога порта: сплошной камень z −50.1…−41.0 (затухает к −37.9), продолжена на восток до городской дороги x = 57.1 у процедурного дома с террасой (x 40…49, z −40.6…−22.6)   // 2026-12-02: продолжена на восток той же шириной мимо часовни и дома с террасой до x 106.15 (сплошной камень до x≈110.7, как у главной улицы)
                { type: 'stone', width: 11.6, thin: true, points: [[53.2, -45.55], [53.2, -97.0]] },   // 2026-12-18: до конца перешейка (было до −86, в конце оставалась трава)
                { type: 'stone', width: 11.6, thin: true, points: [[56.8, -47.0], [56.8, -97.0]] },   // 2026-12-18: перешеек замощён до парапета пляжа (сплошной камень x 50.55…59.45)
                { type: 'stone', width: 13.0, thin: true, points: [[-1.5, -41.3], [11.5, -41.3]] },   // перед портовой конторой (цоколь z −38): сплошной камень до z −37.95 (затухает к −34.8, под зданием), по x −4.85…14.85 — заходит в проходы у конторы
                { type: 'stone', width: 14.0, points: [[57.1, -50.0], [57.1, 50.0]] },
                { type: 'stone', width: 13.0, thin: true, points: [[49.85, 8.0], [49.85, 42.0]] },
                { type: 'stone', width: 13.0, thin: true, points: [[49.85, -42.5], [49.85, -12.0]] },   // камень у фасада лавки портного и коттеджа напротив Meshy-дома (z −41…−22)
                { type: 'stone', width: 13.0, thin: true, points: [[14.0, -4.3], [50.0, -4.3]] },
                { type: 'stone', width: 13.0, thin: true, points: [[20.0, 4.3], [50.0, 4.3]] },         // +1 м камня вдоль южной стороны (коттедж — лавка алхимика): чистый камень до z 7.65        // +1 м камня вдоль северной стороны главной улицы (таверна — портной): чистый камень до z −7.65   // камень у фасадов лавки и кузницы (западная сторона поперечной дороги): чистый камень x 46.5…53.2
                // Задняя дорога за застройкой восточной стороны (Meshy-дом, академия, часовня, конюшня, загон): ось x = 78, ширина как у главной (14), камень заходит под задние части зданий (стены x≈75);
                // у южной стены поворачивает на запад вдоль городской стены (z = 43: камень кончается на линии стены z = 50, снаружи его нет) и сходится с поперечной дорогой у ворот (x 57.1)
                { type: 'stone', width: 14.0, points: [[78.0, -46.5], [78.0, 43.0], [57.1, 43.0]] },
                { type: 'stone', width: 12.3, thin: true, points: [[82.0, -47.0], [82.0, 47.0]] },   // восточная кромка задней дороги: сплошной камень x 79.0…85.0 (затухает к 88.2); концы с запасом 3 м (скругление), сплошной камень кончается на z ±50 — за стеной асфальта нет
                // 2026-12-02: дома восточной стороны стоят основанием на x = 86 (казарма, Meshy-дом, дом с террасой) — камень дороги продлён под них, обочина не видна:
                // полоса перед фасадами (сплошной x 81.2…88.9, затухает к 92) и по краям главной улицы к востоку от x 84 (две оси z ±2.5: сплошной до |z| 6.35, дома стоят на |z| ≈ 6)
                { type: 'stone', width: 14.0, thin: true, points: [[85.0, -45.5], [85.0, 26.5]] },
                { type: 'stone', width: 14.0, thin: true, points: [[84.0, 2.5], [106.15, 2.5]] },
                { type: 'stone', width: 14.0, thin: true, points: [[84.0, -2.5], [106.15, -2.5]] },
                { type: 'stone', width: 14.0, thin: true, points: [[84.0, -26.0], [106.0, -26.0]] },   // 2026-12-18: продлена до дороги вдоль стены (x 108) — трава в зазоре дом с террасой / Meshy-дом
                // 2026-12-18 (скриншот, x≈106 z≈−30): трава между домами восточной стороны (дом с террасой x ≤ 99.1, Meshy-дом) и дорогой вдоль стены (сплошной от x 104.15): две оси, сплошной камень x 93.65…105.35, z −44.9…−4.1
                { type: 'stone', width: 14.0, thin: true, points: [[97.5, -41.0], [97.5, -8.0]] },
                { type: 'stone', width: 14.0, thin: true, points: [[101.5, -41.0], [101.5, -8.0]] },
                { type: 'stone', width: 14.0, thin: true, points: [[93.5, -24.0], [93.5, -8.0]] },   // и у Meshy-дома над подвалом (x 89.65…97.35)
                { type: 'stone', width: 14.0, thin: true, points: [[84.0, -43.5], [106.0, -43.5]] },   // 2026-12-18: до x 106 (до дороги вдоль стены)   // перед северной террасой дома с террасой (передний край z −41): сплошной камень z −47.3…−39.7   // зазор между Meshy-домом (север z −24) и домом с террасой (юг z −27.8): камень до x≈96.9
                // вдоль западной части стены, между стеной и кузницей, от ворот до дозорной башни (x≈10.8)
                { type: 'stone', width: 14.0, points: [[57.1, 43.0], [13.0, 43.0]] },
                { type: 'stone', width: 13.0, thin: true, points: [[64.15, -46.5], [64.15, -6.0], [74.0, -6.0]] },
                { type: 'stone', width: 11.8, thin: true, points: [[66.0, -28.8], [76.0, -28.8]] },   // заделывает щель между академией (южнее, z ≥ −26) и храмом (z ≤ −31.5) на x ≈ 70: сплошной камень z −31.5…−26.1
                { type: 'stone', width: 14.0, points: [[64.15, 10.0], [78.0, 10.0]] },     // между часовней и конюшней: закрывает песчаное пятно
                { type: 'stone', width: 14.0, points: [[64.15, 25.5], [78.0, 25.5]] },     // сбоку от конюшни перед загоном (загон вырезан stoneHoles)
                { type: 'stone', width: 14.0, points: [[57.1, 35.5], [66.0, 35.5]] },     // перед входом в загон: камень до самой ограды (x 64.25), без затухания
                { type: 'stone', width: 13.0, thin: true, points: [[64.15, 9.5], [64.15, 28.5]] }   // камень у фасада конюшни (чистый до x≈67.5, z до 25.4; переход кончается у ограды загона z 28.5)   // камень у фасада Meshy-дома: чистый камень у thin-дороги до w/2−3.15 от оси → x 60.8…67.5 (перекрывает переход камень→песок поперечной дороги), дальше переход под стеной дома   // перекрёсток перед часовней: восточный край камня x≈64.1 — на 1 м под фасадом (x≈63.1), с каймой — на 2 м; по 50 м в обе стороны
            ]
        },

        atmosphere: { sky: 0xc6dbe3, skyTop: 0x4a8fc9, fogDensity: 0.0055 },
        cameraAngle: 0.0,
        
        spawns: {
            // портал стоит в центре рунического круга в подвале (102.6, 16); выход — на полу подвала перед ним, лицом на запад к лестнице
            default:    { x: 96.0, z: 0.0, r: 1.5708, under: 'oldCellar' },
            fromForest: { x: 96.0, z: 0.0, r: 1.5708, under: 'oldCellar' }
        },

        exits: [
            // Рунный портал в центре круга в подвале — назад на Лесную опушку (срабатывает только внизу)
            { id: 'toForest', x: 102.6, z: 0.0, radius: 1.5, to: 'forestEdge', spawn: 'fromRuneLands', label: 'Лесная опушка', color: 0x6be3c0, height: 4.6, under: 'oldCellar' }
        ],

        // Процедурные здания (js/town.js): камень и мрамор рисуются кодом, геометрия склеена по материалам.
        // level — точка, по высоте которой выравнивается земля (край дороги); r — поворот, фасад здания смотрит на (sin r, cos r).
        town: {
            level: [71.0, 0.0],   // та же высота, что площадка подвала и flatSpots
            buildings: [
                { id: 'rl_stone_house', type: 'stoneHouse', x: 28.3, z: 10.3, r: -Math.PI / 2, meshTex: true },                // серый камень, стиль Штормграда; 2026-12-02: повёрнут на 90° (дверь на запад), перенесён за лавку травника в один ряд с Meshy-коттеджем: основание x 25…31.6 (фасад x=25), север основания z=6 (z 6…14.6)
                { id: 'rl_chapel', type: 'chapel', x: 68.9, z: -36.2, r: -Math.PI / 2 },  // часовня с колокольней (2026-11-27, вместо греческого храма marbleTemple): фасад на запад к поперечной дороге, ступени x ≈ 62.8, колокольня на северо-востоке; 2026-11-27 неф расширен на 4 м к академии (локальный +x = мировой +z): южный край z ≈ −29
                // большая таверна «Рунный Кубок»: зал 16×8 с входом, терраса 19×17 с перилами, сцена и танцпол; начало — середина передней стены, фасад на дорогу (юг)
                { id: 'rl_tavern', type: 'tavern', x: 28.0, z: -15.8, r: 0, meshTex: true },   // цоколь террасы (ZF+0.4 = 9.8) на z −6.0, как у дома
                // Процедурный коттедж (hearthCottage, текстуры с меша): боковое крыло и крытая терраса, через дорогу от Meshy-оригинала; южный край (цоколь крыла) на z≈−22, ближе к швее/лавке портного; фасад на восток, к дороге.
                { id: 'rl_stone_house_opposite', type: 'hearthCottage', x: 44.5, z: -31.6, r: Math.PI / 2, W: 18.0, D: 9.0 },
                // «Рунные врата»: тёмная часовня-привратница с колокольней над входом в старый подвал (cellars[0]); фасад на запад, к дороге.
                // Центр нефа = верх лестницы + 4 м по спуску (x 65 → 69); внутри — траншея, лестница и туннель к порталу работают как раньше
                // процедурные врата (type 'runeGate') заменены моделью props rune_chapel; для отката — вернуть строку:
                // загон конюшни (town.js corral): южнее конюшни, проход на запад к поперечной дороге; W — вдоль z (с севера на юг), D — вдоль x
                { id: 'rl_corral', type: 'corral', x: 69.75, z: 35.5, r: -Math.PI / 2, W: 14, D: 11 },
                // статусный загон в стиле Штормграда (town.js royalCorral): через дорогу от основного загона, южнее казармы; ворота на запад к дороге x = 78
                { id: 'rl_corral_east', type: 'royalCorral', x: 94.0, z: 35.5, r: -Math.PI / 2, W: 15, D: 13 },
                // Тренировочный полигон (2026-12-02): двор за казармой, по её ширине (z 6.4…22.5) от задней стены казармы (x≈95.5) до x = 110; передней стены нет — вход через сквозной проход казармы (z≈14.4), навеса нет.
                // Над залом подвала (x 87.6…117.6, z −15…15): ограда блокирует только сетку поверхности (town.js blockRect), камера/подвал не затронуты.
                // Дом с синей крышей и большой террасой (town.js lodge v2, 2026-12-02): форма по референсу, текстуры как у остальных процедурных домов, без цветов и трубы.
                // Через заднюю дорогу от часовни (x 62…76), севернее Meshy-дома над подвалом (z ≥ −24.5). Фасад и терраса на север (лестница посередине), главная дверь на западной стене — на дорогу.
                // Основание (цоколь террасы и корпуса) западной стороной на x = 86 вдоль дороги; крыльцо и навес выступают до x ≈ 84.6…85; охват x 84.6…99.1, z ≈ −41.5…−28.5 (r = π: локальный +X → мир −X, локальный +Z → мир −Z)
                { id: 'rl_blue_lodge', type: 'lodge', x: 92.4, z: -31.04, r: Math.PI, W: 15.0, D: 16.0, TD: 6.1 },   // 2026-12-02: сдвинут к Meshy-дому: задний край цоколя на z = −27.0; терраса удлинена (глубина 6.1 вместо 4.2), её передний край (настил и цоколь) на z = −41.0, лестница выступает до z ≈ −41.9
                { id: 'rl_barracks_yard', type: 'royalCorral', x: 102.75, z: 14.45, r: -Math.PI / 2, W: 16.1, D: 14.5, noFront: true, noShelter: true },
                // Крепость (2026-12-23, town.js): процедурные ворота, дозорные башни и казарма вместо Meshy-моделей (те же место, габарит и проходы).
                // prep: false — площадки и расчистка прежние. Откат: убрать эти строки и вернуть props starlit_castle_gate / azure_starwatch_tower (те же x, z, r; s 7) и barracks (90.58; 14.44; r −π/2; over oldCellar).
                { id: 'rl_gate_south', type: 'fortGate', x: 56.5, z: 50.0, r: Math.PI, prep: false },
                { id: 'rl_gate_west', type: 'fortGate', x: -35.0, z: 0.0, r: Math.PI / 2, prep: false },
                { id: 'rl_gate_east', type: 'fortGate', x: 115.0, z: 0.0, r: -Math.PI / 2, prep: false },
                { id: 'rl_tower_se', type: 'fortTower', x: 115.0, z: 50.0, r: 0, prep: false },
                { id: 'rl_tower_ne', type: 'fortTower', x: 115.0, z: -39.0, r: 0, prep: false },
                { id: 'rl_tower_s', type: 'fortTower', x: 10.8, z: 50.0, r: 0, prep: false },
                { id: 'rl_tower_sw', type: 'fortTower', x: -35.0, z: 50.0, r: 0, prep: false },
                { id: 'rl_tower_nw', type: 'fortTower', x: -35.0, z: -39.0, r: 0, prep: false },
                { id: 'rl_barracks', type: 'barracks', x: 90.58, z: 14.44, r: -Math.PI / 2, prep: false },
                { id: 'rl_old_house', type: 'oldHouse', x: 90.88, z: -15.0, r: -Math.PI / 2, prep: false },   // старинный дом с синими крышами над залом подвала (2026-12-24, вместо Meshy hearth_cottage); габарит держать внутри camBoxes подвала
                // Конюшня и кузница (2026-12-23, town.js stable / forge) вместо Meshy blue_horseshoe_stable и ember_forge: те же место и габарит, без цветов
                { id: 'rl_stable', type: 'stable', x: 68.13, z: 16.96, r: -Math.PI / 2, prep: false },
                { id: 'rl_forge', type: 'forge', x: 43.62, z: 34.42, r: Math.PI / 2, prep: false },
                { id: 'rl_apothecary', type: 'apothecary', x: 44.08, z: 15.0, r: Math.PI / 2, prep: false },   // лавка травницы «Лунный лист» (2026-12-24, вместо Meshy moonleaf_apothecary)
                { id: 'rl_tailor', type: 'tailor', x: 45.98, z: -12.31, r: Math.PI / 2, prep: false },   // лавка швеи «Лунная нить» (2026-12-24, вместо Meshy moonlit_tailor)
                { id: 'rl_cellar_gate', type: 'cellarGate', x: 65.0, z: 0.0, r: -Math.PI / 2, prep: false },   // часовня над лестницей в старый подвал (2026-12-24, вместо Meshy rune_chapel); x/z/r = вход подвала cellars[0] (r здания = r подвала − π); габарит обязан оставаться в объёмах cellars[0].gate
                // Городская стена (town.js castleWall): 8 модулей по 5 м = 40 м, тонкая плоская; концы заходят в тело башен.
                // Идёт строго на запад (z=50) от западной башни ворот (x≈51.7) до дозорной башни (x=10.8).
                { id: 'rl_wall_gate_to_tower', type: 'castleWall', x: 51.3, z: 50.0, r: -Math.PI / 2, sections: 8 },
                // Продолжение стены на восток: от восточной башни ворот (x≈61.3) до x≈81, 4 модуля по 5 м; восточный конец свободный
                // 2026-12-03: западная стена по x = −35: северный отрезок от башни (−35; −39) до западных ворот (z −4.5 — внутри башни ворот; 7 модулей = 35 м, конец срезан на 0.5 м);
                // южный — от ворот (z 4.5) до угловой башни (−35; 50), 9 модулей = 45 м; от дозорной башни (10.8; 50) стена по z = 50 на запад до угловой башни (9 модулей).
                { id: 'rl_wall_west', type: 'castleWall', x: -35.0, z: -39.0, r: 0, sections: 7, capE: -0.5 },
                { id: 'rl_wall_west_south', type: 'castleWall', x: -35.0, z: 4.5, r: 0, sections: 9 },
                { id: 'rl_wall_south_west', type: 'castleWall', x: 10.8, z: 50.0, r: -Math.PI / 2, sections: 9 },
                // 2026-12-03 восточная сторона: южная стена продолжена от x 81.2 до угловой башни (115; 50); от неё на север по x = 115 стена до восточных ворот (z 4.3, внутри башни ворот),
                // от ворот на север до z = −30.2. Участки по x = 115 в z −15…15 стоят над залом подвала (блокируют только сетку поверхности, камера — camBoxes подвала).
                { id: 'rl_wall_south_east', type: 'castleWall', x: 81.2, z: 50.0, r: Math.PI / 2, sections: 7, capS: 0.0, capE: -1.2 },
                { id: 'rl_wall_east_south', type: 'castleWall', x: 115.0, z: 50.0, r: Math.PI, sections: 9 },
                { id: 'rl_wall_east_north', type: 'castleWall', x: 115.0, z: -4.5, r: Math.PI, sections: 7, capE: -0.5 },   // 2026-12-03: продлена от ворот до северо-восточной башни (115; −39) (7 модулей, конец в теле башни)
                { id: 'rl_wall_gate_east', type: 'castleWall', x: 61.2, z: 50.0, r: Math.PI / 2, sections: 4, capS: 0.7, capE: 0.0 },
                // ПОРТ (js/town.js): каменная набережная вдоль берега z = −50 (X −134…20) и вдоль восточной кромки моря x = 20; уровень земли — как в городе (gyAt).
                // Три пирса над глубокой водой на сваях (ходимый настил 8×32 м, края закрыты навигацией на 1.5 м): между ними по 32 м воды — с обеих сторон каждого пирса встанет корабль; от восточной стенки до первого пирса 16 м.
                { id: 'rl_quay_north', type: 'seaQuay', x: -41.4, z: -50.3, r: 0, L: 185.2, gyAt: [71.0, 0.0], prep: false, gaps: [[66.4, 8], [26.4, 8], [-13.6, 8]] },   // проёмы = ширина пирса (8): при 9 по бокам пирса были щели 0.5 м с низким рельефом — герой проваливался
                // восточная набережная кончается у лица северной (z −51.3) — парапеты не перекрываются (было мерцание в углу); стенка заходит под северную на 0.4 м
                { id: 'rl_quay_east', type: 'seaQuay', x: 50.3, z: -75.65, r: Math.PI / 2, L: 48.7, wallExtra: [0.4, 0], gyAt: [71.0, 0.0], prep: false },
                { id: 'rl_pier_1', type: 'seaPier', x: 25, z: -50.3, r: 0, W: 8, D: 32, gyAt: [71.0, 0.0], prep: false, seed: 21 },
                { id: 'rl_pier_2', type: 'seaPier', x: -15, z: -50.3, r: 0, W: 8, D: 32, gyAt: [71.0, 0.0], prep: false, seed: 22 },
                { id: 'rl_pier_3', type: 'seaPier', x: -55, z: -50.3, r: 0, W: 8, D: 32, gyAt: [71.0, 0.0], prep: false, seed: 23 },
                // 2026-12-18 ГОРОДСКОЙ ПЛЯЖ (через дорогу от часовни и дома с террасой): набережная — та же стенка с парапетом, что у порта, на линии z −50.3 от перешейка (x 59.4)
                // до мола (x 116.3); внизу песок (верх 0.5 у стенки, вода с z ≈ −62, рельеф waterBody.beach). Перешеек с дорогой на север (x 50…60.5) отделяет порт от пляжа:
                // восточная стенка перешейка rl_beach_west (лицо x 61.2) зеркальна rl_quay_east. Мол rl_beach_mole (x 115.3, по линии городской стены) уходит в воду до z −67.
                // Три лестницы вниз (town.js beachStair, r = π — спуск на север): в парапете проёмы шириной W + 0.9; средняя широкая — на оси террасы дома с синей крышей (x 92.4).
                { id: 'rl_beach_quay', type: 'seaQuay', x: 87.85, z: -50.3, r: 0, L: 56.9, gyAt: [71.0, 0.0], prep: false, gaps: [[-17.85, 4.06], [4.55, 5.86], [19.15, 4.06]] },   // проём на 4 см уже щёк лестницы (W + 0.9): торец парапета не совпадает с боковой гранью щеки (мерцало)
                { id: 'rl_beach_west', type: 'seaQuay', x: 60.35, z: -75.65, r: -Math.PI / 2, L: 48.7, wallExtra: [0, 0.4], gyAt: [71.0, 0.0], prep: false },
                { id: 'rl_beach_mole', type: 'seaQuay', x: 115.3, z: -59.15, r: -Math.PI / 2, L: 15.7, wallExtra: [0, 0.4], gyAt: [71.0, 0.0], prep: false },
                { id: 'rl_beach_stair_1', type: 'beachStair', x: 70.0, z: -50.3, r: Math.PI, W: 3.2, gyAt: [71.0, 0.0], prep: false, seed: 31 },
                { id: 'rl_beach_stair_2', type: 'beachStair', x: 92.4, z: -50.3, r: Math.PI, W: 5.0, gyAt: [71.0, 0.0], prep: false, seed: 32 },
                { id: 'rl_beach_stair_3', type: 'beachStair', x: 107.0, z: -50.3, r: Math.PI, W: 3.2, gyAt: [71.0, 0.0], prep: false, seed: 33 },
                // Портовые постройки (за дорогой, z > −38; фасад на север к порту, r = π; камень/цоколь с мешей, окна первого этажа без цветов):
                // склады, дома рыбаков, таможня (процедурный коттедж с террасой). Между ними — свободные проходы к пирсам (x = −84, −44, −4).
                { id: 'rl_port_warehouse_1', type: 'seaWarehouse', x: 25.0, z: -34.3, r: Math.PI, W: 23.0, D: 13.0, crane: true, gyAt: [71.0, 0.0], prep: false },   // 2026-12-24: вместо Meshy timber_warehouse, на том же месте; середина между воротами (и кран на крыше) — по оси пирса rl_pier_1 (x 25)
                { id: 'rl_port_warehouse_2', type: 'seaWarehouse', x: -15.0, z: -34.3, r: Math.PI, W: 23.0, D: 13.0 },   // 2026-11-27: габарит как у Meshy-склада ×1.533; напротив пирса rl_pier_2 (x −15); передний край цоколя z −41.0 (без ступеней), цоколь x −26.7…−3.3
                { id: 'rl_harbour_office', type: 'harbourOffice', x: 5.0, z: -34.1, r: Math.PI },   // контора начальника порта (2026-11-27): между складами, цоколь x 0…10, передний край цоколя z −38 (крыльцо до z ≈ −39.7), фасад на север к крану
                // 2026-12-03 РЫНОК (town.js marketStall): между процедурным складом и таверной, x −19…16, z −26…−7. Лотки буквой П вокруг
                // открытого к главной улице двора: 5 вдоль склада лицом на юг, по 2 у западного и восточного края лицом во двор. v — цвет тента (0 красный, 1 синий, 2 зелёный, 3 охра).
                { id: 'rl_market_n1', type: 'marketStall', x: -10, z: -23.6, r: 0, W: 4.4, D: 2.6, v: 2 },
                { id: 'rl_market_n2', type: 'marketStall', x: -5, z: -23.6, r: 0, W: 4.4, D: 2.6, v: 0 },
                { id: 'rl_market_n3', type: 'marketStall', x: 0, z: -23.6, r: 0, W: 4.4, D: 2.6, v: 3 },
                { id: 'rl_market_n4', type: 'marketStall', x: 5, z: -23.6, r: 0, W: 4.4, D: 2.6, v: 1 },
                { id: 'rl_market_n5', type: 'marketStall', x: 10, z: -23.6, r: 0, W: 4.4, D: 2.6, v: 2 },
                { id: 'rl_market_w1', type: 'marketStall', x: -16.3, z: -17.6, r: Math.PI / 2, W: 4.4, D: 2.6, v: 1 },
                { id: 'rl_market_w2', type: 'marketStall', x: -16.3, z: -12.4, r: Math.PI / 2, W: 4.4, D: 2.6, v: 0 },
                { id: 'rl_market_e1', type: 'marketStall', x: 13.8, z: -17.6, r: -Math.PI / 2, W: 4.4, D: 2.6, v: 3 },
                { id: 'rl_market_e2', type: 'marketStall', x: 13.8, z: -12.4, r: -Math.PI / 2, W: 4.4, D: 2.6, v: 0 },
                // 2026-12-03 ПЛОЩАДЬ напротив рынка через главную улицу (x −20…16, z 7…29): фонтан (town.js fountain) в центре, беседка-эстрада к югу.
                { id: 'rl_square_fountain', type: 'fountain', x: -2.0, z: 17.0, r: 0, R: 3.2 },
                // { id: 'rl_rune_gate', type: 'runeGate', x: 69.0, z: 0.0, r: -Math.PI / 2 }
            ]
        },

        // 2026-12-18 камни пляжа: набор Polished_Stone_Collection (temp_work/lib/3d/Пляж) разрезан на 47 камней — content/props/beach_stones (узел = камень, общий атлас).
        // Россыпь склеивается в 1–3 меша (environment.js loadScatter); [x, z, камень, масштаб, поворот]. Сгенерировано temp_work/beach/gen_stones.js (группы у стенки и у воды, валуны в воде, галька, дикий пляж за молом).
        scatter: [
            { id: 'rl_beach_stones', model: 'props/beach_stones', sink: 0.25, items: [
                [61.68,-60.7,20,0.59,0.18], [64.51,-61.32,35,0.59,1.85], [63.05,-60.41,28,0.62,4.95], [64.36,-60.46,45,0.56,4.5], [69.92,-61.8,45,0.79,0.17], [68.65,-61.6,21,0.81,5.4], [67.82,-60.82,26,0.5,6.01], [68.76,-61.05,22,0.73,1.74],
                [68.33,-61.52,46,0.5,0.23], [73.66,-62.33,46,0.68,0.17], [72.14,-62.36,34,0.57,4.22], [73.77,-61.59,27,0.49,0.09], [78.43,-60.59,27,0.82,4.73], [76.17,-61,44,0.77,4.03], [76.19,-61.43,20,0.78,0.7], [80.31,-62.73,35,0.76,3.84],
                [81.56,-62.59,43,0.47,5.36], [87.14,-62.25,21,0.79,4.19], [85.89,-60.52,33,0.45,1.93], [88.34,-60.47,33,0.53,3.36], [91.56,-61.47,35,0.6,4.46], [93.2,-61.6,34,0.83,1.38], [91.39,-61.88,23,0.61,5.42], [98.62,-62.44,35,0.51,1.57],
                [98.46,-61.91,36,0.74,1.52], [98.05,-62.44,21,0.53,4.34], [104.55,-62.26,36,0.54,5.07], [104.67,-62.63,27,0.79,1.28], [105,-62.73,35,0.8,4.14], [109.1,-62.53,21,0.64,0.59], [108.96,-61.02,26,0.75,3.45], [106.85,-60.98,43,0.63,5.07],
                [107.66,-62.02,21,0.71,0.35], [113.93,-61.03,25,0.66,2.35], [113.87,-60.55,29,0.48,3.69], [111.76,-60.3,40,0.54,1.96], [112.65,-60.38,28,0.65,5.34], [113,-60.99,30,0.65,3.37], [84.82,-59.5,45,0.47,6.26], [82.69,-58.07,39,0.51,4.03],
                [74.8,-59.4,36,0.48,3.3], [74.83,-57.38,26,0.53,3.12], [111.24,-54.35,44,0.45,3.91], [63.54,-56.99,42,0.42,0.1], [77.27,-54.03,46,0.5,5.83], [104.26,-58.56,26,0.39,4.01], [77.88,-59.21,31,0.45,0.07], [66.58,-54.08,33,0.48,4.32],
                [102.18,-57.35,44,0.55,0.52], [76.1,-59.68,44,0.37,1.8], [97.45,-52.65,28,0.46,4.63], [89.45,-57.35,46,0.51,6.26], [103.2,-58.33,26,0.35,0.83], [72.13,-58.39,37,0.51,4.6], [94.98,-58.92,42,0.51,4.48], [89.32,-57.58,28,0.36,4.36],
                [64.97,-58.56,24,0.46,6.28], [111.63,-53.98,46,0.44,2.49], [73.86,-56.73,42,0.36,4.61], [87.9,-54.35,36,0.55,2.31], [120.5,-58.5,11,2.55,2.15], [119.18,-59.95,33,1.52,2.1], [122.13,-60.23,6,1.39,4.17], [119.01,-56.92,11,0.89,2.41],
                [121.54,-60.85,30,0.93,3.87], [122.26,-56.69,28,1.3,2.32], [126.5,-62.5,14,3.12,4.71], [129.32,-62.73,42,1.47,0.98], [123.82,-63.33,30,1.46,2.63], [128.81,-61.69,38,0.83,5.06], [128.2,-62.68,38,1.54,2.21], [125.06,-63.33,27,0.98,0.7],
                [126.22,-64.5,11,1.42,3.47], [132,-57,13,2.85,0.02], [133.61,-57.56,22,0.9,1.09], [129.51,-55.96,11,0.83,1.43], [133.59,-55.34,45,0.88,1.7], [133.86,-55.63,16,0.87,1.58], [134.13,-56.47,11,1.29,5.2], [137,-61.5,6,3.16,0.07],
                [135.8,-59.97,29,1.09,4.63], [134.84,-61.34,23,1.2,3.36], [136.6,-59.32,46,1.05,4.66], [135.26,-62.92,20,1.46,4.73], [136.55,-59.9,18,0.87,5.75], [138.95,-62.94,11,1.25,4.08], [123,-54.5,15,2.32,4.45], [120.49,-54.59,22,0.98,2.39],
                [122.51,-52.73,43,0.95,2.44], [125.69,-53.55,15,0.87,0.88], [123.71,-52.98,26,1.58,0.44], [121.6,-53.69,12,1.27,1.38], [128.22,-57.94,21,1.35,2.37], [119.12,-62.52,20,1.3,0.32], [123.67,-59.02,32,1.06,1.09], [118.6,-59.2,33,0.85,5.84],
                [118.72,-63.19,37,1.25,4.02], [130.83,-59.48,33,1.36,2.13], [119.09,-58.2,23,1.23,4.9], [122.54,-61.7,33,0.77,0.97], [133.25,-61.46,17,1.07,1.84], [134.56,-53.74,46,1.12,4.78], [136.89,-63.15,21,0.83,0.01], [137.1,-57.2,46,0.7,5.32],
                [132.07,-62.3,28,0.83,2.04], [130.23,-63.4,8,1.27,1.37], [117.84,-63.46,13,0.91,0.89], [131.59,-60.96,19,1.02,2.88], [124.86,-63.6,41,0.87,1.53], [137.76,-55.72,34,0.89,5.74], [127.78,-59.61,44,1,1.79], [124.68,-54.26,41,0.75,5.44],
                [128.34,-62,17,1.3,3.07], [133.53,-56.64,34,0.82,3.46], [132.66,-60.03,33,1.02,5.78], [117.01,-56.58,21,0.73,1.27], [128.14,-56.4,46,0.72,5.52], [131.15,-58.69,21,0.96,4.57], [127.61,-55.45,38,0.76,0.92], [117.72,-58.47,27,0.9,1.46],
                [132.81,-60.87,36,0.88,4.34], [135.47,-60.46,45,0.91,4.8], [130.64,-53.72,20,0.91,1.56], [118.7,-61.22,15,0.81,1.81], [138.11,-61.13,43,0.71,1.52], [123.85,-61.89,22,0.77,2.86], [117.3,-62.92,33,1.18,4.46], [134.67,-58.36,36,1.2,0.67],
                [118,-59.55,23,1.16,4.92], [125.7,-59.6,26,1.14,5.51], [130.87,-54.9,23,1.22,4.09], [124.5,-59.49,9,1.05,2.14], [121.5,-67,9,3,3.29], [131,-68,0,3.6,0.8], [138.5,-65.5,6,3.3,3.52]
            ] }
        ],

        clearings: [],

        groups: [],

        props: [
            // Корабль «Лазурный странник» (Meshy The_Azure_Voyager, 193k→33k тр., длина 26.6 м, ватерлиния на y=0): борт у западного борта пирса 1, нос в море; высота от уровня набережной (71,0): dy = −1.68 → y = 0
            { id: 'rl.ship_1', prop: 'azure_voyager', x: 14.60, z: -66.0, r: -Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: -1.68 },
            // Деревянный портовый кран (Meshy Medieval_Wooden_Crane, 325k→32k тр., высота 11.6 м, стрела 8 м): основание (центр опоры) на набережной, стрела над водой на север (−Z); между пирсами 1 и 2
            { id: 'rl.crane_1', prop: 'wooden_crane', x: 5.00, z: -47.5, r: -Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },
            // Склад-мастерская (Meshy Roof_Timber_Workshop, 161k→27k тр., высота 7.3 м, фасад на север, r = π): угол каменного цоколя (не крыльца) ровно в (x 10, z −41); цоколь x −5.26…10.0, z −41.0…−31.86 (крыльцо до z −42)
            // с 2026-12-24 склад процедурный (town.buildings: rl_port_warehouse_1, town.js seaWarehouse с краном) на том же месте; груз ниже — у его фасада
            // Груз (наборы Cargo_Collection/2, порезаны на content/props/cargo1_*, cargo2_*): только у стен складов (боковые и тыльные), не на дороге
            // груз у процедурного склада (W 23: ворота x −20.75 / −9.25, ступени x −23.1…−18.4 и −11.6…−6.9 до z −42.2): перед фасадом вплотную к цоколю (z −41.0), между ступенями и у краёв фасада; по бокам не ставим
            { id: 'rl.cargo_40', prop: 'cargo2_crate_big', x: -25.6, z: -41.7, r: 0.10, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },
            { id: 'rl.cargo_41', prop: 'cargo1_barrel_s2', x: -24.05, z: -41.6, r: 0.00, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },
            { id: 'rl.cargo_42', prop: 'cargo1_crate_big', x: -17.4, z: -41.8, r: 1.571, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },
            { id: 'rl.cargo_43', prop: 'cargo1_barrel_s1', x: -17.4, z: -41.75, r: 0.40, s: 1.0, yFrom: [71.0, 0.0], dy: 0.78 },
            { id: 'rl.cargo_44', prop: 'cargo2_barrels_group', x: -12.7, z: -41.7, r: 0.0, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },
            { id: 'rl.cargo_45', prop: 'cargo1_sacks', x: -15.6, z: -41.65, r: 0.30, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },
            { id: 'rl.cargo_46', prop: 'cargo2_crate_ropes', x: -4.4, z: -41.7, r: -0.15, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },
            { id: 'rl.cargo_47', prop: 'cargo1_barrel_tall', x: -5.9, z: -41.6, r: 0.00, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },
            { id: 'rl.cargo_48', prop: 'cargo2_barrel_small', x: -4.3, z: -42.85, r: 0.50, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },
            // портовый инвентарь у фасада Meshy-склада (стена z −41.0; лестницы дверей x 19.9…22.4 и 27.4…29.9 свободны, 0.5 м запаса): куча между дверями (x 23…26.5) и по краям за лестницами
            // набор Cargo_Collection3 (content/props/cargo3_*, 2026-11-27): ловушка у процедурного склада, рыбацкий инвентарь на пирсах 2 и 3 (в закрытой полосе у бортов, между тумбами), тачка у крана (поддон убран). Рыба (корзины, кадка), фонари, амфоры отложены для рынка
            { id: 'rl.c3_trap_wh', prop: 'cargo3_lobster_trap_a', x: -14.15, z: -41.75, r: Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },   // у процедурного склада, между группой бочек (−12.7) и мешками (−15.6)
            { id: 'rl.c3_trap_a', prop: 'cargo3_lobster_trap_a', x: -18.0, z: -64.2, r: Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.c3_trap_b', prop: 'cargo3_lobster_trap_b', x: -18.0, z: -71.2, r: Math.PI / 2 + 0.15, s: 1.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.c3_coil_big', prop: 'cargo3_rope_coil_big', x: -12.0, z: -64.0, r: 0.6, s: 1.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.c3_coil', prop: 'cargo3_rope_coil', x: -12.0, z: -57.2, r: -0.4, s: 1.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.c3_oars', prop: 'cargo3_oars', x: -12.0, z: -71.2, r: Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.c3_anchor', prop: 'cargo3_anchor', x: -12.0, z: -78.2, r: -Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.c3_net_a', prop: 'cargo3_net_frame_a', x: -58.0, z: -64.2, r: Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.c3_net_b', prop: 'cargo3_net_frame_b', x: -52.0, z: -71.2, r: -Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.c3_fish_barrel', prop: 'cargo3_fish_barrel', x: -52.0, z: -64.0, r: 0.2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.c3_fish_basket2', prop: 'cargo3_fish_basket', x: -52.1, z: -57.2, r: 1.1, s: 1.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.c3_cart', prop: 'cargo3_cart', x: 10.5, z: -47.3, r: Math.PI / 2 + 0.12, s: 1.0, yFrom: [71.0, 0.0], dy: 0.0 },   // у крана (коллизия крана x 2…8, z −49.5…−45.5), вдоль набережной
            // 2026-12-18 пляжницы (Meshy → авториг hero_pack.py, только Idle): у кромки воды на городском пляже (песок ~0.1), лицом к городу (r ≈ 0). Расстановка временная — решить, кто куда (лежать/сидеть/в воде)
            { id: 'rl.beach_liora', prop: 'npc_beach_liora', x: 65.5, z: -60.3, r: 0.3 },
            { id: 'rl.beach_mirena', prop: 'npc_beach_mirena', x: 77.0, z: -60.6, r: -0.4 },
            { id: 'rl.beach_aisa', prop: 'npc_beach_aisa', x: 85.5, z: -60.2, r: 0.15 },
            { id: 'rl.beach_velma', prop: 'npc_beach_velma', x: 99.5, z: -60.5, r: -0.2 },
            { id: 'rl.beach_zarina', prop: 'npc_beach_zarina', x: 111.0, z: -60.3, r: 0.5 },
            // 2026-12-18 набережная пляжа: фонари на парапете (центр парапета z −50.35, верх +0.16), фонарь на локальном −x → r π/2 — фонарём к городу, лавки на мостовой лицом к морю
            { id: 'rl.bl_lamp1', prop: 'cargo3_lamp_post', x: 63.6, z: -50.35, r: Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.bl_lamp2', prop: 'cargo3_lamp_post', x: 76.0, z: -50.35, r: Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.bl_lamp3', prop: 'cargo3_lamp_post', x: 88.9, z: -50.35, r: Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.bl_lamp4', prop: 'cargo3_lamp_post', x: 95.9, z: -50.35, r: Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.bl_lamp5', prop: 'cargo3_lamp_post', x: 101.2, z: -50.35, r: Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.bl_lamp6', prop: 'cargo3_lamp_post', x: 112.6, z: -50.35, r: Math.PI / 2, s: 1.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.bl_bench1', prop: 'village_bench', x: 79.6, z: -48.3, r: Math.PI, s: 1.0, yFrom: [71.0, 0.0] },
            { id: 'rl.bl_bench2', prop: 'village_bench', x: 84.4, z: -48.3, r: Math.PI, s: 1.0, yFrom: [71.0, 0.0] },
            { id: 'rl.bl_bench3', prop: 'village_bench', x: 100.0, z: -48.3, r: Math.PI, s: 1.0, yFrom: [71.0, 0.0] },
            { id: 'rl.bl_bench4', prop: 'village_bench', x: 112.4, z: -48.3, r: Math.PI, s: 1.0, yFrom: [71.0, 0.0] },
            { id: 'rl.cargo_10', prop: 'cargo1_crate_big', x: 23.15, z: -41.55, r: 1.571, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_11', prop: 'cargo1_barrel_s1', x: 23.15, z: -41.50, r: 0.400, s: 1.0, yFrom: [71.0, 0.0], dy: 0.78 },
            { id: 'rl.cargo_12', prop: 'cargo2_crate_big', x: 25.76, z: -41.60, r: 0.080, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_13', prop: 'cargo2_crate_b', x: 25.68, z: -41.60, r: 0.350, s: 1.0, yFrom: [71.0, 0.0], dy: 0.71 },
            { id: 'rl.cargo_14', prop: 'cargo2_barrel_tall', x: 22.69, z: -42.55, r: 0.000, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_15', prop: 'cargo1_barrel_rope', x: 24.15, z: -42.65, r: 0.700, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_16', prop: 'cargo2_sacks_crate', x: 25.91, z: -42.75, r: -0.100, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_17', prop: 'cargo2_barrel_small', x: 27.29, z: -42.10, r: 0.000, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_18', prop: 'cargo1_barrel_s2', x: 14.11, z: -41.60, r: 0.000, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_19', prop: 'cargo2_crate_a', x: 15.49, z: -41.70, r: 0.200, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_20', prop: 'cargo2_barrel_cloth', x: 15.49, z: -41.70, r: 0.000, s: 1.0, yFrom: [71.0, 0.0], dy: 0.52 },
            { id: 'rl.cargo_21', prop: 'cargo1_crate_a', x: 34.19, z: -41.70, r: 0.000, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_22', prop: 'cargo2_sack', x: 35.65, z: -41.55, r: 0.500, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_23', prop: 'cargo2_barrel_lying', x: 34.27, z: -42.65, r: 1.200, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            { id: 'rl.cargo_24', prop: 'cargo1_barrel_s3', x: 35.65, z: -42.40, r: 0.000, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00 },
            // Порт: тумбы, утки и столбы с канатами (набор Harbor_Mooring_Posts, порезан на content/props/post_*, cleat_*); высота — от уровня набережной (71,0)
            { id: 'rl.qn0', prop: 'cleat_a', x: -130.50, z: -50.80, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn1', prop: 'post_pointed_a', x: -123.50, z: -50.80, r: 0.300, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn2', prop: 'cleat_b', x: -116.50, z: -50.80, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn3', prop: 'post_stump_rope', x: -109.50, z: -50.80, r: 0.900, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn4', prop: 'cleat_a', x: -102.50, z: -50.80, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn5', prop: 'post_pointed_a', x: -95.50, z: -50.80, r: 0.300, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn6', prop: 'cleat_b', x: -88.50, z: -50.80, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn7', prop: 'post_stump_rope', x: -81.50, z: -50.80, r: 0.900, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn8', prop: 'cleat_a', x: -74.50, z: -50.80, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn9', prop: 'post_pointed_a', x: -67.50, z: -50.80, r: 0.300, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn10', prop: 'cleat_b', x: -46.50, z: -50.80, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn11', prop: 'post_stump_rope', x: -39.50, z: -50.80, r: 0.900, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn12', prop: 'cleat_a', x: -32.50, z: -50.80, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn13', prop: 'post_pointed_a', x: -25.50, z: -50.80, r: 0.300, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn14', prop: 'cleat_b', x: -4.50, z: -50.80, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn15', prop: 'post_stump_rope', x: 2.50, z: -50.80, r: 0.900, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn16', prop: 'cleat_a', x: 9.50, z: -50.80, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn17', prop: 'post_pointed_a', x: 16.50, z: -50.80, r: 0.300, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn18', prop: 'cleat_b', x: 37.50, z: -50.80, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qn19', prop: 'post_stump_rope', x: 44.50, z: -50.80, r: 0.900, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qe17', prop: 'cleat_a', x: 49.80, z: -96.50, r: 1.571, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qe18', prop: 'post_pointed_b', x: 49.80, z: -89.50, r: 0.400, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qe19', prop: 'cleat_a', x: 49.80, z: -82.50, r: 1.571, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qe20', prop: 'post_pointed_b', x: 49.80, z: -75.50, r: 1.200, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qe21', prop: 'cleat_a', x: 49.80, z: -68.50, r: 1.571, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qe22', prop: 'post_pointed_b', x: 49.80, z: -61.50, r: 2.000, s: 1.8, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.qe23', prop: 'cleat_a', x: 49.80, z: -54.50, r: 1.571, s: 2.0, yFrom: [71.0, 0.0], dy: 0.16 },
            { id: 'rl.p1w0', prop: 'cleat_a', x: 21.30, z: -74.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p1w1', prop: 'post_pointed_a', x: 21.30, z: -67.70, r: 0.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p1w2', prop: 'cleat_b', x: 21.30, z: -60.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p1w3', prop: 'post_pointed_b', x: 21.30, z: -53.70, r: 1.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p1l0', prop: 'cleat_a', x: 28.70, z: -74.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p1l1', prop: 'post_pointed_a', x: 28.70, z: -67.70, r: 0.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p1l2', prop: 'cleat_b', x: 28.70, z: -60.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p1l3', prop: 'post_pointed_b', x: 28.70, z: -53.70, r: 1.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p1end_a', prop: 'post_tall_rope', x: 21.70, z: -81.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p1end_b', prop: 'post_tall_rope', x: 28.30, z: -81.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p1end_e', prop: 'post_pair_rope', x: 25.00, z: -81.50, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2w0', prop: 'cleat_a', x: -18.70, z: -74.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2w1', prop: 'post_pointed_a', x: -18.70, z: -67.70, r: 0.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2w2', prop: 'cleat_b', x: -18.70, z: -60.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2w3', prop: 'post_pointed_b', x: -18.70, z: -53.70, r: 1.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2l0', prop: 'cleat_a', x: -11.30, z: -74.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2l1', prop: 'post_pointed_a', x: -11.30, z: -67.70, r: 0.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2l2', prop: 'cleat_b', x: -11.30, z: -60.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2l3', prop: 'post_pointed_b', x: -11.30, z: -53.70, r: 1.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2end_a', prop: 'post_tall_rope', x: -18.30, z: -81.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2end_b', prop: 'post_tall_rope', x: -11.70, z: -81.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p2end_e', prop: 'post_pair_rope', x: -15.00, z: -81.50, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3w0', prop: 'cleat_a', x: -58.70, z: -74.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3w1', prop: 'post_pointed_a', x: -58.70, z: -67.70, r: 0.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3w2', prop: 'cleat_b', x: -58.70, z: -60.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3w3', prop: 'post_pointed_b', x: -58.70, z: -53.70, r: 1.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3l0', prop: 'cleat_a', x: -51.30, z: -74.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3l1', prop: 'post_pointed_a', x: -51.30, z: -67.70, r: 0.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3l2', prop: 'cleat_b', x: -51.30, z: -60.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3l3', prop: 'post_pointed_b', x: -51.30, z: -53.70, r: 1.500, s: 1.8, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3end_a', prop: 'post_tall_rope', x: -58.30, z: -81.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3end_b', prop: 'post_tall_rope', x: -51.70, z: -81.70, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            { id: 'rl.p3end_e', prop: 'post_pair_rope', x: -55.00, z: -81.50, r: 0.000, s: 2.0, yFrom: [71.0, 0.0], dy: 0.08 },
            // 2026-12-03 рынок: товар на прилавках (dy 0.95 = верх прилавка), груз в северных углах (фонари, лавки, беседка, клумбы, тачка/мешки/ящик во дворе убраны по просьбе)
            { id: 'rl.mk_n1_0', prop: 'cargo2_crate_sacks', x: -11.35, z: -22.82, r: -0.20, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n1_1', prop: 'cargo2_crate_a', x: -10.00, z: -22.82, r: 0.10, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n1_2', prop: 'cargo2_crate_sacks', x: -8.65, z: -22.82, r: 0.40, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n2_0', prop: 'cargo3_fish_basket_small', x: -6.35, z: -22.82, r: -0.20, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n2_1', prop: 'cargo3_fish_basket', x: -5.00, z: -22.82, r: 0.10, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n2_2', prop: 'cargo3_fish_basket_small', x: -3.65, z: -22.82, r: 0.40, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n3_0', prop: 'cargo3_rope_coil', x: -1.35, z: -22.82, r: -0.20, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n3_1', prop: 'cargo2_barrel_small', x: 0.00, z: -22.82, r: 0.10, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n3_2', prop: 'cargo3_rope_coil', x: 1.35, z: -22.82, r: 0.40, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n4_0', prop: 'cargo3_amphora_small', x: 3.65, z: -22.82, r: -0.20, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n4_1', prop: 'cargo3_amphorae_pair', x: 5.00, z: -22.82, r: 0.10, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n4_2', prop: 'cargo3_amphora_small', x: 6.35, z: -22.82, r: 0.40, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n5_0', prop: 'cargo2_crate_sacks', x: 8.65, z: -22.82, r: -0.20, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n5_1', prop: 'cargo2_crate_a', x: 10.00, z: -22.82, r: 0.10, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_n5_2', prop: 'cargo2_crate_sacks', x: 11.35, z: -22.82, r: 0.40, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_w1_0', prop: 'cargo3_amphora_small', x: -15.52, z: -16.25, r: 1.37, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_w1_1', prop: 'cargo3_amphorae_pair', x: -15.52, z: -17.60, r: 1.67, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_w1_2', prop: 'cargo3_amphora_small', x: -15.52, z: -18.95, r: 1.97, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_w2_0', prop: 'cargo3_fish_basket_small', x: -15.52, z: -11.05, r: 1.37, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_w2_1', prop: 'cargo3_fish_basket', x: -15.52, z: -12.40, r: 1.67, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_w2_2', prop: 'cargo3_fish_basket_small', x: -15.52, z: -13.75, r: 1.97, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_e1_0', prop: 'cargo3_rope_coil', x: 13.02, z: -18.95, r: -1.77, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_e1_1', prop: 'cargo2_barrel_small', x: 13.02, z: -17.60, r: -1.47, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_e1_2', prop: 'cargo3_rope_coil', x: 13.02, z: -16.25, r: -1.17, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_e2_0', prop: 'cargo3_fish_basket_small', x: 13.02, z: -13.75, r: -1.77, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_e2_1', prop: 'cargo3_fish_basket', x: 13.02, z: -12.40, r: -1.47, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_e2_2', prop: 'cargo3_fish_basket_small', x: 13.02, z: -11.05, r: -1.17, s: 1.0, yFrom: [71.0, 0.0], dy: 0.95 },
            { id: 'rl.mk_pallet', prop: 'cargo3_pallet_tarp', x: -16.40, z: -23.40, r: 0.20, s: 1.0, yFrom: [71.0, 0.0] },
            { id: 'rl.mk_barrels', prop: 'cargo2_barrels_group', x: 13.90, z: -23.30, r: 0.40, s: 1.0, yFrom: [71.0, 0.0] },
            // Южные городские ворота. Фасад на юг, проход открыт; препятствия только на башнях.
            // 2026-12-23: все ворота (3) и дозорные башни (5) процедурные — town.buildings rl_gate_* / rl_tower_* (town.js fortGate / fortTower), места прежние
            // Дозорная башня (Meshy Azure Starwatch Tower): стоит на земле в конце стены (западный конец, 40 м от ворот)
            // 2026-12-03: западная дозорная башня на углу порта и города (x −35, z −39); от неё на юг по x = −35 идёт западная стена (rl_wall_west) и дорога
            // 2026-12-03: западные городские ворота (центр x −35, z 0; башни ворот z ±2.35…6.44, проход 4.7 м; фасад наружу, на запад) и угловая дозорная башня на углу стен (−35; 50)
            // 2026-12-03: восточные городские ворота (центр x 115, z 0, над залом подвала x 87.6…117.6: over; фасад наружу, на восток) и угловая башня (115; 50)
            // башня (115; 50) с 2026-12-23 процедурная (town.buildings: rl_tower_se, town.js fortTower)
            // 2026-12-03: северо-восточная башня (115; −39) — конец восточной стены (стена и дорога идут к ней изнутри города)
            // «Рунные врата»: Meshy-часовня над входом в старый подвал (cellars[0], x65 z16); дверь на запад, неф — над траншеей, колокольня в глубине
            // с 2026-12-24 процедурная (town.buildings: rl_cellar_gate, town.js cellarGate) на том же месте
            // «Старинный дом с синими крышами» (Meshy Moonlit Hearth Cottage, S=9.5, 90k тр.): фасадом на запад к поперечной дороге (ось x=57.1),
            // основание пристройки (самое выдвинутое) на x=63.1 — на 2 м над дорогой, как у других домов; южный край z=−8, тянется на север до z≈−26
            // Академия магии (Meshy Sapphire Manor, S=9.5, 200k тр., текстура цвета 4096): северная сторона главной улицы за часовней, на месте Meshy-дома; фасад на запад, к поперечной дороге;
            // основание (ступени, самое выдвинутое) на x=63.1 — на той же линии, что остальные здания; южный край z=−8, тянется на север до z≈−26
            { id: 'runeLands.sapphire_academy', prop: 'sapphire_academy', x: 68.98, z: -17.0, r: -Math.PI / 2, dy: -0.05 },
            // «Старинный дом с синими крышами» (Meshy Moonlit Hearth Cottage, S=9.5, 90k тр.): фасадом на запад к поперечной дороге; основание пристройки (самое выдвинутое) на x=63.1,
            // сдвинут на север за академию через 2 м: южный край z=−28, тянется на север до z≈−46
            // с 2026-12-24 старинный дом над залом подвала процедурный (town.buildings: rl_old_house, town.js oldHouse) на том же месте
            // Казарма «Синее знамя» (Meshy Blue_Banner_Lodge, S=9.0, 666k→140k тр.; проход-ворота с двумя фасадами и баннерами, дымовая труба в тыловой половине): за конюшней, через заднюю дорогу (x 78); фасад на запад к дороге, труба на востоке (назад от дороги); цоколь: СЗ угол (x 86, z 6), здание тянется на юг до z≈23; крыша/второй этаж выступают на 1 м к дороге (x 85); над залом подвала (z < 15): препятствия только наверху
            // с 2026-12-23 казарма процедурная (town.buildings: rl_barracks, town.js barracks) на том же месте
            // конюшня «Синяя подкова» (Meshy Blue Horseshoe Inn, S=9.5, 90k тр.): восточная сторона поперечной дороги, СЗ угол основания (63; 8), тянется на ЮВ до (73.6; 25.9); фасад на запад, к дороге; стойла — южный конец
            // с 2026-12-23 конюшня процедурная (town.buildings: rl_stable, town.js stable) на том же месте; ниже — сено, бочки и мешки у неё (непроходимость даёт само здание)
            { id: 'rl.stable_1', prop: 'hay_bale', x: 71.28, z: 20.31, r: -1.42, s: 1.0, yFrom: [71.0, 0.0], dy: 0.23, noObstacle: true },
            { id: 'rl.stable_2', prop: 'hay_bale', x: 70.58, z: 20.36, r: -1.67, s: 1.0, yFrom: [71.0, 0.0], dy: 0.23, noObstacle: true },
            { id: 'rl.stable_3', prop: 'hay_bale', x: 70.43, z: 24.56, r: -0.07, s: 1.0, yFrom: [71.0, 0.0], dy: 0.23, noObstacle: true },
            { id: 'rl.stable_4', prop: 'cargo1_barrel_s1', x: 65.18, z: 19.01, r: -1.17, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00, noObstacle: true },
            { id: 'rl.stable_5', prop: 'cargo1_sacks', x: 65.13, z: 10.36, r: -1.27, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00, noObstacle: true },
            { id: 'rl.stable_6', prop: 'cargo2_barrel_a', x: 64.98, z: 11.61, r: -0.47, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00, noObstacle: true },
            { id: 'rl.stable_7', prop: 'cargo1_crate_a', x: 65.28, z: 13.66, r: -1.45, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00, noObstacle: true },
            // каменный коттедж (Meshy Moonlit Hearth Cottage 1029103728, S=6.65, 90k тр.): с 2026-12-02 стоит у городской стены (на юге, z 50), повёрнут на 90° (было r π, дверь на север, напротив таверны):
            // дверь на запад (r −π/2); передняя сторона основания (фундамент, ступени выступают ещё на ≈0.9 м) на x = 25, край основания у стены на z = 43 (основание z 30.9…43.0, x 25…32.3)
            // 2026-12-24: каменный Meshy-коттедж (stone_cottage, был 28.4; 36.94) убран по просьбе пользователя, место замощено
            // «Лесная странница» (NPC, content/npcs/forest_wanderer, модель существа forest_dancer): у стойл конюшни, лицом на запад к дороге; торговец ездовыми животными, учит верховой езде (пока волк)
            { id: 'runeLands.forest_wanderer', prop: 'npc_forest_wanderer', x: 64.5, z: 22.0, r: -Math.PI / 2 },
            // кузнец Бранд (NPC, content/npcs/rune_smith, модель кузнеца опушки): у крыльца кузницы, лицом на восток к поперечной дороге; скупает всё, ничего не продаёт
            { id: 'runeLands.rune_smith', prop: 'npc_rune_smith', x: 49.7, z: 32.8, r: Math.PI / 2 },
            // травница-алхимик Мирена (NPC, content/npcs/herbalist): у крыльца лавки алхимика, лицом на восток к поперечной дороге; скупает всё, ничего не продаёт
            { id: 'runeLands.herbalist', prop: 'npc_herbalist', x: 48.9, z: 11.6, r: Math.PI / 2 },
            // магистр Элисандра (NPC, content/npcs/academy_mage, Meshy Sapphire Archmage 1119235723): в центре нижнего края лестницы академии (центр ступеней z −15.7, низ x≈63), спиной к двери, лицом на улицу (запад); учит магии, как Лираэль
            { id: 'runeLands.academy_mage', prop: 'npc_academy_mage', x: 62.6, z: -15.7, r: -Math.PI / 2 },
            // швея Ивелина (NPC, content/npcs/seamstress): в углу у крыльца лавки портного, лицом на восток к поперечной дороге; скупает всё, ничего не продаёт
            { id: 'runeLands.seamstress', prop: 'npc_seamstress', x: 50.0, z: -16.1, r: Math.PI / 2 },
            // лавка портного «Лунная нить» (Meshy Moonlit Tailor, S=6.65 — на 30% меньше остальных, манекен ~3 м, 90k тр.): СЗ угол перекрёстка, ЮВ угол основания (51; −6) — там манекен, тянется на север до z≈−18.6; фасад на восток, к поперечной дороге
            // с 2026-12-24 лавка процедурная (town.buildings: rl_tailor, town.js tailor) на том же месте
            // лавка алхимика «Лунный лист» (Meshy Moonleaf Apothecary, S=9.5, 90k тр.): западная сторона поперечной дороги, СВ угол основания (51; 6), тянется на ЮЗ до (37.8; 24); вход на восток, к дороге
            // с 2026-12-24 лавка процедурная (town.buildings: rl_apothecary, town.js apothecary, живой огонь под котлом) на том же месте
            // кузница «Синее пламя» (Meshy Blue Ember Forge, S=9.5, 90k тр.): южнее лавки через 2 м, СВ угол основания (51; 26), до z≈43; дверь на восток, к дороге, труба (горн) на север
            // с 2026-12-23 кузница процедурная (town.buildings: rl_forge, town.js forge, живой огонь в горне) на том же месте
            { id: 'rl.forge_1', prop: 'cargo2_barrel_a', x: 45.67, z: 27.22, r: 2.17, s: 1.0, yFrom: [71.0, 0.0], dy: 0.30, noObstacle: true },
            { id: 'rl.forge_2', prop: 'cargo1_crate_a', x: 42.52, z: 27.27, r: 1.67, s: 1.0, yFrom: [71.0, 0.0], dy: 0.30, noObstacle: true },
            { id: 'rl.forge_3', prop: 'cargo1_barrel_s1', x: 42.12, z: 32.42, r: 1.77, s: 1.0, yFrom: [71.0, 0.0], dy: 0.30, noObstacle: true },
            { id: 'rl.forge_4', prop: 'cargo1_sacks', x: 47.22, z: 39.62, r: 2.07, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00, noObstacle: true },
            { id: 'rl.forge_5', prop: 'cargo1_barrel_s1', x: 47.27, z: 41.32, r: 2.57, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00, noObstacle: true },
            { id: 'rl.forge_6', prop: 'cargo1_crate_a', x: 47.07, z: 34.62, r: 1.47, s: 1.0, yFrom: [71.0, 0.0], dy: 0.00, noObstacle: true },
            // под землёй, в центре рунического круга зала; dy опускает основание (земляной диск) под пол, площадка вровень с полом
            { id: 'runeLands.rune_portal', prop: 'rune_portal', x: 102.6, z: 0.0, r: Math.PI * 1.5, under: 'oldCellar', dy: -0.62 },
            // Детали у статусного загона (rl_corral_east): поилка у северной стенки, коновязь под навесом, бочка и ящик в углу
            { id: 'rl.corral_trough', prop: 'stable_trough', x: 93.5, z: 29.0, r: 0.0, s: 1.45, yFrom: [71.0, 0.0] },
            { id: 'rl.corral_hitch', prop: 'hitching_post', x: 99.1, z: 35.5, r: Math.PI / 2, s: 1.4, yFrom: [71.0, 0.0] },
            { id: 'rl.corral_barrel_1', prop: 'cargo1_barrel_s1', x: 99.5, z: 41.8, r: 0.3, s: 1.0, yFrom: [71.0, 0.0] },
            { id: 'rl.corral_crate_1', prop: 'cargo1_crate_a', x: 98.7, z: 42.0, r: 0.15, s: 1.0, yFrom: [71.0, 0.0] },
            { id: 'rl.corral_barrel_2', prop: 'cargo1_barrel_s2', x: 86.7, z: 27.6, r: 0.5, s: 1.0, yFrom: [71.0, 0.0] },
            { id: 'rl.corral_crate_2', prop: 'cargo1_crate_a', x: 86.7, z: 28.5, r: -0.3, s: 1.0, yFrom: [71.0, 0.0] },
            // Тренировочный полигон за казармой (перенесён с Лесной опушки 2026-12-02), двор x 95.9…109.6, z 6.9…22.1; все объекты над залом подвала → over: препятствия только наверху.
            // Стойка с оружием у северной стены лицом на юг; манекены попарно у северной и южной стен лицом к середине двора; мишени у восточной стены лицом на запад (дорожка по оси прохода казармы z 14.45)
            // две стойки с оружием вплотную к задней стене казармы (2026-12-02), в гладких пролётах между угловыми башнями и стойками прохода (стена x≈94.36: z 8.0…10.1 и 18.9…21.1), лицом на восток во двор; прежняя стойка у северной ограды убрана
            { id: 'runeLands.tr_rack_n', prop: 'weapon_rack', x: 95.2, z: 9.0, r: Math.PI / 2, over: 'oldCellar' },
            { id: 'runeLands.tr_rack_s', prop: 'weapon_rack', x: 95.2, z: 20.0, r: Math.PI / 2, over: 'oldCellar' },
            { id: 'runeLands.tr_dummy1', prop: 'training_dummy', x: 102.2, z: 9.3, r: 0.1, over: 'oldCellar' },
            { id: 'runeLands.tr_dummy2', prop: 'training_dummy_knight', x: 105.6, z: 9.3, r: -0.1, over: 'oldCellar' },
            { id: 'runeLands.tr_dummy3', prop: 'training_dummy_knight', x: 102.2, z: 19.6, r: Math.PI - 0.1, over: 'oldCellar' },
            { id: 'runeLands.tr_dummy4', prop: 'training_dummy', x: 105.6, z: 19.6, r: Math.PI + 0.1, over: 'oldCellar' },
            { id: 'runeLands.tr_target1', prop: 'archery_target', x: 108.3, z: 11.6, r: -Math.PI / 2, over: 'oldCellar' },
            { id: 'runeLands.tr_target2', prop: 'archery_target', x: 108.3, z: 14.45, r: -Math.PI / 2, over: 'oldCellar' },
            { id: 'runeLands.tr_target3', prop: 'archery_target', x: 108.3, z: 17.3, r: -Math.PI / 2, over: 'oldCellar' }
        ],

        creatures: [
            { id: 'runeLands.snow_leopard_1', type: 'snow_leopard', x: 69.75, z: 39.0, r: -1.2, passive: true, wanderRadius: 1.8 },   // неприкасаемый (passive), держится в южной половине загона, радиус блуждания мал — со вторым зверем не пересекается
            { id: 'runeLands.silver_wolf_1', type: 'silver_wolf', x: 69.75, z: 32.0, r: 1.9, passive: true, wanderRadius: 1.8 },   // верховой серебристый волк в северной половине загона (corral x 64.25…75.25, z 28.5…42.5); неприкасаемый; расстояние между центрами ≥ 7 м, блуждание ≤ 1.8 м   // тест кошачьего рига: снежный леопард в загоне конюшни (тигр sabertooth снят, файлы остались)
            { id: 'runeLands.chestnut_horse_1', type: 'chestnut_horse', x: 94.0, z: 35.5, r: -Math.PI / 2, passive: true, wanderRadius: 2.2 },   // гнедой скакун в новом загоне у казармы: неприкасаемый, неспешно ходит в центре загона
            // крыс нет (убраны); моб на полу подвала задаётся под:'oldCellar' (этажи не смешиваются)
            // Танцовщицы таверны «Рунный Кубок» (таверна x28 z−15.8: сцена x30…36, z−15.8…−11.8, пол +0.85; танцпол x28.5…37.1, z−10.7…−6.9, пол +0.4). Элиты 20 ур., в бою — бокс
            { id: 'runeLands.dancer1', type: 'midnight_dancer',  level: 20, rank: 'elite', x: 31.6, z: -13.6, r: 0, floorDy: 0.85 },   // Элиара
            { id: 'runeLands.dancer2', type: 'midnight_dancer2', level: 20, rank: 'elite', x: 34.4, z: -13.6, r: 0, floorDy: 0.85 },   // Мирабель
            { id: 'runeLands.dancer3', type: 'midnight_dancer3', level: 20, rank: 'elite', x: 32.8, z: -8.8, r: 0, floorDy: 0.4 },    // Лилия, на клетчатом танцполе перед сценой
        ],

        // Старый подвал — нижний этаж этой же локации (js/cellar.js). Всё привязано к точке {x, z, r}:
        // x, z — верх лестницы, r — поворот (0: спуск идёт на +Z, т.е. на юг). Сдвинуть подвал вместе с кварталом = поменять x/z/r.
        // Расширить = добавить комнату в rooms (attach — к стене другой комнаты, c — смещение двери вдоль стены).
        cellars: [
            {
                id: 'oldCellar', name: 'Старый подвал',
                x: 65.0, z: 0.0, r: Math.PI / 2,   // вход (верх лестницы) на западе, спуск идёт на восток; зал x≈87..118
                stair: { width: 5.5, len: 22.0, drop: 11.0, open: 9.35, height: 3.6, wall: 0.1 },   // open — длина открытой траншеи, дальше туннель; drop ≥ высота зала + 1.7 (потолок под землёй)
                plaza: { radius: 20, blend: 10 },
                rooms: [
                    { id: 'hall', w: 30, d: 30, h: 8.0 }
                    // боковые комнаты убраны; добавить: { id: 'wing', attach: { room: 'hall', side: '+x', c: 0, w: 3.4 }, w: 8, d: 8, h: 4 }
                ],
                // здание «Рунные врата» (town.js, runeGate) над траншеей — для камеры (cellar.camOk): lz0…lz1 — нава (от фасада до задней стены),
                // hw — просвет нефа, top — потолок (под балками), wx/roof — габарит стен и крыши, tw/tz0/tz1/tower — колокольня, pillars — обелиски (lx, lz)
                gate: { lz0: -2.4, lz1: 10.4, nz0: -0.5, nz1: 8.9, hw: 2.3, top: 3.1, wx: 4.4, roof: 7.4, tw: 2.4, tcx: -1.55, tz0: 5.3, tz1: 10.2, tower: 13.6, door: [1.0, 2.0] },   // Meshy-часовня S=7: запас ≥0.5 м от стен (ближняя плоскость камеры); nz0/nz1 — неф изнутри, door — проход через дверной проём
                camBoxes: [{ x: 68.97, z: -17.0, hx: 6.4, hz: 9.5, h: 12.0 }, { x: 68.3, z: 17.0, hx: 5.9, hz: 9.5, h: 11.1 }, { x: 91.08, z: -15.0, hx: 5.8, hz: 9.5, h: 11.0 }, { x: 90.6, z: 14.4, hx: 6.3, hz: 9.3, h: 12.4 }, { x: 115.0, z: 0.0, hx: 2.6, hz: 7.1, h: 11.6 }, { x: 115.0, z: -9.8, hx: 1.3, hz: 5.9, h: 4.0 }, { x: 115.0, z: 9.8, hx: 1.3, hz: 5.9, h: 4.0 }],   // дома на поверхности в зоне камеры подвала (мировые оси, с запасом 0.5 м): академия магии (модель x 63.1…74.8, z −26.0…−8.0, высота 11.5; прежние коробки стояли под старым домом и не закрывали заднюю стену) и Meshy-дом у перекрёстка
                surface: []   // строений на поверхности нет (дома/башня/фонтан убраны)
            }
        ]
    },

    // -------------------------------------------------------------
    // ЛОКАЦИЯ: Древние катакомбы (Подземелье)
    // -------------------------------------------------------------
    ancientCatacombs: {
        id: 'ancientCatacombs',
        name: 'Древние катакомбы',
        isDungeon: true,
        surfaceLocation: 'forestEdge',
        surfaceSpawn: 'fromDungeon',

        terrain: {
            size: 130,
            seed: 777,
            biome: 'forest',
            flat: true,
            hidden: true,
            segments: 4,
            waterBody: { type: 'none' },
            hills: { amplitude: 0.0, inclineX: 0.0, inclineZ: 0.0 },
            baseHeight: 0.0,
            border: 0
        },

        // Атмосфера глубокого подземелья: мрак и туман
        atmosphere: {
            sky: 0x06080c,
            skyTop: 0x040508,
            fogColor: 0x06080c,
            fogDensity: 0.022
        },

        // Освещение: приглушенный амбиент, слабый холодный свет сверху, факелы дают основной свет
        lighting: {
            hemiSky: 0x3a4660,
            hemiGround: 0x2a2420,
            hemiIntensity: 1.05,
            sunColor: 0x486080,
            sunIntensity: 0.15
        },

        cameraAngle: Math.PI,   // камера позади героя, который идёт вглубь пещеры (+Z)
        cameraDistance: 6.8,
        minDistance: 3.8,
        maxDistance: 8.5,
        pitchZoomedIn: 0.28,
        pitchZoomedOut: 0.52,

        // Камера подземелья: настоящая проверка столкновений со стенами и сводом (AveloraDungeon.constrainCamera)

        spawns: {
            default:  { x: 0.0, z: -38.0, r: Math.PI }, // лицом вглубь пещеры (на +Z)
            entrance: { x: 0.0, z: -38.0, r: Math.PI }
        },

        exits: [
            // Обратный портал на поверхность (выход в грот)
            {
                id: 'toSurface',
                x: 0.0,
                z: -41.2,
                y: 0.02,
                radius: 1.3,
                height: 2.2,
                color: 0x6e8fff,
                to: 'forestEdge',
                spawn: 'fromDungeon',
                label: 'Выход на поверхность'
            }
        ],

        dungeon: {
            id: 'crypt_passage',
            // Ступень данжа: мобы = 5 (герои 5–8 и выше, пока нет добычи следующей ступени); см. creatures.js dungeonMobLevel
            minLevel: 5,
            // maxLevel нет: ступени мобов по 5 уровней без потолка
            // Босс убит -> на его месте открывается портал выхода, входной портал на поверхности гаснет;
            // через resetSeconds (настенные часы) данж откатывается полностью (босс и все мобы возрождаются)
            bossId: 'catacombs_minotaur_1',
            resetSeconds: 60,   // (секунды по настенным часам; для боя поставить 7200) откат начинается, когда герой ВЫШЕЛ из данжа после убийства босса
            // подход к кобольду: все оставшиеся живыми крысы и пауки бегут в атаку
            rally: { triggerId: 'catacombs_kobold_1', radius: 16, types: ['rat', 'spider'] },
            bossExit: { id: 'bossExit', x: 0.0, z: 42.0, y: 0.02, radius: 1.3, height: 2.2, color: 0x6e8fff, to: 'forestEdge', spawn: 'fromDungeon', label: 'Выход из подземелья' }
        },

        creatures: [
            // Чёрные крысы в гротах и коридоре подземелья (5 уровень, Элита)
            { id: 'catacombs_rat_1', type: 'rat', level: 5, rank: 'elite', x: -9.5, z: -30.0, r: 1.0, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 36.0 },
            { id: 'catacombs_rat_2', type: 'rat', level: 5, rank: 'elite', x: -6.0, z: -26.0, r: 4.2, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 36.0 },
            { id: 'catacombs_rat_3', type: 'rat', level: 5, rank: 'elite', x: -1.3, z: -15.5, r: 0.5, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 36.0 },
            { id: 'catacombs_rat_4', type: 'rat', level: 5, rank: 'elite', x: 1.3,  z: -13.0, r: 3.7, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 36.0 },
            { id: 'catacombs_rat_5', type: 'rat', level: 5, rank: 'elite', x: -1.1, z: -1.5,  r: 1.8, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 36.0 },
            { id: 'catacombs_rat_6', type: 'rat', level: 5, rank: 'elite', x: 1.1,  z: 2.0,   r: 5.0, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 36.0 },

            // Пауки в боковых гротах подземелья (5 уровень, Элита)
            { id: 'catacombs_spider_1', type: 'spider', level: 5, rank: 'elite', x: 12.0,  z: -13.7, r: -1.2, behavior: 'aggressive', aggroRadius: 9.0, leashRadius: 36.0 },
            { id: 'catacombs_spider_2', type: 'spider', level: 5, rank: 'elite', x: -20.5, z: -28.5, r: 1.57, behavior: 'aggressive', aggroRadius: 9.0, leashRadius: 36.0 },

            // Кобольд-рудокоп в каменном склепе перед решёткой (5 уровень, Элита)
            { id: 'catacombs_kobold_1', type: 'kobold', level: 5, rank: 'elite', x: 0.0, z: 15.0, r: Math.PI, behavior: 'aggressive', aggroRadius: 9.0, leashRadius: 22.0, goldDrop: true },

            // Железнокожий минотавр в Великом Зале босса за решёткой (6 уровень, БОСС, арена боя во всём зале)
            { id: 'catacombs_minotaur_1', type: 'minotaur', level: 6, rank: 'boss', x: 0.0, z: 42.0, r: Math.PI, behavior: 'aggressive', aggroRadius: 11.0, leashRadius: 36.0 }
        ],

        decorations: [],
        groups: []
    },

    // ------------------------------------------------------------------
    // Храм Стихий (подземный храм, js/temple.js). Вход: саванна (100, -86). Ступень мобов 10.
    // Планировка — dungeon.rooms (прямоугольники; стены/пол/потолок/навигация строятся из них), doors — рамы проёмов.
    // ------------------------------------------------------------------
    elementTemple: {
        id: 'elementTemple',
        name: 'Храм Стихий',
        isDungeon: true,
        surfaceLocation: 'savanna',
        surfaceSpawn: 'fromTemple',

        terrain: { size: 130, seed: 4242, biome: 'forest', flat: true, hidden: true, segments: 4, waterBody: { type: 'none' }, hills: { amplitude: 0.0, inclineX: 0.0, inclineZ: 0.0 }, baseHeight: 0.0, border: 0 },
        atmosphere: { sky: 0x06080c, skyTop: 0x040508, fogColor: 0x07090d, fogDensity: 0.012 },
        lighting: { hemiSky: 0x4a5670, hemiGround: 0x2a2420, hemiIntensity: 1.1, sunColor: 0x486080, sunIntensity: 0.12 },
        cameraAngle: Math.PI,
        cameraDistance: 6.8, minDistance: 3.8, maxDistance: 8.5, pitchZoomedIn: 0.28, pitchZoomedOut: 0.52,

        spawns: {
            default:  { x: 0.0, z: -56.0, r: Math.PI },
            entrance: { x: 0.0, z: -56.0, r: Math.PI }
        },
        exits: [
            { id: 'toSurface', x: 0.0, z: -58.6, y: 0.02, radius: 1.2, height: 2.2, color: 0x7fd4ff, to: 'savanna', spawn: 'fromTemple', label: 'Выход на поверхность' }
        ],

        dungeon: {
            kind: 'temple',
            id: 'element_temple',
            minLevel: 10,
            // maxLevel нет: ступени мобов идут по 5 уровней (герой 9–13 → 10, 14–18 → 15, 19–23 → 20 …)
            bossId: 'tt_boss_heart',
            // босс убит → в зале открывается выход на поверхность, врата в саванне гаснут; откат всего данжа через resetSeconds после выхода
            bossExit: { id: 'bossExit', x: 0.0, z: -7.0, y: 0.02, radius: 1.2, height: 2.2, color: 0x7fd4ff, to: 'savanna', spawn: 'fromTemple', label: 'Выход из храма' },
            // Печать врат босса (temple.js): гаснет, когда убиты все четыре хранителя (порядок = знаки: огонь, вода, воздух, камень)
            seal: { x: 0, z: 9.75, w: 4.8, h: 4.3, colors: [0xff6a2a, 0x4fb4ff, 0xe6f6ff, 0xe0a040] },
            guardians: [{ id: 'tt_guard_fire' }, { id: 'tt_guard_water' }, { id: 'tt_guard_air' }, { id: 'tt_guard_stone' }],
            resetSeconds: 60,   // тест; для боя вернуть 7200
            rooms: [
                {id: "vestibule", x0: -3, z0: -60, x1: 3, z1: -50, h: 4.2, theme: "hub", flames: [[-2.2, -58.5], [2.2, -58.5]]},
                {id: "stairs", x0: -3, z0: -50, x1: 3, z1: -44, h: 4.5, theme: "hub", lights: [[0, 3.2, -47, 1, 12]]},
                {id: "hub1", x0: -13, z0: -44, x1: 13, z1: -26, h: 7.5, theme: "hub", ring: 6.5, cols: [[-9, -39.5], [9, -39.5], [-9, -30.5], [9, -30.5]], colR: 0.95, beams: 6, flames: [[-11.5, -42.5], [11.5, -42.5], [-11.5, -27.5], [11.5, -27.5]], lights: [[0, 5.5, -35, 1.5, 24]]},
                {id: "hub1_n", x0: -2.5, z0: -26, x1: 2.5, z1: -16, h: 4.8, theme: "hub", lights: [[0, 3.4, -21, 1, 12]]},
                {id: "hub2", x0: -13, z0: -16, x1: 13, z1: 2, h: 7.5, theme: "hub", ring: 6.5, cols: [[-9, -11.5], [9, -11.5], [-9, -2.5], [9, -2.5]], colR: 0.95, beams: 6, flames: [[-11.5, -14.5], [11.5, -14.5], [-11.5, 0.5], [11.5, 0.5]], lights: [[0, 5.5, -7, 1.5, 24]]},
                {id: "door_w1", x0: -17, z0: -37.5, x1: -13, z1: -32.5, h: 4.8, theme: "door"},
                {id: "door_e1", x0: 13, z0: -37.5, x1: 17, z1: -32.5, h: 4.8, theme: "door"},
                {id: "door_w2", x0: -17, z0: -9.5, x1: -13, z1: -4.5, h: 4.8, theme: "door"},
                {id: "door_e2", x0: 13, z0: -9.5, x1: 17, z1: -4.5, h: 4.8, theme: "door"},
                {id: "wing_water", x0: -33, z0: -43, x1: -17, z1: -27, h: 6.5, theme: "water", ring: 5.5, beams: 6, props: [], flames: [[-31, -41], [-31, -29], [-19.5, -41], [-19.5, -29]], lights: [[-25, 4.8, -35, 1.5, 22]]},
                {id: "wing_fire", x0: 17, z0: -43, x1: 33, z1: -27, h: 6.5, theme: "fire", ring: 5.5, beams: 6, props: [], flames: [[31, -41], [31, -29], [19.5, -41], [19.5, -29]], lights: [[25, 4.8, -35, 1.6, 22]]},
                {id: "wing_air", x0: -33, z0: -15, x1: -17, z1: 1, h: 6.5, theme: "air", ring: 5.5, beams: 6, flames: [[-31, -13], [-31, -1], [-19.5, -13], [-19.5, -1]], lights: [[-25, 4.8, -7, 1.5, 22]]},
                {id: "wing_stone", x0: 17, z0: -15, x1: 33, z1: 1, h: 6.5, theme: "stone", ring: 5.5, beams: 6, flames: [[31, -13], [31, -1], [19.5, -13], [19.5, -1]], lights: [[25, 4.8, -7, 1.5, 22]]},
                {id: "gate_corr", x0: -2.5, z0: 2, x1: 2.5, z1: 10, h: 5, theme: "hub", lights: [[0, 3.6, 6, 1, 12]]},
                {id: "boss_hall", x0: -15, z0: 10, x1: 15, z1: 40, h: 14, theme: "boss", ring: 11, cols: [[-11, 17], [11, 17], [-11, 25], [11, 25], [-11, 33], [11, 33]], colR: 1.15, beams: 7, flames: [[-13, 12.5], [13, 12.5], [-13, 37.5], [13, 37.5]], lights: [[0, 9, 25, 2, 34], [0, 5, 14, 1.2, 20]]}
              ],
            doors: [
                {x: 0, z: -44, axis: "z", w: 6},
                {x: 0, z: -26, axis: "z", w: 5},
                {x: 0, z: -16, axis: "z", w: 5},
                {x: -13, z: -35, axis: "x", w: 5},
                {x: 13, z: -35, axis: "x", w: 5},
                {x: -13, z: -7, axis: "x", w: 5},
                {x: 13, z: -7, axis: "x", w: 5},
                {x: -17, z: -35, axis: "x", w: 5},
                {x: 17, z: -35, axis: "x", w: 5},
                {x: -17, z: -7, axis: "x", w: 5},
                {x: 17, z: -7, axis: "x", w: 5},
                {x: 0, z: 2, axis: "z", w: 5},
                {x: 0, z: 10, axis: "z", w: 5}
              ]
        },

        creatures: [
            // --- Храм Стихий: мобы ступени 10 (уровень задаёт dungeonMobLevel), хранители крыльев (мини-боссы) ---,
            { id: 'tt_hub_1', type: 'stone_elemental', x: -5, z: -36, r: 0.5, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'tt_hub_2', type: 'fire_elemental', x: 6, z: -32, r: 3.6, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'tt_hub_3', type: 'water_elemental', x: -6, z: -9, r: 0.8, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'tt_hub_4', type: 'air_elemental', x: 5, z: -5, r: 3.9, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'normal' },
            { id: 'tt_fire_1', type: 'fire_elemental', x: 20.5, z: -39.5, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_fire_2', type: 'fire_elemental', x: 20.5, z: -30.5, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_fire_3', type: 'fire_elemental', x: 25, z: -35, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_guard_fire', type: 'fire_elemental', name: 'Хранитель Углей', rank: 'boss', scale: 1.55, x: 29.5, z: -35, r: 1.57, behavior: 'aggressive', aggroRadius: 9.0, leashRadius: 26.0 },
            { id: 'tt_water_1', type: 'water_elemental', x: -20.5, z: -39.5, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_water_2', type: 'water_elemental', x: -20.5, z: -30.5, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_water_3', type: 'water_elemental', x: -25, z: -35, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_guard_water', type: 'water_elemental', name: 'Хранитель Приливов', rank: 'boss', scale: 1.55, x: -29.5, z: -35, r: -1.57, behavior: 'aggressive', aggroRadius: 9.0, leashRadius: 26.0 },
            { id: 'tt_air_1', type: 'air_elemental', x: -20.5, z: -11.5, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_air_2', type: 'air_elemental', x: -20.5, z: -2.5, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_air_3', type: 'air_elemental', x: -25, z: -7, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_guard_air', type: 'air_elemental', name: 'Хранитель Бурь', rank: 'boss', scale: 1.55, x: -29.5, z: -7, r: -1.57, behavior: 'aggressive', aggroRadius: 9.0, leashRadius: 26.0 },
            { id: 'tt_stone_1', type: 'stone_elemental', x: 20.5, z: -11.5, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_stone_2', type: 'stone_elemental', x: 20.5, z: -2.5, r: 4.71, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_stone_3', type: 'stone_elemental', x: 25, z: -7, r: 1.57, behavior: 'aggressive', aggroRadius: 8.0, leashRadius: 26.0, rank: 'elite' },
            { id: 'tt_guard_stone', type: 'stone_elemental', name: 'Хранитель Глыб', rank: 'boss', scale: 1.55, x: 29.5, z: -7, r: 1.57, behavior: 'aggressive', aggroRadius: 9.0, leashRadius: 26.0 },
            // Босс: Сердце Стихий в зале босса (за печатью)
            { id: 'tt_boss_heart', type: 'element_heart', x: 0.0, z: 28.0, r: Math.PI, behavior: 'aggressive', aggroRadius: 12.0, leashRadius: 40.0 }
        ],
        decorations: [],
        groups: []
    }
};

// Совместимость со старым кодом: текущая локация (движок обновляет её при переходах)
window.CURRENT_LOCATION = window.LOCATIONS[window.START_LOCATION];
