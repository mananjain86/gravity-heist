// ============================================================================
// GRAVITY HEIST — Client-Side Guard Renderer
// ============================================================================
// Renders guard NPCs received from server snapshots.
// Each guard is a red/orange capsule (same geometry as players) with:
//   - State-dependent emissive glow (calm blue → alert red)
//   - A pulsing detection cone (wireframe)
//   - An overhead state label sprite
//   - Smooth interpolation between server tick positions
// ============================================================================

class GuardRenderer {
    /**
     * @param {THREE.Scene} scene  The Three.js scene to add guard meshes to
     */
    constructor(scene) {
        this.scene = scene;
        this.guards = {};  // id → { group, bodyMat, coneMesh, labelSprite, ... }
    }

    // ======================== PUBLIC API ======================================

    /**
     * Create or update guards from server data.
     * Called when a welcome packet or snapshot arrives.
     *
     * @param {Array} guardStates  Array of guard state objects from the server:
     *   { id, pos, vel, rot, forward, state, alertLevel, targetId }
     */
    updateFromSnapshot(guardStates) {
        const seenIds = new Set();

        for (const gs of guardStates) {
            seenIds.add(gs.id);

            if (!this.guards[gs.id]) {
                this._createGuardMesh(gs.id, gs.pos);
            }

            const g = this.guards[gs.id];

            // Smooth position interpolation
            const targetPos = new THREE.Vector3(gs.pos.x, gs.pos.y, gs.pos.z);
            g.group.position.lerp(targetPos, 0.25);

            // Smooth rotation interpolation
            if (gs.rot) {
                const targetQuat = new THREE.Quaternion(gs.rot.x, gs.rot.y, gs.rot.z, gs.rot.w);
                g.group.quaternion.slerp(targetQuat, 0.2);
            }

            // Update visual state based on AI state
            this._updateVisualState(g, gs);
        }

        // Remove guards that no longer exist in the snapshot
        for (const id in this.guards) {
            if (!seenIds.has(id)) {
                this._removeGuardMesh(id);
            }
        }
    }

    /**
     * Per-frame animation (call from render loop, not physics loop).
     * Animates pulsing, cone rotation, etc.
     *
     * @param {number} dt  Frame delta time in seconds
     */
    animate(dt) {
        const time = performance.now() * 0.001;

        for (const id in this.guards) {
            const g = this.guards[id];

            // Pulse the detection cone opacity
            if (g.coneMesh) {
                const pulseSpeed = g.isAlert ? 6 : 2;
                const baseOpacity = g.isAlert ? 0.15 : 0.05;
                g.coneMesh.material.opacity = baseOpacity + Math.sin(time * pulseSpeed) * 0.03;
            }

            // Subtle visor flicker when alerted
            if (g.visorMat) {
                if (g.isAlert) {
                    g.visorMat.emissiveIntensity = 1.2 + Math.sin(time * 8) * 0.4;
                } else {
                    g.visorMat.emissiveIntensity = 0.5;
                }
            }
        }
    }

    /**
     * Get guard data for the minimap.
     * @returns {Array} [{ id, pos: {x,z}, state }]
     */
    getMinimapData() {
        const result = [];
        for (const id in this.guards) {
            const g = this.guards[id];
            result.push({
                id,
                pos: { x: g.group.position.x, z: g.group.position.z },
                state: g.currentState
            });
        }
        return result;
    }

    // ======================== INTERNALS ======================================

    /**
     * Build a guard capsule mesh (same geometry as player, different colours).
     */
    _createGuardMesh(id, pos) {
        const group = new THREE.Group();

        // Body material — starts calm blue-grey, shifts to angry red
        const bodyMat = new THREE.MeshStandardMaterial({
            color: 0xcc3322,
            roughness: 0.5,
            metalness: 0.5,
            emissive: 0x331100
        });

        // Capsule body (cylinder + 2 hemisphere caps — no CapsuleGeometry)
        const cylGeo = new THREE.CylinderGeometry(0.55, 0.55, 1.5, 16);
        cylGeo.rotateX(Math.PI / 2);
        group.add(new THREE.Mesh(cylGeo, bodyMat));

        const topGeo = new THREE.SphereGeometry(0.55, 16, 16, 0, Math.PI * 2, 0, Math.PI / 2);
        topGeo.rotateX(-Math.PI / 2);
        const topMesh = new THREE.Mesh(topGeo, bodyMat);
        topMesh.position.z = -0.75;
        group.add(topMesh);

        const botGeo = new THREE.SphereGeometry(0.55, 16, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
        botGeo.rotateX(-Math.PI / 2);
        const botMesh = new THREE.Mesh(botGeo, bodyMat);
        botMesh.position.z = 0.75;
        group.add(botMesh);

        // Visor — menacing red eye slit
        const visorMat = new THREE.MeshStandardMaterial({
            color: 0xff2200,
            emissive: 0xff0000,
            emissiveIntensity: 0.5
        });
        const visor = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.25, 0.3), visorMat);
        visor.position.set(0, 0.22, -0.95);
        group.add(visor);

