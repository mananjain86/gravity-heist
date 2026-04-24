// ====================================================================
// RENDERER — Three.js scene, camera, lighting, particles, player mesh
// ====================================================================

// ---- Scene & Camera ----
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 500);
camera.position.set(0, 10, 28);

const renderer = new THREE.WebGLRenderer({ antialias: !('ontouchstart' in window) });
const _isMobile = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
renderer.setPixelRatio(Math.min(devicePixelRatio, _isMobile ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = _isMobile ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
document.body.appendChild(renderer.domElement);

// ---- Lighting ----
const hemiLight = new THREE.HemisphereLight(0xF0E6D3, 0xB8C8D8, 1.4);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0xFFFFFF, 0.7);
dirLight.position.set(15, 30, 20);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(1024, 1024);
dirLight.shadow.camera.left = -40; dirLight.shadow.camera.right = 40;
dirLight.shadow.camera.top = 25; dirLight.shadow.camera.bottom = -5;
dirLight.shadow.camera.near = 1; dirLight.shadow.camera.far = 80;
scene.add(dirLight);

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
        this.max = _isMobile ? 150 : 350;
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
                vx: Math.cos(a1)*Math.cos(a2)*s, vy: Math.sin(a2)*s, vz: Math.sin(a1)*Math.cos(a2)*s*0.3,
                life, ml: life, r: c.r, g: c.g, b: c.b
            });
            if (this.active.length > this.max) this.active.shift();
        }
    }

    trail(x, y, z, color) {
        const c = new THREE.Color(color);
        this.active.push({
            x: x+(Math.random()-0.5)*0.3, y: y+(Math.random()-0.5)*0.3, z: z+(Math.random()-0.5)*0.2,
            vx:(Math.random()-0.5)*0.8, vy:(Math.random()-0.5)*0.8, vz:0,
            life:0.35, ml:0.35, r:c.r, g:c.g, b:c.b
        });
        if (this.active.length > this.max) this.active.shift();
    }

    update(dt) {
        for (let i = this.active.length - 1; i >= 0; i--) {
            const p = this.active[i];
            p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
            p.vx *= 0.96; p.vy *= 0.96; p.life -= dt;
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

// ---- Background Decorations ----
let bgDecorations = [];

function createBackgroundDecorations() {
    bgDecorations.forEach(d => { scene.remove(d.mesh); d.mesh.geometry.dispose(); d.mesh.material.dispose(); });
    bgDecorations = [];
    const geos = [
        new THREE.IcosahedronGeometry(1.4, 0),
        new THREE.OctahedronGeometry(1.1, 0),
        new THREE.TetrahedronGeometry(1.3, 0),
        new THREE.DodecahedronGeometry(1.0, 0),
    ];
    const decorCount = _isMobile ? 8 : 18;
    for (let i = 0; i < decorCount; i++) {
        const geo = geos[Math.floor(Math.random() * geos.length)];
        const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color().setHSL(Math.random(), 0.25, 0.72),
            flatShading: true, transparent: true, opacity: 0.18,
        });
        const m = new THREE.Mesh(geo, mat);
        m.position.set((Math.random()-0.5)*90, Math.random()*20-2, -12-Math.random()*30);
        m.rotation.set(Math.random()*6, Math.random()*6, Math.random()*6);
        scene.add(m);
        bgDecorations.push({ mesh:m, rx:(Math.random()-0.5)*0.25, ry:(Math.random()-0.5)*0.25 });
    }
}
createBackgroundDecorations();

// ---- Player Mesh ----
const playerGroup = new THREE.Group();
const playerBodyMat = new THREE.MeshStandardMaterial({ color: 0x00E5C8, flatShading: true, roughness: 0.5, metalness: 0.2 });
const playerBody = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), playerBodyMat);
playerBody.castShadow = true;
playerGroup.add(playerBody);

const eyeMat = new THREE.MeshBasicMaterial({ color: 0xFFFFFF });
const pupilMat = new THREE.MeshBasicMaterial({ color: 0x1A1A2E });
const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), eyeMat);
const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), eyeMat);
eyeL.position.set(-0.16, 0.1, 0.42); eyeR.position.set(0.16, 0.1, 0.42);
const pupilL = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), pupilMat);
const pupilR = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), pupilMat);
pupilL.position.set(-0.16, 0.1, 0.5); pupilR.position.set(0.16, 0.1, 0.5);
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
