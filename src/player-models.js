import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { setKitMaterials, cloneHairMaterials, disposePlayerVisualResources, configurePlayerMeshPerformance } from './player-materials.js';
import { createPlayerSponsorBadge, disposePlayerSponsorBadge } from './player-sponsor-badge.js';

const loader = new GLTFLoader();
const BASE_URL = './assets/players/';
let basePromise;
let animationPromise;
const hairPromises = new Map();
let beardPromise;

function loadBase() {
  if (!basePromise) {
    basePromise = loader.loadAsync(`${BASE_URL}base/Superhero_Male_FullBody.gltf`)
      .catch((error) => { basePromise = null; throw error; });
  }
  return basePromise;
}
function loadAnimations() {
  if (!animationPromise) {
    animationPromise = loader.loadAsync(`${BASE_URL}animations/UAL1_Standard.glb`)
      .catch((error) => { animationPromise = null; throw error; });
  }
  return animationPromise;
}
function loadBeard() {
  if (!beardPromise) {
    beardPromise = loader.loadAsync(`${BASE_URL}hairstyles/Hair_Beard.gltf`)
      .catch((error) => { beardPromise = null; throw error; });
  }
  return beardPromise;
}
function loadHair(style) {
  const files = { buzzed: 'Hair_Buzzed', shaved: 'Hair_Buzzed', fade: 'Hair_Buzzed', short: 'Hair_SimpleParted', curly: 'Hair_SimpleParted', afro: 'Hair_Buns', long: 'Hair_Long', buns: 'Hair_Buns' };
  const file = files[style];
  if (!file) return Promise.resolve(null);
  if (!hairPromises.has(file)) {
    const pending = loader.loadAsync(`${BASE_URL}hairstyles/${file}.gltf`)
      .catch((error) => { hairPromises.delete(file); throw error; });
    hairPromises.set(file, pending);
  }
  return hairPromises.get(file);
}

function attachHair(model, hairGltf, appearance) {
  if (!hairGltf?.scene) return;
  const modelBones = new Map();
  model.traverse((node) => { if (node.isBone && node.name) modelBones.set(node.name, node); });
  const sourceMesh = [];
  hairGltf.scene.traverse((node) => { if (node.isSkinnedMesh) sourceMesh.push(node); });
  for (const source of sourceMesh) {
    const bones = source.skeleton.bones.map((bone) => modelBones.get(bone.name));
    if (bones.some((bone) => !bone)) continue;
    const hair = new THREE.SkinnedMesh(source.geometry.clone(), cloneHairMaterials(source.material, appearance));
    hair.userData.p27OwnsGeometry = true;
    hair.name = `Custom_${source.name || 'Hair'}`;
    hair.position.copy(source.position); hair.quaternion.copy(source.quaternion); hair.scale.copy(source.scale);
    hair.bind(new THREE.Skeleton(bones, source.skeleton.boneInverses.map((matrix) => matrix.clone())), source.bindMatrix.clone());
    hair.frustumCulled = false;
    model.add(hair);
  }
}

