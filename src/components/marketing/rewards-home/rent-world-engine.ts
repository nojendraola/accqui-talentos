import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export interface RentWorldController {
  setPaused(paused: boolean): void;
  dispose(): void;
}

export function createRentWorld(
  host: HTMLDivElement,
  initialPaused: boolean,
): RentWorldController {
  const compact = window.matchMedia("(max-width: 759px)").matches;
  const renderer = new THREE.WebGLRenderer({
    // Mobile GPUs get a deliberately lighter scene. The page still looks
    // dimensional, but it does not spend battery smoothing detail that is
    // smaller than a physical pixel on a phone.
    antialias: !compact,
    alpha: true,
    powerPreference: "low-power",
  });
  renderer.setPixelRatio(
    Math.min(window.devicePixelRatio, compact ? 1 : 1.5),
  );
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  const canvas = renderer.domElement;
  host.appendChild(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60);
  camera.position.z = 12;
  const environment = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environmentTarget = pmrem.fromScene(environment, 0.04);
  scene.environment = environmentTarget.texture;
  environment.dispose();
  pmrem.dispose();
  scene.add(new THREE.HemisphereLight(0xd9f0e7, 0x0f111e, 2.5));
  const light = new THREE.DirectionalLight(0xe6fff3, 5);
  light.position.set(-4, 5, 7);
  scene.add(light);
  const edgeLight = new THREE.PointLight(0x71d5ac, 40, 20);
  edgeLight.position.set(3, -2, 3);
  scene.add(edgeLight);

  const textures = new Set<THREE.Texture>();
  const ink = new THREE.MeshPhysicalMaterial({
    color: 0x171c29,
    roughness: 0.28,
    metalness: 0.7,
    clearcoat: 1,
  });
  const mint = new THREE.MeshPhysicalMaterial({
    color: 0xbce7d4,
    roughness: 0.24,
    metalness: 0.65,
    clearcoat: 0.8,
  });
  const silver = new THREE.MeshStandardMaterial({
    color: 0xe5f0ec,
    metalness: 0.94,
    roughness: 0.24,
  });
  const world = new THREE.Group();
  scene.add(world);
  const card = new THREE.Group();
  const coins = new THREE.Group();
  const ticket = new THREE.Group();
  world.add(card, coins, ticket);

  function slab(
    width: number,
    height: number,
    depth: number,
    radius: number,
    material: THREE.Material,
  ) {
    const shape = new THREE.Shape();
    const x = -width / 2,
      y = -height / 2,
      r = radius;
    shape.moveTo(x + r, y);
    shape.lineTo(x + width - r, y);
    shape.quadraticCurveTo(x + width, y, x + width, y + r);
    shape.lineTo(x + width, y + height - r);
    shape.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    shape.lineTo(x + r, y + height);
    shape.quadraticCurveTo(x, y + height, x, y + height - r);
    shape.lineTo(x, y + r);
    shape.quadraticCurveTo(x, y, x + r, y);
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelSize: 0.04,
      bevelThickness: 0.035,
      bevelSegments: compact ? 1 : 3,
      steps: 1,
      curveSegments: compact ? 6 : 10,
    });
    return new THREE.Mesh(geometry, material);
  }

  function label(
    parent: THREE.Group,
    width: number,
    height: number,
    draw: (ctx: CanvasRenderingContext2D) => void,
  ) {
    const surface = document.createElement("canvas");
    surface.width = width < 1 ? 256 : 1200;
    surface.height = Math.round((surface.width * height) / width);
    const ctx = surface.getContext("2d");
    if (!ctx) return;
    ctx.scale(surface.width / 1200, surface.width / 1200);
    draw(ctx);
    const texture = new THREE.CanvasTexture(surface);
    texture.colorSpace = THREE.SRGBColorSpace;
    textures.add(texture);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
      }),
    );
    mesh.position.z = 0.155;
    parent.add(mesh);
    return { ctx, texture, surface };
  }

  card.add(slab(3.8, 2.45, 0.1, 0.17, ink));
  const cardFace = label(card, 3.8, 2.45, (ctx) => {
    ctx.fillStyle = "#d9f0e7";
    ctx.font = "500 26px Arial";
    ctx.fillText("RENT REWARDS", 760, 118);
    ctx.font = "500 106px Arial";
    ctx.fillText("Rent. Rewarded.", 88, 392);
    ctx.fillStyle = "#b4bbc7";
    ctx.font = "30px Arial";
    ctx.fillText("A little more life from the rent you pay.", 88, 453);
    ctx.fillStyle = "#d9f0e7";
    ctx.font = "26px Arial";
    ctx.fillText("ELIGIBLE RENT", 88, 664);
    ctx.fillText("POINTS → POSSIBILITIES", 690, 664);
  });
  const cardBack = slab(3.83, 2.48, 0.035, 0.17, mint);
  cardBack.position.z = -0.055;
  card.add(cardBack);

  const coinGeometry = new THREE.CylinderGeometry(
    0.63,
    0.63,
    0.13,
    compact ? 28 : 64,
  );
  const rimGeometry = new THREE.TorusGeometry(
    0.54,
    0.018,
    compact ? 5 : 8,
    compact ? 28 : 64,
  );
  for (let i = 0; i < (compact ? 6 : 9); i++) {
    const coin = new THREE.Group();
    const body = new THREE.Mesh(coinGeometry, i % 3 === 0 ? silver : mint);
    body.rotation.x = Math.PI / 2;
    coin.add(body);
    const rim = new THREE.Mesh(rimGeometry, silver);
    rim.position.z = 0.079;
    coin.add(rim);
    label(coin, 0.85, 0.85, (ctx) => {
      ctx.fillStyle = "#153b31";
      ctx.textAlign = "center";
      ctx.font = "500 570px Arial";
      ctx.fillText("P", 600, 780);
    });
    coins.add(coin);
  }

  ticket.add(slab(2.65, 4.25, 0.1, 0.12, mint));
  label(ticket, 2.65, 4.25, (ctx) => {
    ctx.fillStyle = "#0f111e";
    ctx.font = "32px Arial";
    ctx.fillText("ACCQUI / YOUR NEXT PLAN", 100, 146);
    ctx.font = "600 150px Arial";
    ctx.fillText("GOOD", 100, 436);
    ctx.fillText("TIMES.", 100, 594);
    ctx.font = "32px Arial";
    ctx.fillText("POINTS TOWARDS YOUR TICKET.", 100, 710);
    ctx.strokeStyle = "#698f7e";
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 12]);
    ctx.beginPath();
    ctx.moveTo(100, 1240);
    ctx.lineTo(1100, 1240);
    ctx.stroke();
    ctx.font = "34px Arial";
    ctx.fillText("ACCQUI BOOKING FEE", 100, 1380);
    ctx.font = "500 270px Arial";
    ctx.fillText("£0", 90, 1680);
    ctx.font = "27px Arial";
    ctx.fillText("ILLUSTRATION · NOT FOR ENTRY", 100, 1820);
  });

  let disposed = false;
  let lost = false;
  const loader = new THREE.TextureLoader();
  loader.load(
    "/accqui-nightlife.jpg",
    (texture) => {
      if (disposed) {
        texture.dispose();
        return;
      }
      textures.add(texture);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.repeat.set(1, 0.3);
      texture.offset.y = 0.34;
      const photo = new THREE.Mesh(
        new THREE.PlaneGeometry(2.2, 0.85),
        new THREE.MeshBasicMaterial({ map: texture }),
      );
      photo.position.set(0, -0.05, 0.16);
      ticket.add(photo);
      renderStill();
    },
    undefined,
    () => {
      /* The ticket remains complete without photography. */
    },
  );
  const logo = new Image();
  logo.onload = () => {
    if (disposed || !cardFace) return;
    cardFace.ctx.save();
    cardFace.ctx.filter = "brightness(0) invert(1)";
    cardFace.ctx.drawImage(logo, 88, 78, 270, 85);
    cardFace.ctx.restore();
    cardFace.texture.needsUpdate = true;
    renderStill();
  };
  logo.src = "/accqui-logo.svg";

  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let paused = initialPaused;
  let progress = 0;
  let desiredProgress = 0;
  let pointerX = 0,
    pointerY = 0;
  let frame = 0,
    previousTime = 0,
    elapsed = 0;
  let mobile = window.innerWidth < 760;
  const markers = Array.from(
    document.querySelectorAll<HTMLElement>("[data-world-stage]"),
  );
  let positions: number[] = [];
  const clamp = THREE.MathUtils.clamp;
  const mix = THREE.MathUtils.lerp;

  function scroll() {
    const y = window.scrollY;
    let next = 0;
    for (let i = 0; i < positions.length - 1; i++) {
      if (y >= positions[i])
        next =
          i +
          clamp(
            (y - positions[i]) / Math.max(1, positions[i + 1] - positions[i]),
            0,
            1,
          );
    }
    desiredProgress = Math.min(next, 3);
    if (
      !frame &&
      !paused &&
      !motion.matches &&
      !document.hidden &&
      !disposed &&
      !lost
    ) {
      previousTime = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }
  function arrange() {
    const p = motion.matches ? 0 : progress;
    const toPoints = clamp(p, 0, 1);
    const toTicket = clamp(p - 1, 0, 1);
    const toEnd = clamp(p - 2, 0, 1);
    world.position.x = mobile ? 0 : mix(2.35, -2.5, toPoints) + toTicket * 4.7;
    // The mobile composition owns the lower 38% of the viewport. Keeping its
    // centre low prevents the objects from sitting underneath the headline and
    // CTA, while still revealing enough of the scene before the first scroll.
    world.position.y = mobile ? -2.05 : -0.05;
    const scale = mobile ? 0.64 : 1;
    world.scale.setScalar(scale);
    world.rotation.y = pointerX * 0.055;
    world.rotation.x = pointerY * 0.035;
    card.position.set(0, Math.sin(elapsed * 0.55) * 0.065, -toPoints * 4);
    card.rotation.set(
      0.1 + toPoints * 0.4,
      -0.38 + toPoints * 1.1,
      -0.12 - toPoints * 0.4,
    );
    card.scale.setScalar(Math.max(0.001, 1 - toPoints));
    card.visible = toPoints < 0.99;
    coins.visible = toTicket < 0.99;
    coins.children.forEach((coin, i) => {
      const angle = i * 2.399 + elapsed * 0.065;
      const radius = i === 0 ? 0 : 0.85 + i * 0.15;
      const spread = 0.3 + toPoints * 0.7;
      coin.position.set(
        Math.cos(angle) * radius * spread,
        Math.sin(angle) * radius * spread,
        (Math.sin(i * 1.3) * 0.7 + 0.4) * toPoints - (1 - toPoints) * 1.2,
      );
      coin.rotation.set(
        0.15 * Math.sin(elapsed + i),
        -0.22 + Math.sin(angle) * 0.4,
        angle * 0.1,
      );
      coin.scale.setScalar(
        (0.3 + toPoints * 0.7) * Math.max(0.001, 1 - toTicket),
      );
    });
    ticket.visible = toTicket > 0.001;
    ticket.scale.setScalar(Math.max(0.001, toTicket));
    ticket.rotation.set(-0.06, -0.3 + Math.sin(elapsed * 0.4) * 0.035, 0.1);
    ticket.position.y = Math.sin(elapsed * 0.5) * 0.07;
    host.style.opacity = String(1 - toEnd);
    host.dataset.chapter = String(Math.round(p));
  }
  function renderStill() {
    if (disposed || lost) return;
    arrange();
    renderer.render(scene, camera);
  }
  function tick(time: number) {
    frame = 0;
    if (disposed || lost || paused || motion.matches || document.hidden) return;
    // 30fps is ample for slow floating objects on a phone and materially
    // reduces heat and battery use during a long scroll narrative.
    if (mobile && time - previousTime < 32) {
      frame = requestAnimationFrame(tick);
      return;
    }
    const dt = Math.min((time - previousTime) / 1000 || 0, 0.05);
    previousTime = time;
    elapsed += dt;
    progress = mix(progress, desiredProgress, 1 - Math.exp(-dt * 7));
    // No GPU work is needed after the scene has faded out.
    if (progress < 2.999 || desiredProgress < 3) renderStill();
    if (progress < 2.999 || desiredProgress < 3)
      frame = requestAnimationFrame(tick);
  }
  function syncMotion() {
    cancelAnimationFrame(frame);
    frame = 0;
    previousTime = performance.now();
    host.dataset.renderState = lost
      ? "fallback"
      : paused || motion.matches || document.hidden
        ? "static"
        : "animated";
    if (!lost) {
      renderStill();
      if (!paused && !motion.matches && !document.hidden)
        frame = requestAnimationFrame(tick);
    }
  }
  function resize() {
    mobile = window.innerWidth < 760;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.position.z = mobile ? 11 : 12;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    positions = markers.map(
      (node) =>
        node.getBoundingClientRect().top +
        window.scrollY -
        (node.dataset.worldStage === "0" ? 0 : window.innerHeight * 0.16),
    );
    scroll();
    renderStill();
  }
  function pointer(event: PointerEvent) {
    if (event.pointerType !== "mouse" || paused || motion.matches) return;
    pointerX = event.clientX / window.innerWidth - 0.5;
    pointerY = event.clientY / window.innerHeight - 0.5;
  }
  function contextLost(event: Event) {
    event.preventDefault();
    lost = true;
    cancelAnimationFrame(frame);
    host.dataset.renderState = "fallback";
  }
  const resizeObserver = new ResizeObserver(resize);
  const root = host.closest(".rewards-home");
  if (root) resizeObserver.observe(root);
  canvas.addEventListener("webglcontextlost", contextLost);
  window.addEventListener("resize", resize);
  window.addEventListener("scroll", scroll, { passive: true });
  window.addEventListener("pointermove", pointer, { passive: true });
  motion.addEventListener("change", syncMotion);
  document.addEventListener("visibilitychange", syncMotion);
  resize();
  progress = desiredProgress;
  syncMotion();
  return {
    setPaused(value) {
      paused = value;
      pointerX = 0;
      pointerY = 0;
      syncMotion();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      logo.onload = null;
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("pointermove", pointer);
      motion.removeEventListener("change", syncMotion);
      document.removeEventListener("visibilitychange", syncMotion);
      canvas.removeEventListener("webglcontextlost", contextLost);
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>([ink, mint, silver]);
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          geometries.add(object.geometry);
          (Array.isArray(object.material)
            ? object.material
            : [object.material]
          ).forEach((material) => materials.add(material));
        }
      });
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      textures.forEach((texture) => texture.dispose());
      environmentTarget.dispose();
      renderer.dispose();
      // Release the browser's scarce WebGL context immediately. This matters
      // on mobile GPUs and during repeated page navigation, where waiting for
      // garbage collection can otherwise force the intentional HTML fallback.
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
