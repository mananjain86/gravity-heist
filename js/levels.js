// ====================================================================
// LEVEL DATA — 8 hand-crafted levels + procedural generator
// ====================================================================

// Seeded RNG for deterministic procedural generation
function createRNG(seed) {
    let s = Math.abs(seed | 0) || 1;
    return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

// ---- CONSTANTS ----
const ROOM_H = 16;

// ---- THEMES ----
const LEVEL_THEMES = [
    { bgTop: '#ADE8F4', bgBot: '#E8DCC8', plat: 0x48BFE3, accent: 0x56CFE1 },
    { bgTop: '#C1F0C1', bgBot: '#F0EAD2', plat: 0x52B788, accent: 0x74C69D },
    { bgTop: '#FFD6E0', bgBot: '#FFF1E6', plat: 0xF4845F, accent: 0xF7A072 },
    { bgTop: '#FFE5B4', bgBot: '#FFDAB9', plat: 0xE76F51, accent: 0xF4A261 },
    { bgTop: '#CAF0F8', bgBot: '#D5F5E3', plat: 0x0096C7, accent: 0x00B4D8 },
    { bgTop: '#E2D1F9', bgBot: '#FCE4EC', plat: 0x7B2CBF, accent: 0x9D4EDD },
    { bgTop: '#FFD6D6', bgBot: '#FFF0F0', plat: 0xE63946, accent: 0xF07167 },
    { bgTop: '#FFF3CD', bgBot: '#FFECD2', plat: 0xF9A825, accent: 0xFFCA28 },
];

// ---- 8 HAND-CRAFTED LEVELS ----
// z coordinates spread objects across platform depth for 3D dodging
// walls[] = box obstacles {x, y, z, w, h, d} that force lateral movement
const LEVELS = [
    { // Level 1: First Steps — learn 3D movement + gravity flip
        name: "First Steps",
        platforms: [
            {x:-8,y:0.5,w:18,h:1},
            {x:12,y:0.5,w:14,h:1},
            {x:3,y:15.5,w:12,h:1},
        ],
        crystals: [
            {x:-12,y:2.5,z:-2},{x:-4,y:2.5,z:2},{x:3,y:13.5,z:0},
            {x:8,y:2.5,z:-1},{x:16,y:2.5,z:1},
        ],
        spikes: [{x:3,y:5,z:0}],
        walls: [],
        movingPlatforms: [], lasers: [],
        portal: {x:17, y:2.2, z:0},
        spawn: {x:-15, y:2, z:0},
        tutorial: "WASD / Arrows to move · SPACE to flip gravity\nDrag mouse to orbit camera · Scroll to zoom",
    },
    { // Level 2: Vertigo — first wall obstacle, z-spread hazards
        name: "Vertigo",
        platforms: [
            {x:-12,y:0.5,w:14,h:1},
            {x:0,y:15.5,w:14,h:1},
            {x:12,y:0.5,w:14,h:1},
        ],
        crystals: [
            {x:-14,y:2.5,z:-2},{x:-8,y:2.5,z:3},{x:-3,y:13.5,z:-1},
            {x:4,y:13.5,z:2},{x:10,y:2.5,z:-3},{x:16,y:2.5,z:1},
        ],
        spikes: [{x:-3,y:6,z:1},{x:-1,y:10,z:-2},{x:4,y:5,z:2},{x:6,y:11,z:-1}],
        walls: [
            {x:-8,y:1.5,z:0,w:1,h:2,d:6},
        ],
        movingPlatforms: [], lasers: [],
        portal: {x:17, y:2.2, z:0},
        spawn: {x:-17, y:2, z:0},
        tutorial: "Strafe around wall obstacles!\nCollect crystals at different depths.",
    },
    { // Level 3: Stepping Stones — walls + z-spread hazards
        name: "Stepping Stones",
        platforms: [
            {x:-14,y:0.5,w:14,h:1},
            {x:-1,y:15.5,w:16,h:1},
            {x:11,y:0.5,w:12,h:1},
            {x:23,y:15.5,w:14,h:1},
            {x:34,y:0.5,w:10,h:1},
        ],
        crystals: [
            {x:-14,y:2.5,z:3},{x:-1,y:13.5,z:-2},{x:11,y:2.5,z:0},
            {x:23,y:13.5,z:2},{x:34,y:2.5,z:-3},{x:4,y:13.5,z:1},
        ],
        spikes: [
            {x:-5,y:6,z:2},{x:-3,y:11,z:-1},{x:3,y:4,z:-2},{x:8,y:10,z:1},
            {x:15,y:5,z:3},{x:19,y:12,z:-2},{x:27,y:6,z:0},{x:31,y:10,z:-3},
        ],
        walls: [
            {x:-5,y:1.5,z:-2,w:1.2,h:2,d:4},
            {x:15,y:1.5,z:2,w:1.2,h:2,d:4},
        ],
        movingPlatforms: [], lasers: [],
        portal: {x:37, y:2.2, z:0},
        spawn: {x:-19, y:2, z:0},
    },
    { // Level 4: Hazard Zone — dense walls + laser
        name: "Hazard Zone",
        platforms: [
            {x:-14,y:0.5,w:14,h:1},
            {x:2,y:15.5,w:22,h:1},
            {x:18,y:0.5,w:14,h:1},
        ],
        crystals: [
            {x:-14,y:2.5,z:-2},{x:-5,y:13.5,z:3},{x:3,y:13.5,z:-1},
            {x:10,y:13.5,z:2},{x:18,y:2.5,z:-3},{x:23,y:2.5,z:1},
        ],
        spikes: [
            {x:-5,y:5,z:1},{x:-3,y:10,z:-2},{x:0,y:7,z:3},{x:5,y:5,z:-1},
            {x:7,y:11,z:2},{x:10,y:8,z:-3},{x:13,y:5,z:0},{x:15,y:10,z:1},
        ],
        walls: [
            {x:-10,y:1.5,z:0,w:1.2,h:2,d:5},
            {x:5,y:14.5,z:-2,w:1.2,h:2,d:4},
            {x:22,y:1.5,z:2,w:1.2,h:2,d:5},
        ],
        movingPlatforms: [],
        lasers: [
            {x:2,y1:0,y2:ROOM_H,on:1.8,off:1.6,phase:0},
        ],
        portal: {x:23, y:2.2, z:0},
        spawn: {x:-19, y:2, z:0},
        tutorial: "Watch the laser flicker!\nStrafe around the dark walls.",
    },
    { // Level 5: Moving Day — elevators + 3D hazards
        name: "Moving Day",
        platforms: [
            {x:-14,y:0.5,w:14,h:1},
            {x:3,y:15.5,w:20,h:1},
            {x:22,y:0.5,w:14,h:1},
        ],
        crystals: [
            {x:-14,y:2.5,z:2},{x:-4,y:8,z:-1},{x:3,y:13.5,z:3},
            {x:10,y:13.5,z:-2},{x:22,y:2.5,z:0},{x:27,y:2.5,z:-3},
        ],
        spikes: [
            {x:-2,y:4,z:2},{x:1,y:11,z:-1},{x:7,y:6,z:-3},
            {x:16,y:10,z:2},{x:18,y:5,z:0},
        ],
        walls: [
            {x:0,y:14.5,z:0,w:1.5,h:2,d:5},
            {x:8,y:14.5,z:-2,w:1.2,h:2,d:4},
            {x:25,y:1.5,z:1,w:1.2,h:2,d:5},
        ],
        movingPlatforms: [
            {x:-5,y:8,w:7,h:1,axis:'y',amp:7,spd:0.55},
            {x:14,y:8,w:7,h:1,axis:'y',amp:7,spd:0.5},
        ],
        lasers: [],
        portal: {x:27, y:2.2, z:0},
        spawn: {x:-19, y:2, z:0},
        tutorial: "Ride the elevators!\nStrafe around obstacles on platforms.",
    },
    { // Level 6: Light Show — lasers + walls at transitions
        name: "Light Show",
        platforms: [
            {x:-14,y:0.5,w:14,h:1},
            {x:0,y:15.5,w:18,h:1},
            {x:13,y:0.5,w:12,h:1},
            {x:24,y:15.5,w:14,h:1},
            {x:34,y:0.5,w:10,h:1},
        ],
        crystals: [
            {x:-14,y:2.5,z:3},{x:-3,y:13.5,z:-2},{x:5,y:13.5,z:1},
            {x:13,y:2.5,z:-3},{x:24,y:13.5,z:2},{x:34,y:2.5,z:0},
        ],
        spikes: [
            {x:-5,y:6,z:-1},{x:3,y:4,z:2},{x:10,y:11,z:-3},{x:17,y:6,z:1},
            {x:22,y:10,z:-2},{x:28,y:5,z:3},{x:31,y:11,z:0},
        ],
        walls: [
            {x:-8,y:1.5,z:2,w:1.2,h:2,d:4},
            {x:4,y:14.5,z:-1,w:1.5,h:2,d:5},
            {x:16,y:1.5,z:0,w:1.2,h:2,d:6},
            {x:30,y:14.5,z:-2,w:1.2,h:2,d:4},
        ],
        movingPlatforms: [],
        lasers: [
            {x:-4,y1:0,y2:ROOM_H,on:1.5,off:1.3,phase:0},
            {x:10,y1:0,y2:ROOM_H,on:1.3,off:1.5,phase:0.6},
            {x:28,y1:0,y2:ROOM_H,on:1.4,off:1.2,phase:1.2},
        ],
        portal: {x:37, y:2.2, z:0},
        spawn: {x:-19, y:2, z:0},
        tutorial: "Lasers toggle on and off.\nDodge walls while timing laser gaps!",
    },
    { // Level 7: Double Trouble — walls create maze on floor+ceiling
        name: "Double Trouble",
        platforms: [
            {x:0,y:0.5,w:60,h:1},
            {x:0,y:15.5,w:60,h:1},
        ],
        crystals: [
            {x:-24,y:2.5,z:3},{x:-6,y:13.5,z:-2},{x:3,y:2.5,z:-3},
            {x:13,y:13.5,z:2},{x:22,y:2.5,z:0},{x:-17,y:13.5,z:1},{x:26,y:13.5,z:-1},
        ],
        spikes: [
            {x:-16,y:2.5,z:-2},{x:-14,y:2.5,z:2},{x:-12,y:2.5,z:0},{x:-10,y:2.5,z:-3},
            {x:-4,y:13.5,z:1},{x:-2,y:13.5,z:-2},{x:0,y:13.5,z:3},
            {x:6,y:2.5,z:2},{x:8,y:2.5,z:-1},{x:10,y:2.5,z:-3},{x:12,y:2.5,z:1},
            {x:16,y:13.5,z:-2},{x:18,y:13.5,z:2},{x:20,y:13.5,z:0},
        ],
        walls: [
            {x:-20,y:1.5,z:0,w:1.5,h:2,d:6},
            {x:-8,y:14.5,z:-2,w:1.2,h:2,d:4},
            {x:5,y:1.5,z:2,w:1.5,h:2,d:5},
            {x:15,y:14.5,z:0,w:1.2,h:2,d:6},
            {x:24,y:1.5,z:-3,w:1.2,h:2,d:3},
        ],
        movingPlatforms: [],
        lasers: [
            {x:-8,y1:0,y2:ROOM_H,on:1.3,off:1.5,phase:0},
        ],
        portal: {x:27, y:2.2, z:0},
        spawn: {x:-27, y:2, z:0},
    },
    { // Level 8: The Gauntlet — everything combined
        name: "The Gauntlet",
        platforms: [
            {x:-14,y:0.5,w:14,h:1},
            {x:0,y:15.5,w:22,h:1},
            {x:14,y:0.5,w:12,h:1},
            {x:27,y:15.5,w:18,h:1},
            {x:38,y:0.5,w:10,h:1},
        ],
        crystals: [
            {x:-14,y:2.5,z:3},{x:-4,y:13.5,z:-2},{x:6,y:13.5,z:1},
            {x:14,y:2.5,z:-3},{x:27,y:13.5,z:2},{x:38,y:2.5,z:0},{x:20,y:13.5,z:-1},
        ],
        spikes: [
            {x:-5,y:5,z:2},{x:-3,y:11,z:-1},{x:2,y:6,z:-3},{x:4,y:12,z:1},
            {x:9,y:4,z:3},{x:12,y:10,z:-2},{x:20,y:8,z:0},{x:24,y:6,z:2},
            {x:28,y:4,z:-3},{x:30,y:10,z:1},{x:35,y:7,z:-2},{x:37,y:11,z:3},
        ],
        walls: [
            {x:-10,y:1.5,z:-2,w:1.5,h:2,d:4},
            {x:-2,y:14.5,z:2,w:1.2,h:2,d:5},
            {x:8,y:14.5,z:-1,w:1.5,h:2,d:4},
            {x:18,y:1.5,z:0,w:1.2,h:2,d:6},
            {x:30,y:14.5,z:-2,w:1.2,h:2,d:4},
            {x:36,y:1.5,z:2,w:1.5,h:2,d:5},
        ],
        movingPlatforms: [
            {x:22,y:8,w:6,h:1,axis:'y',amp:6,spd:0.7},
        ],
        lasers: [
            {x:-2,y1:0,y2:ROOM_H,on:1.1,off:1.3,phase:0},
            {x:10,y1:0,y2:ROOM_H,on:1.2,off:1.0,phase:0.5},
            {x:32,y1:0,y2:ROOM_H,on:1.0,off:1.2,phase:1.0},
        ],
        portal: {x:41, y:2.2, z:0},
        spawn: {x:-19, y:2, z:0},
    },
];

// ---- PROCEDURAL LEVEL GENERATOR ----
const PROC_ADJ = ['Twisted','Cosmic','Neon','Crystal','Void','Quantum','Stellar','Lunar','Prismatic','Frozen','Electric','Shadow','Golden','Infinite','Radiant','Blazing','Silent','Shattered','Molten','Phantom'];
const PROC_NOUN = ['Pathway','Corridor','Maze','Gauntlet','Arena','Circuit','Nexus','Drift','Canyon','Ridge','Cascade','Horizon','Spire','Rift','Passage'];

function generateLevel(levelNum) {
    const rng = createRNG(levelNum * 7919 + 131);
    const diff = Math.min((levelNum - 8) / 15, 1);
    const name = PROC_ADJ[Math.floor(rng() * PROC_ADJ.length)] + ' ' + PROC_NOUN[Math.floor(rng() * PROC_NOUN.length)];

    const platforms = [];
    const crystals = [];
    const spikes = [];
    const walls = [];
    const movingPlatforms = [];
    const lasers = [];

    // Start platform (always floor)
    const startW = 12;
    const startX = -20;
    platforms.push({ x: startX, y: 0.5, w: startW, h: 1 });
    let prevRightEdge = startX + startW / 2;
    let onFloor = true;

    // Generate middle platforms — always alternate floor/ceiling with overlap
    const targetEnd = 20 + diff * 20;
    while (prevRightEdge < targetEnd) {
        onFloor = !onFloor;
        const w = 6 + rng() * 8;
        const overlap = 1 + rng() * 3;
        const newX = prevRightEdge - overlap + w / 2;
        const y = onFloor ? 0.5 : 15.5;

        if (rng() < diff * 0.2 && movingPlatforms.length < 2) {
            movingPlatforms.push({ x: newX, y: 8, w: w, h: 1, axis: 'y', amp: 6, spd: 0.4 + rng() * 0.6 });
        } else {
            platforms.push({ x: newX, y, w, h: 1 });

            // Add wall obstacles on wider platforms
            if (w > 7 && rng() < 0.3 + diff * 0.4) {
                const wallZ = (rng() - 0.5) * 6;
                const wallY = y < 8 ? y + 1 : y - 1;
                walls.push({
                    x: newX + (rng() - 0.5) * (w * 0.4),
                    y: wallY,
                    z: wallZ,
                    w: 1 + rng() * 0.5,
                    h: 1.5 + rng() * 1,
                    d: 3 + rng() * 3,
                });
            }
        }
        prevRightEdge = newX + w / 2;
    }

    // End platform (always floor, with overlap)
    const endW = 12;
    if (!onFloor) {
        const bridgeW = 8;
        const bridgeOv = 1 + rng() * 2;
        const bridgeX = prevRightEdge - bridgeOv + bridgeW / 2;
        platforms.push({ x: bridgeX, y: 0.5, w: bridgeW, h: 1 });
        prevRightEdge = bridgeX + bridgeW / 2;
    }
    const endOv = 1 + rng() * 2;
    const endX = prevRightEdge - endOv + endW / 2;
    platforms.push({ x: endX, y: 0.5, w: endW, h: 1 });
    const portalX = endX + 3;

    // Crystals on platforms — spread across Z
    const allPlats = [...platforms, ...movingPlatforms];
    const numCrystals = Math.min(3 + Math.floor(diff * 5 + rng() * 2), allPlats.length);
    const used = new Set();
    for (let i = 0; i < numCrystals; i++) {
        let pi = Math.floor(rng() * allPlats.length);
        let tries = 0;
        while (used.has(pi) && tries < 20) { pi = Math.floor(rng() * allPlats.length); tries++; }
        used.add(pi);
        const p = allPlats[pi];
        const cy = p.y < 8 ? p.y + 2 : p.y - 2;
        crystals.push({
            x: p.x + (rng() - 0.5) * (p.w * 0.3),
            y: cy,
            z: (rng() - 0.5) * 6,
        });
    }

    // Spikes — spread across Z
    const numSpikes = Math.floor(2 + diff * 8 + rng() * 3);
    for (let i = 0; i < numSpikes; i++) {
        spikes.push({
            x: startX + 10 + rng() * (portalX - startX - 15),
            y: 3 + rng() * (ROOM_H - 6),
            z: (rng() - 0.5) * 6,
        });
    }

    // Lasers
    if (diff > 0.3) {
        const numLasers = Math.floor(diff * 3 + rng());
        for (let i = 0; i < numLasers; i++) {
            lasers.push({
                x: startX + 12 + rng() * (portalX - startX - 18),
                y1: 0, y2: ROOM_H,
                on: 1.0 + rng() * 1.0,
                off: 1.0 + rng() * 1.0,
                phase: rng() * 3,
            });
        }
    }

    return {
        name,
        platforms, crystals, spikes, walls, movingPlatforms, lasers,
        portal: { x: portalX, y: 2.2, z: 0 },
        spawn: { x: startX, y: 2, z: 0 },
    };
}

// ---- PUBLIC API ----
function getLevel(n) {
    if (n < 8) return { ...LEVELS[n] };
    return generateLevel(n);
}

function getTheme(n) {
    if (n < 8) return LEVEL_THEMES[n];
    const rng = createRNG(n * 3571 + 71);
    const hue = rng() * 360;
    const topH = `hsl(${hue}, 55%, 82%)`;
    const botH = `hsl(${(hue + 40) % 360}, 45%, 88%)`;
    const r = Math.floor(80 + rng() * 175), g = Math.floor(80 + rng() * 175), b = Math.floor(80 + rng() * 175);
    return { bgTop: topH, bgBot: botH, plat: (r << 16) | (g << 8) | b, accent: ((r+30)<<16)|((g+30)<<8)|(b+30) };
}
