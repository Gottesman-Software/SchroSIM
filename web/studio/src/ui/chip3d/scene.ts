// 3D view of the chip: the shapes of the GDS layout (src/engine/gds.ts) extruded into a layer stack.
//
// In the plane everything is where the GDS export puts it, in micrometres. Heights follow `stack`
// below, multiplied by a factor the user sets (1 = true heights; a 0.8 um core on a 127 um lane
// pitch is otherwise invisible). The stack is an illustration of a thick silicon-nitride platform:
// the circuit's process parameters do not define layer thicknesses.
//
// The light running along the waveguides is decoration, not a field simulation.
//
// This module pulls in three.js and is loaded only when the 3D view is opened.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { type Layout, type Shape, layoutProcesses } from "../../engine/gds";

/** Layer stack, um above the top of the substrate (true values, before the height factor). */
const baseStack = {
  substrateShown: 30, // silicon handle, cut short (a wafer is ~725 um)
  box: 4.0, // buried oxide under the core
  core: 0.8, // silicon nitride waveguide core
  topCladding: 3.0, // oxide over the core
  heater: 0.4, // heater filament on the cladding
  via: 1.5, // via stack between the heater level and the top metal
  metal: 1.0, // top metal: contact pads
  detector: 0.05, // nanowire film on the core (drawn thicker than the ~0.01 um film)
};
let stack = baseStack;

export interface SceneOptions {
  /** Height factor: 1 = true heights. */
  heightScale: number;
  light: boolean;
  labels: boolean;
  cladding: boolean;
}

export interface ChipScene {
  setLayout(layout: Layout): void;
  setOptions(o: SceneOptions): void;
  setSelected(id: string | null): void;
  /** Marks places on the die (um, layout coordinates), for rule violations. */
  setMarkers(points: [number, number][]): void;
  view(kind: "perspective" | "top"): void;
  /** Move the camera towards (factor > 1) or away from the point it looks at. */
  zoom(factor: number): void;
  /** Left-drag moves the view (true) or turns it (false). */
  setPan(on: boolean): void;
  /** The view as it is drawn now, as a canvas to copy from. */
  snapshot(): HTMLCanvasElement;
  dispose(): void;
}

/** What the camera shows: zoom relative to the fitted view, and the screen directions of the chip's axes. */
export interface ViewState {
  zoom: number;
  /** x: along the circuit, y: across the lanes, z: height. Screen x to the right, screen y downwards; `depth` > 0 points at the viewer. */
  axes: { name: "x" | "y" | "z"; x: number; y: number; depth: number }[];
}
/** The view can be zoomed out to this fraction of the fitted view. */
export const MIN_ZOOM = 0.2;

type P2 = [number, number];

/** A path of constant width swept into a box strip from z0 to z1. `along` is the distance from the start plus `offset`. */
function ribbon(points: P2[], width: number, z0: number, z1: number, positions: number[], along: number[], indices: number[], offset: number): void {
  const n = points.length;
  if (n < 2) return;
  const base = positions.length / 3;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const [x, y] = points[i];
    const a = points[Math.max(i - 1, 0)], b = points[Math.min(i + 1, n - 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    // sharper corners need a longer offset to keep the width (limited, so hairpins do not spike)
    let k = 1;
    if (i > 0 && i < n - 1) {
      const d1 = Math.hypot(x - a[0], y - a[1]) || 1, d2 = Math.hypot(b[0] - x, b[1] - y) || 1;
      const cos = ((x - a[0]) * (b[0] - x) + (y - a[1]) * (b[1] - y)) / (d1 * d2);
      k = Math.min(1 / Math.sqrt(Math.max((1 + cos) / 2, 1e-6)), 2);
    }
    const nx = -ty * (width / 2) * k, ny = tx * (width / 2) * k;
    if (i > 0) s += Math.hypot(x - points[i - 1][0], y - points[i - 1][1]);
    // layout (x, y) -> scene (x, height, -y)
    for (const [ox, oy, z] of [[nx, ny, z0], [-nx, -ny, z0], [-nx, -ny, z1], [nx, ny, z1]] as const) {
      positions.push(x + ox, z, -(y + oy));
      along.push(offset + s);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const p = base + 4 * i, q = p + 4;
    for (let f = 0; f < 4; f++) {
      const a = p + f, b = p + ((f + 1) % 4), c = q + ((f + 1) % 4), d = q + f;
      indices.push(a, b, c, a, c, d);
    }
  }
  // end caps
  indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  const e = base + 4 * (n - 1);
  indices.push(e, e + 1, e + 2, e, e + 2, e + 3);
}

function prism(points: P2[], z0: number, z1: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false });
  // extrusion runs along +z of the shape plane: turn the plane flat, with layout y going to -z
  g.rotateX(-Math.PI / 2);
  g.translate(0, z0, 0);
  return g;
}

