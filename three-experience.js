/* Heritage Auto Finance — 3D Metallic EMI Donut Ring (Three.js r188)
   Zero external CDNs, zero innerHTML. */
import * as THREE from "/vendor/three/build/three.module.js";
import { RoomEnvironment } from "/vendor/three-addons/RoomEnvironment.js";

const detectSoftwareGl = () => {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2") || probe.getContext("webgl");
    if (!gl) return { supported: false, isSoftwareGl: true };
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return {
      supported: true,
      isSoftwareGl: /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu),
    };
  } catch {
    return { supported: false, isSoftwareGl: true };
  }
};

function scheduleAfterDraw(renderer, cb, setTimerId) {
  const gl = renderer.getContext();
  if (typeof gl.fenceSync === "function") {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        setTimerId(window.setTimeout(poll, 6));
      } else {
        if (sync) gl.deleteSync(sync);
        setTimerId(window.setTimeout(cb, 80));
      }
    };
    setTimerId(window.setTimeout(poll, 6));
  } else {
    setTimerId(window.setTimeout(cb, 100));
  }
}

/* ============================================================
   INTERACTIVE 3D METALLIC EMI DONUT RING (Three.js r188)
   ============================================================ */
function initEmiRing3D() {
  const mount = document.getElementById("emiRing3dCanvas");
  if (!mount) return;

  const { supported, isSoftwareGl } = detectSoftwareGl();
  if (!supported) {
    mount.closest(".emi-ring-stage")?.classList.add("is-fallback");
    return;
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: "low-power",
    });
  } catch {
    mount.closest(".emi-ring-stage")?.classList.add("is-fallback");
    return;
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  const initW = Math.max(80, mount.clientWidth || 146);
  const initH = Math.max(80, mount.clientHeight || 146);
  renderer.setSize(initW, initH);
  renderer.domElement.setAttribute("aria-hidden", "true");
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.display = "block";
  mount.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(34, initW / initH, 0.1, 30);
  camera.position.set(0, 0.25, 5.75);
  camera.lookAt(0, 0, 0);

  scene.add(new THREE.HemisphereLight(0xe5dcff, 0x160e24, 0.75));
  const key = new THREE.DirectionalLight(0xfff1d4, 2.2);
  key.position.set(4, 5, 6);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xa67bff, 1.4);
  rim.position.set(-4, -2, -4);
  scene.add(rim);

  const ringGroup = new THREE.Group();
  ringGroup.rotation.x = 0.32;
  scene.add(ringGroup);

  const principalMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4b41a,
    metalness: 0.92,
    roughness: 0.18,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
  });
  const interestMat = new THREE.MeshPhysicalMaterial({
    color: 0x9b72e6,
    metalness: 0.76,
    roughness: 0.24,
    clearcoat: 0.65,
  });
  const innerRimMat = new THREE.MeshStandardMaterial({
    color: 0x261d38,
    metalness: 0.65,
    roughness: 0.45,
  });

  const innerTrim = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.025, 12, 64), innerRimMat);
  ringGroup.add(innerTrim);

  let principalMesh = null;
  let interestMesh = null;
  let lastRatio = -1;

  function buildArcs(ratio) {
    const clamped = Math.min(0.98, Math.max(0.05, ratio));
    if (Math.abs(clamped - lastRatio) < 0.004) return;
    lastRatio = clamped;

    if (principalMesh) {
      ringGroup.remove(principalMesh);
      principalMesh.geometry.dispose();
    }
    if (interestMesh) {
      ringGroup.remove(interestMesh);
      interestMesh.geometry.dispose();
    }

    const gap = 0.06;
    const pAngle = Math.max(0.15, clamped * Math.PI * 2 - gap);
    const iAngle = Math.max(0.15, (1 - clamped) * Math.PI * 2 - gap);

    const pGeo = new THREE.TorusGeometry(1.18, 0.22, 24, 64, pAngle);
    principalMesh = new THREE.Mesh(pGeo, principalMat);
    principalMesh.rotation.z = Math.PI / 2;
    ringGroup.add(principalMesh);

    const iGeo = new THREE.TorusGeometry(1.18, 0.19, 24, 48, iAngle);
    interestMesh = new THREE.Mesh(iGeo, interestMat);
    interestMesh.rotation.z = Math.PI / 2 + pAngle + gap;
    ringGroup.add(interestMesh);
  }

  buildArcs(0.81);

  window.heritageUpdateEmiRing = (principal, interest) => {
    const total = Math.max(1, Number(principal) + Number(interest));
    buildArcs(Math.max(0, Number(principal)) / total);
  };

  let targetRotX = 0.32;
  let targetRotY = 0;
  let isVisible = true;
  let frameId = 0;
  let lastTime = performance.now();

  mount.addEventListener("pointermove", event => {
    const rect = mount.getBoundingClientRect();
    const nx = (event.clientX - rect.left) / rect.width - 0.5;
    const ny = (event.clientY - rect.top) / rect.height - 0.5;
    targetRotY = nx * 0.8;
    targetRotX = 0.32 + ny * 0.55;
  }, { passive: true });
  mount.addEventListener("pointerleave", () => {
    targetRotX = 0.32;
    targetRotY = 0;
  }, { passive: true });

  const resize = () => {
    const w = Math.max(80, mount.clientWidth || 146);
    const h = Math.max(80, mount.clientHeight || 146);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };
  window.addEventListener("resize", resize);
  if ("ResizeObserver" in window) {
    const ro = new ResizeObserver(resize);
    ro.observe(mount);
  }
  requestAnimationFrame(resize);

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      isVisible = entries.some(entry => entry.isIntersecting);
      if (isVisible && !frameId) {
        lastTime = performance.now();
        tick();
      }
    }, { threshold: 0.05 });
    observer.observe(mount);
  }

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let spin = 0;

  function tick() {
    if (!isVisible) {
      frameId = 0;
      return;
    }
    const now = performance.now();
    const delta = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    if (!reduced && !isSoftwareGl) {
      spin += delta * 0.25;
    }
    ringGroup.rotation.x = THREE.MathUtils.damp(ringGroup.rotation.x, targetRotX, 5, delta);
    ringGroup.rotation.y = THREE.MathUtils.damp(ringGroup.rotation.y, targetRotY + Math.sin(spin) * 0.22, 4, delta);
    renderer.render(scene, camera);

    if (isSoftwareGl) {
      scheduleAfterDraw(renderer, tick, id => { frameId = id; });
    } else {
      frameId = window.requestAnimationFrame(tick);
    }
  }

  tick();

  window.addEventListener("beforeunload", () => {
    window.cancelAnimationFrame(frameId);
    window.clearTimeout(frameId);
    envTex.dispose();
    renderer.dispose();
  }, { once: true });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    initEmiRing3D();
  }, { once: true });
} else {
  initEmiRing3D();
}
