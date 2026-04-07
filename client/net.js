// ============================================================================
// GRAVITY HEIST — Client Networking Module
// ============================================================================
// Client-side prediction + server reconciliation + entity interpolation
//
// Usage (in index.html):
//   const net = new GravityNet('ws://localhost:3000');
//   // In your game loop:
//   net.sendInput(dx, dy, dz, action, camBasis);
//   net.onSnapshot(snapshotHandler);
//
// Architecture:
//   INPUT  → predict locally → queue → send to server at 60 Hz
//   SERVER → snapshot arrives → reconcile local player → interpolate remotes
// ============================================================================

class GravityNet {
    constructor(url) {
        // ---- Connection ----
        this.url = url;
        this.ws = null;
        this.connected = false;
        this.localId = null;

        // ---- Sequence & Timing ----
        this.inputSeq = 0;
        this.serverTimeDelta = 0;     // estimated (serverTime - clientTime)
        this.pingHistory = [];
        this.rtt = 0;

        // ---- Input History (for reconciliation) ----
        this.inputHistory = [];       // { seq, dx, dy, dz, action, camFwd, camRight, camUp, timestamp }
        this.MAX_INPUT_HISTORY = 256;

        // ---- Snapshot Buffer (for interpolation) ----
        this.snapshotBuffer = [];     // server snapshots sorted by serverTime
        this.MAX_SNAPSHOTS = 30;
        this.INTERP_DELAY = 100;      // ms – render other players 100ms in the past

        // ---- Callbacks ----
        this._onWelcome = null;
        this._onSnapshot = null;
        this._onPlayerJoin = null;
        this._onPlayerLeave = null;
        this._onGrabResult = null;
        this._onError = null;
        this._onConnected = null;
        this._onDisconnected = null;
        this._onMissionComplete = null;
        this._onPlayerCaught = null;

        // ---- Auto-connect ----
        this._connect();

        // ---- Ping loop (every 2s) ----
        this._pingInterval = setInterval(() => this._sendPing(), 2000);
    }

    // ======================== PUBLIC API ======================================

    /** Register callback: welcome({ id, spawn, lootPods, doors, players }) */
    onWelcome(cb)       { this._onWelcome = cb; }

    /** Register callback: snapshot(snapshotData) — called each server tick */
    onSnapshot(cb)      { this._onSnapshot = cb; }

    /** Register callback: playerJoin({ id, pos }) */
    onPlayerJoin(cb)    { this._onPlayerJoin = cb; }

    /** Register callback: playerLeave({ id }) */
    onPlayerLeave(cb)   { this._onPlayerLeave = cb; }

    /** Register callback: grabResult({ playerId, podId, success }) */
    onGrabResult(cb)    { this._onGrabResult = cb; }

    /** Register callback: error(message) */
    onError(cb)         { this._onError = cb; }

    /** Register callback: connected() */
    onConnected(cb)     { this._onConnected = cb; }

    /** Register callback: disconnected() */
    onDisconnected(cb)  { this._onDisconnected = cb; }

    /** missionComplete({ playerId, message }) */
    onMissionComplete(cb) { this._onMissionComplete = cb; }

    /** playerCaught({ playerId, guardId, message }) */
    onPlayerCaught(cb) { this._onPlayerCaught = cb; }

    /** Drop queued inputs so reconciliation does not replay thrust after server freeze (e.g. busted). */
    clearInputHistory() {
        this.inputHistory = [];
    }

    /**
     * Send an input packet to the server and record it for prediction.
     * Call this at 60 Hz from the game loop.
     *
     * @param {number} dx  – push input X (-1, 0, or 1)
     * @param {number} dy  – push input Y
     * @param {number} dz  – push input Z
     * @param {string|null} action – 'grab', 'interact', or null
     * @param {{ fwd: {x,y,z}, right: {x,y,z}, up: {x,y,z} }} camBasis
     */
    sendInput(dx, dy, dz, action, camBasis, stabilizedMode) {
        if (!this.connected) return;

        this.inputSeq++;
        const input = {
            type:      'input',
            seq:       this.inputSeq,
            dx, dy, dz,
            action:    action || null,
            camFwd:    camBasis.fwd,
            camRight:  camBasis.right,
            camUp:     camBasis.up,
            stabilizedMode: stabilizedMode,
            timestamp: this._estimateServerTime()
        };

        // Record for reconciliation
        this.inputHistory.push(input);
        if (this.inputHistory.length > this.MAX_INPUT_HISTORY) {
            this.inputHistory.shift();
        }

        // Send to server
        this._send(input);

        return input;
    }

