// ============================================================================
// GRAVITY HEIST — Minimap / Radar Module
// ============================================================================
// Canvas 2D-based top-down minimap rendered at bottom-right.
// Shows:
//   - Space station layout (rooms / corridors as outlines)
//   - Local player position + direction indicator
//   - Remote players (distinct colours)
//   - Loot pods
//   - Doors
//   - Gravity zone boundaries
// Orientation: fixed north-up (positive Z = up on minimap)
// ============================================================================

class Minimap {
    constructor(options = {}) {
        this.size    = options.size    || 220;  // canvas pixel size
        this.scale   = options.scale  || 2.2;   // world units per pixel
        this.margin  = options.margin || 15;
        this.opacity = options.opacity || 0.85;

        // Colours
        this.colors = {
            bg:           'rgba(5, 10, 20, 0.85)',
            border:       '#00e5ff',
            wall:         '#4a6a8a',
            localPlayer:  '#00e5ff',
            remotePlayer: ['#ff6644', '#44ff66', '#ffcc00'],
            lootPod:      '#ffaa00',
            lootHeld:     '#ff4444',
            door:         '#ffffff',
            doorOpen:     '#33ff33',
            gravityZone:  'rgba(255, 170, 0, 0.15)',
            gridLine:     'rgba(40, 60, 80, 0.3)'
        };

        // Create canvas element
        this.canvas = document.createElement('canvas');
        this.canvas.id = 'minimap-canvas';
        this.canvas.width  = this.size;
        this.canvas.height = this.size;
        this.canvas.style.cssText = `
            position: fixed;
            bottom: ${this.margin}px;
            right: ${this.margin}px;
            width: ${this.size}px;
            height: ${this.size}px;
            border: 2px solid ${this.colors.border};
            border-radius: 12px;
            background: ${this.colors.bg};
            z-index: 1000;
            pointer-events: none;
            box-shadow: 0 0 20px rgba(0, 229, 255, 0.15), inset 0 0 30px rgba(0,0,0,0.5);
        `;
        document.body.appendChild(this.canvas);

        this.ctx = this.canvas.getContext('2d');

        // ---- Station layout (simplified outlines for the minimap) ----
        // Each entry: { cx, cz, w, d, label? }
        // These match the rooms/corridors in the game
        this.stationRooms = [
            { cx: 0,   cz: 0,   w: 34, d: 34, label: 'SPAWN' },        // Room 1
            { cx: 0,   cz: 37,  w: 14, d: 44, label: 'CORR-1' },       // Corridor 1
            { cx: 0,   cz: 73,  w: 34, d: 34, label: 'JUNCTION' },     // Junction
            { cx:-37,  cz: 73,  w: 44, d: 14, label: 'CORR-2' },       // Corridor 2
            { cx:-74,  cz: 73,  w: 34, d: 44, label: 'GRAV LAB' },     // Gravity Lab
            { cx: 0,   cz: 105, w: 14, d: 34, label: 'CORR-3' },       // New Wing Corridor
            { cx: 0,   cz: 135, w: 44, d: 34, label: 'DEEP VAULT' },   // Deep Vault
        ];

        // Gravity zones for overlay
        this.gravityZoneRects = [
            { cx: -74, cz: 73, w: 28, d: 38 },
            { cx: 0, cz: 135, w: 38, d: 28 },
        ];
    }

