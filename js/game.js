// ====================================================================
// GAME — state, level builder, physics, collision, input, game loop
// ====================================================================

// ---- Vibe Jam Portal State ----
const urlParams = new URLSearchParams(window.location.search);
const isFromPortal = urlParams.get('portal') === 'true';
const prevRef = urlParams.get('ref');
const playerInfo = {
    username: urlParams.get('username') || 'Player',
    color: urlParams.get('color') || '#00E5C8',
    speed: parseFloat(urlParams.get('speed')) || 0,
    avatar: urlParams.get('avatar_url') || '',
    team: urlParams.get('team') || '',
    hp: parseInt(urlParams.get('hp')) || 100,
};

// Apply player color
if (playerInfo.color) {
    playerBodyMat.color.set(playerInfo.color);
    playerGlow.color.set(playerInfo.color);
}

// ---- Physics Constants ----
const PLAT_DEPTH = 10;
const P_RADIUS = 0.45;
const GRAVITY = 32;
const MOVE_SPEED = 9;
const STRAFE_SPEED = 7;
const ACCEL = 50;
const DECEL = 25;
const FLIP_COOLDOWN = 0.28;
const CRYSTAL_R = 1.4;
const HAZARD_R = 0.75;
const PORTAL_R = 1.8;
const DEATH_Y_MIN = -3;
const DEATH_Y_MAX = ROOM_H + 3;
const DEATH_Z_MAX = PLAT_DEPTH / 2 + 4;
const FIXED_DT = 1 / 60;
const WALL_COLOR = 0x2D3436;

// ---- Player State ----
const player = {
    x: 0, y: 5, z: 0,
    vx: 0, vy: 0, vz: 0,
    gravDir: -1,
    grounded: false,
    flipCooldown: 0,
    flipTarget: 0,
    lives: 3,
    invulnTime: 0,
    groundedOnMoving: null,
};

// ---- Level Scene State ----
let levelGroup = new THREE.Group();
scene.add(levelGroup);

let currentLevel = 0;
let levelData = null;
let lvlCrystals = [];
let lvlSpikes = [];
let lvlPortal = null;
let lvlVibeJamPortals = [];
let lvlStartPortal = null;
let startPortalCooldown = 0;
let lvlMovingPlats = [];
let lvlLasers = [];
let lvlPlatAABBs = [];
let lvlWalls = [];
let score = 0;
let levelStartTime = 0;
let collectedCount = 0;
let totalCrystals = 0;

// ---- Game State Machine ----
const State = { TITLE: 0, INTRO: 1, PLAYING: 2, COMPLETE: 3, GAMEOVER: 4 };
let gameState = State.TITLE;
let introTimer = 0;
let gameTime = 0;

// ---- DOM Elements ----
const els = {
    title: document.getElementById('title-screen'),
    intro: document.getElementById('level-intro'),
    complete: document.getElementById('level-complete'),
    gameover: document.getElementById('game-over'),
    hud: document.getElementById('hud'),
    gravInd: document.getElementById('grav-indicator'),
    tutorial: document.getElementById('tutorial-hint'),
    flash: document.getElementById('damage-flash'),
    hudLevel: document.getElementById('hud-level'),
    hudCrystals: document.getElementById('hud-crystals'),
    hudLives: document.getElementById('hud-lives'),
    hudScore: document.getElementById('hud-score'),
    introNum: document.getElementById('intro-num'),
    introName: document.getElementById('intro-name'),
    lcStars: document.getElementById('lc-stars'),
    lcScore: document.getElementById('lc-score'),
    lcBonus: document.getElementById('lc-bonus'),
    highInfo: document.getElementById('high-info'),
};

// ---- Tutorial ----
let tutorialShown = false;
let tutorialTimer = 0;

function showTutorial(text) {
    if (!text) return;
    els.tutorial.textContent = text;
    els.tutorial.classList.add('show');
    tutorialShown = true;
    tutorialTimer = 0;
}

// ---- Screen Management ----
function showScreen(state) {
    gameState = state;
    els.title.classList.toggle('active', state === State.TITLE);
    els.intro.classList.toggle('active', state === State.INTRO);
    els.complete.classList.toggle('active', state === State.COMPLETE);
    els.gameover.classList.toggle('active', state === State.GAMEOVER);
    els.hud.classList.toggle('active', state === State.PLAYING);
    els.gravInd.classList.toggle('active', state === State.PLAYING);
    if (state !== State.PLAYING) els.tutorial.classList.remove('show');
}

function updateHUD() {
    els.hudLevel.textContent = `LEVEL ${currentLevel + 1}`;
    els.hudCrystals.textContent = `◆ ${collectedCount}/${totalCrystals}`;
    els.hudLives.textContent = '♥'.repeat(Math.max(0, player.lives)) + '♡'.repeat(Math.max(0, 3 - player.lives));
    els.hudScore.textContent = score.toString();
    els.gravInd.classList.toggle('flipped', player.gravDir < 0);
}

