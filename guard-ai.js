// ============================================================================
// GRAVITY HEIST — Guard AI System (Server-Side, Authoritative)
// ============================================================================
// Guards are NPC capsules that patrol the space station, detect players via
// line-of-sight raycasting, chase them, and broadcast alerts to nearby guards.
//
// FSM States: PATROL → ALERT → CHASE → SEARCH → PATROL
//
// Requires: Vec3, AABB, walls[] from server.js (passed via level reference)
// ============================================================================

// ============================= VECTOR3 MATH =================================
// Self-contained Vec3 so this module has no dependency on server.js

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

// ============================= CONSTANTS ====================================

const GUARD_SPEED           = 4.8;     // units/s patrol (slower = more stealth space)
const GUARD_CHASE_SPEED     = 7.0;     // units/s chase — tuned for forgiving early sessions
const GUARD_DETECTION_RANGE = 30;      // must get fairly close to be spotted
const GUARD_ALERT_RADIUS    = 52;     // nearby guards only (no station-wide hive mind)
const GUARD_GRAB_RANGE      = 3.5;     // units — range to "tag" a player
const GUARD_COLLIDER_RADIUS = 1.0;
const GUARD_RESTITUTION     = 0.3;
const GUARD_DAMPING         = 0.9;     // slightly heavier damping = less erratic motion
const GUARD_ARRIVAL_DIST    = 2.0;     // close enough to waypoint
const GUARD_FOV_DOT         = 0.52;    // narrower cone — easier to stay out of sight
const CHASE_LOS_TIMEOUT     = 5.5;     // seconds without LOS → SEARCH (more time to break away)
const SEARCH_LOOK_DURATION  = 3.0;     // seconds to scan before returning to PATROL
const RAYCAST_STEP          = 0.5;     // step size for LOS ray march

// Guard states
const GuardState = Object.freeze({
    PATROL: 'PATROL',
    ALERT:  'ALERT',
    CHASE:  'CHASE',
    SEARCH: 'SEARCH',
});

// ============================= GUARD CLASS ===================================

class Guard {
    /**
     * @param {string}   id          Unique guard identifier
     * @param {Vec3}     startPos    Initial position
     * @param {Vec3[]}   waypoints   Patrol waypoints (Vec3 array)
     */
    constructor(id, startPos, waypoints) {
        this.id = id;
        this.pos = startPos.clone();
        this.vel = new Vec3();
        this.forward = new Vec3(0, 0, -1);   // facing direction (unit vector)
        this.rot = { x: 0, y: 0, z: 0, w: 1 }; // quaternion for client sync

        // FSM
        this.state = GuardState.PATROL;
        this.stateTimer = 0;           // time spent in current state

        // Patrol
        this.waypoints = waypoints;
        this.waypointIndex = 0;

        // Detection / Chase
        this.targetPlayerId = null;
        this.lastKnownPos = null;      // Vec3 — last seen player position
        this.lastLOSTime = 0;          // timestamp of last line-of-sight contact
        this.alertCooldown = 0;        // prevent alert spam

        // Search
        this.searchYaw = 0;            // accumulated rotation during search

        // Visual state for client
        this.alertLevel = 0;           // 0 = calm, 1 = full alert (for UI glow)
    }

    /** Serialize for network snapshot */
    toJSON() {
        return {
            id:         this.id,
            pos:        this.pos.toJSON(),
            vel:        this.vel.toJSON(),
            rot:        this.rot,
            forward:    this.forward.toJSON(),
            state:      this.state,
            alertLevel: this.alertLevel,
            targetId:   this.targetPlayerId,
        };
    }
}

// ============================= LINE OF SIGHT =================================

/**
 * Ray-march from `origin` to `target` through the wall AABB list.
 * Returns true if no wall blocks the path (clear LOS).
 *
 * @param {Vec3}   origin
 * @param {Vec3}   target
 * @param {Array}  wallList  — array of { aabb: AABB }
 * @returns {boolean}
 */
