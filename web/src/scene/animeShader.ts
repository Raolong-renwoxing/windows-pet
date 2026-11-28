import * as THREE from 'three';

export interface AnimeMaterialBundle {
  faceMaterial: THREE.ShaderMaterial | null;
}

const ANIME_VERT = /* glsl */ `
  #include <common>
  #include <uv_pars_vertex>
  #include <skinning_pars_vertex>

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    #include <skinbase_vertex>
    #include <beginnormal_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    #include <project_vertex>

    vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
    vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  }
`;

const ANIME_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uLightDir;
  uniform vec3 uShadowTint;
  uniform vec3 uRimColor;
  uniform float uIsFace;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  vec3 srgbToLinear(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(2.2));
  }

  vec3 linearToSrgb(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  }

  void main() {
    vec4 texel = texture2D(uMap, vUv);
    // Three.js WebGL2 uploads SRGBColorSpace textures as SRGB8_ALPHA8, so texture2D already returns linear RGB!
    vec3 albedo = texel.rgb;

    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uLightDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 H = normalize(L + V);

    float ndl = dot(N, L);
    float halfLambert = ndl * 0.5 + 0.5;

    vec3 lit;
    if (uIsFace > 0.5) {
      // Luminous anime face lighting: broad lit zone + ultra-soft warm peach shadow
      float faceRamp = smoothstep(0.24, 0.52, halfLambert);
      vec3 shadowCol = albedo * uShadowTint * 0.90;
      vec3 brightCol = albedo * 1.03;
      lit = mix(shadowCol, brightCol, faceRamp);
    } else {
      // Top-tier anime 2-band cel shading with warm tinted shadow & subtle specular halo
      float band1 = smoothstep(0.41, 0.49, halfLambert);
      float band2 = smoothstep(0.68, 0.80, halfLambert);

      vec3 shadowCol = albedo * uShadowTint * 0.78;
      vec3 midCol = albedo * 0.96;
      vec3 hiCol = albedo * 1.07;

      lit = mix(shadowCol, midCol, band1);
      lit = mix(lit, hiCol, band2 * 0.65);

      // Silky anime hair specular sheen ("angel ring" on warm brown OR cool dark hair)
      float isBrownHair = smoothstep(0.06, 0.22, albedo.r - albedo.b) * (1.0 - smoothstep(0.32, 0.58, albedo.g));
      float isDarkHair = (1.0 - smoothstep(0.03, 0.12, dot(albedo, vec3(0.299, 0.587, 0.114)))) * smoothstep(0.65, 0.85, vWorldPos.y);
      float specAngle = pow(max(dot(N, H), 0.0), 22.0);
      float haloMask = smoothstep(0.18, 0.55, N.y) * smoothstep(0.0, 0.5, N.z);
      lit += isBrownHair * specAngle * haloMask * vec3(0.26, 0.19, 0.14);
      lit += isDarkHair * specAngle * haloMask * vec3(0.22, 0.24, 0.28);
    }

    // Soft anime Fresnel backlight rim along hair waves, red cape, and jacket silhouette
    float fresnel = 1.0 - max(dot(N, V), 0.0);
    float rim = smoothstep(0.64, 0.90, fresnel) * smoothstep(0.18, 0.70, halfLambert);
    lit += rim * uRimColor * (uIsFace > 0.5 ? 0.10 : 0.24);

    // Subtle soft studio ambient lift
    lit = max(lit, albedo * 0.58);
    vec3 outCol = linearToSrgb(clamp(lit, 0.0, 1.0));
    gl_FragColor = vec4(outCol, texel.a);
  }
`;

const OUTLINE_VERT = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  uniform float uThickness;

  void main() {
    #include <skinbase_vertex>
    #include <beginnormal_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>

    // Suppress back-face outline extrusion on front-facing inner eye-corner/face ridges
    float isFrontFaceZone = step(0.64, position.y) * step(0.12, position.z) * (1.0 - step(0.205, abs(position.x)));
    float frontFacing = smoothstep(0.25, 0.55, normalize(normal).z);
    float thick = uThickness * (1.0 - isFrontFaceZone * frontFacing);

    transformed += normalize(objectNormal) * thick;
    #include <project_vertex>
  }
`;

const OUTLINE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  void main() {
    gl_FragColor = vec4(uColor, 1.0);
  }