// ---- Floating Score Text ----
function floatText(text, worldX, worldY, worldZ, color) {
    const v = new THREE.Vector3(worldX, worldY, worldZ).project(camera);
    const x = (v.x * 0.5 + 0.5) * innerWidth;
    const y = (-v.y * 0.5 + 0.5) * innerHeight;
    const div = document.createElement('div');
    div.className = 'float-text';
    div.textContent = text;
    div.style.color = color;
    div.style.left = x + 'px'; div.style.top = y + 'px';
    div.style.transform = 'translate(-50%, 0)';
    document.body.appendChild(div);
    div.animate([
        { transform: 'translate(-50%, 0)', opacity: 1 },
        { transform: 'translate(-50%, -50px)', opacity: 0 },
    ], { duration: 700, easing: 'ease-out' }).onfinish = () => div.remove();
}

// ---- Screen Shake ----
let shakeIntensity = 0, shakeDur = 0;
function startShake(i, d) { shakeIntensity = i; shakeDur = d; }

// ---- Input ----
const keys = {};
window.addEventListener('keydown', e => {
    if (e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'Space') e.preventDefault();
    keys[e.code] = true;
    if (gameState === State.TITLE && (e.code === 'Space' || e.code === 'Enter')) startGame();
});
window.addEventListener('keyup', e => { keys[e.code] = false; });

// ---- Orbit Camera State ----
let camTheta = 0;           // horizontal orbit angle (0 = behind player looking +X)
let camPhi = 0.45;          // vertical angle above horizontal (rad), clamped
let camDist = 20;           // distance from player
let isDragging = false;
let lastMouseX = 0, lastMouseY = 0;

renderer.domElement.addEventListener('mousedown', e => {
    isDragging = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    renderer.domElement.style.cursor = 'grabbing';
});
window.addEventListener('mouseup', () => {
    isDragging = false;
    renderer.domElement.style.cursor = 'grab';
});
window.addEventListener('mousemove', e => {
    if (!isDragging) return;
    const dx = e.clientX - lastMouseX;
    const dy = e.clientY - lastMouseY;
    camTheta -= dx * 0.006;
    camPhi = Math.max(0.05, Math.min(1.35, camPhi + dy * 0.005));
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
});
renderer.domElement.addEventListener('wheel', e => {
    camDist = Math.max(8, Math.min(40, camDist + e.deltaY * 0.02));
    e.preventDefault();
}, { passive: false });
// Touch orbit support
let touchStartX = 0, touchStartY = 0, isTouching = false;
renderer.domElement.addEventListener('touchstart', e => {
    if (e.touches.length === 1) {
        isTouching = true;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
    }
}, { passive: true });
renderer.domElement.addEventListener('touchmove', e => {
    if (!isTouching || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - touchStartX;
    const dy = e.touches[0].clientY - touchStartY;
    camTheta -= dx * 0.008;
    camPhi = Math.max(0.05, Math.min(1.35, camPhi + dy * 0.006));
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
}, { passive: true });
renderer.domElement.addEventListener('touchend', () => { isTouching = false; }, { passive: true });
renderer.domElement.style.cursor = 'grab';

// ====================================================================
// 3D COLLISION — Sphere vs Axis-Aligned Bounding Box
// ====================================================================
function resolveSphereAABB(px, py, pz, pr, cx, cy, cz, hw, hh, hd) {
    const closestX = Math.max(cx - hw, Math.min(px, cx + hw));
    const closestY = Math.max(cy - hh, Math.min(py, cy + hh));
    const closestZ = Math.max(cz - hd, Math.min(pz, cz + hd));
    const dx = px - closestX, dy = py - closestY, dz = pz - closestZ;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq >= pr * pr) return null;
    const dist = Math.sqrt(distSq);
    if (dist < 0.0001) {
        // Player center is inside the box — push out via shortest axis
        const l = px - (cx - hw), r = (cx + hw) - px;
        const b = py - (cy - hh), t = (cy + hh) - py;
        const back = pz - (cz - hd), front = (cz + hd) - pz;
        const m = Math.min(l, r, b, t, back, front);
        let nx = 0, ny = 0, nz = 0;
        if (m === l) nx = -1;
        else if (m === r) nx = 1;
        else if (m === b) ny = -1;
        else if (m === t) ny = 1;
        else if (m === back) nz = -1;
        else nz = 1;
        return { nx, ny, nz, pen: m + pr };
    }
    return { nx: dx / dist, ny: dy / dist, nz: dz / dist, pen: pr - dist };
}

// ====================================================================
// LEVEL BUILDER
// ====================================================================
function disposeLevel() {
    levelGroup.traverse(c => {
        if (c.geometry) c.geometry.dispose();
        if (c.material) {
            if (Array.isArray(c.material)) c.material.forEach(m => m.dispose());
            else c.material.dispose();
        }
    });
    scene.remove(levelGroup);
    levelGroup = new THREE.Group();
    scene.add(levelGroup);
    lvlCrystals = []; lvlSpikes = []; lvlPortal = null;
    lvlVibeJamPortals = []; lvlStartPortal = null;
    document.querySelectorAll('.portal-label').forEach(el => el.remove());
    lvlMovingPlats = []; lvlLasers = []; lvlPlatAABBs = [];
    lvlMovingPlats = []; lvlLasers = []; lvlPlatAABBs = []; lvlWalls = [];
}

