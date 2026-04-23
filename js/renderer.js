// ====================================================================
// RENDERER — Three.js scene, camera, lighting, particles, player mesh
// ====================================================================

// ---- Scene & Camera ----
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 500);
// Start behind and above — trailing third-person view
camera.position.set(-15, 12, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
document.body.appendChild(renderer.domElement);

// ---- Lighting ----
const hemiLight = new THREE.HemisphereLight(0xF0E6D3, 0xB8C8D8, 1.5);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0xFFFFFF, 0.8);
dirLight.position.set(20, 35, 15);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(2048, 2048);
// Wider frustum for the wider 3D platforms
dirLight.shadow.camera.left = -50; dirLight.shadow.camera.right = 50;
dirLight.shadow.camera.top = 30; dirLight.shadow.camera.bottom = -10;
dirLight.shadow.camera.near = 1; dirLight.shadow.camera.far = 100;
scene.add(dirLight);

// Fill light from the front so the player-facing side isn't too dark
const fillLight = new THREE.DirectionalLight(0xE8E0D0, 0.3);
fillLight.position.set(-10, 5, -10);
scene.add(fillLight);

// ---- Sky Gradient ----
function setSkyGradient(topColor, botColor) {
    const c = document.createElement('canvas');
    c.width = 2; c.height = 256;
    const ctx = c.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, topColor); grad.addColorStop(1, botColor);
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 2, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    scene.background = tex;
}

// ---- Particle System ----
class Particles {
    constructor() {
        this.max = 350;
        this.active = [];
        this.pos = new Float32Array(this.max * 3);
        this.col = new Float32Array(this.max * 3);
        this.geo = new THREE.BufferGeometry();
        this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
        this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
        this.mesh = new THREE.Points(this.geo, new THREE.PointsMaterial({
            size: 0.35, vertexColors: true, transparent: true,
            blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, opacity: 0.9,
        }));
        scene.add(this.mesh);
    }

    burst(x, y, z, color, count = 18, speed = 5, life = 0.7) {
        const c = new THREE.Color(color);
        for (let i = 0; i < count; i++) {
            const a1 = Math.random() * Math.PI * 2, a2 = Math.random() * Math.PI - Math.PI / 2;
            const s = speed * (0.4 + Math.random() * 0.6);
            this.active.push({
                x, y, z,
                vx: Math.cos(a1)*Math.cos(a2)*s, vy: Math.sin(a2)*s, vz: Math.sin(a1)*Math.cos(a2)*s*0.5,
                life, ml: life, r: c.r, g: c.g, b: c.b
            });
            if (this.active.length > this.max) this.active.shift();
        }
    }

    trail(x, y, z, color) {
        const c = new THREE.Color(color);
        this.active.push({
            x: x+(Math.random()-0.5)*0.3, y: y+(Math.random()-0.5)*0.3, z: z+(Math.random()-0.5)*0.3,
            vx:(Math.random()-0.5)*0.8, vy:(Math.random()-0.5)*0.8, vz:(Math.random()-0.5)*0.8,
            life:0.35, ml:0.35, r:c.r, g:c.g, b:c.b
        });
        if (this.active.length > this.max) this.active.shift();
    }

    update(dt) {
        for (let i = this.active.length - 1; i >= 0; i--) {
            const p = this.active[i];
            p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
            p.vx *= 0.96; p.vy *= 0.96; p.vz *= 0.96; p.life -= dt;
            if (p.life <= 0) this.active.splice(i, 1);
        }
        for (let i = 0; i < this.max; i++) {
            if (i < this.active.length) {
                const p = this.active[i];
                const t = Math.max(0, p.life / p.ml);
                this.pos[i*3] = p.x; this.pos[i*3+1] = p.y; this.pos[i*3+2] = p.z;
                this.col[i*3] = p.r*t; this.col[i*3+1] = p.g*t; this.col[i*3+2] = p.b*t;
            } else {
                this.pos[i*3+1] = -999;
                this.col[i*3] = this.col[i*3+1] = this.col[i*3+2] = 0;
            }
        }
        this.geo.attributes.position.needsUpdate = true;
        this.geo.attributes.color.needsUpdate = true;
    }
}
const particles = new Particles();

