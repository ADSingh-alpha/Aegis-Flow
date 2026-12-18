import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { translations, type Language } from "./i18n";
import type { DemoMode, GraphAccountNode, GraphLink } from "./simulation";

interface NetworkGraphProps {
  nodes: GraphAccountNode[];
  links: GraphLink[];
  mode: DemoMode;
  language: Language;
  selectedAccountId: string | null;
  onSelectAccount: (accountId: string) => void;
  heightClass?: string;
  isLiveMode?: boolean;
  emptyMessage?: string;
}

interface NodeVisual {
  group: THREE.Group;
  core: THREE.Mesh;
  coreMat: THREE.MeshStandardMaterial;
  glassShell: THREE.Mesh;
  glassMat: THREE.MeshPhysicalMaterial;
  glowSprite: THREE.Sprite;
  glowMat: THREE.SpriteMaterial;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  shield: THREE.Mesh;
  shieldMat: THREE.MeshBasicMaterial;
  selectRing: THREE.Mesh;
  selectMat: THREE.MeshBasicMaterial;
  dropLine: THREE.Line;
  baseY: number;
  hoverAmount: number;
}

interface LinkVisual {
  tube: THREE.Mesh;
  tubeMat: THREE.MeshBasicMaterial;
  glowTube: THREE.Mesh;
  glowTubeMat: THREE.MeshBasicMaterial;
  curve: THREE.QuadraticBezierCurve3;
  arrows: THREE.Mesh[];
  arrowMat: THREE.MeshBasicMaterial;
  link: GraphLink;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function createGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
    grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.32, "rgba(255, 255, 255, 0.45)");
    grad.addColorStop(0.7, "rgba(255, 255, 255, 0.1)");
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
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
  language,
  selectedAccountId,
  onSelectAccount,
  heightClass = "",
  isLiveMode = false,
  emptyMessage,
}: NetworkGraphProps) {
  const tg = translations[language].graph;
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
  const syncTopologyRef = useRef<(() => void) | null>(null);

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
    const hemi = new THREE.HemisphereLight(0xd4f1ff, 0x0b1520, 0.72);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.75);
    keyLight.position.set(10, 16, 12);
    scene.add(keyLight);

    const mintFill = new THREE.PointLight(0x58e3bd, 1.6, 36);
    mintFill.position.set(-9, 5, 8);
    scene.add(mintFill);

    const riskRim = new THREE.PointLight(0xff5a52, 1.2, 34);
    riskRim.position.set(9, -3, -8);
    scene.add(riskRim);

    // Cursor-reactive 3D PointLight for specular glass reflections & proximity glow
    const cursorLight = new THREE.PointLight(0x70f5d0, 0, 15, 1.5);
    scene.add(cursorLight);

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

    // Shared geometries & glow texture for nodes, tubes, and directional flow arrows
    const glowTexture = createGlowTexture();
    const sphereGeo = new THREE.SphereGeometry(0.42, 28, 28);
    const glassShellGeo = new THREE.SphereGeometry(0.64, 32, 32);
    const haloGeo = new THREE.TorusGeometry(0.86, 0.036, 12, 48);
    const shieldGeo = new THREE.IcosahedronGeometry(0.96, 0);
    const selectGeo = new THREE.RingGeometry(0.98, 1.1, 40);
    const arrowGeo = new THREE.ConeGeometry(0.13, 0.34, 12);

    // Build / incrementally sync 3D Node & Link meshes without tearing down WebGLRenderer
    const nodeVisuals = new Map<string, NodeVisual>();
    const clickableMeshes: THREE.Object3D[] = [];
    const linkVisuals: LinkVisual[] = [];

    const clearTopologyMeshes = () => {
      clickableMeshes.length = 0;
      nodeVisuals.forEach((nv) => {
        scene.remove(nv.group);
        nv.coreMat.dispose();
        nv.glassMat.dispose();
        nv.glowMat.dispose();
        nv.haloMat.dispose();
        nv.shieldMat.dispose();
        nv.selectMat.dispose();
        nv.dropLine.geometry.dispose();
        if (Array.isArray(nv.dropLine.material)) {
          nv.dropLine.material.forEach((m) => m.dispose());
        } else {
          nv.dropLine.material.dispose();
        }
      });
      nodeVisuals.clear();

      linkVisuals.forEach((lv) => {
        scene.remove(lv.tube);
        scene.remove(lv.glowTube);
        lv.arrows.forEach((arrow) => scene.remove(arrow));
        lv.tube.geometry.dispose();
        lv.tubeMat.dispose();
        lv.glowTube.geometry.dispose();
        lv.glowTubeMat.dispose();
        lv.arrowMat.dispose();
      });
      linkVisuals.length = 0;
    };

    const syncTopology = () => {
      clearTopologyMeshes();

      nodesRef.current.forEach((node) => {
        const group = new THREE.Group();
        group.position.set(node.position[0], node.position[1], node.position[2]);

        const coreMat = new THREE.MeshStandardMaterial({
          color: STATUS_COLORS[node.status],
          emissive: STATUS_COLORS[node.status],
          emissiveIntensity: 0.55,
          roughness: 0.2,
          metalness: 0.15,
        });
        const core = new THREE.Mesh(sphereGeo, coreMat);
        group.add(core);

        const glassMat = new THREE.MeshPhysicalMaterial({
          color: 0xdff6ff,
          emissive: STATUS_COLORS[node.status],
          emissiveIntensity: 0.12,
          roughness: 0.08,
          metalness: 0.05,
          clearcoat: 1.0,
          clearcoatRoughness: 0.06,
          reflectivity: 1.0,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
        });
        const glassShell = new THREE.Mesh(glassShellGeo, glassMat);
        glassShell.userData = { accountId: node.id };
        clickableMeshes.push(glassShell);
        group.add(glassShell);

        // Soft radial glow sprite ONLY visible on suspicious (elevated/frozen) nodes
        const glowMat = new THREE.SpriteMaterial({
          map: glowTexture,
          color: STATUS_COLORS[node.status],
          transparent: true,
          opacity: node.status === "normal" ? 0 : 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const glowSprite = new THREE.Sprite(glowMat);
        glowSprite.scale.set(2.9, 2.9, 1);
        glowSprite.visible = node.status !== "normal";
        group.add(glowSprite);

        // Suspicious-only rotating glow ring
        const haloMat = new THREE.MeshBasicMaterial({
          color: STATUS_COLORS[node.status],
          transparent: true,
          opacity: node.status === "normal" ? 0 : 0.65,
        });
        const halo = new THREE.Mesh(haloGeo, haloMat);
        halo.rotation.x = Math.PI / 2.4;
        halo.visible = node.status !== "normal";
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
          glassShell,
          glassMat,
          glowSprite,
          glowMat,
          halo,
          haloMat,
          shield,
          shieldMat,
          selectRing,
          selectMat,
          dropLine,
          baseY: node.position[1],
          hoverAmount: 0,
        });
      });

      const nodePosMap = new Map(
        nodesRef.current.map((n) => [n.id, new THREE.Vector3(n.position[0], n.position[1], n.position[2])]),
      );

      linksRef.current.forEach((link) => {
        const start = nodePosMap.get(link.from);
        const end = nodePosMap.get(link.to);
        if (!start || !end) return;

        const mid = start.clone().add(end).multiplyScalar(0.5);
        mid.y += link.kind === "layering" ? 1.5 : 0.8;

        const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
        const tubeGeo = new THREE.TubeGeometry(curve, 32, link.kind === "layering" ? 0.032 : 0.02, 8, false);
        const tubeMat = new THREE.MeshBasicMaterial({
          color: link.kind === "layering" ? 0xf3a952 : 0x3b8694,
          transparent: true,
          opacity: link.active ? 0.78 : 0.08,
        });
        const tube = new THREE.Mesh(tubeGeo, tubeMat);
        scene.add(tube);

        const glowTubeGeo = new THREE.TubeGeometry(curve, 32, link.kind === "layering" ? 0.09 : 0.055, 8, false);
        const glowTubeMat = new THREE.MeshBasicMaterial({
          color: link.kind === "layering" ? 0xff9f45 : 0x58e3bd,
          transparent: true,
          opacity: link.active ? 0.18 : 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const glowTube = new THREE.Mesh(glowTubeGeo, glowTubeMat);
        glowTube.visible = link.active;
        scene.add(glowTube);

        const arrowMat = new THREE.MeshBasicMaterial({
          color: link.kind === "layering" ? 0xff9f43 : 0x67f0ca,
          transparent: true,
          opacity: link.active ? 0.96 : 0,
        });

        const arrows: THREE.Mesh[] = [];
        for (let i = 0; i < 2; i++) {
          const arrow = new THREE.Mesh(arrowGeo, arrowMat);
          arrow.visible = link.active;
          scene.add(arrow);
          arrows.push(arrow);
        }

        linkVisuals.push({
          tube,
          tubeMat,
          glowTube,
          glowTubeMat,
          curve,
          arrows,
          arrowMat,
          link,
        });
      });
    };

    syncTopologyRef.current = syncTopology;
    syncTopology();

    // Raycasting for clicking 3D nodes & cursor-proximity 3D glow
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const cursorPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const cursorWorldPos = new THREE.Vector3();
    let pointerActive = false;
    let hoveredAccountId: string | null = null;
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
      pointerActive = true;
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const hits = raycaster.intersectObjects(clickableMeshes, false);
      hoveredAccountId =
        hits.length > 0 ? ((hits[0].object.userData.accountId as string | undefined) ?? null) : null;
      canvas.style.cursor = hoveredAccountId ? "pointer" : "grab";
    };

    const handlePointerLeave = () => {
      pointerActive = false;
      hoveredAccountId = null;
      canvas.style.cursor = "grab";
    };

    canvas.addEventListener("pointerdown", handlePointerDown);
    canvas.addEventListener("pointerup", handlePointerUp);
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerleave", handlePointerLeave);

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
    const tangent = new THREE.Vector3();
    const clock = new THREE.Clock();

    const animate = () => {
      if (disposed) return;
      const elapsed = clock.getElapsedTime();

      controls.autoRotate = autoRotateRef.current;
      controls.update();

      // Update cursor-following 3D light on camera-facing plane
      if (pointerActive) {
        camera.getWorldDirection(cursorPlane.normal).negate();
        cursorPlane.constant = 0;
        raycaster.setFromCamera(pointer, camera);
        if (raycaster.ray.intersectPlane(cursorPlane, cursorWorldPos)) {
          cursorLight.position.lerp(cursorWorldPos, 0.25);
        }
        cursorLight.intensity += (4.2 - cursorLight.intensity) * 0.16;
        cursorLight.color.setHex(modeRef.current === "attack" ? 0xff9f68 : 0x70f5d0);
      } else {
        cursorLight.intensity += (0 - cursorLight.intensity) * 0.12;
      }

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

        // Cursor reach proximity in 3D space
        let targetHover = 0;
        if (pointerActive) {
          if (hoveredAccountId === node.id) {
            targetHover = 1;
          } else {
            const distToRay = Math.sqrt(raycaster.ray.distanceSqToPoint(visual.group.position));
            targetHover = Math.max(0, 1 - distToRay / 3.1) * 0.85;
          }
        }
        visual.hoverAmount += (targetHover - visual.hoverAmount) * 0.16;

        // Elevate hovered / cursor-reached node smoothly along Y
        visual.group.position.y = visual.baseY + visual.hoverAmount * 0.42;

        const targetColor = STATUS_COLORS[node.status];
        visual.coreMat.color.setHex(targetColor);
        visual.coreMat.emissive.setHex(targetColor);
        visual.glassMat.emissive.setHex(targetColor);
        visual.haloMat.color.setHex(targetColor);
        visual.glowMat.color.setHex(targetColor);

        const isSuspicious = node.status !== "normal";
        const isSelected = selectedRef.current === node.id;
        const basePulse =
          node.status === "frozen"
            ? 1.18 + Math.sin(elapsed * 5.2 + idx) * 0.1
            : node.status === "elevated"
              ? 1.05 + Math.sin(elapsed * 3.1 + idx) * 0.06
              : 0.92;
        const scaleBoost = 1 + visual.hoverAmount * 0.28;

        visual.core.scale.setScalar(basePulse * scaleBoost);
        visual.glassShell.scale.setScalar((node.status === "frozen" ? 1.15 : 1.0) * scaleBoost);
        visual.coreMat.emissiveIntensity =
          (node.status === "frozen" ? 0.96 : node.status === "elevated" ? 0.68 : 0.36) +
          visual.hoverAmount * 0.72;
        visual.glassMat.emissiveIntensity = (isSuspicious ? 0.18 : 0.06) + visual.hoverAmount * 0.32;
        visual.glassMat.opacity = 0.34 + visual.hoverAmount * 0.2;

        // Only suspicious (elevated / frozen) nodes get the glowing red/amber ring & radial aura
        visual.halo.visible = isSuspicious;
        visual.glowSprite.visible = isSuspicious;
        if (isSuspicious) {
          visual.halo.rotation.z = elapsed * (node.status === "frozen" ? 1.8 : 0.85 + visual.hoverAmount);
          visual.halo.scale.setScalar(1 + visual.hoverAmount * 0.22);
          visual.haloMat.opacity = Math.min(
            0.96,
            (node.status === "frozen" ? 0.88 : 0.68) + visual.hoverAmount * 0.25,
          );
          const auraPulse = 2.8 + Math.sin(elapsed * 3.6 + idx) * 0.22 + visual.hoverAmount * 0.6;
          visual.glowSprite.scale.set(auraPulse, auraPulse, 1);
          visual.glowMat.opacity = (node.status === "frozen" ? 0.82 : 0.62) + visual.hoverAmount * 0.25;
        }

        // Frozen wireframe shield cage
        if (node.status === "frozen") {
          visual.shield.rotation.y = elapsed * 0.9;
          visual.shield.rotation.x = elapsed * 0.5;
          visual.shield.scale.setScalar((1.0 + Math.sin(elapsed * 4.5) * 0.07) * (1 + visual.hoverAmount * 0.16));
          visual.shieldMat.opacity = 0.68;
        } else {
          visual.shieldMat.opacity = 0;
        }

        // Selection reticle always faces camera
        visual.selectRing.lookAt(camera.position);
        visual.selectMat.opacity = isSelected ? 0.92 : visual.hoverAmount * 0.45;

        // Project 3D position -> 2D overlay element
        const overlay = overlayRefs.current[node.id];
        if (overlay) {
          projected.copy(visual.group.position);
          projected.y += node.status === "frozen" ? 0.98 : 0.76;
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
            overlay.classList.toggle("cursor-near", visual.hoverAmount > 0.32);
          }
        }
      });

      // Sync 3D Glowing Tubes & Directional Flow Arrows
      linkVisuals.forEach((lv, linkIdx) => {
        const liveLink = linkStateMap.get(lv.link.id) ?? lv.link;
        const fromNode = nodeMap.get(liveLink.from);
        const toNode = nodeMap.get(liveLink.to);
        const hasFrozenEndpoint = fromNode?.status === "frozen" || toNode?.status === "frozen";

        if (!liveLink.active) {
          lv.tubeMat.opacity = 0.07;
          lv.tubeMat.color.setHex(0x233344);
          lv.glowTube.visible = false;
          lv.arrows.forEach((arrow) => {
            arrow.visible = false;
          });
          return;
        }

        lv.glowTube.visible = true;
        if (liveLink.kind === "layering") {
          const beamColor = hasFrozenEndpoint ? 0xff4d45 : 0xf3a84f;
          lv.tubeMat.color.setHex(beamColor);
          lv.tubeMat.opacity = hasFrozenEndpoint ? 0.88 : 0.82;
          lv.glowTubeMat.color.setHex(beamColor);
          lv.glowTubeMat.opacity = hasFrozenEndpoint ? 0.28 : 0.22;
          lv.arrowMat.color.setHex(hasFrozenEndpoint ? 0xff7069 : 0xffca6b);
          lv.arrowMat.opacity = 0.98;
        } else {
          lv.tubeMat.color.setHex(0x36808f);
          lv.tubeMat.opacity = modeRef.current === "attack" ? 0.32 : 0.62;
          lv.glowTubeMat.color.setHex(0x58e3bd);
          lv.glowTubeMat.opacity = modeRef.current === "attack" ? 0.08 : 0.16;
          lv.arrowMat.color.setHex(0x67f0ca);
          lv.arrowMat.opacity = 0.92;
        }

        const speed =
          liveLink.kind === "layering"
            ? hasFrozenEndpoint
              ? 0.18
              : 0.64
            : modeRef.current === "normal"
              ? 0.34
              : 0.22;

        lv.arrows.forEach((arrow, aIdx) => {
          arrow.visible = true;
          const t = (elapsed * speed + aIdx * 0.5 + linkIdx * 0.17) % 1;
          lv.curve.getPoint(t, arrow.position);
          lv.curve.getTangent(t, tangent).normalize();
          arrow.quaternion.setFromUnitVectors(UP_AXIS, tangent);
          const scale = liveLink.kind === "layering" ? 1.15 : 0.85;
          arrow.scale.setScalar(scale);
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
      canvas.removeEventListener("pointerleave", handlePointerLeave);
      controls.dispose();
      glowTexture.dispose();
      sphereGeo.dispose();
      glassShellGeo.dispose();
      haloGeo.dispose();
      shieldGeo.dispose();
      selectGeo.dispose();
      arrowGeo.dispose();
      ringGeometries.forEach((g) => g.dispose());
      ringMaterials.forEach((m) => m.dispose());
      clearTopologyMeshes();
      syncTopologyRef.current = null;
      renderer.dispose();
    };
  }, []);

  const topologyKey = `${nodes
    .map((n) => `${n.id}@${n.position[0]},${n.position[1]},${n.position[2]}`)
    .join("|")}::${links.map((l) => l.id).join("|")}`;

  useEffect(() => {
    syncTopologyRef.current?.();
  }, [topologyKey]);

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
              {node.status === "frozen" && (
                <span className="frozen-tag">{language === "hi" ? "लॉक" : "LOCKED"}</span>
              )}
              {node.status === "elevated" && <span className="risk-tag">{node.riskScore}</span>}
            </button>
          );
        })}
      </div>

      <div className="graph-toolbar" role="toolbar" aria-label="3D graph camera controls">
        <button
          type="button"
          className={`graph-tool-btn ${autoRotate ? "active" : ""}`}
          onClick={() => setAutoRotate((prev) => !prev)}
        >
          {autoRotate ? tg.orbitOn : tg.orbitOff}
        </button>
        <span className="graph-toolbar-divider" aria-hidden="true" />
        <button
          type="button"
          className="graph-tool-btn"
          onClick={() => resetCameraRef.current?.()}
        >
          {tg.resetView}
        </button>
      </div>

      {renderError && <p className="webgl-error" role="status">{renderError}</p>}
      {!renderError && nodes.length === 0 && (
        <p className="webgl-error" role="status">
          {emptyMessage ?? (language === "hi" ? "ग्राफ़ के लिए कोई खाता डेटा नहीं मिला।" : "No account network nodes available.")}
        </p>
      )}

      <div className="network-legend" aria-label="Network graph legend">
        <span><i className="legend-dot mint" /> {tg.legendNormal}</span>
        <span><i className="legend-dot amber" /> {isLiveMode ? (language === "hi" ? "सलाहकार उच्च जोखिम" : "Advisory High Risk") : tg.legendFlagged}</span>
        {!isLiveMode && <span><i className="legend-dot critical-dot" /> {tg.legendFrozen}</span>}
        <span><i className="legend-arrow">→</i> {tg.legendHop}</span>
      </div>
      <span className="network-node-count">
        {isLiveMode
          ? `${nodes.length} ${language === "hi" ? "खाते" : "accounts"} · ${activeEdges} ${language === "hi" ? "कनेक्शन" : "edges"}`
          : tg.statsLine(nodes.length, activeEdges, frozenCount)}
      </span>
    </div>
  );
}