function buildLevel(n) {
    disposeLevel();
    levelData = getLevel(n);
    const theme = getTheme(n);

    setSkyGradient(theme.bgTop, theme.bgBot);
    hemiLight.color.set(theme.bgTop);

    const platMat = new THREE.MeshStandardMaterial({ color: theme.plat, flatShading: true, roughness: 0.75, metalness: 0.05 });
    const platTopMat = new THREE.MeshStandardMaterial({ color: theme.accent, flatShading: true, roughness: 0.6, metalness: 0.1 });

    // Static Platforms
    for (const p of levelData.platforms) {
        const g = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, PLAT_DEPTH), platMat.clone());
        body.castShadow = true; body.receiveShadow = true;
        g.add(body);
        const topStripe = new THREE.Mesh(new THREE.BoxGeometry(p.w - 0.1, 0.08, PLAT_DEPTH - 0.1), platTopMat.clone());
        topStripe.position.y = p.h / 2 + 0.04;
        g.add(topStripe);

        // Edge lines for depth visibility
        const edgeMat = new THREE.MeshStandardMaterial({ color: theme.accent, emissive: theme.accent, emissiveIntensity: 0.2, flatShading: true });
        const edgeFront = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, 0.08), edgeMat);
        edgeFront.position.z = PLAT_DEPTH / 2;
        g.add(edgeFront);
        const edgeBack = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, 0.08), edgeMat.clone());
        edgeBack.position.z = -PLAT_DEPTH / 2;
        g.add(edgeBack);

        g.position.set(p.x, p.y, 0);
        levelGroup.add(g);
        lvlPlatAABBs.push({ cx: p.x, cy: p.y, cz: 0, hw: p.w / 2, hh: p.h / 2, hd: PLAT_DEPTH / 2, isStatic: true });
    }

    // Moving Platforms
    for (const mp of levelData.movingPlatforms) {
        const g = new THREE.Group();
        const movMat = new THREE.MeshStandardMaterial({ color: theme.accent, flatShading: true, emissive: theme.accent, emissiveIntensity: 0.15, roughness: 0.6 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(mp.w, mp.h, PLAT_DEPTH), movMat);
        body.castShadow = true; body.receiveShadow = true;
        g.add(body);
        g.position.set(mp.x, mp.y, 0);
        levelGroup.add(g);
        lvlMovingPlats.push({
            x: mp.x, baseY: mp.y, y: mp.y, z: 0, w: mp.w, h: mp.h,
            mesh: g, axis: mp.axis, amp: mp.amp, spd: mp.spd, lastY: mp.y,
        });
    }

    // Crystals — position at z from level data
    const crystalMat = new THREE.MeshStandardMaterial({ color: 0xFFB800, emissive: 0xFF8C00, emissiveIntensity: 0.6, flatShading: true, metalness: 0.4, roughness: 0.3 });
    for (const c of levelData.crystals) {
        const cz = c.z || 0;
        const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 0), crystalMat.clone());
        mesh.position.set(c.x, c.y, cz);
        mesh.castShadow = true;
        levelGroup.add(mesh);
        const light = new THREE.PointLight(0xFFB800, 0.5, 5);
        light.position.set(c.x, c.y, cz);
        levelGroup.add(light);
        lvlCrystals.push({ x: c.x, y: c.y, z: cz, collected: false, mesh, light });
    }

    // Spikes / Hazards — position at z from level data
    const hazardMat = new THREE.MeshStandardMaterial({ color: 0xFF4757, emissive: 0xCC2233, emissiveIntensity: 0.5, flatShading: true, roughness: 0.5 });
    for (const s of levelData.spikes) {
        const sz = s.z || 0;
        const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), hazardMat.clone());
        mesh.position.set(s.x, s.y, sz);
        mesh.castShadow = true;
        levelGroup.add(mesh);
        lvlSpikes.push({ x: s.x, y: s.y, z: sz, mesh });
    }

    // Walls — 3D box obstacles
    const wallMat = new THREE.MeshStandardMaterial({
        color: WALL_COLOR, flatShading: true, roughness: 0.9, metalness: 0.05,
    });
    const wallAccentMat = new THREE.MeshStandardMaterial({
        color: 0xFF6B6B, emissive: 0xFF4444, emissiveIntensity: 0.3, flatShading: true,
    });
    const wallsData = levelData.walls || [];
    for (const w of wallsData) {
        const g = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(w.w, w.h, w.d), wallMat.clone());
        body.castShadow = true; body.receiveShadow = true;
        g.add(body);
        // Warning stripe on top
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(w.w + 0.05, 0.06, w.d + 0.05), wallAccentMat.clone());
        stripe.position.y = w.h / 2 + 0.03;
        g.add(stripe);
        g.position.set(w.x, w.y, w.z);
        levelGroup.add(g);
        lvlWalls.push({ cx: w.x, cy: w.y, cz: w.z, hw: w.w / 2, hh: w.h / 2, hd: w.d / 2 });
    }

    // Lasers — now span full Z depth as a plane instead of thin line
    for (const l of levelData.lasers) {
        const h = l.y2 - l.y1;
        const mesh = new THREE.Mesh(
            new THREE.BoxGeometry(0.15, h, PLAT_DEPTH * 0.8),
            new THREE.MeshBasicMaterial({ color: 0xFF0000, transparent: true, opacity: 0.6 })
        );
        mesh.position.set(l.x, l.y1 + h / 2, 0);
        levelGroup.add(mesh);
        const light = new THREE.PointLight(0xFF0000, 0.6, 8);
        light.position.set(l.x, l.y1 + h / 2, 0);
        levelGroup.add(light);
        lvlLasers.push({ x: l.x, y1: l.y1, y2: l.y2, on: l.on, off: l.off, phase: l.phase || 0, mesh, light, isOn: true });
    }

    // Portal — position at z from level data
    const pz = levelData.portal.z || 0;
    const portalMat = new THREE.MeshStandardMaterial({ color: 0x666666, emissive: 0x333333, emissiveIntensity: 0.3, flatShading: true, transparent: true, opacity: 0.7 });
    const portalMesh = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.18, 8, 20), portalMat);
    portalMesh.position.set(levelData.portal.x, levelData.portal.y, pz);
    levelGroup.add(portalMesh);
    const portalLight = new THREE.PointLight(0x7C3AED, 0.3, 8);
    portalLight.position.set(levelData.portal.x, levelData.portal.y, pz);
    levelGroup.add(portalLight);
    lvlPortal = { x: levelData.portal.x, y: levelData.portal.y, z: pz, mesh: portalMesh, light: portalLight, active: false };

    // Vibe Jam Exit Portals (Forward to other games)
    const vjPositions = [
        { x: levelData.spawn.x - 2.8, y: levelData.spawn.y, label: "Vibe Jam Portal" } 
    ];

    for (const pos of vjPositions) {
        const vjMat = new THREE.MeshStandardMaterial({ 
            color: 0xFFD700, emissive: 0xFFD700, emissiveIntensity: 0.8, 
            flatShading: true, transparent: true, opacity: 0.8 
        });
        const vjMesh = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.22, 12, 32), vjMat);
        vjMesh.position.set(pos.x, pos.y, 0);
        levelGroup.add(vjMesh);
        const vjLight = new THREE.PointLight(0xFFD700, 1.2, 12);
        vjLight.position.set(pos.x, pos.y, 2);
        levelGroup.add(vjLight);
        lvlVibeJamPortals.push({ x: pos.x, y: pos.y, mesh: vjMesh, light: vjLight, label: createPortalLabel(pos.label, pos.x, pos.y, true) });
    }

    // Start Portal (Return to previous game) - If from portal
    if (isFromPortal) {
        const startX = levelData.spawn.x - 1.2; 
        const startY = levelData.spawn.y;
        const sPortalMat = new THREE.MeshStandardMaterial({ 
            color: 0x00E5C8, emissive: 0x00E5C8, emissiveIntensity: 0.8, 
            flatShading: true, transparent: true, opacity: 0.7 
        });
        const sPortalMesh = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.22, 12, 32), sPortalMat);
        sPortalMesh.position.set(startX, startY, 0);
        levelGroup.add(sPortalMesh);
        const sPortalLight = new THREE.PointLight(0x00E5C8, 1.0, 12);
        sPortalLight.position.set(startX, startY, 2);
        levelGroup.add(sPortalLight);
        lvlStartPortal = { x: startX, y: startY, mesh: sPortalMesh, light: sPortalLight, label: createPortalLabel("Return Portal", startX, startY, false) };
        startPortalCooldown = 2.0; 
    }

    // Reset player
    player.x = levelData.spawn.x;
    player.y = levelData.spawn.y;
    player.z = levelData.spawn.z || 0;
    player.vx = 0; player.vy = 0; player.vz = 0;
    player.gravDir = -1;
    player.grounded = false;
    player.flipCooldown = 0;
    player.flipTarget = 0;
    player.invulnTime = 0;
    player.groundedOnMoving = null;

    collectedCount = 0;
    totalCrystals = lvlCrystals.length;
    levelStartTime = performance.now() / 1000;
}

