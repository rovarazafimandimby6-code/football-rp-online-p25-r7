import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { setKitMaterials, cloneHairMaterials } from './player-materials.js';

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
    hair.name = `Custom_${source.name || 'Hair'}`;
    hair.position.copy(source.position); hair.quaternion.copy(source.quaternion); hair.scale.copy(source.scale);
    hair.bind(new THREE.Skeleton(bones, source.skeleton.boneInverses.map((matrix) => matrix.clone())), source.bindMatrix.clone());
    hair.frustumCulled = false;
    model.add(hair);
  }
}

export async function mountHumanoidPlayer({ root, fallbackBody, team, isGK, appearance, onReady }) {
  try {
    const [base, animationSource] = await Promise.all([loadBase(), loadAnimations()]);
    if (root?.userData?.disposed) return null;
    const model = cloneSkeleton(base.scene);
    model.name = 'P27_Provisional_Male_Humanoid';
    model.traverse((node) => { if (node.isMesh) { node.castShadow = true; node.receiveShadow = true; } });
    setKitMaterials(model, team, isGK, appearance);

    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const targetHeight = 1.78;
    const scale = targetHeight / Math.max(0.001, size.y);
    model.scale.setScalar(scale);
    model.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);

    const hairStyle = ({ shaved: 'buzzed', fade: 'buzzed', short: 'short', curly: 'short', afro: 'buns', buns: 'buns', long: 'long' })[appearance?.hairStyle] || 'short';
    const [hair, beard] = await Promise.all([
      loadHair(hairStyle).catch(() => null),
      appearance?.beardStyle === 'beard' ? loadBeard().catch(() => null) : Promise.resolve(null)
    ]);
    // The visual may have been removed while optional accessories were loading.
    // Never attach a late GLTF to a disposed match/player instance.
    if (root?.userData?.disposed) {
      model.traverse((node) => {
        if (node.isSkinnedMesh) {
          node.geometry?.dispose?.();
          const materials = Array.isArray(node.material) ? node.material : [node.material];
          materials.forEach((material) => material?.dispose?.());
        }
      });
      return null;
    }
    attachHair(model, hair, appearance);
    attachHair(model, beard, appearance);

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
          // Conduite de balle procédurale : alternance des appuis et contre-mouvement des bras.
          const phase = Number.isFinite(action.phase) ? action.phase : 0;
          const stride = Math.sin(phase);
          const lift = Math.max(0, Math.cos(phase));
          rotate('pelvis', 0.2 + lift * 0.12, 0, stride * 0.055);
          rotate('spine_02', -0.16 - lift * 0.06, 0, -stride * 0.045);
          rotate('thigh_l', -0.22 - stride * 0.24, 0, 0);
          rotate('calf_l', 0.18 + lift * 0.42, 0, 0);
          rotate('thigh_r', 0.08 + stride * 0.24, 0, 0);
          rotate('calf_r', 0.12 + Math.max(0, -Math.cos(phase)) * 0.38, 0, 0);
          rotate('upperarm_l', 0.18 + stride * 0.12, 0, -0.12);
          rotate('upperarm_r', -0.18 - stride * 0.12, 0, 0.12);
        } else if (state === 'tackle' || state === 'dive') {
          const direction = (action.diveDir || 1) * (state === 'dive' ? 1 : 0.45);
          rotate('pelvis', -0.72 * pulse, 0, direction * 0.9 * pulse);
          rotate('spine_02', -0.48 * pulse, 0, direction * 0.35 * pulse);
          rotate('upperarm_l', -1.25 * pulse, 0, -0.5 * pulse);
          rotate('upperarm_r', -1.25 * pulse, 0, 0.5 * pulse);
          rotate('thigh_l', -0.5 * pulse, 0, 0); rotate('thigh_r', 0.45 * pulse, 0, 0);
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
    return { model, mixer, update, dispose() { mixer.stopAllAction(); model.traverse((node) => { if (node.isSkinnedMesh) { node.geometry?.dispose?.(); const mats = Array.isArray(node.material) ? node.material : [node.material]; mats.forEach((mat) => mat?.dispose?.()); } }); } };
  } catch (error) {
    console.warn('P25 humanoid model unavailable; procedural fallback retained.', error);
    return null;
  }
}
