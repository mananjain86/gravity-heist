// ============================================================================
// GRAVITY HEIST — Game Feel Module
// ============================================================================
// Adds juiciness: thruster particles, gravity flip camera effect,
// loot grab feedback, alarm state visuals, EVA sound design.
//
// Usage:
//   const gameFeel = new GameFeel(scene, camera, renderer);
//   gameFeel.update(dt, playerPos, playerVel);        // every frame
//   gameFeel.onPush(playerPos, pushDir);               // when player pushes
//   gameFeel.onGravityTransition(newGravDir);           // gravity zone change
//   gameFeel.onLootGrab(podMesh, worldPos);             // loot pod pickup
//   gameFeel.onWallHit(speed);                          // wall collision
//   gameFeel.setAlarmState(active);                     // guards chasing
// ============================================================================

class GameFeel {
    constructor(scene, camera, renderer) {
        this.scene = scene;
        this.camera = camera;
        this.renderer = renderer;

        // ---- Thruster Particles ----
        this.particles = [];
        this.particlePool = [];
        this._initParticleSystem();

        // ---- Gravity Flip ----
        this.gravFlipActive = false;
        this.gravFlipTimer = 0;
        this.gravFlipDuration = 0.5;
        this.gravFlipFrom = new THREE.Vector3(0, 1, 0);
        this.gravFlipTo = new THREE.Vector3(0, 1, 0);
        this.desatAmount = 0;  // 0 = full colour, 1 = fully desaturated
        this.prevGravDir = null;

        // ---- Loot Grab Feedback ----
        this.grabAnims = [];     // { mesh, timer, scoreSprite, originalScale }
        this.scoreTexts = [];    // { sprite, timer, startY }

        // ---- Alarm State ----
        this.alarmActive = false;
        this.alarmLight = null;
        this.alarmBaseColor = new THREE.Color(0x223344);
        this._initAlarmLight();

        // ---- EVA Audio ----
        this.audioCtx = null;
        this.thrusterGain = null;
        this.thrusterFilter = null;
        this.thrusterNoise = null;
        this.thrusterPlaying = false;
        this.audioInitialized = false;
        this._initAudioOnInteraction();
    }

    // ======================== PARTICLE SYSTEM =================================