    /**
     * Update and redraw the minimap.
     *
     * @param {object} localPlayer  – { position: {x,y,z}, velocity: {x,y,z} }
     * @param {Array}  remotePlayers – [{ id, pos: {x,z} }]
     * @param {Array}  lootPods      – [{ id, pos: {x,z}, state, holder }]
     * @param {Array}  doors         – [{ id, pos: {x,z}, state }]
     * @param {Array}  guards        – [{ id, pos: {x,z}, state }]
     * @param {object} hints         – optional { objective?: {x,z}, extract?: {x,z,radius} }
     */
    update(localPlayer, remotePlayers = [], lootPods = [], doors = [], guards = [], hints = {}) {
        const ctx  = this.ctx;
        const size = this.size;
        const half = size / 2;

        // Clear
        ctx.clearRect(0, 0, size, size);

        // Background
        ctx.fillStyle = this.colors.bg;
        ctx.beginPath();
        ctx.roundRect(0, 0, size, size, 12);
        ctx.fill();

        // Center on local player
        const px = localPlayer.position.x;
        const pz = localPlayer.position.z;

        // Helper: world → minimap pixel
        const toScreen = (wx, wz) => {
            return {
                sx: half + (wx - px) / this.scale,
                sy: half - (wz - pz) / this.scale   // Z+ = up on minimap
            };
        };

        // ---- Grid ----
        ctx.strokeStyle = this.colors.gridLine;
        ctx.lineWidth   = 0.5;
        const gridSpacing = 20; // world units
        const viewRange = half * this.scale;
        const gridMinX = Math.floor((px - viewRange) / gridSpacing) * gridSpacing;
        const gridMaxX = Math.ceil((px + viewRange)  / gridSpacing) * gridSpacing;
        const gridMinZ = Math.floor((pz - viewRange) / gridSpacing) * gridSpacing;
        const gridMaxZ = Math.ceil((pz + viewRange)  / gridSpacing) * gridSpacing;

        for (let gx = gridMinX; gx <= gridMaxX; gx += gridSpacing) {
            const { sx: sx1 } = toScreen(gx, gridMinZ);
            const { sx: sx2, sy: sy2 } = toScreen(gx, gridMaxZ);
            ctx.beginPath(); ctx.moveTo(sx1, 0); ctx.lineTo(sx2, size); ctx.stroke();
        }
        for (let gz = gridMinZ; gz <= gridMaxZ; gz += gridSpacing) {
            const { sy: sy1 } = toScreen(gridMinX, gz);
            const { sy: sy2 } = toScreen(gridMaxX, gz);
            ctx.beginPath(); ctx.moveTo(0, sy1); ctx.lineTo(size, sy2); ctx.stroke();
        }

        // ---- Station rooms (outlines) ----
        ctx.strokeStyle = this.colors.wall;
        ctx.lineWidth   = 1.5;
        for (const room of this.stationRooms) {
            const tl = toScreen(room.cx - room.w/2, room.cz + room.d/2);
            const br = toScreen(room.cx + room.w/2, room.cz - room.d/2);
            const rw = br.sx - tl.sx;
            const rh = br.sy - tl.sy;

            ctx.strokeRect(tl.sx, tl.sy, rw, rh);

            // Label
            if (room.label) {
                ctx.fillStyle = 'rgba(100, 140, 180, 0.5)';
                ctx.font = '8px monospace';
                ctx.textAlign = 'center';
                ctx.fillText(room.label, tl.sx + rw/2, tl.sy + rh/2 + 3);
            }
        }

        // ---- Gravity zones ----
        ctx.fillStyle = this.colors.gravityZone;
        for (const gz of this.gravityZoneRects) {
            const tl = toScreen(gz.cx - gz.w/2, gz.cz + gz.d/2);
            const br = toScreen(gz.cx + gz.w/2, gz.cz - gz.d/2);
            ctx.fillRect(tl.sx, tl.sy, br.sx - tl.sx, br.sy - tl.sy);
        }

        // ---- Doors ----
        for (const door of doors) {
            const { sx, sy } = toScreen(door.pos.x, door.pos.z);
            const isOpen = door.state === 'open';
            ctx.fillStyle = isOpen ? this.colors.doorOpen : this.colors.door;
            ctx.fillRect(sx - 3, sy - 1.5, 6, 3);
        }

        // ---- Extraction zone ring ----
        const ex = hints.extract;
        if (ex && typeof ex.x === 'number') {
            const steps = 24;
            const r = (ex.radius || 7) / this.scale;
            ctx.strokeStyle = 'rgba(0, 255, 200, 0.55)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            for (let i = 0; i <= steps; i++) {
                const ang = (i / steps) * Math.PI * 2;
                const wx = ex.x + Math.cos(ang) * (ex.radius || 7);
                const wz = ex.z + Math.sin(ang) * (ex.radius || 7);
                const { sx, sy } = toScreen(wx, wz);
                if (i === 0) ctx.moveTo(sx, sy);
                else ctx.lineTo(sx, sy);
            }
            ctx.closePath();
            ctx.stroke();
        }

        // ---- Objective waypoint ----
        const ob = hints.objective;
        if (ob && typeof ob.x === 'number') {
            const { sx, sy } = toScreen(ob.x, ob.z);
            ctx.strokeStyle = '#ffee88';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(sx, sy - 7);
            ctx.lineTo(sx + 6, sy);
            ctx.lineTo(sx, sy + 7);
            ctx.lineTo(sx - 6, sy);
            ctx.closePath();
            ctx.stroke();
            ctx.fillStyle = 'rgba(255, 238, 136, 0.35)';
            ctx.fill();
        }