`;

export function createAnimeSkinnedMaterial(opts: {
  map: THREE.Texture | null;
  isFace: boolean;
  lightDir?: THREE.Vector3;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: ANIME_VERT,
    fragmentShader: ANIME_FRAG,
    side: opts.isFace ? THREE.FrontSide : THREE.DoubleSide,
    uniforms: {
      uMap: { value: opts.map },
      uLightDir: { value: (opts.lightDir || new THREE.Vector3(0.45, 0.72, 0.85)).clone().normalize() },
      uShadowTint: {
        value: opts.isFace ? new THREE.Color(0xf6d3d6) : new THREE.Color(0xd9cbe3),
      },
      uRimColor: { value: new THREE.Color(0xfff0df) },
      uIsFace: { value: opts.isFace ? 1.0 : 0.0 },
    },
  });
}

export function createAnimeOutlineMaterial(thickness: number, hexColor = 0x4b2b22): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: OUTLINE_VERT,
    fragmentShader: OUTLINE_FRAG,
    side: THREE.BackSide,
    depthWrite: true,
    uniforms: {
      uThickness: { value: thickness },
      uColor: { value: new THREE.Color(hexColor) },
    },
  });
}

export function upgradeJingjingToAnimeStyle(model: THREE.Object3D): AnimeMaterialBundle {
  let faceMaterial: THREE.ShaderMaterial | null = null;
  const targets: Array<{ sm: THREE.SkinnedMesh; isFace: boolean }> = [];

  model.traverse((obj) => {
    if (!(obj as THREE.SkinnedMesh).isSkinnedMesh) return;
    const sm = obj as THREE.SkinnedMesh;
    sm.frustumCulled = false;

    const origMat = Array.isArray(sm.material) ? sm.material[0] : sm.material;
    const isFace = origMat?.name === 'JingjingFace' || origMat?.name === 'ChaoFace';
    const map = (origMat as THREE.MeshStandardMaterial | undefined)?.map || null;

    const animeMat = createAnimeSkinnedMaterial({ map, isFace });
    sm.material = animeMat;
    if (isFace) faceMaterial = animeMat;

    targets.push({ sm, isFace });
  });

  // Add synchronized back-face inverted-hull warm chocolate-brown anime lineart on body/hair/clothes
  // (Skip inner face surface so sculpted eye sockets never get stray contour lines during blink/smile)
  for (const { sm, isFace } of targets) {
    if (isFace) continue;
    const outlineMat = createAnimeOutlineMaterial(0.0034, 0x4b2b22);
    const outlineMesh = new THREE.SkinnedMesh(sm.geometry, outlineMat);
    outlineMesh.name = sm.name + '_Outline';
    outlineMesh.frustumCulled = false;
    outlineMesh.renderOrder = -1;
    outlineMesh.bind(sm.skeleton, sm.bindMatrix);
    sm.parent?.add(outlineMesh);
  }

  return { faceMaterial };
}

export function upgradeTripoToStudioPbr(model: THREE.Object3D, hairSheenColor = 0xd9a882): void {
  model.traverse((obj) => {
    if (!(obj as THREE.SkinnedMesh).isSkinnedMesh) return;
    const sm = obj as THREE.SkinnedMesh;
    sm.frustumCulled = false;
    sm.castShadow = true;
    sm.receiveShadow = true;

    const srcMats = Array.isArray(sm.material) ? sm.material : [sm.material];
    const upgraded = srcMats.map((m) => {
      if (!m || !(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return m;
      const src = m as THREE.MeshStandardMaterial;
      const name = src.name;

      const common = {
        name,
        map: src.map,
        normalMap: src.normalMap,
        aoMap: src.aoMap,
        side: THREE.DoubleSide,
      };

      let phys: THREE.MeshPhysicalMaterial;
      if (name === 'TripoEyes') {
        phys = new THREE.MeshPhysicalMaterial({
          ...common,
          roughness: 0.34,
          metalness: 0.0,
          clearcoat: 0.18,
          clearcoatRoughness: 0.25,
          specularIntensity: 0.35,
          envMapIntensity: 0.28,
          normalScale: new THREE.Vector2(0.10, 0.10),
          aoMapIntensity: 0.20,
        });
      } else if (name === 'TripoLips') {
        phys = new THREE.MeshPhysicalMaterial({
          ...common,
          roughness: 0.54,
          metalness: 0.0,
          clearcoat: 0.12,
          clearcoatRoughness: 0.38,
          specularIntensity: 0.32,
          envMapIntensity: 0.25,
          normalScale: new THREE.Vector2(0.20, 0.20),
          aoMapIntensity: 0.35,
        });
      } else if (name === 'TripoSkin') {
        phys = new THREE.MeshPhysicalMaterial({
          ...common,
          roughnessMap: src.roughnessMap,
          roughness: 1.0,
          metalness: 0.0,
          clearcoat: 0.0,
          specularIntensity: 0.24,
          sheen: 0.16,
          sheenRoughness: 0.85,
          sheenColor: new THREE.Color(0xffcfc2),
          envMapIntensity: 0.20,
          normalScale: new THREE.Vector2(0.18, 0.18),
          aoMapIntensity: 0.45,
        });
      } else if (name === 'TripoHair') {
        phys = new THREE.MeshPhysicalMaterial({
          ...common,
          roughnessMap: src.roughnessMap,
          roughness: 1.0,
          metalness: 0.0,
          clearcoat: 0.0,
          specularIntensity: 0.22,
          sheen: 0.26,
          sheenRoughness: 0.68,
          sheenColor: new THREE.Color(hairSheenColor),
          envMapIntensity: 0.20,
          normalScale: new THREE.Vector2(0.45, 0.45),
          aoMapIntensity: 0.72,
        });
      } else {
        phys = new THREE.MeshPhysicalMaterial({
          ...common,
          roughnessMap: src.roughnessMap,
          roughness: 1.0,
          metalness: 0.0,
          clearcoat: 0.0,
          specularIntensity: 0.08,
          sheen: 0.08,
          sheenRoughness: 0.92,
          sheenColor: new THREE.Color(0x9c9894),
          envMapIntensity: 0.15,
          normalScale: new THREE.Vector2(0.65, 0.65),
          aoMapIntensity: 0.85,
        });
      }

      src.dispose();
      return phys;
    });

    sm.material = Array.isArray(sm.material) ? upgraded : upgraded[0];
  });
}