function hasLineOfSight(origin, target, wallList) {
    const dir = new Vec3(
        target.x - origin.x,
        target.y - origin.y,
        target.z - origin.z
    );
    const totalDist = dir.length();
    if (totalDist < 0.001) return true;

    dir.normalize();
    const steps = Math.ceil(totalDist / RAYCAST_STEP);
    const step = totalDist / steps;

    const probe = origin.clone();

    for (let i = 1; i < steps; i++) {
        probe.set(
            origin.x + dir.x * step * i,
            origin.y + dir.y * step * i,
            origin.z + dir.z * step * i
        );

        for (const wall of wallList) {
            if (wall.aabb.containsPoint(probe)) {
                return false; // blocked
            }
        }
    }
    return true;
}

// ============================= STEERING ======================================

/**
 * Compute a seek force toward a target position.
 * Returns a normalized direction vector (not scaled by speed — caller does that).
 *
 * @param {Vec3} pos       Current position
 * @param {Vec3} target    Desired destination
 * @returns {Vec3}         Normalized steering direction
 */
function seekDirection(pos, target) {
    const dir = new Vec3(
        target.x - pos.x,
        target.y - pos.y,
        target.z - pos.z
    );
    const len = dir.length();
    if (len < 0.001) return new Vec3();
    dir.normalize();
    return dir;
}

// ============================= COLLISION =====================================

/**
 * Resolve sphere-vs-AABB collisions for a guard, identical to player physics.
 */
function resolveGuardCollisions(guard, wallList) {
    for (let iter = 0; iter < 3; iter++) {
        let hit = false;
        for (const w of wallList) {
            const cp = w.aabb.closestPoint(guard.pos);
            const diff = guard.pos.clone().sub(cp);
            const distSq = diff.lengthSq();

            if (distSq < GUARD_COLLIDER_RADIUS * GUARD_COLLIDER_RADIUS) {
                hit = true;
                const dist = Math.sqrt(distSq);
                const normal = new Vec3();
                let pen = 0;

                if (dist === 0) {
                    const dx1 = guard.pos.x - w.aabb.min.x;
                    const dx2 = w.aabb.max.x - guard.pos.x;
                    const dy1 = guard.pos.y - w.aabb.min.y;
                    const dy2 = w.aabb.max.y - guard.pos.y;
                    const dz1 = guard.pos.z - w.aabb.min.z;
                    const dz2 = w.aabb.max.z - guard.pos.z;
                    const m = Math.min(dx1, dx2, dy1, dy2, dz1, dz2);
                    if      (m === dx1) normal.set(-1, 0, 0);
                    else if (m === dx2) normal.set( 1, 0, 0);
                    else if (m === dy1) normal.set( 0,-1, 0);
                    else if (m === dy2) normal.set( 0, 1, 0);
                    else if (m === dz1) normal.set( 0, 0,-1);
                    else                normal.set( 0, 0, 1);
                    pen = GUARD_COLLIDER_RADIUS + m + 0.005;
                } else {
                    normal.copy(diff).normalize();
                    pen = GUARD_COLLIDER_RADIUS - dist + 0.005;
                }

                guard.pos.addScaled(normal, pen);

                const vn = guard.vel.dot(normal);
                if (vn < 0) {
                    guard.vel.addScaled(normal, -(1 + GUARD_RESTITUTION) * vn);
                }
            }
        }
        if (!hit) break;
    }
}

// ============================= FORWARD QUATERNION ============================

/**
 * Compute a quaternion from a forward direction vector (looking along -Z convention).
 * Guards use this so the client can orient the capsule mesh.
 */