        // ---- Loot Pods ----
        const tierFill = (tier) => {
            if (tier === 'vault') return '#ee66ff';
            if (tier === 'secured') return '#ff9933';
            return this.colors.lootPod;
        };
        for (const pod of lootPods) {
            const { sx, sy } = toScreen(pod.pos.x, pod.pos.z);
            const isHeld = pod.state === 'held';
            const baseCol = isHeld ? this.colors.lootHeld : tierFill(pod.tier);

            ctx.fillStyle = baseCol;

            // Diamond shape
            ctx.beginPath();
            ctx.moveTo(sx, sy - 4);
            ctx.lineTo(sx + 4, sy);
            ctx.lineTo(sx, sy + 4);
            ctx.lineTo(sx - 4, sy);
            ctx.closePath();
            ctx.fill();

            // Glow
            if (!isHeld) {
                ctx.shadowColor = baseCol;
                ctx.shadowBlur = 6;
                ctx.fill();
                ctx.shadowBlur = 0;
            }
        }

        // ---- Remote Players ----
        remotePlayers.forEach((rp, i) => {
            const { sx, sy } = toScreen(rp.pos.x, rp.pos.z);
            const color = this.colors.remotePlayer[i % this.colors.remotePlayer.length];
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(sx, sy, 4, 0, Math.PI * 2);
            ctx.fill();

            // ID label
            // Omit name to reduce minimap clutter since we are zoomed further out now
            // ctx.fillStyle = color;
            // ctx.font = '8px monospace';
            // ctx.textAlign = 'center';
            // ctx.fillText('P' + rp.id, sx, sy - 7);
        });

        // ---- Guards (triangles) ----
        for (const guard of guards) {
            const { sx, sy } = toScreen(guard.pos.x, guard.pos.z);

            // State-dependent colour
            let gColor;
            switch (guard.state) {
                case 'CHASE':  gColor = '#ff2200'; break;
                case 'SEARCH': gColor = '#ffaa00'; break;
                default:       gColor = '#44cc44'; break; // PATROL = green
            }

            // Triangle pointing forward
            ctx.fillStyle = gColor;
            ctx.beginPath();
            ctx.moveTo(sx, sy - 5);
            ctx.lineTo(sx + 4, sy + 3);
            ctx.lineTo(sx - 4, sy + 3);
            ctx.closePath();
            ctx.fill();

            // Pulsing ring if chasing
            if (guard.state === 'CHASE') {
                ctx.strokeStyle = '#ff2200';
                ctx.lineWidth = 1;
                ctx.globalAlpha = 0.3 + Math.sin(performance.now() * 0.006) * 0.2;
                ctx.beginPath();
                ctx.arc(sx, sy, 8, 0, Math.PI * 2);
                ctx.stroke();
                ctx.globalAlpha = 1.0;
            }

            // Label
            ctx.fillStyle = gColor;
            ctx.font = '7px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('G', sx, sy - 8);
        }

        // ---- Local Player (always center) ----
        // Direction arrow based on velocity
        ctx.fillStyle = this.colors.localPlayer;
        ctx.beginPath();
        ctx.arc(half, half, 5, 0, Math.PI * 2);
        ctx.fill();

        // Glow ring
        ctx.strokeStyle = this.colors.localPlayer;
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 0.4;
        ctx.beginPath();
        ctx.arc(half, half, 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1.0;

        // Velocity direction indicator
        const vx = localPlayer.velocity.x;
        const vz = localPlayer.velocity.z;
        const speed = Math.sqrt(vx*vx + vz*vz);
        if (speed > 0.5) {
            const angle = Math.atan2(-vz, vx); // minimap coords: -Z = up
            const arrowLen = Math.min(15, 5 + speed);
            const ax = half + Math.cos(angle) * arrowLen;
            const ay = half + Math.sin(angle) * arrowLen;

            ctx.strokeStyle = this.colors.localPlayer;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(half, half);
            ctx.lineTo(ax, ay);
            ctx.stroke();

            // Arrowhead
            const headLen = 4;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(ax - Math.cos(angle - 0.4) * headLen, ay - Math.sin(angle - 0.4) * headLen);
            ctx.moveTo(ax, ay);
            ctx.lineTo(ax - Math.cos(angle + 0.4) * headLen, ay - Math.sin(angle + 0.4) * headLen);
            ctx.stroke();
        }

        // ---- Border ----
        ctx.strokeStyle = this.colors.border;
        ctx.lineWidth   = 2;
        ctx.beginPath();
        ctx.roundRect(1, 1, size - 2, size - 2, 11);
        ctx.stroke();

        // ---- Compass ----
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('N', half, 12);

        // ---- Status text ----
        ctx.fillStyle = 'rgba(200,220,240,0.5)';
        ctx.font = '7px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`X:${Math.round(px)} Z:${Math.round(pz)}`, size - 8, size - 6);
    }

    /** Remove the minimap from the DOM */
    destroy() {
        if (this.canvas.parentNode) {
            this.canvas.parentNode.removeChild(this.canvas);
        }
    }
}

// Export for use in index.html
if (typeof window !== 'undefined') {
    window.Minimap = Minimap;
}