// ---- Background Environment ----
let bgDecorations = [];
let bgStatic = []; // persistent scene elements (ground, pillars)

function clearBgStatic() {
    bgStatic.forEach(m => { scene.remove(m); if (m.geometry) m.geometry.dispose(); if (m.material) m.material.dispose(); });
    bgStatic = [];
}

function createBackgroundDecorations() {
    // Clear rotating decorations
    bgDecorations.forEach(d => { scene.remove(d.mesh); d.mesh.geometry.dispose(); d.mesh.material.dispose(); });
    bgDecorations = [];
    clearBgStatic();

    // ---- 1. Ground Grid Plane ----
    const gridCanvas = document.createElement('canvas');
    gridCanvas.width = 512; gridCanvas.height = 512;
    const gctx = gridCanvas.getContext('2d');
    gctx.fillStyle = 'rgba(200,190,175,0.3)';
    gctx.fillRect(0, 0, 512, 512);
    gctx.strokeStyle = 'rgba(160,150,130,0.25)';
    gctx.lineWidth = 1;
    for (let i = 0; i <= 512; i += 32) {
        gctx.beginPath(); gctx.moveTo(i, 0); gctx.lineTo(i, 512); gctx.stroke();
        gctx.beginPath(); gctx.moveTo(0, i); gctx.lineTo(512, i); gctx.stroke();
    }
    const gridTex = new THREE.CanvasTexture(gridCanvas);
    gridTex.wrapS = gridTex.wrapT = THREE.RepeatWrapping;
    gridTex.repeat.set(12, 12);
    const groundPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(400, 200),
        new THREE.MeshStandardMaterial({ map: gridTex, transparent: true, opacity: 0.4, roughness: 1, side: THREE.DoubleSide })
    );
    groundPlane.rotation.x = -Math.PI / 2;
    groundPlane.position.set(0, -2.5, 0);
    groundPlane.receiveShadow = true;
    scene.add(groundPlane);
    bgStatic.push(groundPlane);

    // ---- 2. Distant Pillars/Towers ----
    for (let i = 0; i < 16; i++) {
        const h = 8 + Math.random() * 20;
        const geo = new THREE.CylinderGeometry(0.5 + Math.random() * 0.4, 0.7 + Math.random() * 0.5, h, 6);
        const hue = Math.random();
        const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color().setHSL(hue, 0.15, 0.55),
            flatShading: true, transparent: true, opacity: 0.25 + Math.random() * 0.1,
            roughness: 0.9,
        });
        const pillar = new THREE.Mesh(geo, mat);
        const side = i < 8 ? 1 : -1;
        pillar.position.set(
            -60 + Math.random() * 160,
            h / 2 - 2,
            side * (15 + Math.random() * 35)
        );
        pillar.castShadow = false;
        scene.add(pillar);
        bgStatic.push(pillar);

        // Glowing cap on top
        const capMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color().setHSL(hue, 0.5, 0.7),
            emissive: new THREE.Color().setHSL(hue, 0.6, 0.5),
            emissiveIntensity: 0.5, flatShading: true, transparent: true, opacity: 0.35,
        });
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.6 + Math.random() * 0.3, 6, 6), capMat);
        cap.position.set(pillar.position.x, pillar.position.y + h / 2, pillar.position.z);
        scene.add(cap);
        bgStatic.push(cap);
    }

    // ---- 3. Floating Rings (TorusGeometry) ----
    for (let i = 0; i < 10; i++) {
        const ringGeo = new THREE.TorusGeometry(1.5 + Math.random() * 2, 0.08 + Math.random() * 0.12, 8, 24);
        const hue = Math.random();
        const ringMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color().setHSL(hue, 0.5, 0.65),
            emissive: new THREE.Color().setHSL(hue, 0.6, 0.4),
            emissiveIntensity: 0.4,
            flatShading: true, transparent: true, opacity: 0.25,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(
            -40 + Math.random() * 100,
            2 + Math.random() * 14,
            (Math.random() - 0.5) * 60
        );
        ring.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
        scene.add(ring);
        bgDecorations.push({
            mesh: ring,
            rx: (Math.random() - 0.5) * 0.3,
            ry: (Math.random() - 0.5) * 0.4,
        });
    }

    // ---- 4. Floating Gem Shapes (larger, more colorful) ----
    const geos = [
        new THREE.IcosahedronGeometry(1.8, 0),
        new THREE.OctahedronGeometry(1.5, 0),
        new THREE.DodecahedronGeometry(1.4, 0),
    ];
    for (let i = 0; i < 18; i++) {
        const geo = geos[Math.floor(Math.random() * geos.length)];
        const hue = Math.random();
        const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color().setHSL(hue, 0.35, 0.7),
            emissive: new THREE.Color().setHSL(hue, 0.3, 0.3),
            emissiveIntensity: 0.2,
            flatShading: true, transparent: true, opacity: 0.2,
        });
        const m = new THREE.Mesh(geo, mat);
        const angle = Math.random() * Math.PI * 2;
        const dist = 18 + Math.random() * 35;
        m.position.set(
            -30 + Math.random() * 90,
            Math.random() * 22 - 3,
            Math.sin(angle) * dist
        );
        m.rotation.set(Math.random()*6, Math.random()*6, Math.random()*6);
        scene.add(m);
        bgDecorations.push({ mesh: m, rx: (Math.random()-0.5)*0.2, ry: (Math.random()-0.5)*0.25 });
    }

    // ---- 5. Cloud/Nebula Blobs ----
    for (let i = 0; i < 8; i++) {
        const cloudGeo = new THREE.SphereGeometry(3 + Math.random() * 4, 8, 6);
        // Warp vertices for organic cloud shape
        const posArr = cloudGeo.attributes.position.array;
        for (let v = 0; v < posArr.length; v += 3) {
            posArr[v]     *= (0.7 + Math.random() * 0.6);
            posArr[v + 1] *= (0.5 + Math.random() * 0.5);
            posArr[v + 2] *= (0.7 + Math.random() * 0.6);
        }
        cloudGeo.attributes.position.needsUpdate = true;
        cloudGeo.computeVertexNormals();
        const cloudMat = new THREE.MeshStandardMaterial({
            color: 0xFFFFFF,
            flatShading: true, transparent: true, opacity: 0.08 + Math.random() * 0.06,
            roughness: 1, metalness: 0,
        });
        const cloud = new THREE.Mesh(cloudGeo, cloudMat);
        cloud.position.set(
            -50 + Math.random() * 130,
            15 + Math.random() * 15,
            (Math.random() - 0.5) * 70
        );
        scene.add(cloud);
        bgDecorations.push({ mesh: cloud, rx: 0, ry: (Math.random() - 0.5) * 0.03 });
    }
}
createBackgroundDecorations();

// ---- Player Mesh ----
const playerGroup = new THREE.Group();
const playerBodyMat = new THREE.MeshStandardMaterial({ color: 0x00E5C8, flatShading: true, roughness: 0.5, metalness: 0.2 });
const playerBody = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), playerBodyMat);
playerBody.castShadow = true;
playerGroup.add(playerBody);

// Eyes face +X direction (the forward/running direction)
// Camera is behind at -X, so we see the player's back — standard 3D platformer
const eyeMat = new THREE.MeshBasicMaterial({ color: 0xFFFFFF });
const pupilMat = new THREE.MeshBasicMaterial({ color: 0x1A1A2E });
const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), eyeMat);
const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), eyeMat);
eyeL.position.set(0.42, 0.1, -0.16); eyeR.position.set(0.42, 0.1, 0.16);
const pupilL = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), pupilMat);
const pupilR = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), pupilMat);
pupilL.position.set(0.5, 0.1, -0.16); pupilR.position.set(0.5, 0.1, 0.16);
playerGroup.add(eyeL, eyeR, pupilL, pupilR);

const playerGlow = new THREE.PointLight(0x00E5C8, 0.6, 6);
playerGroup.add(playerGlow);
scene.add(playerGroup);

// ---- Resize Handler ----
window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
});