// ====================================================================
// GAME FLOW
// ====================================================================
function startGame() {
    audio.init();
    currentLevel = 0;
    score = 0;
    player.lives = 3;
    beginLevel(currentLevel);
}

function beginLevel(n) {
    currentLevel = n;
    buildLevel(n);
    els.introNum.textContent = n + 1;
    els.introName.textContent = levelData.name;
    showScreen(State.INTRO);
    introTimer = 1.5;
    tutorialShown = false;
    // Reset camera to default orbit
    camTheta = 0; camPhi = 0.45; camDist = 20;
    createBackgroundDecorations();
}

function nextLevel() {
    player.lives = 3;
    beginLevel(currentLevel + 1);
}

function retryLevel() {
    player.lives = 3;
    score = Math.max(0, score - 500);
    beginLevel(currentLevel);
}

function playerHit() {
    if (player.invulnTime > 0) return;
    player.lives--;
    audio.hit();
    startShake(0.4, 0.3);
    els.flash.classList.add('show');
    setTimeout(() => els.flash.classList.remove('show'), 180);
    particles.burst(player.x, player.y, player.z, 0xFF4757, 25, 6, 0.6);

    if (player.lives <= 0) {
        showScreen(State.GAMEOVER);
        return;
    }
    // Respawn
    player.x = levelData.spawn.x;
    player.y = levelData.spawn.y;
    player.z = levelData.spawn.z || 0;
    player.vx = 0; player.vy = 0; player.vz = 0;
    player.gravDir = -1;
    player.flipTarget = 0;
    player.grounded = false;
    player.invulnTime = 1.5;
    // Reset camera orbit on death
    camTheta = 0; camPhi = 0.45; camDist = 20;
}