function textSprite(text: string, color: string, heightUm: number): THREE.Sprite {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!;
  const font = "600 44px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 24;
  canvas.height = 64;
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, 12, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set((heightUm * canvas.width) / canvas.height, heightUm, 1);
  sprite.renderOrder = 10;
  return sprite;
}

/** 1, 2 or 5 times a power of ten, close to `target`. */
function niceLength(target: number): number {
  const p = 10 ** Math.floor(Math.log10(target)), m = target / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}

const waveguideVertex = `
attribute float along;
varying float vAlong;
void main() { vAlong = along; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const waveguideFragment = `
uniform float time;
uniform float lit;
uniform vec3 core;
uniform vec3 glow;
varying float vAlong;
void main() {
  float p = fract((vAlong - 260.0 * time) / 520.0) - 0.5;
  float pulse = exp(-p * p * 90.0);
  gl_FragColor = vec4(core * (0.75 + 0.25 * lit) + glow * pulse * lit * 2.2, 1.0);
}`;

export function createChipScene(container: HTMLElement, onSelect: (id: string | null) => void, onHover: (label: string | null) => void, onView: (v: ViewState) => void = () => {}): ChipScene {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  container.appendChild(renderer.domElement);
  renderer.domElement.style.display = "block";

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070d);
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 1e6);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.495; // stay above the die
  controls.zoomToCursor = true;

  scene.add(new THREE.HemisphereLight(0xbcd4ff, 0x0b0f18, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  scene.add(sun);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.8, 0.45, 0.72);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const waveguideMaterial = new THREE.ShaderMaterial({
    vertexShader: waveguideVertex, fragmentShader: waveguideFragment,
    uniforms: { time: { value: 0 }, lit: { value: 1 }, core: { value: new THREE.Color(0x2a8fc4) }, glow: { value: new THREE.Color(0x8fe3ff) } },
  });
  const lineMaterial = new THREE.LineBasicMaterial({ color: 0x3fa9d9, transparent: true, opacity: 0.55 });
  const materials = {
    substrate: new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.55, metalness: 0.35 }),
    cladding: new THREE.MeshPhysicalMaterial({ color: 0x9cc4ff, transparent: true, opacity: 0.1, roughness: 0.15, depthWrite: false, side: THREE.DoubleSide }),
    heater: new THREE.MeshStandardMaterial({ color: 0xc27a2c, roughness: 0.5, metalness: 0.3, emissive: 0x3a1a00 }),
    metal: new THREE.MeshStandardMaterial({ color: 0xe5b64f, roughness: 0.45, metalness: 0.35, emissive: 0x4a3508 }),
    detector: new THREE.MeshStandardMaterial({ color: 0xc4b5fd, emissive: 0x6d4fd6, emissiveIntensity: 0.9, roughness: 0.4 }),
    footprint: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    outline: new THREE.LineBasicMaterial({ color: 0x4b5d7c, transparent: true, opacity: 0.5 }),
    selected: new THREE.LineBasicMaterial({ color: 0x0a84ff }),
    marker: new THREE.MeshBasicMaterial({ color: 0xff453a }),
    bar: new THREE.LineBasicMaterial({ color: 0x9fb0c8 }),
  };

  let content = new THREE.Group();
  scene.add(content);
  let layout: Layout | null = null;
  let options: SceneOptions = { heightScale: 8, light: true, labels: true, cladding: true };
  let selected: string | null = null;
  let markers: [number, number][] = [];
  let framed = false;
  const footprints: THREE.Mesh[] = [];

  const clear = (o: THREE.Object3D) => {
    o.traverse((x) => {
      const m = x as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | undefined;
      if (mat && (mat as THREE.SpriteMaterial).map && x instanceof THREE.Sprite) { (mat as THREE.SpriteMaterial).map!.dispose(); mat.dispose(); }
    });
  };

  const frame = (kind: "perspective" | "top") => {
    if (!layout) return;
    const [x0, y0, x1, y1] = layout.bbox;
    const cx = (x0 + x1) / 2, cz = -(y0 + y1) / 2, w = x1 - x0, d = y1 - y0;
    const fit = Math.max(w / camera.aspect, d) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    controls.target.set(cx, 0, cz);
    if (kind === "top") camera.position.set(cx, fit * 1.12, cz + fit * 0.0015);
    else camera.position.set(cx, fit * 0.62, cz + fit * 0.95);
    camera.near = fit / 2000;
    camera.far = fit * 60;
    camera.updateProjectionMatrix();
    fitDistance = camera.position.distanceTo(controls.target);
    controls.minDistance = fit / 400;
    controls.maxDistance = fitDistance / MIN_ZOOM;
    controls.update();
  };
  let fitDistance = 1, lastView = "";
  const chipAxes: [ViewState["axes"][number]["name"], THREE.Vector3][] = [["x", new THREE.Vector3(1, 0, 0)], ["y", new THREE.Vector3(0, 0, -1)], ["z", new THREE.Vector3(0, 1, 0)]];
  const reportView = () => {
    const inverse = camera.quaternion.clone().invert();
    const view: ViewState = {
      zoom: fitDistance / camera.position.distanceTo(controls.target),
      axes: chipAxes.map(([name, v]) => { const c = v.clone().applyQuaternion(inverse); return { name, x: c.x, y: -c.y, depth: c.z }; }),
    };
    const key = `${view.zoom.toFixed(2)}|${view.axes.map((a) => `${a.x.toFixed(2)},${a.y.toFixed(2)}`).join("|")}`;
    if (key !== lastView) { lastView = key; onView(view); }
  };

  const build = () => {
    scene.remove(content);
    clear(content);
    content = new THREE.Group();
    scene.add(content);
    footprints.length = 0;
    if (!layout) return;
    stack = { ...baseStack, ...layoutProcesses[layout.process].stack };
    const k = options.heightScale;
    const zBox = stack.box * k, zCore = (stack.box + stack.core) * k, zTop = (stack.box + stack.core + stack.topCladding) * k;
    const [x0, y0, x1, y1] = layout.bbox;
    const die: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

    content.add(new THREE.Mesh(prism(die, -stack.substrateShown * Math.max(1, k / 4), 0), materials.substrate));
    if (options.cladding) {
      const glass = new THREE.Mesh(prism(die, 0, zTop), materials.cladding);
      glass.renderOrder = 5;
      content.add(glass);
    }
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(prism(die, 0, zTop)), materials.outline);
    content.add(edge);

    // waveguide cores as one mesh, plus hairlines so that a 1 um core never drops below a pixel
    const positions: number[] = [], along: number[] = [], indices: number[] = [], linePoints: number[] = [];
    const byLayer: Record<string, THREE.BufferGeometry[]> = { heater: [], metal: [], detector: [] };
    const corePolygons: THREE.BufferGeometry[] = [];
    const detectorLeads = layout.shapes.flatMap((s) => (s.kind === "polygon" && s.layer === "detector"
      ? [[Math.min(...s.points.map((p) => p[0])), Math.min(...s.points.map((p) => p[1])), Math.max(...s.points.map((p) => p[0])), Math.max(...s.points.map((p) => p[1]))]] : []));
    const sweep = (s: Extract<Shape, { kind: "path" }>, z0: number, z1: number) => {
      const p: number[] = [], a: number[] = [], i: number[] = [];
      ribbon(s.points, s.width, z0, z1, p, a, i, 0);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
      g.setIndex(i);
      g.computeVertexNormals();
      return g;
    };
    for (const s of layout.shapes) {
      if (s.kind === "text" || s.layer === "floorplan" || s.layer === "label" || s.layer === "etch") continue;
      if (s.layer === "waveguide" && s.kind === "path") {
        ribbon(s.points, s.width, zBox, zCore, positions, along, indices, s.points[0][0]);
        for (let i = 0; i + 1 < s.points.length; i++) {
          linePoints.push(s.points[i][0], zCore, -s.points[i][1], s.points[i + 1][0], zCore, -s.points[i + 1][1]);
        }
        continue;
      }
      if (s.layer === "waveguide") {
        // tapers and grating teeth: polygons on the core layer
        const g = prism(s.points as P2[], zBox, zCore);
        const x = g.getAttribute("position");
        g.setAttribute("along", new THREE.Float32BufferAttribute(Array.from({ length: x.count }, (_, i) => x.getX(i)), 1));
        corePolygons.push(g);
        continue;
      }
      const zPad = zTop + stack.via * k;
      let range: [number, number] | null = null;
      if (s.layer === "heater") range = [zTop, zTop + stack.heater * k];
      else if (s.layer === "metal") range = [zPad, zPad + stack.metal * k];
      else if (s.layer === "detector") range = [zCore, zCore + stack.detector * k];
      else if (s.layer === "m2" && s.kind === "polygon") {
        // the via stack as one pillar; under a detector pad it reaches down to the nanowire film
        const cx = (s.points[0][0] + s.points[2][0]) / 2, cy = (s.points[0][1] + s.points[2][1]) / 2;
        range = [detectorLeads.some(([x0, y0, x1, y1]) => cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1) ? zCore : zTop, zPad];
      }
      if (!range) continue; // openings, outlines and pins have no solid
      const name = s.layer === "m2" ? "metal" : s.layer;
      byLayer[name].push(s.kind === "path" ? sweep(s, range[0], range[1]) : prism(s.points as P2[], range[0], range[1]));
    }
    if (positions.length > 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute("along", new THREE.Float32BufferAttribute(along, 1));
      g.setIndex(indices);
      content.add(new THREE.Mesh(g, waveguideMaterial));
      const lg = new THREE.BufferGeometry();
      lg.setAttribute("position", new THREE.Float32BufferAttribute(linePoints, 3));
      content.add(new THREE.LineSegments(lg, lineMaterial));
    }
    for (const g of corePolygons) content.add(new THREE.Mesh(g, waveguideMaterial));
    for (const [name, list] of Object.entries(byLayer)) {
      for (const g of list) content.add(new THREE.Mesh(g, materials[name as keyof typeof byLayer & keyof typeof materials] as THREE.Material));
    }

    // component areas: clickable, outlined when selected
    const labelHeight = layout.lanePitchUm * 0.2;
    for (const f of layout.footprints) {
      const [fx0, fy0, fx1, fy1] = f.bbox;
      const g = prism([[fx0, fy0], [fx1, fy0], [fx1, fy1], [fx0, fy1]], 0, zTop + (stack.via + stack.metal) * k);
      const mesh = new THREE.Mesh(g, materials.footprint);
      mesh.userData = { id: f.id, label: f.label };
      footprints.push(mesh);
      content.add(mesh);
      if (f.id === selected) content.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), materials.selected));
      if (options.labels) {
        const sprite = textSprite(f.label, "#9fb0c8", labelHeight);
        sprite.center.set(0, 0);
        sprite.position.set(fx0 + labelHeight * 0.3, zTop + (stack.via + stack.metal) * k + labelHeight * 0.4, -fy1 + labelHeight * 0.2);
        content.add(sprite);
      }
    }

    // markers: a pin over each place, sized to the die so that it is visible in the fitted view
    if (markers.length) {
      const size = Math.max(x1 - x0, y1 - y0) * 0.012, top = zTop + (stack.via + stack.metal) * k;
      for (const [mx, my] of markers) {
        const pin = new THREE.Mesh(new THREE.ConeGeometry(size * 0.45, size * 2, 12), materials.marker);
        pin.rotation.x = Math.PI; // point down
        pin.position.set(mx, top + size, -my);
        content.add(pin);
      }
    }

    // scale bar on the die, near the front left corner
    const bar = niceLength((x1 - x0) / 5), bx = x0 + (x1 - x0) * 0.03, bz = -(y0 + (y1 - y0) * 0.035), tick = bar * 0.04, by = zTop + 0.2 * k;
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.Float32BufferAttribute([bx, by, bz, bx + bar, by, bz, bx, by, bz - tick, bx, by, bz + tick, bx + bar, by, bz - tick, bx + bar, by, bz + tick], 3));
    content.add(new THREE.LineSegments(bg, materials.bar));
    const barLabel = textSprite(bar >= 1000 ? `${bar / 1000} mm` : `${bar} um`, "#9fb0c8", labelHeight);
    barLabel.center.set(0, 0);
    barLabel.position.set(bx, by + labelHeight * 0.2, bz - tick * 1.5);
    content.add(barLabel);

    sun.position.set((x0 + x1) / 2 - (x1 - x0), (x1 - x0) * 1.2, -(y0 + y1) / 2 + (y1 - y0) * 1.5);
    waveguideMaterial.uniforms.lit.value = options.light ? 1 : 0;
    bloom.enabled = options.light;
    if (!framed) { frame("perspective"); framed = true; }
  };

  const resize = () => {
    const w = Math.max(container.clientWidth, 1), h = Math.max(container.clientHeight, 1);
    renderer.setSize(w, h);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  // picking: a click that was not a drag selects the component under the pointer
  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
  const pick = (e: PointerEvent): THREE.Mesh | null => {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    return (raycaster.intersectObjects(footprints, false)[0]?.object as THREE.Mesh) ?? null;
  };
  let down: [number, number] | null = null;
  const onDown = (e: PointerEvent) => { down = [e.clientX, e.clientY]; };
  const onUp = (e: PointerEvent) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    onSelect((pick(e)?.userData.id as string | undefined) ?? null);
  };
  const onMove = (e: PointerEvent) => {
    const hit = e.buttons === 0 ? pick(e) : null;
    renderer.domElement.style.cursor = hit ? "pointer" : "grab";
    onHover((hit?.userData.label as string | undefined) ?? null);
  };
  renderer.domElement.addEventListener("pointerdown", onDown);
  renderer.domElement.addEventListener("pointerup", onUp);
  renderer.domElement.addEventListener("pointermove", onMove);

  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clock = new THREE.Clock();
  let raf = 0;
  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (!still) waveguideMaterial.uniforms.time.value = clock.getElapsedTime();
    controls.update();
    reportView();
    composer.render();
  };
  tick();

  return {
    setLayout(next) { layout = next; build(); },
    setOptions(o) { options = o; build(); },
    setSelected(id) { if (id !== selected) { selected = id; build(); } },
    setMarkers(points) { markers = points; build(); },
    view(kind) { frame(kind); },
    zoom(factor) {
      const offset = camera.position.clone().sub(controls.target);
      const distance = Math.min(controls.maxDistance, Math.max(controls.minDistance, offset.length() / factor));
      camera.position.copy(controls.target).add(offset.setLength(distance));
      controls.update();
    },
    snapshot() {
      // a WebGL canvas keeps its picture only until the frame is shown, so draw and copy in one step
      composer.render();
      const copy = document.createElement("canvas");
      copy.width = renderer.domElement.width; copy.height = renderer.domElement.height;
      copy.getContext("2d")!.drawImage(renderer.domElement, 0, 0);
      return copy;
    },
    setPan(on) {
      controls.mouseButtons.LEFT = on ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
      controls.touches.ONE = on ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
      renderer.domElement.style.cursor = on ? "grab" : "";
    },
    dispose() {
      cancelAnimationFrame(raf);
      observer.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointermove", onMove);
      controls.dispose();
      clear(content);
      Object.values(materials).forEach((m) => m.dispose());
      waveguideMaterial.dispose();
      lineMaterial.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