    /** Send a drop command (release held loot pod) */
    sendDrop() {
        this._send({ type: 'drop' });
    }

    /** Teleport to spawn and clear velocity (server also drops held loot) */
    sendResetStuck() {
        this._send({ type: 'reset_stuck' });
    }

    /**
     * Run server reconciliation for the local player.
     * Call this when a snapshot arrives.
     *
     * @param {object} serverPlayerState – { pos, vel, lastInputSeq }
     * @param {object} localPlayer – your local Player instance (has .position, .velocity, .collider)
     * @param {Function} replayFn – function(input) that re-applies one input to localPlayer
     */
    reconcile(serverPlayerState, localPlayer, replayFn) {
        const lastAcked = serverPlayerState.lastInputSeq;

        // 1. Set local state to authoritative server state
        localPlayer.position.set(serverPlayerState.pos.x, serverPlayerState.pos.y, serverPlayerState.pos.z);
        localPlayer.velocity.set(serverPlayerState.vel.x, serverPlayerState.vel.y, serverPlayerState.vel.z);
        localPlayer.collider.center.copy(localPlayer.position);

        // 2. Find unacknowledged inputs (everything after lastAcked)
        const unacked = this.inputHistory.filter(inp => inp.seq > lastAcked);

        // 3. Trim acknowledged inputs from history
        this.inputHistory = unacked;

        // 4. Replay unacknowledged inputs on top of server state
        for (const input of unacked) {
            replayFn(input);
        }
    }

    /**
     * Interpolate a remote player between two server snapshots.
     * Returns { pos, vel, rot } at the current render time.
     *
     * @param {string|number} playerId
     * @returns {{ pos: {x,y,z}, vel: {x,y,z}, rot: {x,y,z,w} } | null}
     */
    interpolateRemotePlayer(playerId) {
        const renderTime = this._estimateServerTime() - this.INTERP_DELAY;

        // Find two bounding snapshots
        let older = null, newer = null;
        for (let i = 0; i < this.snapshotBuffer.length - 1; i++) {
            const a = this.snapshotBuffer[i];
            const b = this.snapshotBuffer[i + 1];
            if (a.serverTime <= renderTime && b.serverTime >= renderTime) {
                older = a; newer = b;
                break;
            }
        }

        if (!older || !newer) {
            // Fallback: use latest snapshot
            const latest = this.snapshotBuffer[this.snapshotBuffer.length - 1];
            if (!latest) return null;
            const ps = latest.players.find(p => p.id === playerId);
            return ps ? { pos: ps.pos, vel: ps.vel, rot: ps.rot } : null;
        }

        const olderPlayer = older.players.find(p => p.id === playerId);
        const newerPlayer = newer.players.find(p => p.id === playerId);
        if (!olderPlayer || !newerPlayer) return null;

        // Linear interpolation factor
        const t = (renderTime - older.serverTime) / (newer.serverTime - older.serverTime);
        const clampT = Math.max(0, Math.min(1, t));

        return {
            pos: {
                x: olderPlayer.pos.x + (newerPlayer.pos.x - olderPlayer.pos.x) * clampT,
                y: olderPlayer.pos.y + (newerPlayer.pos.y - olderPlayer.pos.y) * clampT,
                z: olderPlayer.pos.z + (newerPlayer.pos.z - olderPlayer.pos.z) * clampT,
            },
            vel: newerPlayer.vel,
            rot: newerPlayer.rot
        };
    }

    /**
     * Interpolate a remote object (loot pod, etc.) from the snapshot buffer.
     * @param {string} objectId
     * @returns {{ pos, rot, state } | null}
     */
    interpolateObject(objectId) {
        const renderTime = this._estimateServerTime() - this.INTERP_DELAY;

        let older = null, newer = null;
        for (let i = 0; i < this.snapshotBuffer.length - 1; i++) {
            const a = this.snapshotBuffer[i];
            const b = this.snapshotBuffer[i + 1];
            if (a.serverTime <= renderTime && b.serverTime >= renderTime) {
                older = a; newer = b;
                break;
            }
        }

        if (!older || !newer) {
            const latest = this.snapshotBuffer[this.snapshotBuffer.length - 1];
            if (!latest) return null;
            const obj = latest.objects.find(o => o.id === objectId);
            return obj || null;
        }

        const olderObj = older.objects.find(o => o.id === objectId);
        const newerObj = newer.objects.find(o => o.id === objectId);
        if (!olderObj || !newerObj) return null;

        const t = Math.max(0, Math.min(1, (renderTime - older.serverTime) / (newer.serverTime - older.serverTime)));

        return {
            pos: {
                x: olderObj.pos.x + (newerObj.pos.x - olderObj.pos.x) * t,
                y: olderObj.pos.y + (newerObj.pos.y - olderObj.pos.y) * t,
                z: olderObj.pos.z + (newerObj.pos.z - olderObj.pos.z) * t,
            },
            rot: newerObj.rot,
            state: newerObj.state,
            holder: newerObj.holder
        };
    }

