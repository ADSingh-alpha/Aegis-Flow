import { useEffect, useRef } from "react";
import * as THREE from "three";

function createSoftDotTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    grad.addColorStop(0, "rgba(255, 255, 255, 1)");
    grad.addColorStop(0.35, "rgba(180, 245, 255, 0.7)");
    grad.addColorStop(1, "rgba(0, 120, 255, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createCircuitShieldTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const bgGrad = ctx.createLinearGradient(0, 0, 0, size);
    bgGrad.addColorStop(0, "#1cf4ff");
    bgGrad.addColorStop(0.42, "#0099ff");
    bgGrad.addColorStop(1, "#0037b8");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, size, size);

    // Subtle PCB circuit traces matching reference shield
    ctx.strokeStyle = "rgba(190, 252, 255, 0.45)";
    ctx.fillStyle = "rgba(220, 255, 255, 0.75)";
    ctx.lineWidth = 2.2;

    const traces: Array<Array<[number, number]>> = [
      [[40, 80], [110, 80], [140, 110], [140, 180]],
      [[472, 95], [400, 95], [372, 125], [372, 210]],
      [[60, 175], [105, 220], [105, 310], [160, 365]],
      [[452, 190], [410, 232], [410, 325], [355, 378]],
      [[85, 290], [135, 340], [190, 340], [220, 370]],
      [[425, 300], [375, 348], [320, 348], [292, 376]],
      [[155, 55], [155, 92], [192, 128]],
      [[358, 55], [358, 92], [322, 128]],
      [[185, 420], [225, 420], [242, 442]],
      [[327, 420], [287, 420], [270, 442]],
    ];

    traces.forEach((pts) => {
      ctx.beginPath();
      pts.forEach(([x, y], idx) => {
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      const last = pts[pts.length - 1];
      ctx.beginPath();
      ctx.arc(last[0], last[1], 4.2, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createShieldShape(scale: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0, 2.28 * scale);
  s.lineTo(0.85 * scale, 2.28 * scale);
  s.quadraticCurveTo(1.22 * scale, 1.92 * scale, 1.88 * scale, 1.82 * scale);
  s.lineTo(1.88 * scale, 0.25 * scale);
  s.quadraticCurveTo(1.78 * scale, -1.35 * scale, 0, -2.38 * scale);
  s.quadraticCurveTo(-1.78 * scale, -1.35 * scale, -1.88 * scale, 0.25 * scale);
  s.lineTo(-1.88 * scale, 1.82 * scale);
  s.quadraticCurveTo(-1.22 * scale, 1.92 * scale, -0.85 * scale, 2.28 * scale);
  s.closePath();
  return s;
}

function createKeyholeShape(): THREE.Shape {
  const k = new THREE.Shape();
  const r = 0.34;
  const stemTopY = 0.08;
  const stemBotY = -0.58;
  const halfWTop = 0.14;
  const halfWBot = 0.2;

  k.absarc(0, 0.26, r, Math.PI * 1.28, Math.PI * -0.28, true);
  k.lineTo(halfWTop, stemTopY);
  k.lineTo(halfWBot, stemBotY);
  k.lineTo(-halfWBot, stemBotY);
  k.lineTo(-halfWTop, stemTopY);
  k.closePath();
  return k;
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
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.22;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x020713, 0.028);

    const camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.1, 120);
    camera.position.set(0, 0.1, 13.8);

    // Dark-mode cyber lighting rig to accentuate 3D bevels & elevation
    const ambient = new THREE.AmbientLight(0x0d2850, 1.3);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0x5ef6ff, 2.4);
    keyLight.position.set(-4, 7, 10);
    scene.add(keyLight);

    const azureRim = new THREE.PointLight(0x0066ff, 3.8, 28);
    azureRim.position.set(-6.5, -2.5, 4.5);
    scene.add(azureRim);

    const cyanGlowLight = new THREE.PointLight(0x00f5ff, 3.2, 22);
    cyanGlowLight.position.set(-3.4, 1.2, 6.2);
    scene.add(cyanGlowLight);

    const disposables: Array<{ dispose: () => void }> = [];

    // Elevated 3D Cyber Shield Assembly (placed on LEFT side of login card)
    const shieldRoot = new THREE.Group();
    shieldRoot.position.set(-3.6, 0.15, 0.4);
    scene.add(shieldRoot);

    const circuitTex = createCircuitShieldTexture();
    const dotTex = createSoftDotTexture();
    disposables.push(circuitTex, dotTex);

    // 1. Segmented Glowing Tech Fin Halo behind shield (matches upper-left sector rays)
    const finGroup = new THREE.Group();
    finGroup.position.z = -0.65;
    shieldRoot.add(finGroup);

    const sectorAngles = [
      [1.05, 0.45],
      [1.62, 0.42],
      [2.16, 0.42],
      [2.72, 0.45],
      [3.3, 0.42],
    ];
    sectorAngles.forEach(([start, len], idx) => {
      const ringGeo = new THREE.RingGeometry(2.45, 3.55, 24, 1, start, len);
      const ringMat = new THREE.MeshBasicMaterial({
        color: idx % 2 === 0 ? 0x0b57ff : 0x00b7ff,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sector = new THREE.Mesh(ringGeo, ringMat);
      finGroup.add(sector);
      disposables.push(ringGeo, ringMat);
    });

    // Subtle concentric radar orbit rings around shield
    [3.85, 4.9, 6.2].forEach((r, idx) => {
      const arcGeo = new THREE.RingGeometry(r - 0.015, r + 0.015, 96);
      const arcMat = new THREE.MeshBasicMaterial({
        color: 0x1a74ff,
        transparent: true,
        opacity: 0.14 - idx * 0.03,
        side: THREE.DoubleSide,
      });
      const arc = new THREE.Mesh(arcGeo, arcMat);
      arc.position.z = -0.8;
      shieldRoot.add(arc);
      disposables.push(arcGeo, arcMat);
    });

    // 2. Main Elevated Extruded Outer Shield Body
    const outerGeo = new THREE.ExtrudeGeometry(createShieldShape(1.0), {
      depth: 0.42,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.1,
      bevelSegments: 4,
      curveSegments: 24,
    });
    outerGeo.center();
    const outerMat = new THREE.MeshPhysicalMaterial({
      map: circuitTex,
      color: 0x1cd4ff,
      emissive: 0x0055dd,
      emissiveIntensity: 0.65,
      metalness: 0.35,
      roughness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    const outerShield = new THREE.Mesh(outerGeo, outerMat);
    shieldRoot.add(outerShield);
    disposables.push(outerGeo, outerMat);

    // 3. Bright Raised Inner Shield Plate (forward Z elevation)
    const innerGeo = new THREE.ExtrudeGeometry(createShieldShape(0.64), {
      depth: 0.18,
      bevelEnabled: true,
      bevelThickness: 0.07,
      bevelSize: 0.05,
      bevelSegments: 3,
      curveSegments: 20,
    });
    innerGeo.center();
    const innerMat = new THREE.MeshPhysicalMaterial({
      color: 0x4df8ff,
      emissive: 0x00c8ff,
      emissiveIntensity: 0.92,
      metalness: 0.18,
      roughness: 0.12,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.94,
    });
    const innerShield = new THREE.Mesh(innerGeo, innerMat);
    innerShield.position.set(0, 0.04, 0.44);
    shieldRoot.add(innerShield);
    disposables.push(innerGeo, innerMat);

    // 4. Deep Dark-Obsidian Recessed Keyhole (forward Z mount)
    const keyholeGeo = new THREE.ExtrudeGeometry(createKeyholeShape(), {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 2,
    });
    const keyholeMat = new THREE.MeshStandardMaterial({
      color: 0x040b18,
      emissive: 0x02060f,
      roughness: 0.4,
      metalness: 0.5,
    });
    const keyholeMesh = new THREE.Mesh(keyholeGeo, keyholeMat);
    keyholeMesh.position.set(0, 0.02, 0.56);
    shieldRoot.add(keyholeMesh);
    disposables.push(keyholeGeo, keyholeMat);

    // 5. Soft Radial Cyan Halo Sprite behind the shield
    const shieldAuraMat = new THREE.SpriteMaterial({
      map: dotTex,
      color: 0x00c8ff,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const shieldAura = new THREE.Sprite(shieldAuraMat);
    shieldAura.scale.set(9.2, 9.2, 1);
    shieldAura.position.z = -0.9;
    shieldRoot.add(shieldAura);
    disposables.push(shieldAuraMat);

    // 6. Sweeping 3D Particle Flow Streams (cyan / electric blue / aqua-mint curves)
    const streamCount = 6;
    const particlesPerStream = 380;
    const totalParticles = streamCount * particlesPerStream;
    const positions = new Float32Array(totalParticles * 3);
    const colors = new Float32Array(totalParticles * 3);
    const baseCoords = new Float32Array(totalParticles * 3);

    const cDeepBlue = new THREE.Color(0x0a4bff);
    const cNeonCyan = new THREE.Color(0x00e5ff);
    const cAquaMint = new THREE.Color(0x28ffd2);

    let ptr = 0;
    for (let s = 0; s < streamCount; s += 1) {
      const bandOffset = (s - (streamCount - 1) / 2) * 0.42;
      for (let i = 0; i < particlesPerStream; i += 1) {
        const t = i / (particlesPerStream - 1);
        const angle = t * Math.PI * 1.45 - 0.65 + s * 0.14;
        const spread = Math.sin(t * Math.PI) * 1.6;
        const x = -11.5 + t * 23.0 + Math.cos(angle * 2) * 0.35;
        const y =
          Math.sin(t * Math.PI * 1.35 + s * 0.25) * 3.1 -
          1.4 +
          bandOffset * (0.65 + spread * 0.35);
        const z = -2.2 + Math.cos(t * Math.PI * 2 + s) * 1.7;

        positions[ptr * 3] = x;
        positions[ptr * 3 + 1] = y;
        positions[ptr * 3 + 2] = z;

        baseCoords[ptr * 3] = x;
        baseCoords[ptr * 3 + 1] = y;
        baseCoords[ptr * 3 + 2] = z;

        const mixColor =
          t > 0.35 && t < 0.72
            ? cNeonCyan.clone().lerp(cAquaMint, ((t - 0.35) / 0.37) * 0.65)
            : cDeepBlue.clone().lerp(cNeonCyan, Math.sin(t * Math.PI) * 0.7);
        colors[ptr * 3] = mixColor.r;
        colors[ptr * 3 + 1] = mixColor.g;
        colors[ptr * 3 + 2] = mixColor.b;
        ptr += 1;
      }
    }

    const streamGeo = new THREE.BufferGeometry();
    streamGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    streamGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const streamMat = new THREE.PointsMaterial({
      size: 0.11,
      map: dotTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const particleStreams = new THREE.Points(streamGeo, streamMat);
    scene.add(particleStreams);
    disposables.push(streamGeo, streamMat);

    // Responsive placement: left-side focal on desktop, subtle backgrounded on mobile
    const updateResponsiveLayout = () => {
      const width = Math.max(window.innerWidth, 320);
      const height = Math.max(window.innerHeight, 320);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);

      if (width < 900) {
        shieldRoot.position.set(0, 2.35, -2.5);
        shieldRoot.scale.setScalar(0.68);
      } else {
        const aspectShift = Math.min(4.3, Math.max(2.9, width / 330));
        shieldRoot.position.set(-aspectShift, 0.15, 0.35);
        shieldRoot.scale.setScalar(1.0);
      }
    };
    updateResponsiveLayout();
    window.addEventListener("resize", updateResponsiveLayout);

    let pointerX = 0;
    let pointerY = 0;
    const handlePointerMove = (event: PointerEvent) => {
      pointerX = event.clientX / Math.max(window.innerWidth, 1) - 0.5;
      pointerY = event.clientY / Math.max(window.innerHeight, 1) - 0.5;
    };
    window.addEventListener("pointermove", handlePointerMove, { passive: true });

    let frameId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      const elapsed = clock.getElapsedTime();

      // Elevated 3D hover + cursor-driven sculptural tilt on the shield
      shieldRoot.position.y =
        (window.innerWidth < 900 ? 2.35 : 0.15) + Math.sin(elapsed * 1.45) * 0.16;
      const targetRotY = 0.24 + pointerX * 0.42 + Math.sin(elapsed * 0.65) * 0.08;
      const targetRotX = -0.05 + pointerY * 0.26 + Math.cos(elapsed * 0.55) * 0.04;
      shieldRoot.rotation.y += (targetRotY - shieldRoot.rotation.y) * 0.06;
      shieldRoot.rotation.x += (targetRotX - shieldRoot.rotation.x) * 0.06;

      finGroup.rotation.z = elapsed * 0.14;
      cyanGlowLight.intensity = 3.0 + Math.sin(elapsed * 2.2) * 0.5;

      // Animate flowing wave particles
      const posAttr = streamGeo.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < totalParticles; i += 1) {
        const bx = baseCoords[i * 3];
        const by = baseCoords[i * 3 + 1];
        const bz = baseCoords[i * 3 + 2];
        positions[i * 3 + 1] = by + Math.sin(elapsed * 1.2 + bx * 0.32) * 0.26;
        positions[i * 3 + 2] = bz + Math.cos(elapsed * 0.9 + bx * 0.25) * 0.22;
      }
      posAttr.needsUpdate = true;

      renderer.render(scene, camera);
      frameId = window.requestAnimationFrame(animate);
    };

    frameId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("resize", updateResponsiveLayout);
      window.removeEventListener("pointermove", handlePointerMove);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    };
  }, []);

  return <canvas ref={canvasRef} className="login-three-canvas" aria-hidden="true" />;
}