function forwardToQuaternion(forward) {
    // Build rotation matrix lookAt-style: forward = -Z
    const fwd = new Vec3(-forward.x, -forward.y, -forward.z).normalize();
    let up = new Vec3(0, 1, 0);

    // Handle degenerate cases (looking straight up/down)
    if (Math.abs(fwd.dot(up)) > 0.999) {
        up = new Vec3(0, 0, fwd.y > 0 ? -1 : 1);
    }

    // right = cross(up, fwd)
    const right = new Vec3(
        up.y * fwd.z - up.z * fwd.y,
        up.z * fwd.x - up.x * fwd.z,
        up.x * fwd.y - up.y * fwd.x
    ).normalize();

    // recalculate up = cross(fwd, right)
    up = new Vec3(
        fwd.y * right.z - fwd.z * right.y,
        fwd.z * right.x - fwd.x * right.z,
        fwd.x * right.y - fwd.y * right.x
    ).normalize();

    // Rotation matrix → quaternion
    // M = [right, up, fwd] column-major
    const m00 = right.x, m10 = right.y, m20 = right.z;
    const m01 = up.x,    m11 = up.y,    m21 = up.z;
    const m02 = fwd.x,   m12 = fwd.y,   m22 = fwd.z;

    const trace = m00 + m11 + m22;
    let qx, qy, qz, qw;

    if (trace > 0) {
        const s = 0.5 / Math.sqrt(trace + 1.0);
        qw = 0.25 / s;
        qx = (m21 - m12) * s;
        qy = (m02 - m20) * s;
        qz = (m10 - m01) * s;
    } else if (m00 > m11 && m00 > m22) {
        const s = 2.0 * Math.sqrt(1.0 + m00 - m11 - m22);
        qw = (m21 - m12) / s;
        qx = 0.25 * s;
        qy = (m01 + m10) / s;
        qz = (m02 + m20) / s;
    } else if (m11 > m22) {
        const s = 2.0 * Math.sqrt(1.0 + m11 - m00 - m22);
        qw = (m02 - m20) / s;
        qx = (m01 + m10) / s;
        qy = 0.25 * s;
        qz = (m12 + m21) / s;
    } else {
        const s = 2.0 * Math.sqrt(1.0 + m22 - m00 - m11);
        qw = (m10 - m01) / s;
        qx = (m02 + m20) / s;
        qy = (m12 + m21) / s;
        qz = 0.25 * s;
    }

    return { x: qx, y: qy, z: qz, w: qw };
}

// ============================= MAIN UPDATE ===================================

/**
 * Update a single guard's AI and physics. Called once per server tick.
 *
 * @param {Guard}      guard       The guard to update
 * @param {Guard[]}    allGuards   Array of all guards (for alert broadcasting)
 * @param {Map}        playersMap  Map<id, ServerPlayer> — all connected players
 * @param {Object}     level       { walls: [], gravityZones: [] }
 * @param {number}     dt          Delta time in seconds (SERVER_DT)
 * @param {number}     serverTime  Current server timestamp (ms)
 */