function levelComplete() {
    audio.complete();
    particles.burst(player.x, player.y, player.z, 0x7C3AED, 40, 8, 1.0);
    particles.burst(player.x, player.y, player.z, 0xFFB800, 30, 6, 0.8);

    const timeElapsed = performance.now() / 1000 - levelStartTime;
    const livesBonus = player.lives * 100;
    const timeBonus = timeElapsed < 30 ? 300 : (timeElapsed < 60 ? 150 : 0);
    const levelScore = totalCrystals * 100 + 500 + livesBonus + timeBonus;
    score += levelScore;

    let stars = 1;
    if (player.lives >= 2) stars = 2;
    if (player.lives >= 3 && timeElapsed < 30) stars = 3;

    const starStr = Array.from({ length: 3 }, (_, i) => `<span>${i < stars ? '⭐' : '☆'}</span>`).join('');
    els.lcStars.innerHTML = starStr;
    els.lcScore.textContent = `Score: +${levelScore}`;
    els.lcBonus.textContent = `Time: ${timeElapsed.toFixed(1)}s · Lives: ${player.lives}/3`;

    const highLvl = parseInt(localStorage.getItem('gr_highLevel') || '0');
    if (currentLevel + 1 > highLvl) localStorage.setItem('gr_highLevel', (currentLevel + 1).toString());
    const highScore = parseInt(localStorage.getItem('gr_highScore') || '0');
    if (score > highScore) localStorage.setItem('gr_highScore', score.toString());

    showScreen(State.COMPLETE);
}

