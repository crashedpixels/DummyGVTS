Place the official `live2dcubismcore.min.js` from Live2D Cubism SDK for Web in this folder
if you want optional `.model3.json` / `.moc3` Live2D rendering inside OpenVTS.

Download URL (official Live2D site):
https://www.live2d.com/en/sdk/download/web/

OpenVTS does not bundle Live2D's proprietary SDK so the project stays 100% open source.
Without it, OpenVTS still fully supports:
- Built-in 2D Rigged Kitsune avatar + Live Editor
- Multi-layer PNG/SVG/WebP 2D rigs (.ovts)
- Custom 2D PNG puppets
- 3D VRM models (.vrm)

Bundled third-party libraries (MIT licensed, see LICENSE in each folder):
- three/            Three.js r167 (build + GLTFLoader + BufferGeometryUtils)
- three-vrm/        @pixiv/three-vrm 3.1.2
- pixi/             PixiJS 7.4.2
- pixi-live2d-display/  pixi-live2d-display 0.4.0 (Cubism 4 build)