function normalizeBoneName(name) {
  return String(name || '').replace(/^.*[:|]/, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
}

// Les rigs GLTF ne partagent pas tous la même convention de nommage.
// On privilégie le haut du sternum, puis la poitrine et enfin le haut du dos.
export function findSponsorChestBone(model) {
  const bones = [];
  model?.traverse?.(node => {
    if (node?.isBone && node.name) bones.push({ node, name: normalizeBoneName(node.name) });
  });
  const priorities = [
    name => name === 'spine2' || name.endsWith('spine2') || name === 'spine02',
    name => name === 'chest' || name.endsWith('chest') || name === 'upperchest',
    name => name === 'spine1' || name.endsWith('spine1') || name === 'spine01'
  ];
  for (const matches of priorities) {
    const found = bones.find(entry => matches(entry.name));
    if (found) return found.node;
  }
  return null;
}

function hasCompleteFootballKit(model) {
  let hasUpper = false;
  let hasLower = false;
  model.traverse((node) => {
    if (!node.isMesh) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    const labels = [node.name, ...materials.map((material) => material?.name || '')]
      .join(' ')
      .toLowerCase()
      .replace(/[_-]+/g, ' ');
    // Un uniforme complet peut être un seul mesh ; sinon, exiger haut et bas.
    if (/football kit|full kit|uniform|complete kit/.test(labels)) {
      hasUpper = true;
      hasLower = true;
      return;
    }
    if (/jersey|shirt|football top|upper kit|t shirt/.test(labels)) hasUpper = true;
    if (/shorts?|trousers|pants|lower kit/.test(labels)) hasLower = true;
  });
  return hasUpper && hasLower;
}

export async function mountHumanoidPlayer({ root, fallbackBody, team, isGK, appearance, onReady }) {
  try {
    // Charger d'abord le modèle de base : si son contenu ne comporte pas
    // une tenue de football complète, on conserve immédiatement le joueur
    // procédural habillé sans télécharger inutilement les animations.
    const base = await loadBase();
    if (root?.userData?.disposed) return null;
    const model = cloneSkeleton(base.scene);
    model.name = 'P27_Provisional_Male_Humanoid';
    setKitMaterials(model, team, isGK, appearance);

    // Ne jamais afficher un corps de base sans équipement. Certains modèles
    // humanoïdes (ex. SuperHero_Male) sont anatomiques et ne contiennent aucun
    // maillot/short : on conserve alors le joueur procédural déjà habillé.
    if (!hasCompleteFootballKit(model)) {
      model.traverse(node => { if (node.userData?.p27SponsorBadge) disposePlayerSponsorBadge(node); });
      disposePlayerVisualResources(model);
      return null;
    }

    const animationSource = await loadAnimations();
    if (root?.userData?.disposed) {
      disposePlayerVisualResources(model);
      return null;
    }

    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const targetHeight = 1.78;
    const scale = targetHeight / Math.max(0.001, size.y);
    model.scale.setScalar(scale);
    model.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);

    // Le badge suit le torse animé du modèle complet lorsqu'un squelette de poitrine existe.
    const sponsorBadge = createPlayerSponsorBadge(appearance?.sponsor, appearance?.kitColors?.accent || '#ffffff');
    if (sponsorBadge) {
      const chestBone = findSponsorChestBone(model);
      if (chestBone) {
        // Compensate for the imported model's root scale so the badge stays at jersey size.
        sponsorBadge.scale.setScalar(1 / scale);
        sponsorBadge.position.set(0.12 / scale, 0.08 / scale, 0.105 / scale);
        chestBone.add(sponsorBadge);
      } else disposePlayerSponsorBadge(sponsorBadge);
    }

    const hairStyle = ({ shaved: 'buzzed', fade: 'buzzed', short: 'short', curly: 'short', afro: 'buns', buns: 'buns', long: 'long' })[appearance?.hairStyle] || 'short';
    const [hair, beard] = await Promise.all([
      loadHair(hairStyle).catch(() => null),
      appearance?.beardStyle === 'beard' ? loadBeard().catch(() => null) : Promise.resolve(null)
    ]);
    // The visual may have been removed while optional accessories were loading.
    // Never attach a late GLTF to a disposed match/player instance.
    if (root?.userData?.disposed) {
      model.traverse(node => { if (node.userData?.p27SponsorBadge) disposePlayerSponsorBadge(node); });
      disposePlayerVisualResources(model);
      return null;
    }
    attachHair(model, hair, appearance);
    attachHair(model, beard, appearance);
    // Apply the mobile render policy after all optional meshes are attached.
    configurePlayerMeshPerformance(model);

    const mixer = new THREE.AnimationMixer(model);
    const bones = new Map();
    model.traverse((node) => { if (node.isBone && node.name) bones.set(node.name, node); });
    const restRotations = new Map([...bones].map(([name, bone]) => [name, bone.rotation.clone()]));
    const actions = new Map();
    for (const clip of animationSource.animations || []) actions.set(clip.name, mixer.clipAction(clip));
    let activeAction = null;
    let lastState = null;
    const play = (name) => {
      const next = actions.get(name) || actions.get('Idle_Loop');
      if (!next || next === activeAction) return;
      next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(0.18).play();
      activeAction?.fadeOut(0.18);
      activeAction = next;
    };
    // Keep the fallback visible until the first update activates the GLTF.
    // This avoids showing both representations in the same frame.
    model.visible = false;
    root.add(model);
    fallbackBody.visible = true;
    const update = (dt, state, speed = 0, action = {}) => {
      const safeDt = Math.min(Math.max(dt || 0, 0), 0.05);
      const locomotion = ['idle', 'walk', 'run'].includes(state);
      model.visible = true;
      fallbackBody.visible = false;
      if (locomotion) {
        const clip = state === 'run' ? (speed > 7.5 ? 'Sprint_Fwd_Loop' : 'Jog_Fwd_Loop') : state === 'walk' ? 'Walk_Loop' : 'Idle_Loop';
        play(clip);
        if (activeAction) activeAction.setEffectiveTimeScale(state === 'run' ? 1.08 : 1);
        mixer.update(safeDt);
      } else {
        if (activeAction && lastState !== state) { activeAction.fadeOut(0.12); activeAction = null; }
        mixer.update(safeDt);
        // Revenir à la pose de repos avant d'appliquer le geste du frame.
        for (const [name, bone] of bones) {
          const rest = restRotations.get(name);
          if (rest) bone.rotation.copy(rest);
        }
        const progress = THREE.MathUtils.clamp(action.progress ?? 0.5, 0, 1);
        const pulse = Math.sin(progress * Math.PI);
        const side = action.preferredFoot === 'left' ? 'l' : 'r';
        const other = side === 'l' ? 'r' : 'l';
        const rotate = (name, x = 0, y = 0, z = 0) => {
          const bone = bones.get(name);
          if (bone) { bone.rotation.x += x; bone.rotation.y += y; bone.rotation.z += z; }
        };
        if (state === 'pass' || state === 'shoot') {
          const power = state === 'shoot' ? 1.0 : 0.62;
          rotate('pelvis', 0.12 * pulse, 0, 0);
          rotate('spine_02', -0.16 * pulse, 0, -0.08 * pulse);
          rotate(`thigh_${side}`, -power * pulse, 0, 0);
          rotate(`calf_${side}`, 0.75 * pulse, 0, 0);
          rotate(`thigh_${other}`, 0.22 * pulse, 0, 0);
          rotate(`upperarm_${side}`, 0.2 * pulse, 0, -0.22 * pulse);
          rotate(`upperarm_${other}`, -0.45 * pulse, 0, 0.2 * pulse);
        } else if (state === 'control') {
          // Réception animée selon le pied de contact et la qualité de la première touche.
          const phase = Number.isFinite(action.phase) ? action.phase : 0;
          const stride = Math.sin(phase);
          const lift = Math.max(0, Math.cos(phase));
          const foot = action.firstTouchFoot === 'left' ? 'l' : 'r';
          const other = foot === 'l' ? 'r' : 'l';
          const quality = THREE.MathUtils.clamp(action.firstTouchQuality ?? 0.5, 0, 1);
          const weak = action.firstTouchWeakFoot === true;
          const poorReception = 1 - quality;
          const contactLift = 0.28 + (1 - poorReception) * 0.3;
          rotate('pelvis', 0.12 + poorReception * 0.2 + lift * 0.06, 0, stride * 0.035);
          rotate('spine_02', -0.08 - poorReception * 0.18, 0, -stride * 0.035);
          rotate(`thigh_${foot}`, -0.18 - contactLift * 0.42, 0, 0);
          rotate(`calf_${foot}`, 0.12 + contactLift * 0.5, 0, 0);
          rotate(`thigh_${other}`, 0.08 + stride * 0.12, 0, 0);
          rotate(`calf_${other}`, 0.08 + lift * 0.18, 0, 0);
          rotate('upperarm_l', 0.12 + poorReception * 0.24, 0, -0.12 - poorReception * 0.1);
          rotate('upperarm_r', -0.12 - poorReception * 0.24, 0, 0.12 + poorReception * 0.1);
          if (weak) {
            rotate(`thigh_${foot}`, -0.12, 0, foot === 'l' ? -0.08 : 0.08);
            rotate('spine_02', 0.04, 0, foot === 'l' ? 0.06 : -0.06);
          }
          if (action.firstTouchPressure > 0.55) {
            rotate('pelvis', 0.04, 0, foot === 'l' ? -0.08 : 0.08);
            rotate('upperarm_l', 0.12, 0, -0.08);
            rotate('upperarm_r', -0.12, 0, 0.08);
          }
        } else if (state === 'contact') {
          // Réaction courte au duel : absorption du choc, bras d'équilibre et pas de récupération.
          const impact = THREE.MathUtils.clamp(action.duelImpact ?? 0.4, 0.24, 1);
          const direction = action.duelSide === -1 ? -1 : 1;
          rotate('pelvis', 0.12 + impact * 0.22, 0, direction * impact * 0.28 * pulse);
          rotate('spine_02', -impact * 0.28 * pulse, 0, -direction * impact * 0.2 * pulse);
          rotate('thigh_l', -0.18 * pulse, 0, direction * 0.08 * pulse);
          rotate('thigh_r', 0.24 * pulse, 0, direction * 0.06 * pulse);
          rotate('calf_l', 0.32 * pulse, 0, 0);
          rotate('calf_r', 0.12 * pulse, 0, 0);
          rotate('upperarm_l', -0.55 * pulse, 0, -direction * 0.32 * pulse);
          rotate('upperarm_r', -0.42 * pulse, 0, direction * 0.38 * pulse);
        } else if (state === 'tackle' || state === 'dive') {
          const direction = (action.diveDir || 1) * (state === 'dive' ? 1 : 0.45);
          rotate('pelvis', -0.72 * pulse, 0, direction * 0.9 * pulse);
          rotate('spine_02', -0.48 * pulse, 0, direction * 0.35 * pulse);
          rotate('upperarm_l', -1.25 * pulse, 0, -0.5 * pulse);
          rotate('upperarm_r', -1.25 * pulse, 0, 0.5 * pulse);
          rotate('thigh_l', -0.5 * pulse, 0, 0); rotate('thigh_r', 0.45 * pulse, 0, 0);
        } else if (state === 'throwin') {
          // Remise en jeu : bras levés derrière la tête, tronc légèrement arqué.
          rotate('spine_02', -0.2 * pulse, 0, 0);
          rotate('upperarm_l', -2.55 * pulse, 0, -0.18);
          rotate('upperarm_r', -2.55 * pulse, 0, 0.18);
          rotate('thigh_l', 0.08 * pulse, 0, 0); rotate('thigh_r', 0.08 * pulse, 0, 0);
        } else if (state === 'corner' || state === 'goalkick') {
          // Course d'élan et frappe sur coup de pied arrêté.
          const power = state === 'goalkick' ? 0.92 : 0.72;
          rotate('pelvis', 0.16 * pulse, 0, -0.08 * pulse);
          rotate('spine_02', -0.12 * pulse, 0, 0.1 * pulse);
          rotate(`thigh_${side}`, -power * pulse, 0, 0);
          rotate(`calf_${side}`, 0.68 * pulse, 0, 0);
          rotate(`thigh_${other}`, 0.2 * pulse, 0, 0);
          rotate('upperarm_l', -0.5 * pulse, 0, -0.28 * pulse);
          rotate('upperarm_r', -0.5 * pulse, 0, 0.28 * pulse);
        } else if (state === 'skill') {
          // Chaque geste technique possède maintenant sa propre signature corporelle.
          // La progression de l'action pilote le mouvement, pas une oscillation permanente.
          const direction = action.diveDir === -1 ? -1 : 1;
          const moveId = action.skillMoveId || 'body-feint';
          const cycle = Math.sin(progress * Math.PI * 2);
          if (moveId === 'roulette') {
            rotate('pelvis', 0.12 * pulse, direction * 0.42 * pulse, direction * 0.3 * pulse);
            rotate('spine_02', -0.1 * pulse, -direction * 0.24 * pulse, -direction * 0.18 * pulse);
            rotate('thigh_l', -0.42 * pulse + cycle * 0.16, 0, direction * 0.12 * pulse);
            rotate('thigh_r', 0.34 * pulse - cycle * 0.14, 0, direction * 0.12 * pulse);
            rotate('calf_l', 0.48 * pulse, 0, 0);
            rotate('calf_r', 0.34 * pulse, 0, 0);
            rotate('upperarm_l', -0.72 * pulse, 0, -direction * 0.34 * pulse);
            rotate('upperarm_r', -0.72 * pulse, 0, direction * 0.34 * pulse);
          } else if (moveId === 'stepover') {
            rotate('pelvis', 0.06 * pulse, 0, direction * 0.12 * pulse);
            rotate('spine_02', -0.06 * pulse, 0, -direction * 0.1 * pulse);
            rotate('thigh_l', -0.24 * pulse + cycle * 0.58, 0, direction * 0.12 * pulse);
            rotate('thigh_r', 0.12 * pulse - cycle * 0.42, 0, direction * 0.1 * pulse);
            rotate('calf_l', Math.max(0, cycle) * 0.55, 0, 0);
            rotate('calf_r', Math.max(0, -cycle) * 0.5, 0, 0);
            rotate('upperarm_l', -0.3 * pulse, 0, -0.2 * pulse);
            rotate('upperarm_r', -0.3 * pulse, 0, 0.2 * pulse);
          } else if (moveId === 'double-touch') {
            rotate('pelvis', 0.08 * pulse, 0, direction * 0.2 * pulse);
            rotate('spine_02', -0.08 * pulse, 0, -direction * 0.12 * pulse);
            rotate('thigh_l', -0.36 * pulse + cycle * 0.22, 0, direction * 0.14 * pulse);
            rotate('thigh_r', 0.2 * pulse - cycle * 0.3, 0, direction * 0.12 * pulse);
            rotate('calf_l', 0.28 * pulse + Math.max(0, cycle) * 0.28, 0, 0);
            rotate('calf_r', 0.18 * pulse + Math.max(0, -cycle) * 0.34, 0, 0);
            rotate('upperarm_l', -0.42 * pulse, 0, -direction * 0.24 * pulse);
            rotate('upperarm_r', -0.26 * pulse, 0, direction * 0.2 * pulse);
          } else {
            rotate('pelvis', 0.08 * pulse, 0, direction * 0.32 * pulse);
            rotate('spine_02', -0.08 * pulse, 0, -direction * 0.2 * pulse);
            rotate('thigh_l', -0.18 * pulse, 0, direction * 0.16 * pulse);
            rotate('thigh_r', -0.18 * pulse, 0, direction * 0.16 * pulse);
            rotate('upperarm_l', -0.22 * pulse, 0, -direction * 0.22 * pulse);
            rotate('upperarm_r', -0.22 * pulse, 0, direction * 0.22 * pulse);
          }
        } else if (state === 'celebrate') {
          rotate('spine_02', -0.12, 0, 0);
          rotate('upperarm_l', -2.1, 0, -0.25);
          rotate('upperarm_r', -2.1, 0, 0.25);
          rotate('thigh_l', -0.12 * pulse, 0, 0); rotate('thigh_r', 0.12 * pulse, 0, 0);
        }
      }
      lastState = state;
    };
    onReady?.({ model, mixer, actions });
    return { model, mixer, update, dispose() { mixer.stopAllAction(); model.visible = false; model.removeFromParent(); model.traverse(node => { if (node.userData?.p27SponsorBadge) disposePlayerSponsorBadge(node); }); disposePlayerVisualResources(model); } };
  } catch (error) {
    console.warn('P25 humanoid model unavailable; procedural fallback retained.', error);
    return null;
  }
}