        // Shoulder armour
        const armourMat = new THREE.MeshStandardMaterial({ color: 0x555555, metalness: 0.8, roughness: 0.4 });
        const lShoulder = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.8), armourMat);
        lShoulder.position.set(0.55, 0.1, 0);
        group.add(lShoulder);
        const rShoulder = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.8), armourMat);
        rShoulder.position.set(-0.55, 0.1, 0);
        group.add(rShoulder);

        // Detection cone (wireframe cone pointing forward)
        const coneGeo = new THREE.ConeGeometry(3, 8, 8, 1, true);
        coneGeo.rotateX(Math.PI / 2);
        coneGeo.translate(0, 0, -5);
        const coneMat = new THREE.MeshBasicMaterial({
            color: 0xff4400,
            wireframe: true,
            transparent: true,
            opacity: 0.05,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });
        const coneMesh = new THREE.Mesh(coneGeo, coneMat);
        group.add(coneMesh);

        // State indicator light (small sphere on top)
        const indicatorGeo = new THREE.SphereGeometry(0.15, 8, 8);
        const indicatorMat = new THREE.MeshBasicMaterial({ color: 0x00ff00 });
        const indicator = new THREE.Mesh(indicatorGeo, indicatorMat);
        indicator.position.set(0, 0.65, -0.5);
        group.add(indicator);

        // Point light for alert glow
        const alertLight = new THREE.PointLight(0xff3300, 0, 8);
        alertLight.position.set(0, 0, -0.5);
        group.add(alertLight);

        group.position.set(pos.x, pos.y, pos.z);
        this.scene.add(group);

        this.guards[id] = {
            group,
            bodyMat,
            visorMat,
            coneMesh,
            coneMat,
            indicator,
            indicatorMat,
            alertLight,
            isAlert: false,
            currentState: 'PATROL'
        };
    }

    /**
     * Update visual effects based on the guard's AI state.
     */
    _updateVisualState(g, gs) {
        const state = gs.state;
        const alertLevel = gs.alertLevel || 0;
        g.currentState = state;

        // Body colour: lerp from patrol grey-red to chase bright red
        const patrolColor = new THREE.Color(0x884433);
        const chaseColor = new THREE.Color(0xff2200);
        g.bodyMat.color.copy(patrolColor).lerp(chaseColor, alertLevel);
        g.bodyMat.emissive.set(0x110000).lerp(new THREE.Color(0x440000), alertLevel);

        // Detection cone
        g.coneMesh.visible = true;
        g.isAlert = state === 'CHASE' || state === 'ALERT';

        if (state === 'CHASE') {
            g.coneMat.color.set(0xff0000);
            g.coneMesh.scale.set(1.3, 1.3, 1.5);
        } else if (state === 'SEARCH') {
            g.coneMat.color.set(0xffaa00);
            g.coneMesh.scale.set(1.0, 1.0, 1.0);
        } else {
            g.coneMat.color.set(0x44aaff);
            g.coneMesh.scale.set(0.8, 0.8, 0.8);
        }

        // Indicator light colour
        switch (state) {
            case 'PATROL': g.indicatorMat.color.set(0x00ff00); break; // green
            case 'CHASE':  g.indicatorMat.color.set(0xff0000); break; // red
            case 'SEARCH': g.indicatorMat.color.set(0xffaa00); break; // orange
            default:       g.indicatorMat.color.set(0x0088ff); break; // blue
        }

        // Alert point light
        g.alertLight.intensity = alertLevel * 2;
        g.alertLight.color.set(state === 'CHASE' ? 0xff2200 : 0xffaa00);
    }

    /**
     * Remove a guard mesh from the scene.
     */
    _removeGuardMesh(id) {
        const g = this.guards[id];
        if (g) {
            this.scene.remove(g.group);
            delete this.guards[id];
        }
    }
}

// Export for use in index.html
if (typeof window !== 'undefined') {
    window.GuardRenderer = GuardRenderer;
}