// ====================================================================
// GAME UPDATE — runs at fixed timestep
// ====================================================================
function gameUpdate(dt) {
    gameTime += dt;

    if (gameState === State.INTRO) {
        introTimer -= dt;
        if (introTimer <= 0) {
            showScreen(State.PLAYING);
            if (levelData.tutorial && !tutorialShown) showTutorial(levelData.tutorial);
        }
        // Smooth camera to spawn during intro — uses orbit parameters
        const introGravSign = player.gravDir < 0 ? 1 : -1;
        const iRelX = -camDist * Math.cos(camPhi) * Math.cos(camTheta);
        const iRelZ = -camDist * Math.cos(camPhi) * Math.sin(camTheta);
        const iRelY = camDist * Math.sin(camPhi) * introGravSign;
        camera.position.x += (player.x + iRelX - camera.position.x) * 0.05;
        camera.position.y += (player.y + iRelY - camera.position.y) * 0.05;
        camera.position.z += (player.z + iRelZ - camera.position.z) * 0.05;
        camera.lookAt(player.x, player.y, player.z);
        return;
    }

    if (gameState !== State.PLAYING) return;

    // Tutorial auto-dismiss
    if (tutorialShown) {
        tutorialTimer += dt;
        const hasMoved = Math.abs(player.vx) > 1 || Math.abs(player.vz) > 1;
        if (tutorialTimer > 4 || (tutorialTimer > 1.5 && hasMoved)) {
            els.tutorial.classList.remove('show');
        }
    }

    // Player invulnerability
    if (player.invulnTime > 0) {
        player.invulnTime -= dt;
        playerGroup.visible = Math.sin(player.invulnTime * 20) > 0;
    } else {
        playerGroup.visible = true;
    }

    // Flip cooldown
    if (player.flipCooldown > 0) player.flipCooldown -= dt;

    // ---- 3D Input (camera-relative) ----
    const moveForward = keys['ArrowUp'] || keys['KeyW'];
    const moveBack = keys['ArrowDown'] || keys['KeyS'];
    const moveLeft = keys['ArrowLeft'] || keys['KeyA'];
    const moveRight = keys['ArrowRight'] || keys['KeyD'];
    const doFlip = keys['Space'];

    // Compute camera-relative forward and right vectors on the XZ plane
    const fwdX = Math.cos(camTheta);    // direction camera is looking in X
    const fwdZ = Math.sin(camTheta);    // direction camera is looking in Z
    const rightX = -fwdZ;               // perpendicular right
    const rightZ = fwdX;

    // Build input direction from keys
    let inputX = 0, inputZ = 0;
    if (moveForward)  { inputX += fwdX; inputZ += fwdZ; }
    if (moveBack)     { inputX -= fwdX; inputZ -= fwdZ; }
    if (moveLeft)     { inputX -= rightX; inputZ -= rightZ; }
    if (moveRight)    { inputX += rightX; inputZ += rightZ; }

    const inputLen = Math.sqrt(inputX * inputX + inputZ * inputZ);
    if (inputLen > 0.001) {
        // Normalize then accelerate
        const nx = inputX / inputLen, nz = inputZ / inputLen;
        player.vx += nx * ACCEL * dt;
        player.vz += nz * ACCEL * dt;
        // Clamp horizontal speed
        const hSpeed = Math.sqrt(player.vx * player.vx + player.vz * player.vz);
        if (hSpeed > MOVE_SPEED) {
            player.vx *= MOVE_SPEED / hSpeed;
            player.vz *= MOVE_SPEED / hSpeed;
        }
    } else {
        // Decelerate both axes
        if (player.vx > 0) player.vx = Math.max(0, player.vx - DECEL * dt);
        else player.vx = Math.min(0, player.vx + DECEL * dt);
        if (player.vz > 0) player.vz = Math.max(0, player.vz - DECEL * dt);
        else player.vz = Math.min(0, player.vz + DECEL * dt);
    }

    // Gravity flip — Space only
    if (doFlip && player.grounded && player.flipCooldown <= 0) {
        player.gravDir *= -1;
        player.flipTarget = player.gravDir < 0 ? 0 : Math.PI;
        player.vy = player.gravDir * 4;
        player.grounded = false;
        player.flipCooldown = FLIP_COOLDOWN;
        player.groundedOnMoving = null;
        audio.flip();
        particles.burst(player.x, player.y, player.z, 0x00E5C8, 12, 4, 0.4);
        keys['Space'] = false;
    }

    // Gravity
    player.vy += GRAVITY * player.gravDir * dt;
    if (Math.abs(player.vy) > 22) player.vy = 22 * Math.sign(player.vy);

    // Moving platform velocity transfer
    let movingDeltaY = 0;
    if (player.groundedOnMoving !== null && player.groundedOnMoving < lvlMovingPlats.length) {
        const mp = lvlMovingPlats[player.groundedOnMoving];
        movingDeltaY = mp.y - mp.lastY;
    }

    // Position update
    player.x += player.vx * dt;
    player.y += player.vy * dt + movingDeltaY;
    player.z += player.vz * dt;

    // Update moving platforms
    for (let i = 0; i < lvlMovingPlats.length; i++) {
        const mp = lvlMovingPlats[i];
        mp.lastY = mp.y;
        mp.y = mp.baseY + Math.sin(gameTime * mp.spd) * mp.amp;
        mp.mesh.position.y = mp.y;
    }

    // ---- 3D Collision Detection ----
    player.grounded = false;
    player.groundedOnMoving = null;

    // Static platforms
    for (const aabb of lvlPlatAABBs) {
        const col = resolveSphereAABB(player.x, player.y, player.z, P_RADIUS,
            aabb.cx, aabb.cy, aabb.cz, aabb.hw, aabb.hh, aabb.hd);
        if (col) {
            player.x += col.nx * col.pen;
            player.y += col.ny * col.pen;
            player.z += col.nz * col.pen;
            const dot = player.vx * col.nx + player.vy * col.ny + player.vz * col.nz;
            if (dot < 0) {
                player.vx -= dot * col.nx;
                player.vy -= dot * col.ny;
                player.vz -= dot * col.nz;
            }
            if (col.ny > 0.5 && player.gravDir < 0) player.grounded = true;
            if (col.ny < -0.5 && player.gravDir > 0) player.grounded = true;
        }
    }

    // Moving platforms
    for (let i = 0; i < lvlMovingPlats.length; i++) {
        const mp = lvlMovingPlats[i];
        const col = resolveSphereAABB(player.x, player.y, player.z, P_RADIUS,
            mp.x, mp.y, 0, mp.w / 2, mp.h / 2, PLAT_DEPTH / 2);
        if (col) {
            player.x += col.nx * col.pen;
            player.y += col.ny * col.pen;
            player.z += col.nz * col.pen;
            const dot = player.vx * col.nx + player.vy * col.ny + player.vz * col.nz;
            if (dot < 0) {
                player.vx -= dot * col.nx;
                player.vy -= dot * col.ny;
                player.vz -= dot * col.nz;
            }
            if (col.ny > 0.5 && player.gravDir < 0) { player.grounded = true; player.groundedOnMoving = i; }
            if (col.ny < -0.5 && player.gravDir > 0) { player.grounded = true; player.groundedOnMoving = i; }
        }
    }

    // Wall obstacles
    for (const w of lvlWalls) {
        const col = resolveSphereAABB(player.x, player.y, player.z, P_RADIUS,
            w.cx, w.cy, w.cz, w.hw, w.hh, w.hd);
        if (col) {
            player.x += col.nx * col.pen;
            player.y += col.ny * col.pen;
            player.z += col.nz * col.pen;
            const dot = player.vx * col.nx + player.vy * col.ny + player.vz * col.nz;
            if (dot < 0) {
                player.vx -= dot * col.nx;
                player.vy -= dot * col.ny;
                player.vz -= dot * col.nz;
            }
            // Walls don't ground the player
        }
    }

    // Crystal collection — 3D distance
    for (const c of lvlCrystals) {
        if (c.collected) continue;
        const dx = player.x - c.x, dy = player.y - c.y, dz = player.z - c.z;
        if (dx * dx + dy * dy + dz * dz < CRYSTAL_R * CRYSTAL_R) {
            c.collected = true;
            collectedCount++;
            score += 100;
            c.mesh.visible = false;
            c.light.intensity = 0;
            audio.collect();
            particles.burst(c.x, c.y, c.z, 0xFFB800, 20, 5, 0.6);
            floatText('+100', c.x, c.y + 0.5, c.z, '#FFB800');
        }
    }

    // Hazard collision — 3D distance
    for (const s of lvlSpikes) {
        const dx = player.x - s.x, dy = player.y - s.y, dz = player.z - s.z;
        if (dx * dx + dy * dy + dz * dz < HAZARD_R * HAZARD_R) {
            playerHit();
            break;
        }
    }

    // Laser collision — lasers now span full Z depth
    for (const l of lvlLasers) {
        if (!l.isOn) continue;
        if (Math.abs(player.x - l.x) < P_RADIUS + 0.12 &&
            player.y > l.y1 - P_RADIUS && player.y < l.y2 + P_RADIUS) {
            playerHit();
            break;
        }
    }

    // Death boundaries — Y and Z
    if (player.y < DEATH_Y_MIN || player.y > DEATH_Y_MAX) {
        playerHit();
    }
    if (Math.abs(player.z) > DEATH_Z_MAX) {
        playerHit();
    }

    // Portal check — 3D distance
    const allCollected = lvlCrystals.every(c => c.collected);
    lvlPortal.active = allCollected;
    if (allCollected) {
        const dx = player.x - lvlPortal.x, dy = player.y - lvlPortal.y, dz = player.z - lvlPortal.z;
        if (dx * dx + dy * dy + dz * dz < PORTAL_R * PORTAL_R) {
            levelComplete();
        }
    }

    // Vibe Jam Exit Portals collision
    for (const vp of lvlVibeJamPortals) {
        const dx = player.x - vp.x, dy = player.y - vp.y;
        if (dx * dx + dy * dy < PORTAL_R * PORTAL_R * 1.5) {
            redirectToVibeJam();
        }
    }

    // Start Portal collision
    if (lvlStartPortal && startPortalCooldown <= 0) {
        const dx = player.x - lvlStartPortal.x, dy = player.y - lvlStartPortal.y;
        if (dx * dx + dy * dy < PORTAL_R * PORTAL_R * 1.5) {
            if (prevRef) window.location.href = prevRef;
        }
    }
    if (startPortalCooldown > 0) startPortalCooldown -= dt;

    // ---- Visual Updates ----

    // Player mesh — 3D position
    playerGroup.position.set(player.x, player.y, player.z);

    // Flip rotation (around X axis for the behind-camera view)
    let flipDiff = player.flipTarget - playerGroup.rotation.x;
    while (flipDiff > Math.PI) flipDiff -= Math.PI * 2;
    while (flipDiff < -Math.PI) flipDiff += Math.PI * 2;
    playerGroup.rotation.x += flipDiff * 0.18;

    // Eye direction — shift pupils toward movement direction
    const eyeShiftX = player.vx > 1 ? 0.04 : player.vx < -1 ? -0.04 : 0;
    const eyeShiftZ = player.vz > 1 ? 0.04 : player.vz < -1 ? -0.04 : 0;
    pupilL.position.x = 0.5 + eyeShiftX;
    pupilR.position.x = 0.5 + eyeShiftX;
    pupilL.position.z = -0.16 + eyeShiftZ;
    pupilR.position.z = 0.16 + eyeShiftZ;

    // Player trail — 3D
    if (Math.abs(player.vx) > 2 || Math.abs(player.vy) > 3 || Math.abs(player.vz) > 2) {
        particles.trail(player.x, player.y, player.z, 0x00E5C8);
    }

    // Squash/stretch
    const absVY = Math.abs(player.vy);
    const stretchY = 1 + Math.min(absVY * 0.015, 0.3);
    const squashXZ = 1 / Math.sqrt(stretchY);
    playerBody.scale.set(squashXZ, stretchY, squashXZ);

    // ---- Camera Follow (360° orbit, gravity-aware) ----
    // Spherical coordinates around player, Y flips with gravity
    const gravSign = player.gravDir < 0 ? 1 : -1; // +1 = cam above, -1 = cam below
    const relX = -camDist * Math.cos(camPhi) * Math.cos(camTheta);
    const relZ = -camDist * Math.cos(camPhi) * Math.sin(camTheta);
    const relY = camDist * Math.sin(camPhi) * gravSign;
    const camTargetX = player.x + relX;
    const camTargetY = player.y + relY;
    const camTargetZ = player.z + relZ;
    const camSmooth = 1 - Math.exp(-dt * 6);
    camera.position.x += (camTargetX - camera.position.x) * camSmooth;
    camera.position.y += (camTargetY - camera.position.y) * camSmooth;
    camera.position.z += (camTargetZ - camera.position.z) * camSmooth;
    camera.lookAt(player.x, player.y, player.z);

    // Move directional light with player
    dirLight.position.set(player.x + 20, 35, player.z + 15);
    dirLight.target.position.set(player.x, player.y, player.z);
    dirLight.target.updateMatrixWorld();

    // Screen shake
    if (shakeDur > 0) {
        camera.position.x += (Math.random() - 0.5) * shakeIntensity * 2;
        camera.position.y += (Math.random() - 0.5) * shakeIntensity * 2;
        camera.position.z += (Math.random() - 0.5) * shakeIntensity * 1;
        shakeDur -= dt;
        shakeIntensity *= 0.88;
    }

    // Animate crystals
    for (const c of lvlCrystals) {
        if (!c.collected) {
            c.mesh.rotation.y += 1.8 * dt;
            c.mesh.position.y = c.y + Math.sin(gameTime * 2 + c.x) * 0.2;
        }
    }

    // Animate hazards
    for (const s of lvlSpikes) {
        s.mesh.rotation.y += 2.2 * dt;
        s.mesh.rotation.x += 1.5 * dt;
    }

    // Animate portal
    if (lvlPortal) {
        lvlPortal.mesh.rotation.y += (lvlPortal.active ? 2.5 : 0.8) * dt;
        lvlPortal.mesh.rotation.x += 0.3 * dt;
        const pm = lvlPortal.mesh.material;
        if (lvlPortal.active) {
            pm.color.set(0x7C3AED);
            pm.emissive.set(0x7C3AED);
            pm.emissiveIntensity = 0.8 + Math.sin(gameTime * 4) * 0.3;
            pm.opacity = 0.95;
            lvlPortal.light.intensity = 1.5 + Math.sin(gameTime * 3) * 0.5;
            lvlPortal.light.color.set(0x7C3AED);
            if (Math.random() < 0.4) particles.trail(
                lvlPortal.x + (Math.random()-0.5)*2,
                lvlPortal.y + (Math.random()-0.5)*2,
                lvlPortal.z + (Math.random()-0.5)*2,
                0x7C3AED
            );
        } else {
            pm.color.set(0x666666);
            pm.emissive.set(0x333333);
            pm.emissiveIntensity = 0.2;
            pm.opacity = 0.5;
            lvlPortal.light.intensity = 0.2;
        }
    }

    // Animate Vibe Jam Portals
    for (const vp of lvlVibeJamPortals) {
        vp.mesh.rotation.y += 3.5 * dt;
        vp.mesh.rotation.z += 1.2 * dt;
        vp.light.intensity = 1.2 + Math.sin(gameTime * 5) * 0.4;
        updatePortalLabel(vp.label, vp.x, vp.y);
    }

    // Animate Start Portal
    if (lvlStartPortal) {
        lvlStartPortal.mesh.rotation.y -= 3.0 * dt;
        lvlStartPortal.mesh.rotation.x += 0.8 * dt;
        lvlStartPortal.light.intensity = 1.0 + Math.sin(gameTime * 4) * 0.3;
        updatePortalLabel(lvlStartPortal.label, lvlStartPortal.x, lvlStartPortal.y);
    }

    // Laser toggle
    for (const l of lvlLasers) {
        const cycle = l.on + l.off;
        const t = (gameTime + l.phase) % cycle;
        l.isOn = t < l.on;
        const flickering = l.isOn ? (l.on - t < 0.3) : (t - l.on > l.off - 0.3);

        if (l.isOn) {
            l.mesh.visible = !flickering || Math.sin(gameTime * 35) > 0;
            l.mesh.material.opacity = flickering ? 0.3 : 0.6;
            l.light.intensity = flickering ? 0.3 : 0.6;
        } else {
            l.mesh.visible = flickering && Math.sin(gameTime * 35) > 0;
            l.light.intensity = flickering ? 0.15 : 0;
        }
    }

    // Background decorations
    for (const d of bgDecorations) {
        d.mesh.rotation.x += d.rx * dt;
        d.mesh.rotation.y += d.ry * dt;
    }

    updateHUD();
}

