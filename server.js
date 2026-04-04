// ============================================================================
// GRAVITY HEIST — Authoritative Multiplayer Server
// ============================================================================
// Network model: Server-authoritative with client-side prediction
// Tick rate: 20 TPS (50ms per tick)
// Max players: 4
// Features:
//   - Replicated zero-gravity physics (gravity zones, sphere-vs-AABB collision)
//   - Input queue processing with sequence numbers
//   - 200ms lag-compensation history buffer for loot-pod grabs
//   - Loot pod + door object synchronisation
//   - Player connect / disconnect lifecycle
// ============================================================================

const http = require('http');
const fs   = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { createGuard, updateGuard, GuardState, hasLineOfSight } = require('./guard-ai');

// ============================= CONSTANTS ====================================

const PORT            = 3000;
const TICK_RATE       = 20;                  // server physics ticks per second
const TICK_INTERVAL   = 1000 / TICK_RATE;    // ms per tick
const SERVER_DT       = 1 / TICK_RATE;       // seconds per tick
const MAX_PLAYERS     = 4;
const PUSH_FORCE      = 6.5;               // impulse per push (tuned for controlled EVA)
const PUSH_COOLDOWN   = 320;               // ms
const COLLIDER_RADIUS = 1.0;
const PUSH_REACH      = COLLIDER_RADIUS + 2.5;
const RESTITUTION     = 0.4;
/** Zero-G velocity damping per “frame” at 60 Hz equivalent: higher = less drift */
const ZERO_G_DAMP_PER_60 = 0.986;
const GRAV_ZONE_DAMP_PER_60 = 0.975;
const MAX_PLAYER_SPEED = 22;               // units/s cap (prevents runaway speed)
const BOUNDARY_RETURN_STRENGTH = 14;       // soft return acceleration scale outside station AABB
const EXTRACT_RADIUS = 7;                // extraction trigger radius (center set after Vec3)
const GRAB_RANGE      = 4.0;                 // units – how close to grab a loot pod
/** Minimum cargo value (credits) required to call extraction valid */
const MIN_EXTRACT_CREDITS = 40;
/** Guard must be this close (u) and have LOS while chasing to bust the player */
const GUARD_CATCH_RANGE = 3.6;

const TUTORIAL_STEPS = [
    {
        title: '1 · EVA thrust',
        body: 'You drift in zero-G. When a surface is in range (green HUD), press WASD and Space/Shift to push off in camera directions. Movement is damped so you stay in control.',
    },
    {
        title: '2 · Steal cargo',
        body: 'Gold crystals are loot pods. Each has a credit value (bigger scores are deeper in the station). Get close and press E to grab. Q drops cargo if you need to move fast.',
    },
    {
        title: '3 · Doors & route',
        body: 'Press F near a bulkhead to open or close it. Use the minimap: cyan ring = extraction bay, gold marker = your next goal.',
    },
    {
        title: '4 · Guards',
        body: 'Guards patrol (green on radar) and chase if they see you (red). Break line of sight and distance to lose them. If one catches you in a chase while you are in sight — you are busted.',
    },
    {
        title: '5 · Extract',
        body: 'Bring at least one pod worth enough credits into the glowing teal extraction zone in this bay to finish the heist. R resets you to spawn if stuck (drops cargo). Good luck, operative.',
    },
];
const HISTORY_DURATION = 200;                // ms of position history for lag comp
const HISTORY_MAX_FRAMES = Math.ceil(HISTORY_DURATION / TICK_INTERVAL) + 2;

// Spawn points for up to 4 players
const SPAWN_POINTS = [
    { x:  3, y: -8.5, z:  3 },
    { x: -3, y: -8.5, z:  3 },
    { x:  3, y: -8.5, z: -3 },
    { x: -3, y: -8.5, z: -3 },
];

// ============================= VECTOR3 MATH =================================
// Lightweight server-side vec3 (no Three.js dependency)