function updateGuard(guard, allGuards, playersMap, level, dt, serverTime) {
    guard.stateTimer += dt;
    guard.alertCooldown = Math.max(0, guard.alertCooldown - dt);

    const players = Array.from(playersMap.values());

    // ------------------------------------------------------------------
    // Phase 1: PERCEPTION — Check for player visibility
    // ------------------------------------------------------------------
    let closestVisiblePlayer = null;
    let closestDist = Infinity;

    for (const player of players) {
        if (player.guardImmuneUntil != null && serverTime < player.guardImmuneUntil) continue;
        const dist = guard.pos.distanceTo(player.pos);
        if (dist > GUARD_DETECTION_RANGE) continue;

        // FOV check: is the player within the guard's forward cone?
        const toPlayer = seekDirection(guard.pos, player.pos);
        const dot = guard.forward.dot(toPlayer);
        if (dot < GUARD_FOV_DOT) continue; // outside field of view

        // Line-of-sight check: no walls in the way?
        if (!hasLineOfSight(guard.pos, player.pos, level.walls)) continue;

        if (dist < closestDist) {
            closestDist = dist;
            closestVisiblePlayer = player;
        }
    }

    // ------------------------------------------------------------------
    // Phase 2: STATE MACHINE
    // ------------------------------------------------------------------
    switch (guard.state) {

        // ==============================================================
        // PATROL: Move toward next waypoint, switch on arrival
        // ==============================================================
        case GuardState.PATROL: {
            guard.alertLevel = Math.max(0, guard.alertLevel - dt * 2);

            if (guard.waypoints.length === 0) break;

            const wp = guard.waypoints[guard.waypointIndex];
            const distToWP = guard.pos.distanceTo(wp);

            if (distToWP < GUARD_ARRIVAL_DIST) {
                // Advance to next waypoint (loop)
                guard.waypointIndex = (guard.waypointIndex + 1) % guard.waypoints.length;
            } else {
                // Steer toward waypoint
                const dir = seekDirection(guard.pos, wp);
                guard.vel.set(
                    dir.x * GUARD_SPEED,
                    dir.y * GUARD_SPEED,
                    dir.z * GUARD_SPEED
                );
                guard.forward.copy(dir);
            }

            // TRANSITION: Spotted a player → ALERT then CHASE
            if (closestVisiblePlayer) {
                enterChase(guard, closestVisiblePlayer, allGuards, serverTime);
            }
            break;
        }

        // ==============================================================
        // CHASE: Steer toward last known player position
        // ==============================================================
        case GuardState.CHASE: {
            guard.alertLevel = Math.min(1, guard.alertLevel + dt * 3);

            // Update last known position if we still have LOS
            if (closestVisiblePlayer) {
                guard.lastKnownPos = closestVisiblePlayer.pos.clone();
                guard.lastLOSTime = serverTime;
                guard.targetPlayerId = closestVisiblePlayer.id;

                // Re-broadcast alert periodically (every 2s)
                if (guard.alertCooldown <= 0) {
                    broadcastAlert(guard, allGuards, closestVisiblePlayer);
                    guard.alertCooldown = 2.0;
                }
            }

            if (guard.lastKnownPos) {
                const dir = seekDirection(guard.pos, guard.lastKnownPos);
                guard.vel.set(
                    dir.x * GUARD_CHASE_SPEED,
                    dir.y * GUARD_CHASE_SPEED,
                    dir.z * GUARD_CHASE_SPEED
                );
                guard.forward.copy(dir);

                // Catch resolution is server-side (range + LOS to actual player pos) in server.js
            }

            // TRANSITION: Lost LOS for too long → SEARCH
            if (!closestVisiblePlayer && (serverTime - guard.lastLOSTime) > CHASE_LOS_TIMEOUT * 1000) {
                guard.state = GuardState.SEARCH;
                guard.stateTimer = 0;
                guard.searchYaw = 0;
            }
            break;
        }

        // ==============================================================
        // SEARCH: Move to last known position, look around, then PATROL
        // ==============================================================
        case GuardState.SEARCH: {
            guard.alertLevel = Math.max(0.3, guard.alertLevel - dt * 0.5);

            // TRANSITION: Re-spotted a player → back to CHASE
            if (closestVisiblePlayer) {
                enterChase(guard, closestVisiblePlayer, allGuards, serverTime);
                break;
            }

            if (guard.lastKnownPos) {
                const distToLKP = guard.pos.distanceTo(guard.lastKnownPos);

                if (distToLKP > GUARD_ARRIVAL_DIST) {
                    // Navigate to last known position
                    const dir = seekDirection(guard.pos, guard.lastKnownPos);
                    guard.vel.set(
                        dir.x * GUARD_SPEED,
                        dir.y * GUARD_SPEED,
                        dir.z * GUARD_SPEED
                    );
                    guard.forward.copy(dir);
                } else {
                    // Arrived at LKP — look around (rotate forward direction)
                    guard.vel.scale(0.5); // slow to a drift

                    guard.searchYaw += dt * 2.5; // radians/s rotation speed
                    const yaw = guard.searchYaw;
                    guard.forward.set(Math.sin(yaw), 0, Math.cos(yaw)).normalize();

                    // After scanning for SEARCH_LOOK_DURATION → PATROL
                    if (guard.searchYaw > Math.PI * 2 || guard.stateTimer > SEARCH_LOOK_DURATION + 2) {
                        guard.state = GuardState.PATROL;
                        guard.stateTimer = 0;
                        guard.targetPlayerId = null;
                        guard.lastKnownPos = null;
                    }
                }
            } else {
                // No LKP — just go back to patrol
                guard.state = GuardState.PATROL;
                guard.stateTimer = 0;
            }
            break;
        }
    }

    // ------------------------------------------------------------------
    // Phase 3: PHYSICS INTEGRATION
    // ------------------------------------------------------------------

    // Apply gravity zones (guards are zero-G too but have attitude control)
    for (const zone of level.gravityZones) {
        if (zone.aabb.containsPoint(guard.pos)) {
            guard.vel.addScaled(zone.gravity, dt);
            break;
        }
    }

    // Thruster damping — guards can stop themselves (unlike drifting players)
    guard.vel.scale(Math.pow(GUARD_DAMPING, dt * 60));

    // Position integration
    guard.pos.addScaled(guard.vel, dt);

    // Wall collisions
    resolveGuardCollisions(guard, level.walls);

    // Update quaternion for client rendering
    guard.rot = forwardToQuaternion(guard.forward);
}

