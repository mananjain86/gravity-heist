# 🎮 GRAVITY RUSH

A fast-paced 3D platformer where you flip gravity to navigate challenging levels. Collect crystals, dodge hazards, and reach the portal!

![Game Preview](https://img.shields.io/badge/Status-Playable-brightgreen) ![Three.js](https://img.shields.io/badge/Three.js-r128-blue) ![Vanilla JS](https://img.shields.io/badge/Vanilla-JavaScript-yellow)

## 🎯 Game Features

- **Gravity Flipping Mechanics** - Switch between floor and ceiling to navigate levels
- **8 Hand-Crafted Levels** - Carefully designed challenges introducing new mechanics
- **Infinite Procedural Levels** - Algorithmically generated levels with increasing difficulty
- **Multiple Hazards** - Spikes, lasers, moving platforms, and death zones
- **Progressive Difficulty** - Smooth difficulty curve from tutorial to expert
- **Score System** - Earn points for crystals, speed, and lives remaining
- **3-Star Rating** - Complete levels with all lives and fast times for perfect scores
- **Vibe Jam Integration** - Portal system for connecting to other games

## 🕹️ Controls

| Key | Action |
|-----|--------|
| `←` `→` or `A` `D` | Move left/right |
| `SPACE` or `↑` or `W` | Flip gravity |

## 🎨 Game Mechanics

### Core Gameplay
- **Gravity Flipping**: Press SPACE while grounded to flip between floor and ceiling
- **Crystal Collection**: Collect all crystals to activate the exit portal
- **Lives System**: Start with 3 lives, lose one when hit by hazards
- **Invulnerability**: Brief invincibility period after taking damage

### Hazards
- **🔺 Spikes**: Floating hazards that damage on contact
- **🔴 Lasers**: Toggle on/off with visual flicker warnings
- **📦 Moving Platforms**: Ride elevators between floor and ceiling
- **💀 Death Zones**: Fall too far and respawn at the start

### Scoring
- **Crystals**: 100 points each
- **Level Complete**: 500 points base
- **Lives Bonus**: 100 points per life remaining
- **Time Bonus**: 300 points (under 30s) or 150 points (under 60s)

## 🏗️ Project Structure

```
gravity-rush/
├── index.html          # Main HTML structure
├── styles.css          # UI styling and animations
├── js/
│   ├── game.js         # Core game logic and state management
│   ├── renderer.js     # Three.js scene, camera, lighting, particles
│   ├── levels.js       # Level data and procedural generator
│   └── audio.js        # Web Audio API sound effects
└── README.md           # This file
```

## 🚀 Getting Started

### Play Online
Simply open `index.html` in a modern web browser. No build process required!

### Local Development
1. Clone the repository
2. Open `index.html` in your browser
3. Start playing!

For development with live reload:
```bash
# Using Python
python -m http.server 8000

# Using Node.js
npx serve

# Using PHP
php -S localhost:8000
```

Then visit `http://localhost:8000`

## 🎮 Level Design

### Hand-Crafted Levels (1-8)
1. **First Steps** - Tutorial level introducing movement and gravity flipping
2. **Vertigo** - Multiple gravity flips with mid-air hazards
3. **Stepping Stones** - Long zigzag path with precise jumps
4. **Hazard Zone** - Introduction to laser mechanics
5. **Moving Day** - Elevator platforms with timing challenges
6. **Light Show** - Multiple lasers with complex patterns
7. **Precision Run** - Narrow platforms with dense hazards
8. **The Gauntlet** - Ultimate challenge combining all mechanics

### Procedural Generation (9+)
Levels 9 and beyond are procedurally generated with:
- Increasing platform count and decreasing width
- More hazards (spikes, lasers, moving platforms)
- Tighter timing windows
- Longer level length
- Difficulty caps at level ~28 for balanced challenge

## 🛠️ Technical Details

### Technologies
- **Three.js r128** - 3D rendering and scene management
- **Vanilla JavaScript** - No framework dependencies
- **Web Audio API** - Procedural sound effects
- **CSS3** - Modern UI with backdrop filters and animations

### Performance
- Fixed timestep physics (60 FPS)
- Particle system with 350 particle budget
- Shadow mapping with PCF soft shadows
- Efficient collision detection with AABB
- Geometry instancing for repeated elements

### Browser Support
- Chrome/Edge 90+
- Firefox 88+
- Safari 14+
- Any browser with WebGL support

## 🎨 Customization

### Themes
Each level has a unique color theme. Modify themes in `js/levels.js`:
```javascript
const LEVEL_THEMES = [
    { bgTop: '#ADE8F4', bgBot: '#E8DCC8', plat: 0x48BFE3, accent: 0x56CFE1 },
    // Add more themes...
];
```

### Physics
Adjust game feel in `js/game.js`:
```javascript
const GRAVITY = 34;        // Gravity strength
const MOVE_SPEED = 9.5;    // Player speed
const FLIP_COOLDOWN = 0.25; // Gravity flip delay
```

### Level Design
Create custom levels in `js/levels.js`:
```javascript
{
    name: "My Level",
    platforms: [{x:0, y:0.5, w:10, h:1}],
    crystals: [{x:0, y:2.5}],
    spikes: [{x:5, y:5}],
    movingPlatforms: [],
    lasers: [],
    portal: {x:10, y:2.2},
    spawn: {x:-5, y:2},
}
```

## 🌐 Vibe Jam Integration

This game supports the Vibe Jam 2026 portal system:
- **Exit Portals**: Golden portals that forward to other games
- **Return Portals**: Teal portals that return to the previous game
- **Player State**: Color, speed, and HP are preserved across games
- **URL Parameters**: `?portal=true&username=Player&color=%2300E5C8`

## 📝 License

This project is open source and available under the MIT License.

## 🤝 Contributing

Contributions are welcome! Feel free to:
- Report bugs
- Suggest new features
- Submit pull requests
- Create custom levels
- Improve documentation

## 🎯 Future Ideas

- [ ] Leaderboard system
- [ ] Level editor
- [ ] More hazard types (crushers, wind zones)
- [ ] Power-ups (double jump, shield)
- [ ] Multiplayer race mode
- [ ] Mobile touch controls
- [ ] Custom level sharing

## 👏 Credits

- **Game Design & Development**: Built with Three.js and vanilla JavaScript
- **Fonts**: Bungee Shade, Chakra Petch, Share Tech Mono (Google Fonts)
- **Sound**: Procedural synthesis with Web Audio API
- **Inspiration**: Classic gravity-flipping platformers

---

**Made with ❤️ for Vibe Jam 2026**

*Flip gravity, collect crystals, reach the portal!*