class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z)       { this.x = x; this.y = y; this.z = z; return this; }
    copy(v)             { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone()             { return new Vec3(this.x, this.y, this.z); }
    add(v)              { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    sub(v)              { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
    addScaled(v, s)     { this.x += v.x*s; this.y += v.y*s; this.z += v.z*s; return this; }
    scale(s)            { this.x *= s; this.y *= s; this.z *= s; return this; }
    dot(v)              { return this.x*v.x + this.y*v.y + this.z*v.z; }
    lengthSq()          { return this.x*this.x + this.y*this.y + this.z*this.z; }
    length()            { return Math.sqrt(this.lengthSq()); }
    normalize()         { const l = this.length(); if(l>0){this.x/=l;this.y/=l;this.z/=l;} return this; }
    distanceTo(v)       { const dx=this.x-v.x,dy=this.y-v.y,dz=this.z-v.z; return Math.sqrt(dx*dx+dy*dy+dz*dz); }
    toJSON()            { return { x: this.x, y: this.y, z: this.z }; }
    static from(o)      { return new Vec3(o.x||0, o.y||0, o.z||0); }
}

/** Playable volume — soft return force when outside this AABB */
const STATION_BOUNDS = {
    min: new Vec3(-92, -18, -22),
    max: new Vec3(22, 18, 102),
};
/** Extraction bay (spawn room, toward the open dock) — hold loot and enter to finish */
const EXTRACT_CENTER = new Vec3(0, -6, 12);

// ============================= AABB =========================================

class AABB {
    constructor(min, max) { this.min = min.clone(); this.max = max.clone(); }

    closestPoint(p) {
        return new Vec3(
            Math.max(this.min.x, Math.min(p.x, this.max.x)),
            Math.max(this.min.y, Math.min(p.y, this.max.y)),
            Math.max(this.min.z, Math.min(p.z, this.max.z))
        );
    }

    containsPoint(p) {
        return p.x >= this.min.x && p.x <= this.max.x &&
               p.y >= this.min.y && p.y <= this.max.y &&
               p.z >= this.min.z && p.z <= this.max.z;
    }
}

// ============================= WORLD DATA ===================================
// Mirror the client's environment exactly so collision / gravity match.

const walls = [];
const gravityZones = [];

function addWall(x, y, z, w, h, d) {
    walls.push({
        aabb: new AABB(
            new Vec3(x - w/2, y - h/2, z - d/2),
            new Vec3(x + w/2, y + h/2, z + d/2)
        )
    });
}

function buildRoomHollow(cx, cy, cz, w, h, d, openFaces = []) {
    const t = 2;
    if (!openFaces.includes('bottom')) addWall(cx, cy-h/2-t/2, cz, w+t*2, t, d+t*2);
    if (!openFaces.includes('top'))    addWall(cx, cy+h/2+t/2, cz, w+t*2, t, d+t*2);
    if (!openFaces.includes('left'))   addWall(cx-w/2-t/2, cy, cz, t, h, d);
    if (!openFaces.includes('right'))  addWall(cx+w/2+t/2, cy, cz, t, h, d);
    if (!openFaces.includes('back'))   addWall(cx, cy, cz-d/2-t/2, w, h, t);
    if (!openFaces.includes('front'))  addWall(cx, cy, cz+d/2+t/2, w, h, t);
}

function addGravityZone(x, y, z, w, h, d, gx, gy, gz) {
    gravityZones.push({
        aabb: new AABB(new Vec3(x-w/2,y-h/2,z-d/2), new Vec3(x+w/2,y+h/2,z+d/2)),
        gravity: new Vec3(gx, gy, gz)
    });
}

function addCrate(x, y, z) { addWall(x, y, z, 3, 3, 3); }

// ---- Build the exact same level geometry as index.html ----
buildRoomHollow(0, 0, 0, 30, 20, 30, ['front']);
addWall(-10, 0, 16, 10, 20, 2);
addWall(10, 0, 16, 10, 20, 2);
addWall(0, 7.5, 16, 10, 5, 2);
addWall(0, -7.5, 16, 10, 5, 2);
addWall(0, 9.8, 0, 4, 0.5, 4);   // light (still a collider)

buildRoomHollow(0, 0, 37, 10, 10, 40, ['back','front']);
addWall(-4.8, 0, 30, 0.5, 6, 0.5);
addWall(4.8, 0, 44, 0.5, 6, 0.5);

buildRoomHollow(0, 0, 73, 30, 30, 30, ['back','left','right']);
addWall(-10, 0, 57, 10, 30, 2);
addWall(10, 0, 57, 10, 30, 2);
addWall(0, 10, 57, 10, 10, 2);
addWall(0, -10, 57, 10, 10, 2);
addWall(16, 0, 83, 2, 30, 10);
addWall(16, 0, 63, 2, 30, 10);
addWall(16, 10, 73, 2, 10, 10);
addWall(16, -10, 73, 2, 10, 10);
addWall(-16, 0, 83, 2, 30, 10);
addWall(-16, 0, 63, 2, 30, 10);
addWall(-16, 10, 73, 2, 10, 10);
addWall(-16, -10, 73, 2, 10, 10);
addWall(0, -14, 73, 4, 1, 4);

buildRoomHollow(-37, 0, 73, 40, 10, 10, ['left','right']);
addWall(-37, 4.8, 73, 20, 0.5, 2);

buildRoomHollow(-74, 0, 73, 30, 30, 40, ['right']);
addWall(-58, 0, 88, 2, 30, 10);
addWall(-58, 0, 58, 2, 30, 10);
addWall(-58, 10, 73, 2, 10, 10);
addWall(-58, -10, 73, 2, 10, 10);

addGravityZone(-74, 0, 73, 28, 28, 38, 0, -15, 0);

addCrate(8, 2, 8);
addCrate(-8, -5, -4);
addCrate(0, -2, 25);
addCrate(0, 2, 45);
addCrate(0, 0, 73);
addCrate(-70, -12, 73);
addCrate(-78, -12, 80);

// ============================= GAME OBJECTS ==================================

// Loot pods: value = score / extract requirement; tier drives client color & minimap
const lootPods = [
    { id: 'loot_1', pos: new Vec3(5,  0,  5),   state: 'idle', holder: null, value: 45,  tier: 'standard', displayName: 'Coolant cells' },
    { id: 'loot_2', pos: new Vec3(-5, 3,  10),  state: 'idle', holder: null, value: 55,  tier: 'standard', displayName: 'Encrypted tablet' },
    { id: 'loot_3', pos: new Vec3(0,  0,  73),  state: 'idle', holder: null, value: 70,  tier: 'secured',  displayName: 'Nav-core memory' },
    { id: 'loot_4', pos: new Vec3(-74, -10, 73),state: 'idle', holder: null, value: 120, tier: 'vault',    displayName: 'Gravity-lab prototype' },
    { id: 'loot_5', pos: new Vec3(0,  2,  40),  state: 'idle', holder: null, value: 65,  tier: 'secured',  displayName: 'Comms encryption key' },
];

// Doors in the station
const doors = [
    { id: 'door_1', pos: new Vec3(0, 0, 16),   state: 'closed', openTimer: 0 },
    { id: 'door_2', pos: new Vec3(0, 0, 57),   state: 'closed', openTimer: 0 },
    { id: 'door_3', pos: new Vec3(-58, 0, 73), state: 'closed', openTimer: 0 },
];

// ============================= GUARDS ========================================

// Level reference object passed to guard AI
const level = { walls, gravityZones };

// Guard patrol waypoints across the station
const guards = [
    // Guard 1: Patrols Spawn Room
    createGuard('guard_1',
        { x: 10, y: -5, z: -5 },
        [
            { x: 10, y: -5, z: -5 },
            { x: -10, y: -5, z: -5 },
            { x: -10, y:  5, z:  5 },
            { x: 10, y:  5, z:  5 },
        ], Vec3),

    // Guard 2: Patrols Corridor 1
    createGuard('guard_2',
        { x: 0, y: 0, z: 20 },
        [
            { x: 0, y: 0, z: 20 },
            { x: 0, y: 2, z: 35 },
            { x: 0, y: -2, z: 50 },
            { x: 0, y: 0, z: 35 },
        ], Vec3),

    // Guard 3: Patrols Junction Room
    createGuard('guard_3',
        { x: 5, y: 5, z: 65 },
        [
            { x: 5, y: 5, z: 65 },
            { x: -5, y: -5, z: 80 },
            { x: -10, y: 0, z: 73 },
            { x: 5, y: -5, z: 65 },
        ], Vec3),

    // (Reduced guard count: deep station covered by stealth-friendly patrols above)
];

// ============================= SERVER PLAYER =================================

class ServerPlayer {
    constructor(id, ws, spawnIndex) {
        this.id = id;
        this.ws = ws;
        this.spawnIndex = spawnIndex;
        this.pos = Vec3.from(SPAWN_POINTS[spawnIndex % SPAWN_POINTS.length]);
        this.vel = new Vec3();
        this.rot = { x: 0, y: 0, z: 0, w: 1 }; // quaternion

        this.inputQueue = [];         // unprocessed inputs
        this.lastInputSeq = 0;       // last processed input sequence
        this.lastPushTime = 0;       // cooldown tracker (server ms)

        // Lag compensation: circular buffer of position snapshots
        this.positionHistory = [];    // { time, pos }

        /** active | caught | extracted */
        this.gameStatus = 'active';
    }

    /** Record a position snapshot for lag compensation */
    recordHistory(serverTime) {
        this.positionHistory.push({ time: serverTime, pos: this.pos.clone() });
        // Trim to keep only HISTORY_DURATION worth of data
        const cutoff = serverTime - HISTORY_DURATION;
        while (this.positionHistory.length > 1 && this.positionHistory[0].time < cutoff) {
            this.positionHistory.shift();
        }
    }

    /** Get interpolated position at a past server time */
    getPositionAtTime(time) {
        const hist = this.positionHistory;
        if (hist.length === 0) return this.pos.clone();
        if (time <= hist[0].time) return hist[0].pos.clone();
        if (time >= hist[hist.length-1].time) return hist[hist.length-1].pos.clone();

        // Binary-ish search for bracketing entries
        for (let i = 0; i < hist.length - 1; i++) {
            if (hist[i].time <= time && hist[i+1].time >= time) {
                const t = (time - hist[i].time) / (hist[i+1].time - hist[i].time);
                const a = hist[i].pos, b = hist[i+1].pos;
                return new Vec3(
                    a.x + (b.x - a.x) * t,
                    a.y + (b.y - a.y) * t,
                    a.z + (b.z - a.z) * t
                );
            }
        }
        return hist[hist.length-1].pos.clone();
    }
}

// ============================= PHYSICS ======================================

function findMinWallDistance(pos) {
    let minDist = Infinity;
    for (const w of walls) {
        const cp = w.aabb.closestPoint(pos);
        const dist = cp.distanceTo(pos);
        if (dist < minDist) minDist = dist;
    }
    return minDist;
}

/**
 * If the player leaves the station volume, apply a gentle acceleration back toward the nearest
 * point on the playable AABB (soft boundary — no teleport).
 */
function applySoftBoundaryReturn(player, dt) {
    const p = player.pos;
    const { min, max } = STATION_BOUNDS;
    const pull = new Vec3(0, 0, 0);
    if (p.x < min.x) pull.x = min.x - p.x;
    else if (p.x > max.x) pull.x = max.x - p.x;
    if (p.y < min.y) pull.y = min.y - p.y;
    else if (p.y > max.y) pull.y = max.y - p.y;
    if (p.z < min.z) pull.z = min.z - p.z;
    else if (p.z > max.z) pull.z = max.z - p.z;

    const pen = pull.length();
    if (pen < 1e-5) return;

    pull.normalize();
    const accel = Math.min(32, 2.5 + pen * 0.65) * BOUNDARY_RETURN_STRENGTH / 14;
    player.vel.addScaled(pull, accel * dt);
}

/**
 * Apply a single input to a player.
 * `input` = { seq, dx, dy, dz, action, camFwd, camRight, camUp, timestamp }
 */
function applyInput(player, input, dt, serverTime) {
    const pushInput = new Vec3(input.dx || 0, input.dy || 0, input.dz || 0);

    if (pushInput.lengthSq() > 0.01) {
        if (serverTime - player.lastPushTime >= PUSH_COOLDOWN) {
            const minDist = findMinWallDistance(player.pos);
            if (minDist <= PUSH_REACH) {
                pushInput.normalize();

                // Reconstruct world-space push direction from client camera basis
                const fwd   = Vec3.from(input.camFwd   || {x:0,y:0,z:-1});
                const right = Vec3.from(input.camRight  || {x:1,y:0,z:0});
                const up    = Vec3.from(input.camUp     || {x:0,y:1,z:0});

                const worldPush = new Vec3();
                worldPush.addScaled(right, pushInput.x);
                worldPush.addScaled(up,    pushInput.y);
                worldPush.addScaled(fwd,  -pushInput.z);
                worldPush.normalize();

                player.vel.addScaled(worldPush, PUSH_FORCE);
                player.lastPushTime = serverTime;
            }
        }
    }
}

/** Step physics for one player by dt seconds */
function stepPlayerPhysics(player, dt) {
    if (player.gameStatus === 'caught') {
        player.vel.set(0, 0, 0);
        return;
    }

    // Gravity zones
    let grav = null;
    for (const zone of gravityZones) {
        if (zone.aabb.containsPoint(player.pos)) {
            grav = zone.gravity;
            break;
        }
    }

    if (grav) {
        player.vel.addScaled(grav, dt);
        player.vel.scale(Math.pow(GRAV_ZONE_DAMP_PER_60, dt * 60));
    } else {
        player.vel.scale(Math.pow(ZERO_G_DAMP_PER_60, dt * 60));
    }

    applySoftBoundaryReturn(player, dt);

    const spd = player.vel.length();
    if (spd > MAX_PLAYER_SPEED) {
        player.vel.scale(MAX_PLAYER_SPEED / spd);
    }

    // Position integration
    player.pos.addScaled(player.vel, dt);

    // Collision resolution (sphere vs AABB, 3 iterations)
    for (let iter = 0; iter < 3; iter++) {
        let hit = false;
        for (const w of walls) {
            const cp = w.aabb.closestPoint(player.pos);
            const diff = player.pos.clone().sub(cp);
            const distSq = diff.lengthSq();

            if (distSq < COLLIDER_RADIUS * COLLIDER_RADIUS) {
                hit = true;
                const dist = Math.sqrt(distSq);
                const normal = new Vec3();
                let pen = 0;

                if (dist === 0) {
                    // Center inside AABB – find shallowest exit axis
                    const dx1 = player.pos.x - w.aabb.min.x;
                    const dx2 = w.aabb.max.x - player.pos.x;
                    const dy1 = player.pos.y - w.aabb.min.y;
                    const dy2 = w.aabb.max.y - player.pos.y;
                    const dz1 = player.pos.z - w.aabb.min.z;
                    const dz2 = w.aabb.max.z - player.pos.z;
                    const m = Math.min(dx1,dx2,dy1,dy2,dz1,dz2);
                    if(m===dx1) normal.set(-1,0,0);
                    else if(m===dx2) normal.set(1,0,0);
                    else if(m===dy1) normal.set(0,-1,0);
                    else if(m===dy2) normal.set(0,1,0);
                    else if(m===dz1) normal.set(0,0,-1);
                    else              normal.set(0,0,1);
                    pen = COLLIDER_RADIUS + m + 0.005;
                } else {
                    normal.copy(diff).normalize();
                    pen = COLLIDER_RADIUS - dist + 0.005;
                }

                player.pos.addScaled(normal, pen);

                const vn = player.vel.dot(normal);
                if (vn < 0) {
                    player.vel.addScaled(normal, -(1 + RESTITUTION) * vn);
                }
            }
        }
        if (!hit) break;
    }
}

// ============================= LAG COMPENSATION ==============================

/**
 * Check if a loot-pod grab (tag action) is valid by rewinding player
 * position to the input's timestamp.
 */
function tryGrabLootPod(player, inputTimestamp, serverTime) {
    if (player.gameStatus !== 'active') return null;
    // Travel back to inputTimestamp
    const rewindPos = player.getPositionAtTime(inputTimestamp);

    let closest = null;
    let closestDist = Infinity;

    for (const pod of lootPods) {
        if (pod.state !== 'idle') continue;
        const dist = rewindPos.distanceTo(pod.pos);
        if (dist < GRAB_RANGE && dist < closestDist) {
            closestDist = dist;
            closest = pod;
        }
    }

    if (closest) {
        closest.state = 'held';
        closest.holder = player.id;
        return closest;
    }
    return null;
}

// ============================= GAME STATE ====================================

const players = new Map();     // id → ServerPlayer
let nextPlayerId = 1;
let tickCount = 0;
/** Players who have already completed extraction this session */
const playersExtracted = new Set();

function getServerTime() { return Date.now(); }

function bustPlayer(player, guardId, serverTime) {
    if (player.gameStatus !== 'active') return;
    player.gameStatus = 'caught';
    player.vel.set(0, 0, 0);

    for (const pod of lootPods) {
        if (pod.holder === player.id) {
            pod.state = 'idle';
            pod.holder = null;
            pod.pos.copy(player.pos).add(new Vec3(0, 0.8, 0));
        }
    }

    for (const g of guards) {
        if (g.targetPlayerId === player.id) {
            g.state = GuardState.PATROL;
            g.targetPlayerId = null;
            g.lastKnownPos = null;
            g.alertLevel = 0;
        }
    }

    broadcast({
        type: 'player_caught',
        playerId: player.id,
        guardId,
        serverTime,
        message: 'Security apprehended you — cargo dropped. Press R to retry.',
    });
}

function checkGuardCatches() {
    for (const guard of guards) {
        if (guard.state !== GuardState.CHASE || !guard.targetPlayerId) continue;
        const pl = players.get(guard.targetPlayerId);
        if (!pl || pl.gameStatus !== 'active') continue;
        if (guard.pos.distanceTo(pl.pos) > GUARD_CATCH_RANGE) continue;
        if (!hasLineOfSight(guard.pos, pl.pos, walls)) continue;
        bustPlayer(pl, guard.id, getServerTime());
        break;
    }
}

// ============================= GAME TICK =====================================

function gameTick() {
    const serverTime = getServerTime();
    tickCount++;

    // --- Process input queues ---
    for (const [, player] of players) {
        // Process all queued inputs for this tick
        // The server runs at 20 TPS but clients send at 60 Hz, so we typically
        // process ~3 inputs per tick per player
        while (player.inputQueue.length > 0) {
            const input = player.inputQueue.shift();
            player.lastInputSeq = input.seq;

            const canMove = player.gameStatus === 'active' || player.gameStatus === 'extracted';
            if (canMove) {
                applyInput(player, input, SERVER_DT / 3, serverTime);
            }

            if (player.gameStatus !== 'active') continue;

            if (input.action === 'grab') {
                const grabbed = tryGrabLootPod(player, input.timestamp, serverTime);
                if (grabbed) {
                    broadcast({
                        type: 'grab_result',
                        playerId: player.id,
                        podId: grabbed.id,
                        success: true,
                        value: grabbed.value,
                        displayName: grabbed.displayName,
                        tier: grabbed.tier,
                    });
                }
            }

            if (input.action === 'interact') {
                for (const door of doors) {
                    if (player.pos.distanceTo(door.pos) < 5) {
                        door.state = door.state === 'closed' ? 'open' : 'closed';
                        door.openTimer = serverTime;
                        break;
                    }
                }
            }
        }
    }

    // --- Step physics for every player ---
    for (const [, player] of players) {
        stepPlayerPhysics(player, SERVER_DT);
        player.recordHistory(serverTime);

        // Update held loot pod position to follow player
        for (const pod of lootPods) {
            if (pod.holder === player.id) {
                pod.pos.copy(player.pos).add(new Vec3(0, 1.5, 0));
            }
        }
    }

    // --- Update all guards ---
    for (const guard of guards) {
        updateGuard(guard, guards, players, level, SERVER_DT, serverTime);
    }

    checkGuardCatches();

    // --- Extraction win: active operative + cargo in bay + minimum value ---
    for (const [, player] of players) {
        if (player.gameStatus !== 'active') continue;
        if (playersExtracted.has(player.id)) continue;

        const heldPods = lootPods.filter(pod => pod.holder === player.id);
        if (heldPods.length === 0) continue;

        const credits = heldPods.reduce((s, p) => s + (p.value || 0), 0);
        if (credits < MIN_EXTRACT_CREDITS) continue;

        if (player.pos.distanceTo(EXTRACT_CENTER) > EXTRACT_RADIUS) continue;

        const primary = heldPods[0];
        playersExtracted.add(player.id);
        player.gameStatus = 'extracted';

        for (const pod of heldPods) {
            pod.state = 'idle';
            pod.holder = null;
            pod.pos.copy(EXTRACT_CENTER).add(new Vec3(0, -1.8, 0));
        }

        broadcast({
            type: 'mission_complete',
            playerId: player.id,
            credits,
            podId: primary.id,
            lootName: primary.displayName,
            tier: primary.tier,
            message: `Extraction confirmed — ${credits} credits secured (${primary.displayName}).`,
        });
    }

    // --- Build and broadcast state snapshot ---
    const snapshot = buildSnapshot(serverTime);
    broadcastSnapshot(snapshot);
}

function buildSnapshot(serverTime) {
    const playerStates = [];
    for (const [, p] of players) {
        playerStates.push({
            id:  p.id,
            pos: p.pos.toJSON(),
            vel: p.vel.toJSON(),
            rot: p.rot,
            lastInputSeq: p.lastInputSeq,
            gameStatus: p.gameStatus,
        });
    }

    const objectStates = [];
    for (const pod of lootPods) {
        objectStates.push({
            id:    pod.id,
            type:  'lootPod',
            pos:   pod.pos.toJSON(),
            rot:   { x:0, y:0, z:0, w:1 },
            state: pod.state,
            holder: pod.holder,
            value: pod.value,
            tier: pod.tier,
            displayName: pod.displayName,
        });
    }
    for (const door of doors) {
        objectStates.push({
            id:    door.id,
            type:  'door',
            pos:   door.pos.toJSON(),
            rot:   { x:0, y:0, z:0, w:1 },
            state: door.state
        });
    }

    // Guard states
    const guardStates = guards.map(g => g.toJSON());

    return {
        type:      'snapshot',
        tick:      tickCount,
        serverTime: serverTime,
        players:   playerStates,
        objects:   objectStates,
        guards:    guardStates,
        gameLoop: {
            minExtractCredits: MIN_EXTRACT_CREDITS,
            loseOnCaught: true,
        },
    };
}

// ============================= NETWORKING ====================================

// Serve static files + WebSocket on the same port
const httpServer = http.createServer((req, res) => {
    let filePath = '.' + (req.url === '/' ? '/index.html' : req.url);
    filePath = path.resolve(__dirname, filePath);

    const ext = path.extname(filePath);
    const mimeTypes = {
        '.html': 'text/html',
        '.js':   'application/javascript',
        '.css':  'text/css',
        '.json': 'application/json',
    };
    const mime = mimeTypes[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, data) => {
        if (err) {
            res.writeHead(404);
            res.end('Not Found');
        } else {
            res.writeHead(200, { 'Content-Type': mime });
            res.end(data);
        }
    });
});

const wss = new WebSocketServer({ server: httpServer });

function broadcast(msg) {
    const raw = JSON.stringify(msg);
    for (const [, p] of players) {
        if (p.ws.readyState === 1) p.ws.send(raw);
    }
}

function broadcastSnapshot(snapshot) {
    // Send per-player: include their lastInputSeq for reconciliation
    for (const [, p] of players) {
        if (p.ws.readyState !== 1) continue;
        // Each client needs to know which of their inputs the server has processed
        const personalised = Object.assign({}, snapshot, {
            yourId: p.id,
            yourGameStatus: p.gameStatus,
        });
        p.ws.send(JSON.stringify(personalised));
    }
}

wss.on('connection', (ws) => {
    if (players.size >= MAX_PLAYERS) {
        ws.send(JSON.stringify({ type: 'error', message: 'Server full (4/4)' }));
        ws.close();
        return;
    }

    const id = nextPlayerId++;
    const spawnIdx = players.size;
    const player = new ServerPlayer(id, ws, spawnIdx);
    players.set(id, player);

    console.log(`[+] Player ${id} connected (${players.size}/${MAX_PLAYERS})`);

    // Send welcome packet
    ws.send(JSON.stringify({
        type: 'welcome',
        id:   id,
        spawn: player.pos.toJSON(),
        lootPods: lootPods.map(l => ({
            id: l.id,
            pos: l.pos.toJSON(),
            state: l.state,
            value: l.value,
            tier: l.tier,
            displayName: l.displayName,
        })),
        doors: doors.map(d => ({ id: d.id, pos: d.pos.toJSON(), state: d.state })),
        guards: guards.map(g => g.toJSON()),
        players: Array.from(players.values()).map(p => ({
            id: p.id,
            pos: p.pos.toJSON()
        })),
        extractZone: { center: EXTRACT_CENTER.toJSON(), radius: EXTRACT_RADIUS },
        stationBounds: { min: STATION_BOUNDS.min.toJSON(), max: STATION_BOUNDS.max.toJSON() },
        tuning: {
            pushForce: PUSH_FORCE,
            pushCooldownMs: PUSH_COOLDOWN,
            maxSpeed: MAX_PLAYER_SPEED,
            zeroGDampingPer60: ZERO_G_DAMP_PER_60,
            gravDampingPer60: GRAV_ZONE_DAMP_PER_60,
        },
        missionBrief:
            'Steal cargo (E), use doors (F), avoid guard sightlines, extract in the teal ring with ≥' + MIN_EXTRACT_CREDITS + ' credits worth of loot. Caught in a chase = busted. H = help · R = reset.',
        tutorialSteps: TUTORIAL_STEPS,
        gameLoop: {
            minExtractCredits: MIN_EXTRACT_CREDITS,
            objectives: [
                'Locate loot pods (crystal markers). Each has a credit value — higher tiers lie deeper in the station.',
                'Open bulkheads with F to reach new sections. Check the minimap for layout and guards.',
                'Avoid being seen; if a guard chases you, break line of sight. If one closes in while they still see you, you lose.',
                'Enter the extraction bay with stolen cargo worth at least ' + MIN_EXTRACT_CREDITS + ' credits to win.',
            ],
            winCondition: 'Reach extraction zone while holding valid cargo (value ≥ ' + MIN_EXTRACT_CREDITS + ').',
            loseCondition: 'A guard catches you during CHASE (close range + line of sight). Cargo is dropped; use R to retry.',
            lootTiers: ['standard', 'secured', 'vault'],
        },
    }));

    // Notify others
    broadcast({ type: 'player_join', id, pos: player.pos.toJSON() });

    // Handle incoming messages
    ws.on('message', (data) => {
        try {
            // ws delivers messages as Buffer; convert to string for JSON.parse
            const raw = typeof data === 'string' ? data : data.toString('utf8');
            const msg = JSON.parse(raw);

            if (msg.type === 'input') {
                // Queue input for processing on next tick
                player.inputQueue.push({
                    seq:       msg.seq,
                    dx:        msg.dx || 0,
                    dy:        msg.dy || 0,
                    dz:        msg.dz || 0,
                    action:    msg.action || null,
                    camFwd:    msg.camFwd,
                    camRight:  msg.camRight,
                    camUp:     msg.camUp,
                    timestamp: msg.timestamp || getServerTime()
                });
            }

            if (msg.type === 'drop') {
                for (const pod of lootPods) {
                    if (pod.holder === id) {
                        pod.state = 'idle';
                        pod.holder = null;
                    }
                }
            }

            if (msg.type === 'reset_stuck') {
                player.vel.set(0, 0, 0);
                player.pos.copy(Vec3.from(SPAWN_POINTS[player.spawnIndex % SPAWN_POINTS.length]));
                playersExtracted.delete(id);
                player.gameStatus = 'active';
                for (const pod of lootPods) {
                    if (pod.holder === id) {
                        pod.state = 'idle';
                        pod.holder = null;
                    }
                }
            }

            if (msg.type === 'ping') {
                ws.send(JSON.stringify({ type: 'pong', clientTime: msg.clientTime, serverTime: getServerTime() }));
            }
        } catch (e) {
            console.warn(`[!] Bad message from player ${id}:`, e.message);
        }
    });

    ws.on('close', () => {
        console.log(`[-] Player ${id} disconnected`);
        players.delete(id);
        // Drop any held loot
        for (const pod of lootPods) {
            if (pod.holder === id) { pod.state = 'idle'; pod.holder = null; }
        }
        broadcast({ type: 'player_leave', id });
    });
});

// ============================= START =========================================

setInterval(gameTick, TICK_INTERVAL);

httpServer.listen(PORT, () => {
    console.log(`\n  ╔══════════════════════════════════════════╗`);
    console.log(`  ║   GRAVITY HEIST — Multiplayer Server     ║`);
    console.log(`  ║   http://localhost:${PORT}                  ║`);
    console.log(`  ║   ${TICK_RATE} TPS | Max ${MAX_PLAYERS} Players               ║`);
    console.log(`  ╚══════════════════════════════════════════╝\n`);
});
