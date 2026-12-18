import { useEffect, useRef } from "react";
import * as THREE from "three";

function createRadialGlowTexture(): THREE.CanvasTexture {
  const size = 96;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.35, "rgba(255, 255, 255, 0.42)");
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

interface FloatingNode {
  mesh: THREE.Mesh;
  glow: THREE.Sprite;
  basePos: THREE.Vector3;
  phase: number;
  speed: number;
  amp: number;
}

export default function LoginThreeBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x060a10, 0.036);

    const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.1, 100);
    camera.position.set(0, 0, 16);

    const networkGroup = new THREE.Group();
    scene.add(networkGroup);

    const glowTexture = createRadialGlowTexture();
    const sphereGeo = new THREE.SphereGeometry(0.11, 16, 16);
    const mintMat = new THREE.MeshBasicMaterial({ color: 0x58e3bd });
    const amberMat = new THREE.MeshBasicMaterial({ color: 0xf4bd38 });
    const slateMat = new THREE.MeshBasicMaterial({ color: 0x7cb7e8 });

    const nodeCount = 54;
    const nodes: FloatingNode[] = [];

    // Deterministic spread so the constellation frames the centered login glass card
    for (let i = 0; i < nodeCount; i += 1) {
      const goldenAngle = i * 2.3999632;
      const radius = 3.2 + ((i * 1.7) % 10.5);
      const x = Math.cos(goldenAngle) * radius * 1.35;
      const y = Math.sin(goldenAngle) * radius * 0.85;
      const z = ((i % 9) - 4) * 1.4 - 2.0;

      const isAmber = i % 3 === 0;
      const isMint = i % 3 === 1;
      const mat = isAmber ? amberMat : isMint ? mintMat : slateMat;
      const colorHex = isAmber ? 0xf4bd38 : isMint ? 0x58e3bd : 0x7cb7e8;

      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.position.set(x, y, z);
      networkGroup.add(mesh);

      const spriteMat = new THREE.SpriteMaterial({
        map: glowTexture,
        color: colorHex,
        transparent: true,
        opacity: isAmber || isMint ? 0.52 : 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const glow = new THREE.Sprite(spriteMat);
      glow.scale.set(0.95, 0.95, 1);
      mesh.add(glow);

      nodes.push({
        mesh,
        glow,
        basePos: new THREE.Vector3(x, y, z),
        phase: i * 0.7,
        speed: 0.45 + (i % 5) * 0.12,
        amp: 0.25 + (i % 4) * 0.1,
      });
    }

    // Build edge pairs within threshold distance
    const edgePairs: Array<[number, number]> = [];
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        if (nodes[i].basePos.distanceTo(nodes[j].basePos) < 4.7) {
          edgePairs.push([i, j]);
        }
      }
    }

    const linePositions = new Float32Array(edgePairs.length * 6);
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute("position", new THREE.BufferAttribute(linePositions, 3));
    const lineMaterial = new THREE.LineBasicMaterial({
      color: 0x3b6377,
      transparent: true,
      opacity: 0.26,
    });
    const lines = new THREE.LineSegments(lineGeometry, lineMaterial);
    networkGroup.add(lines);

    const resize = () => {
      const width = Math.max(window.innerWidth, 320);
      const height = Math.max(window.innerHeight, 320);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    resize();
    window.addEventListener("resize", resize);

    let targetRotX = 0;
    let targetRotY = 0;
    const handlePointerMove = (event: PointerEvent) => {
      const nx = event.clientX / Math.max(window.innerWidth, 1) - 0.5;
      const ny = event.clientY / Math.max(window.innerHeight, 1) - 0.5;
      targetRotY = nx * 0.22;
      targetRotX = ny * 0.16;
    };
    window.addEventListener("pointermove", handlePointerMove, { passive: true });

    let frameId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      const elapsed = clock.getElapsedTime();

      nodes.forEach((n) => {
        n.mesh.position.x = n.basePos.x + Math.sin(elapsed * n.speed + n.phase) * n.amp;
        n.mesh.position.y = n.basePos.y + Math.cos(elapsed * n.speed * 0.9 + n.phase) * n.amp;
      });

      const posAttr = lineGeometry.getAttribute("position") as THREE.BufferAttribute;
      for (let e = 0; e < edgePairs.length; e += 1) {
        const [aIdx, bIdx] = edgePairs[e];
        const aPos = nodes[aIdx].mesh.position;
        const bPos = nodes[bIdx].mesh.position;
        const offset = e * 6;
        linePositions[offset] = aPos.x;
        linePositions[offset + 1] = aPos.y;
        linePositions[offset + 2] = aPos.z;
        linePositions[offset + 3] = bPos.x;
        linePositions[offset + 4] = bPos.y;
        linePositions[offset + 5] = bPos.z;
      }
      posAttr.needsUpdate = true;

      networkGroup.rotation.y += (targetRotY + Math.sin(elapsed * 0.12) * 0.08 - networkGroup.rotation.y) * 0.04;
      networkGroup.rotation.x += (targetRotX + Math.cos(elapsed * 0.1) * 0.05 - networkGroup.rotation.x) * 0.04;

      renderer.render(scene, camera);
      frameId = window.requestAnimationFrame(animate);
    };

    frameId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", handlePointerMove);
      nodes.forEach((n) => {
        (n.glow.material as THREE.SpriteMaterial).dispose();
      });
      sphereGeo.dispose();
      mintMat.dispose();
      amberMat.dispose();
      slateMat.dispose();
      glowTexture.dispose();
      lineGeometry.dispose();
      lineMaterial.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="login-three-canvas"
      aria-hidden="true"
    />
  );
}