// ====================================================================
// RENDER LOOP
// ====================================================================
let lastTime = 0;
let accumulator = 0;

function animate(timestamp) {
    requestAnimationFrame(animate);
    const dt = Math.min((timestamp - lastTime) / 1000, 0.1);
    lastTime = timestamp;
    accumulator += dt;

    while (accumulator >= FIXED_DT) {
        gameUpdate(FIXED_DT);
        accumulator -= FIXED_DT;
    }

    particles.update(dt);
    renderer.render(scene, camera);
}

// ====================================================================
// INIT
// ====================================================================
// Add dirLight.target to scene so it can be updated dynamically
scene.add(dirLight.target);

const savedHigh = localStorage.getItem('gr_highLevel');
const savedScore = localStorage.getItem('gr_highScore');
if (savedHigh || savedScore) {
    els.highInfo.textContent = `Best: Level ${savedHigh || 1} · Score ${savedScore || 0}`;
}

// ---- Portal Helpers ----
function createPortalLabel(text, x, y, isVibe) {
    const el = document.createElement('div');
    el.className = 'portal-label' + (isVibe ? ' vibe-jam' : '');
    el.textContent = text;
    document.body.appendChild(el);
    return el;
}

function updatePortalLabel(el, worldX, worldY) {
    const v = new THREE.Vector3(worldX, worldY + 2, 0).project(camera);
    const x = (v.x * 0.5 + 0.5) * innerWidth;
    const y = (-v.y * 0.5 + 0.5) * innerHeight;
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    // Hide if behind camera or too far off screen
    const off = 100;
    if (v.z > 1 || x < -off || x > innerWidth + off || y < -off || y > innerHeight + off) {
        el.style.display = 'none';
    } else {
        el.style.display = 'block';
    }
}

function redirectToVibeJam() {
    const ref = window.location.origin + window.location.pathname;
    const params = new URLSearchParams({
        username: playerInfo.username,
        color: playerInfo.color,
        speed: (MOVE_SPEED).toFixed(2),
        ref: ref,
        portal: 'true'
    });
    // Add optional extras
    if (player.lives) params.append('hp', (player.lives / 3 * 100).toFixed(0));
    
    window.location.href = `https://vibejam.cc/portal/2026?${params.toString()}`;
}

if (isFromPortal) {
    startGame();
} else {
    showScreen(State.TITLE);
}

setSkyGradient('#ADE8F4', '#E8DCC8');
buildLevel(0);

requestAnimationFrame(animate);