// ============================= ALERT SYSTEM ==================================

/**
 * Transition guard to CHASE state and broadcast alert to nearby guards.
 */
function enterChase(guard, player, allGuards, serverTime) {
    guard.state = GuardState.CHASE;
    guard.stateTimer = 0;
    guard.targetPlayerId = player.id;
    guard.lastKnownPos = player.pos.clone();
    guard.lastLOSTime = serverTime;

    if (guard.alertCooldown <= 0) {
        broadcastAlert(guard, allGuards, player);
        guard.alertCooldown = 2.0;
    }
}

/**
 * Alert all guards within GUARD_ALERT_RADIUS of the alerting guard.
 * Receiving guards that are in PATROL will immediately switch to CHASE.
 */
function broadcastAlert(sourceGuard, allGuards, player) {
    for (const other of allGuards) {
        if (other.id === sourceGuard.id) continue;

        const dist = sourceGuard.pos.distanceTo(other.pos);
        if (dist > GUARD_ALERT_RADIUS) continue;

        // Only interrupt PATROL or SEARCH guards — already chasing guards keep their target
        if (other.state === GuardState.PATROL || other.state === GuardState.SEARCH) {
            other.state = GuardState.CHASE;
            other.stateTimer = 0;
            other.targetPlayerId = player.id;
            other.lastKnownPos = player.pos.clone();
            other.lastLOSTime = Date.now();
            other.alertCooldown = 2.0;
        }
    }
}

// ============================= FACTORY =======================================

/**
 * Create a guard with patrol waypoints.
 *
 * @param {string}  id         Unique ID
 * @param {Object}  spawnPos   { x, y, z }
 * @param {Array}   waypoints  [{ x, y, z }, ...]
 * @param {Function} Vec3Class  The Vec3 constructor to use
 * @returns {Guard}
 */
function createGuard(id, spawnPos, waypoints, Vec3Class) {
    const pos = new Vec3Class(spawnPos.x, spawnPos.y, spawnPos.z);
    const wps = waypoints.map(wp => new Vec3Class(wp.x, wp.y, wp.z));
    return new Guard(id, pos, wps);
}

// ============================= EXPORTS =======================================

module.exports = {
    Guard,
    GuardState,
    updateGuard,
    createGuard,
    hasLineOfSight,
    GUARD_DETECTION_RANGE,
    GUARD_ALERT_RADIUS,
};