    /**
     * Get all remote player IDs (excludes local player).
     */
    getRemotePlayerIds() {
        if (this.snapshotBuffer.length === 0) return [];
        const latest = this.snapshotBuffer[this.snapshotBuffer.length - 1];
        return latest.players.filter(p => p.id !== this.localId).map(p => p.id);
    }

    /**
     * Get the latest snapshot's list of objects (loot pods, doors).
     */
    getLatestObjects() {
        if (this.snapshotBuffer.length === 0) return [];
        return this.snapshotBuffer[this.snapshotBuffer.length - 1].objects || [];
    }

    /** Disconnect from the server */
    disconnect() {
        clearInterval(this._pingInterval);
        if (this.ws) this.ws.close();
    }

    // ======================== INTERNALS ======================================

    _connect() {
        this.ws = new WebSocket(this.url);

        this.ws.onopen = () => {
            this.connected = true;
            console.log('[NET] Connected to server');
            if (this._onConnected) this._onConnected();
            this._sendPing();
        };

        this.ws.onmessage = (evt) => {
            try {
                const msg = JSON.parse(evt.data);
                this._handleMessage(msg);
            } catch(e) {
                console.warn('[NET] Bad message:', e);
            }
        };

        this.ws.onclose = () => {
            this.connected = false;
            console.log('[NET] Disconnected');
            if (this._onDisconnected) this._onDisconnected();

            // Auto-reconnect after 3 seconds
            setTimeout(() => {
                console.log('[NET] Attempting reconnect...');
                this._connect();
            }, 3000);
        };

        this.ws.onerror = (err) => {
            console.warn('[NET] WebSocket error:', err);
        };
    }

    _send(obj) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(obj));
        }
    }

    _sendPing() {
        this._send({ type: 'ping', clientTime: Date.now() });
    }

    _handleMessage(msg) {
        switch (msg.type) {
            case 'welcome':
                this.localId = msg.id;
                console.log(`[NET] Welcome! You are Player ${msg.id}`);
                if (this._onWelcome) this._onWelcome(msg);
                break;

            case 'snapshot':
                // Buffer snapshot for interpolation
                this.snapshotBuffer.push(msg);
                if (this.snapshotBuffer.length > this.MAX_SNAPSHOTS) {
                    this.snapshotBuffer.shift();
                }
                if (this._onSnapshot) this._onSnapshot(msg);
                break;

            case 'player_join':
                console.log(`[NET] Player ${msg.id} joined`);
                if (this._onPlayerJoin) this._onPlayerJoin(msg);
                break;

            case 'player_leave':
                console.log(`[NET] Player ${msg.id} left`);
                if (this._onPlayerLeave) this._onPlayerLeave(msg);
                break;

            case 'grab_result':
                if (this._onGrabResult) this._onGrabResult(msg);
                break;

            case 'pong':
                this._handlePong(msg);
                break;

            case 'error':
                console.error('[NET] Server error:', msg.message);
                if (this._onError) this._onError(msg.message);
                break;

            case 'mission_complete':
                if (this._onMissionComplete) this._onMissionComplete(msg);
                break;

            case 'player_caught':
                if (this._onPlayerCaught) this._onPlayerCaught(msg);
                break;
        }
    }

    _handlePong(msg) {
        const now = Date.now();
        this.rtt = now - msg.clientTime;
        const halfRtt = this.rtt / 2;
        const estimatedServerNow = msg.serverTime + halfRtt;
        this.serverTimeDelta = estimatedServerNow - now;

        this.pingHistory.push(this.rtt);
        if (this.pingHistory.length > 10) this.pingHistory.shift();
    }

    _estimateServerTime() {
        return Date.now() + this.serverTimeDelta;
    }
}

// Export for use in index.html (loaded via <script>)
if (typeof window !== 'undefined') {
    window.GravityNet = GravityNet;
}
