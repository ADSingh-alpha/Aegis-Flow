import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { DemoMode, GraphAccountNode, GraphLink } from "./simulation";

interface NetworkGraphProps {
  nodes: GraphAccountNode[];
  links: GraphLink[];
  mode: DemoMode;
  selectedAccountId: string | null;
  onSelectAccount: (accountId: string) => void;
  heightClass?: string;
}

interface NodeVisual {
  group: THREE.Group;
  core: THREE.Mesh;
  coreMat: THREE.MeshStandardMaterial;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  shield: THREE.Mesh;
  shieldMat: THREE.MeshBasicMaterial;
  selectRing: THREE.Mesh;
  selectMat: THREE.MeshBasicMaterial;
}

interface LinkVisual {
  line: THREE.Line;
  lineMat: THREE.LineBasicMaterial;
  curve: THREE.QuadraticBezierCurve3;
  particles: THREE.Mesh[];
  particleMat: THREE.MeshBasicMaterial;
  link: GraphLink;
}

const STATUS_COLORS = {
  normal: 0x58e3bd,
  elevated: 0xf3c374,
  frozen: 0xff4d45,
} as const;

export default function NetworkGraph({
  nodes,
  links,
  mode,
  selectedAccountId,
  onSelectAccount,
  heightClass = "",
}: NetworkGraphProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [renderError, setRenderError] = useState("");
  const [autoRotate, setAutoRotate] = useState(true);

  const nodesRef = useRef(nodes);
  const linksRef = useRef(links);
  const modeRef = useRef(mode);
  const selectedRef = useRef(selectedAccountId);
  const autoRotateRef = useRef(autoRotate);
  const onSelectRef = useRef(onSelectAccount);
  const resetCameraRef = useRef<(() => void) | null>(null);

  nodesRef.current = nodes;
  linksRef.current = links;
  modeRef.current = mode;
  selectedRef.current = selectedAccountId;
  autoRotateRef.current = autoRotate;
  onSelectRef.current = onSelectAccount;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : "3D WebGL context could not start.");
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x0d1520, 0.024);

    const camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.1, 120);
    const defaultCamPos = new THREE.Vector3(0, 7.6, 17.8);
    camera.position.copy(defaultCamPos);

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 8.5;
    controls.maxDistance = 30;
    controls.maxPolarAngle = Math.PI * 0.84;
    controls.target.set(0, 0.1, 0);
    controls.autoRotateSpeed = 0.55;

    resetCameraRef.current = () => {
      camera.position.copy(defaultCamPos);
      controls.target.set(0, 0.1, 0);
      controls.update();
    };

    // Lighting for 3D depth on account spheres
    const ambient = new THREE.AmbientLight(0xb9d6e8, 0.85);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.5);
    keyLight.position.set(10, 16, 12);
    scene.add(keyLight);

    const mintFill = new THREE.PointLight(0x58e3bd, 1.6, 36);
    mintFill.position.set(-9, 5, 8);
    scene.add(mintFill);

    const riskRim = new THREE.PointLight(0xff5a52, 1.2, 34);
    riskRim.position.set(9, -3, -8);
    scene.add(riskRim);

    // 3D Spatial floor grid & concentric radar rings
    const floorGroup = new THREE.Group();
    floorGroup.position.y = -4.2;
    const grid = new THREE.GridHelper(28, 28, 0x26444b, 0x16222c);
    const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMaterials.forEach((mat) => {
      mat.transparent = true;
      mat.opacity = 0.48;
    });
    floorGroup.add(grid);

    const ringGeometries: THREE.RingGeometry[] = [];
    const ringMaterials: THREE.MeshBasicMaterial[] = [];
    [4.2, 8.2, 12.2].forEach((radius, idx) => {
      const ringGeo = new THREE.RingGeometry(radius - 0.03, radius + 0.03, 72);
      const ringMat = new THREE.MeshBasicMaterial({
        color: idx === 1 ? 0x58e3bd : 0x284352,
        transparent: true,
        opacity: idx === 1 ? 0.22 : 0.28,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.02;
      floorGroup.add(ring);
      ringGeometries.push(ringGeo);
      ringMaterials.push(ringMat);
    });
    scene.add(floorGroup);

    // Shared geometries for nodes and particles
    const sphereGeo = new THREE.SphereGeometry(0.48, 28, 28);
    const haloGeo = new THREE.TorusGeometry(0.76, 0.03, 12, 40);
    const shieldGeo = new THREE.IcosahedronGeometry(0.92, 0);
    const selectGeo = new THREE.RingGeometry(0.95, 1.07, 40);
    const particleGeo = new THREE.SphereGeometry(0.11, 10, 10);

    // Build 3D Node Meshes
    const nodeVisuals = new Map<string, NodeVisual>();
    const clickableMeshes: THREE.Object3D[] = [];

    nodesRef.current.forEach((node) => {
      const group = new THREE.Group();
      group.position.set(node.position[0], node.position[1], node.position[2]);

      const coreMat = new THREE.MeshStandardMaterial({
        color: STATUS_COLORS[node.status],
        emissive: STATUS_COLORS[node.status],
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.2,
      });
      const core = new THREE.Mesh(sphereGeo, coreMat);
      core.userData = { accountId: node.id };
      clickableMeshes.push(core);
      group.add(core);

      const haloMat = new THREE.MeshBasicMaterial({
        color: STATUS_COLORS[node.status],
        transparent: true,
        opacity: 0.45,
      });
      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.rotation.x = Math.PI / 2.4;
      group.add(halo);

      const shieldMat = new THREE.MeshBasicMaterial({
        color: 0xff4d45,
        wireframe: true,
        transparent: true,
        opacity: 0,
      });
      const shield = new THREE.Mesh(shieldGeo, shieldMat);
      group.add(shield);

      const selectMat = new THREE.MeshBasicMaterial({
        color: 0xe8f3ff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      });
      const selectRing = new THREE.Mesh(selectGeo, selectMat);
      group.add(selectRing);

      // Faint vertical drop line to 3D floor so node elevation is unmistakable
      const dropGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, -0.5, 0),
        new THREE.Vector3(0, -4.2 - node.position[1], 0),
      ]);
      const dropMat = new THREE.LineBasicMaterial({
        color: 0x263a47,
        transparent: true,
        opacity: 0.35,
      });
      const dropLine = new THREE.Line(dropGeo, dropMat);
      group.add(dropLine);

      scene.add(group);
      nodeVisuals.set(node.id, {
        group,
        core,
        coreMat,
        halo,
        haloMat,
        shield,
        shieldMat,
        selectRing,
        selectMat,
      });
    });

    // Build 3D Curved Link Meshes + Flowing Particles
    const nodePosMap = new Map(
      nodesRef.current.map((n) => [n.id, new THREE.Vector3(n.position[0], n.position[1], n.position[2])]),
    );
    const linkVisuals: LinkVisual[] = [];

    linksRef.current.forEach((link) => {
      const start = nodePosMap.get(link.from);
      const end = nodePosMap.get(link.to);
      if (!start || !end) return;

      const mid = start.clone().add(end).multiplyScalar(0.5);
      mid.y += link.kind === "layering" ? 1.45 : 0.75;

      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const points = curve.getPoints(28);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
      const lineMat = new THREE.LineBasicMaterial({
        color: link.kind === "layering" ? 0xf3a952 : 0x2f6370,
        transparent: true,
        opacity: link.active ? 0.65 : 0.08,
      });
      const line = new THREE.Line(lineGeo, lineMat);
      scene.add(line);

      const particleMat = new THREE.MeshBasicMaterial({
        color: link.kind === "layering" ? 0xff7b5a : 0x58e3bd,
        transparent: true,
        opacity: link.active ? 0.95 : 0,
      });

      const particles: THREE.Mesh[] = [];
      for (let i = 0; i < 2; i++) {
        const particle = new THREE.Mesh(particleGeo, particleMat);
        particle.visible = link.active;
        scene.add(particle);
        particles.push(particle);
      }

      linkVisuals.push({
        line,
        lineMat,
        curve,
        particles,
        particleMat,
        link,
      });
    });

    // Raycasting for clicking 3D nodes
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const handlePointerDown = (event: PointerEvent) => {
      pointerDownPos = { x: event.clientX, y: event.clientY };
    };

    const handlePointerUp = (event: PointerEvent) => {
      const dx = event.clientX - pointerDownPos.x;
      const dy = event.clientY - pointerDownPos.y;
      if (Math.hypot(dx, dy) > 6) return; // Ignore orbit drags

      const rect = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const hits = raycaster.intersectObjects(clickableMeshes, false);
      if (hits.length > 0) {
        const accountId = hits[0].object.userData.accountId as string | undefined;
        if (accountId) {
          onSelectRef.current(accountId);
        }
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableMeshes, false);
      canvas.style.cursor = hits.length > 0 ? "pointer" : "grab";
    };

    canvas.addEventListener("pointerdown", handlePointerDown);
    canvas.addEventListener("pointerup", handlePointerUp);
    canvas.addEventListener("pointermove", handlePointerMove);

    // Resize handling
    const resize = () => {
      const bounds = container.getBoundingClientRect();
      const width = Math.max(1, bounds.width);
      const height = Math.max(1, bounds.height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    let animationFrame = 0;
    let disposed = false;
    const projected = new THREE.Vector3();
    const clock = new THREE.Clock();

    const animate = () => {
      if (disposed) return;
      const elapsed = clock.getElapsedTime();

      controls.autoRotate = autoRotateRef.current;
      controls.update();

      const currentNodes = nodesRef.current;
      const currentLinks = linksRef.current;
      const nodeMap = new Map(currentNodes.map((n) => [n.id, n]));
      const linkStateMap = new Map(currentLinks.map((l) => [l.id, l]));

      // Sync 3D Node states & 2D projected overlay badges
      const width = container.clientWidth;
      const height = container.clientHeight;

      currentNodes.forEach((node, idx) => {
        const visual = nodeVisuals.get(node.id);
        if (!visual) return;

        const targetColor = STATUS_COLORS[node.status];
        visual.coreMat.color.setHex(targetColor);
        visual.coreMat.emissive.setHex(targetColor);
        visual.haloMat.color.setHex(targetColor);

        const isSelected = selectedRef.current === node.id;
        const pulse =
          node.status === "frozen"
            ? 1.18 + Math.sin(elapsed * 5.2 + idx) * 0.1
            : node.status === "elevated"
              ? 1.05 + Math.sin(elapsed * 3.1 + idx) * 0.06
              : 0.88;

        visual.core.scale.setScalar(pulse);
        visual.coreMat.emissiveIntensity =
          node.status === "frozen" ? 0.85 : node.status === "elevated" ? 0.58 : 0.35;

        visual.halo.rotation.z = elapsed * (node.status === "frozen" ? 1.8 : 0.7);
        visual.haloMat.opacity = node.status === "frozen" ? 0.85 : node.status === "elevated" ? 0.55 : 0.28;

        // Frozen wireframe shield cage
        if (node.status === "frozen") {
          visual.shield.rotation.y = elapsed * 0.9;
          visual.shield.rotation.x = elapsed * 0.5;
          visual.shield.scale.setScalar(1.0 + Math.sin(elapsed * 4.5) * 0.07);
          visual.shieldMat.opacity = 0.65;
        } else {
          visual.shieldMat.opacity = 0;
        }

        // Selection reticle always faces camera
        visual.selectRing.lookAt(camera.position);
        visual.selectMat.opacity = isSelected ? 0.9 : 0;

        // Project 3D position -> 2D overlay element
        const overlay = overlayRefs.current[node.id];
        if (overlay) {
          projected.copy(visual.group.position);
          projected.y += node.status === "frozen" ? 0.92 : 0.72;
          projected.project(camera);

          if (projected.z > 1) {
            overlay.style.opacity = "0";
            overlay.style.pointerEvents = "none";
          } else {
            const x = (projected.x * 0.5 + 0.5) * width;
            const y = (-projected.y * 0.5 + 0.5) * height;
            overlay.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%)`;
            overlay.style.opacity = "1";
            overlay.style.pointerEvents = "auto";
          }
        }
      });

      // Sync 3D Links & Animated Flow Particles
      linkVisuals.forEach((lv, linkIdx) => {
        const liveLink = linkStateMap.get(lv.link.id) ?? lv.link;
        const fromNode = nodeMap.get(liveLink.from);
        const toNode = nodeMap.get(liveLink.to);
        const hasFrozenEndpoint = fromNode?.status === "frozen" || toNode?.status === "frozen";

        if (!liveLink.active) {
          lv.lineMat.opacity = 0.08;
          lv.lineMat.color.setHex(0x233344);
          lv.particles.forEach((p) => {
            p.visible = false;
          });
          return;
        }

        if (liveLink.kind === "layering") {
          lv.lineMat.color.setHex(hasFrozenEndpoint ? 0xff4d45 : 0xf3a84f);
          lv.lineMat.opacity = hasFrozenEndpoint ? 0.85 : 0.78;
          lv.particleMat.color.setHex(hasFrozenEndpoint ? 0xff6a63 : 0xffbd59);
        } else {
          lv.lineMat.color.setHex(0x2d6875);
          lv.lineMat.opacity = modeRef.current === "attack" ? 0.35 : 0.58;
          lv.particleMat.color.setHex(0x58e3bd);
        }

        const speed =
          liveLink.kind === "layering"
            ? hasFrozenEndpoint
              ? 0.18
              : 0.72
            : modeRef.current === "normal"
              ? 0.34
              : 0.22;

        lv.particles.forEach((particle, pIdx) => {
          particle.visible = true;
          const t = (elapsed * speed + pIdx * 0.5 + linkIdx * 0.17) % 1;
          lv.curve.getPoint(t, particle.position);
          const scale = liveLink.kind === "layering" ? 1.25 : 0.85;
          particle.scale.setScalar(scale);
        });
      });

      renderer.render(scene, camera);
      animationFrame = window.requestAnimationFrame(animate);
    };

    animationFrame = window.requestAnimationFrame(animate);

    const handleVisibility = () => {
      if (document.hidden) {
        window.cancelAnimationFrame(animationFrame);
      } else {
        clock.getDelta();
        animationFrame = window.requestAnimationFrame(animate);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      disposed = true;
      observer.disconnect();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.cancelAnimationFrame(animationFrame);
      canvas.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("pointerup", handlePointerUp);
      canvas.removeEventListener("pointermove", handlePointerMove);
      controls.dispose();
      sphereGeo.dispose();
      haloGeo.dispose();
      shieldGeo.dispose();
      selectGeo.dispose();
      particleGeo.dispose();
      ringGeometries.forEach((g) => g.dispose());
      ringMaterials.forEach((m) => m.dispose());
      nodeVisuals.forEach((nv) => {
        nv.coreMat.dispose();
        nv.haloMat.dispose();
        nv.shieldMat.dispose();
        nv.selectMat.dispose();
      });
      linkVisuals.forEach((lv) => {
        lv.line.geometry.dispose();
        lv.lineMat.dispose();
        lv.particleMat.dispose();
      });
      renderer.dispose();
    };
  }, []);

  const frozenCount = nodes.filter((n) => n.status === "frozen").length;
  const activeEdges = links.filter((l) => l.active).length;

  return (
    <div className={`network-visual ${heightClass}`} ref={containerRef}>
      <canvas
        aria-label="Interactive 3D Three.js network graph showing financial accounts and layering activity"
        className="network-canvas"
        ref={canvasRef}
        role="img"
      />

      {/* 3D-to-2D Projected Account Badges & Red Lock Icons */}
      <div className="network-overlays">
        {nodes.map((node) => {
          const isSelected = selectedAccountId === node.id;
          const showLabel = node.status !== "normal" || isSelected || node.role === "source";
          return (
            <button
              key={node.id}
              ref={(el) => {
                overlayRefs.current[node.id] = el;
              }}
              type="button"
              onClick={() => onSelectAccount(node.id)}
              className={`graph-badge ${node.status} ${isSelected ? "selected" : ""} ${showLabel ? "prominent" : "subtle"}`}
              title={`Inspect ${node.label} (Risk ${node.riskScore})`}
            >
              {node.status === "frozen" && (
                <span className="lock-icon" aria-hidden="true">
                  <svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor">
                    <path d="M11.5 7V5a3.5 3.5 0 1 0-7 0v2H3.5A1.5 1.5 0 0 0 2 8.5v5A1.5 1.5 0 0 0 3.5 15h9a1.5 1.5 0 0 0 1.5-1.5v-5A1.5 1.5 0 0 0 12.5 7h-1Zm-5.5-2a2 2 0 1 1 4 0v2H6V5Z" />
                  </svg>
                </span>
              )}
              <span>•• {node.shortId}</span>
              {node.status === "frozen" && <span className="frozen-tag">LOCKED</span>}
              {node.status === "elevated" && <span className="risk-tag">{node.riskScore}</span>}
            </button>
          );
        })}
      </div>

      <div className="graph-toolbar">
        <button
          type="button"
          className={`graph-tool-btn ${autoRotate ? "active" : ""}`}
          onClick={() => setAutoRotate((prev) => !prev)}
        >
          {autoRotate ? "⟳ Orbit On" : "⏸ Orbit Off"}
        </button>
        <button
          type="button"
          className="graph-tool-btn"
          onClick={() => resetCameraRef.current?.()}
        >
          ⌖ Reset View
        </button>
      </div>

      {renderError && <p className="webgl-error" role="status">{renderError}</p>}

      <div className="network-legend" aria-label="Network graph legend">
        <span><i className="legend-dot mint" /> Normal P2P</span>
        <span><i className="legend-dot amber" /> Velocity Flag</span>
        <span><i className="legend-dot critical-dot" /> Frozen + Lock</span>
      </div>
      <span className="network-node-count">
        3D THREE.JS · {nodes.length} NODES · {activeEdges} ACTIVE LINKS · {frozenCount} LOCKED
      </span>
    </div>
  );
}