    _initParticleSystem() {
        // Pre-allocate a pool of point-sprite particle meshes
        const geo = new THREE.BufferGeometry();
        const MAX_PARTICLES = 200;
        const positions = new Float32Array(MAX_PARTICLES * 3);
        const alphas = new Float32Array(MAX_PARTICLES);
        const sizes = new Float32Array(MAX_PARTICLES);

        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));
        geo.setAttribute('size', new THREE.BufferAttribute(sizes, 1));

        // Custom shader material for point particles with per-vertex alpha
        const mat = new THREE.ShaderMaterial({
            uniforms: {},
            vertexShader: `
                attribute float alpha;
                attribute float size;
                varying float vAlpha;
                void main() {
                    vAlpha = alpha;
                    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                    gl_PointSize = size * (200.0 / -mvPos.z);
                    gl_Position = projectionMatrix * mvPos;
                }
            `,
            fragmentShader: `
                varying float vAlpha;
                void main() {
                    float d = length(gl_PointCoord - vec2(0.5));
                    if (d > 0.5) discard;
                    float soft = 1.0 - smoothstep(0.2, 0.5, d);
                    gl_FragColor = vec4(0.7, 0.85, 1.0, vAlpha * soft);
                }
            `,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });

        this.particleGeo = geo;
        this.particleMat = mat;
        this.particlePoints = new THREE.Points(geo, mat);
        this.particlePoints.frustumCulled = false;
        this.scene.add(this.particlePoints);

        this.maxParticles = MAX_PARTICLES;
        this.particleData = [];  // { pos, vel, life, maxLife, size }
    }

    /**
     * Call when the player pushes off a wall.
     * @param {THREE.Vector3} playerPos  Player position
     * @param {THREE.Vector3} pushDir    Direction of push (normalised)
     */
    onPush(playerPos, pushDir) {
        const count = 20;
        const oppositeDir = pushDir.clone().negate();

        for (let i = 0; i < count; i++) {
            // Spray in opposite direction with spread
            const spread = 0.6;
            const vel = new THREE.Vector3(
                oppositeDir.x + (Math.random() - 0.5) * spread,
                oppositeDir.y + (Math.random() - 0.5) * spread,
                oppositeDir.z + (Math.random() - 0.5) * spread
            ).normalize().multiplyScalar(3 + Math.random() * 5);

            const offset = new THREE.Vector3(
                (Math.random() - 0.5) * 0.5,
                (Math.random() - 0.5) * 0.5,
                (Math.random() - 0.5) * 0.5
            );

            this.particleData.push({
                pos: playerPos.clone().add(offset),
                vel: vel,
                life: 0,
                maxLife: 0.2 + Math.random() * 0.15,  // 0.2–0.35s
                size: 1.5 + Math.random() * 2.0,
            });
        }

        // Cap particle count
        while (this.particleData.length > this.maxParticles) {
            this.particleData.shift();
        }

        // Play thruster burst sound
        this._playThrusterBurst();
    }

    _updateParticles(dt) {
        const positions = this.particleGeo.attributes.position.array;
        const alphas = this.particleGeo.attributes.alpha.array;
        const sizes = this.particleGeo.attributes.size.array;

        // Update live particles
        let writeIdx = 0;
        for (let i = 0; i < this.particleData.length; i++) {
            const p = this.particleData[i];
            p.life += dt;
            if (p.life >= p.maxLife) continue;  // dead, skip

            // Physics
            p.pos.addScaledVector(p.vel, dt);
            p.vel.multiplyScalar(0.95);  // drag

            const t = p.life / p.maxLife;  // 0→1 normalized lifetime

            positions[writeIdx * 3]     = p.pos.x;
            positions[writeIdx * 3 + 1] = p.pos.y;
            positions[writeIdx * 3 + 2] = p.pos.z;
            alphas[writeIdx] = 1.0 - t * t;  // quadratic fade-out
            sizes[writeIdx] = p.size * (1.0 - t * 0.5);

            // Keep alive particles
            if (i !== writeIdx) {
                this.particleData[writeIdx] = p;
            }
            writeIdx++;
        }

        // Zero out remaining slots
        for (let j = writeIdx; j < this.maxParticles; j++) {
            alphas[j] = 0;
            sizes[j] = 0;
        }

        this.particleData.length = writeIdx;

        this.particleGeo.attributes.position.needsUpdate = true;
        this.particleGeo.attributes.alpha.needsUpdate = true;
        this.particleGeo.attributes.size.needsUpdate = true;
        this.particleGeo.setDrawRange(0, writeIdx);
    }

    // ======================== DRIFT PARTICLES (ambient) =======================

    /**
     * Spawn subtle ambient thruster glow particles when player is moving.
     */
    _spawnDriftParticles(playerPos, playerVel) {
        const speed = playerVel.length();
        if (speed < 1.5) return;

        // 1–3 particles per frame based on speed
        const count = Math.min(3, Math.floor(speed / 4));
        const velDir = playerVel.clone().normalize().negate();

        for (let i = 0; i < count; i++) {
            this.particleData.push({
                pos: playerPos.clone().addScaledVector(velDir, 0.8 + Math.random() * 0.3),
                vel: velDir.clone().multiplyScalar(1 + Math.random() * 2).add(
                    new THREE.Vector3(
                        (Math.random() - 0.5) * 0.8,
                        (Math.random() - 0.5) * 0.8,
                        (Math.random() - 0.5) * 0.8
                    )
                ),
                life: 0,
                maxLife: 0.15 + Math.random() * 0.15,
                size: 0.6 + Math.random() * 0.8,
            });
        }

        while (this.particleData.length > this.maxParticles) {
            this.particleData.shift();
        }
    }

    // ======================== GRAVITY FLIP ====================================

    /**
     * Call when the player crosses into a new gravity zone.
     * @param {THREE.Vector3} newGravDir  The gravity vector of the new zone
     */
    onGravityTransition(newGravDir) {
        if (!newGravDir || newGravDir.lengthSq() < 0.001) {
            // Leaving gravity zone → flip back to default up
            newGravDir = new THREE.Vector3(0, 1, 0);
        } else {
            // Camera "up" should be opposite to gravity direction
            newGravDir = newGravDir.clone().normalize().negate();
        }

        // Don't re-trigger if already aligned
        if (this.prevGravDir && newGravDir.distanceTo(this.prevGravDir) < 0.01) return;

        this.gravFlipActive = true;
        this.gravFlipTimer = 0;
        this.gravFlipFrom.copy(this.camera.up);
        this.gravFlipTo.copy(newGravDir);
        this.prevGravDir = newGravDir.clone();
    }

    _updateGravityFlip(dt) {
        if (!this.gravFlipActive) {
            this.desatAmount = Math.max(0, this.desatAmount - dt * 4);
            this._applyDesaturation();
            return;
        }

        this.gravFlipTimer += dt;
        const t = Math.min(1, this.gravFlipTimer / this.gravFlipDuration);

        // Smooth ease-in-out
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

        // Lerp camera up vector
        this.camera.up.lerpVectors(this.gravFlipFrom, this.gravFlipTo, ease);
        this.camera.up.normalize();

        // Desaturation pulse: ramps up during first half, ramps down second half
        this.desatAmount = Math.sin(t * Math.PI) * 0.6;

        this._applyDesaturation();

        if (t >= 1) {
            this.gravFlipActive = false;
            this.camera.up.copy(this.gravFlipTo);
        }
    }

    _applyDesaturation() {
        // Use CSS filter on the canvas for a lightweight desaturation effect
        // (no post-processing pipeline needed)
        const canvas = this.renderer.domElement;
        if (this.desatAmount > 0.01) {
            const sat = 1 - this.desatAmount;
            const brightness = 1 + this.desatAmount * 0.15;
            canvas.style.filter = `saturate(${sat.toFixed(2)}) brightness(${brightness.toFixed(2)})`;
        } else {
            canvas.style.filter = '';
        }
    }

    // ======================== LOOT GRAB FEEDBACK ==============================

    /**
     * Call when a loot pod is grabbed by any player.
     * @param {THREE.Object3D} podMesh   The pod's THREE.Group
     * @param {THREE.Vector3}  worldPos  Grab position in world space
     * @param {string}         label     Text to show (e.g., "+100")
     */
    onLootGrab(podMesh, worldPos, label = '+100') {
        if (!podMesh) return;

        // Flash the pod to bright yellow
        podMesh.traverse(child => {
            if (child.isMesh && child.material) {
                child.material._origColor = child.material.color.clone();
                child.material._origEmissive = child.material.emissive.clone();
                child.material.color.set(0xffff00);
                child.material.emissive.set(0xffff00);
                child.material.emissiveIntensity = 3.0;
            }
        });

        // Track animation
        this.grabAnims.push({
            mesh: podMesh,
            timer: 0,
            duration: 0.3,
            originalScale: podMesh.scale.clone(),
        });

        // Create floating score text
        this._spawnScoreText(worldPos, label);

        // Play a pickup sound
        this._playPickupSound();
    }

    _spawnScoreText(worldPos, label) {
        // Create a canvas texture for the score text
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, 256, 64);
        ctx.font = 'bold 40px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        // Gold text with dark outline
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 4;
        ctx.strokeText(label, 128, 32);
        ctx.fillStyle = '#ffcc00';
        ctx.fillText(label, 128, 32);

        const texture = new THREE.CanvasTexture(canvas);
        const spriteMat = new THREE.SpriteMaterial({
            map: texture,
            transparent: true,
            depthTest: false,
            blending: THREE.AdditiveBlending,
        });
        const sprite = new THREE.Sprite(spriteMat);
        sprite.position.copy(worldPos).add(new THREE.Vector3(0, 2, 0));
        sprite.scale.set(4, 1, 1);
        this.scene.add(sprite);

        this.scoreTexts.push({
            sprite,
            timer: 0,
            duration: 1.2,
            startY: worldPos.y + 2,
        });
    }

    _updateGrabAnims(dt) {
        // Animate pod flash + shrink
        for (let i = this.grabAnims.length - 1; i >= 0; i--) {
            const a = this.grabAnims[i];
            a.timer += dt;
            const t = Math.min(1, a.timer / a.duration);

            // Scale down to 0
            const s = 1 - t;
            a.mesh.scale.copy(a.originalScale).multiplyScalar(s);

            // Restore colours on finish
            if (t >= 1) {
                a.mesh.traverse(child => {
                    if (child.isMesh && child.material) {
                        if (child.material._origColor) child.material.color.copy(child.material._origColor);
                        if (child.material._origEmissive) child.material.emissive.copy(child.material._origEmissive);
                        child.material.emissiveIntensity = 0.5;
                    }
                });
                a.mesh.scale.copy(a.originalScale);
                this.grabAnims.splice(i, 1);
            }
        }

        // Animate floating score texts
        for (let i = this.scoreTexts.length - 1; i >= 0; i--) {
            const s = this.scoreTexts[i];
            s.timer += dt;
            const t = Math.min(1, s.timer / s.duration);

            // Float upward
            s.sprite.position.y = s.startY + t * 3;

            // Fade out over second half
            s.sprite.material.opacity = t < 0.5 ? 1 : 1 - (t - 0.5) * 2;

            // Scale pulse
            const pulse = 1 + Math.sin(t * Math.PI) * 0.3;
            s.sprite.scale.set(4 * pulse, 1 * pulse, 1);

            if (t >= 1) {
                this.scene.remove(s.sprite);
                s.sprite.material.map.dispose();
                s.sprite.material.dispose();
                this.scoreTexts.splice(i, 1);
            }
        }
    }

    // ======================== ALARM STATE =====================================

    _initAlarmLight() {
        this.alarmLight = new THREE.PointLight(0xff2200, 0, 200);
        this.alarmLight.position.set(0, 10, 0);
        this.scene.add(this.alarmLight);
    }

    /**
     * Enable/disable pulsing red alarm lighting.
     * @param {boolean} active   true if any guard is in CHASE state
     */
    setAlarmState(active) {
        this.alarmActive = active;
    }

    _updateAlarm(dt) {
        if (this.alarmActive) {
            // 0.5 Hz sin wave → pulsing red
            const t = performance.now() * 0.001;
            const pulse = (Math.sin(t * Math.PI * 1.0) + 1) * 0.5;  // 0→1 at 0.5Hz

            this.alarmLight.intensity = pulse * 3;
            this.alarmLight.color.setHSL(0, 1, 0.3 + pulse * 0.2);

            // Follow player position for local visibility
            if (this._playerPos) {
                this.alarmLight.position.copy(this._playerPos).add(new THREE.Vector3(0, 5, 0));
            }
        } else {
            this.alarmLight.intensity = Math.max(0, this.alarmLight.intensity - dt * 5);
        }
    }

    // ======================== EVA AUDIO =======================================

    _initAudioOnInteraction() {
        // Web Audio requires a user gesture to start. Listen for first interaction.
        const initAudio = () => {
            if (this.audioInitialized) return;
            this.audioInitialized = true;
            this._setupAudio();
            document.removeEventListener('click', initAudio);
            document.removeEventListener('keydown', initAudio);
        };
        document.addEventListener('click', initAudio);
        document.addEventListener('keydown', initAudio);
    }

    _setupAudio() {
        try {
            this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();

            // ---- Thruster noise: filtered white noise ----
            // Create a buffer of white noise
            const bufferSize = this.audioCtx.sampleRate * 2; // 2 seconds
            const noiseBuffer = this.audioCtx.createBuffer(1, bufferSize, this.audioCtx.sampleRate);
            const data = noiseBuffer.getChannelData(0);
            for (let i = 0; i < bufferSize; i++) {
                data[i] = (Math.random() * 2 - 1) * 0.4;
            }

            this.thrusterNoiseBuffer = noiseBuffer;

            // Master gain
            this.masterGain = this.audioCtx.createGain();
            this.masterGain.gain.value = 0.3;
            this.masterGain.connect(this.audioCtx.destination);

            console.log('[AUDIO] EVA sound system initialized');
        } catch (e) {
            console.warn('[AUDIO] Web Audio API not available:', e);
        }
    }

    _playThrusterBurst() {
        if (!this.audioCtx || !this.thrusterNoiseBuffer) return;

        try {
            // Short burst of filtered noise
            const source = this.audioCtx.createBufferSource();
            source.buffer = this.thrusterNoiseBuffer;

            // Bandpass filter for a "hiss" sound
            const filter = this.audioCtx.createBiquadFilter();
            filter.type = 'bandpass';
            filter.frequency.value = 2000 + Math.random() * 1000;
            filter.Q.value = 0.8;

            // Envelope
            const env = this.audioCtx.createGain();
            const now = this.audioCtx.currentTime;
            env.gain.setValueAtTime(0, now);
            env.gain.linearRampToValueAtTime(0.25, now + 0.02);   // fast attack
            env.gain.exponentialRampToValueAtTime(0.001, now + 0.25); // fade out

            source.connect(filter);
            filter.connect(env);
            env.connect(this.masterGain);

            source.start(now);
            source.stop(now + 0.3);
        } catch(e) { /* ignore audio errors */ }
    }

    /**
     * Play a metallic clang on wall collision.
     * @param {number} impactSpeed  The impact velocity magnitude
     */
    onWallHit(impactSpeed) {
        if (!this.audioCtx || impactSpeed < 2) return; // ignore soft bumps

        try {
            const now = this.audioCtx.currentTime;
            const vol = Math.min(0.4, impactSpeed / 20);

            // Short 400Hz sine burst for metallic clang
            const osc = this.audioCtx.createOscillator();
            osc.type = 'sine';
            osc.frequency.value = 350 + Math.random() * 100;  // 350–450 Hz

            // Harmonic overlay for metallic texture
            const osc2 = this.audioCtx.createOscillator();
            osc2.type = 'triangle';
            osc2.frequency.value = 800 + Math.random() * 200;

            const env = this.audioCtx.createGain();
            env.gain.setValueAtTime(vol, now);
            env.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

            const env2 = this.audioCtx.createGain();
            env2.gain.setValueAtTime(vol * 0.3, now);
            env2.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

            // Highpass for metallic ring
            const hp = this.audioCtx.createBiquadFilter();
            hp.type = 'highpass';
            hp.frequency.value = 200;

            osc.connect(env);
            env.connect(hp);
            osc2.connect(env2);
            env2.connect(hp);
            hp.connect(this.masterGain);

            osc.start(now);
            osc.stop(now + 0.2);
            osc2.start(now);
            osc2.stop(now + 0.1);
        } catch(e) { /* ignore audio errors */ }
    }

    _playPickupSound() {
        if (!this.audioCtx) return;

        try {
            const now = this.audioCtx.currentTime;

            // Rising sweep for satisfying pickup sound
            const osc = this.audioCtx.createOscillator();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(400, now);
            osc.frequency.exponentialRampToValueAtTime(1200, now + 0.15);

            const osc2 = this.audioCtx.createOscillator();
            osc2.type = 'sine';
            osc2.frequency.setValueAtTime(600, now);
            osc2.frequency.exponentialRampToValueAtTime(1800, now + 0.15);

            const env = this.audioCtx.createGain();
            env.gain.setValueAtTime(0.2, now);
            env.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

            const env2 = this.audioCtx.createGain();
            env2.gain.setValueAtTime(0.1, now);
            env2.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

            osc.connect(env);
            env.connect(this.masterGain);
            osc2.connect(env2);
            env2.connect(this.masterGain);

            osc.start(now);
            osc.stop(now + 0.35);
            osc2.start(now);
            osc2.stop(now + 0.3);
        } catch(e) { /* ignore audio errors */ }
    }

    // ======================== MAIN UPDATE =====================================

    /**
     * Call every frame from the render loop.
     *
     * @param {number}         dt          Frame delta time in seconds
     * @param {THREE.Vector3}  playerPos   Local player position
     * @param {THREE.Vector3}  playerVel   Local player velocity
     */
    update(dt, playerPos, playerVel) {
        this._playerPos = playerPos;

        // Thruster particles
        this._spawnDriftParticles(playerPos, playerVel);
        this._updateParticles(dt);

        // Gravity flip camera lerp + desaturation
        this._updateGravityFlip(dt);

        // Loot grab animations
        this._updateGrabAnims(dt);

        // Alarm pulsing
        this._updateAlarm(dt);
    }
}

// Export for use in index.html
if (typeof window !== 'undefined') {
    window.GameFeel = GameFeel;
}
