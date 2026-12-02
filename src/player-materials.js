import * as THREE from 'three';

const HAIR_COLOR_HEX = Object.freeze({
  dark: '#171311', black: '#090909', brown: '#4a2f1d', auburn: '#713b24', blond: '#c6a35b', gray: '#888b91'
});

export function setKitMaterials(model, team, isGK, appearance) {
  const palette = appearance?.kitColors;
  const primary = palette?.primary || (team === 'blue' ? '#2676f2' : '#e03d35');
  const secondary = palette?.secondary || (team === 'blue' ? '#123269' : '#1b1d24');
  const accent = palette?.accent || '#f4f7fb';
  const hairColor = HAIR_COLOR_HEX[appearance?.hairColor] || HAIR_COLOR_HEX.dark;
  const eyeScale = { almond: [1, 0.78], round: [1.12, 1.12], 'deep-set': [0.92, 0.86], hooded: [1.02, 0.7] }[appearance?.eyeShape] || [1, 1];
  model.traverse((object) => {
    if (/^eyes?$/i.test(object.name || '')) {
      // Keep the imported GLTF scale as the immutable baseline: reapplying
      // appearance (preview refresh, profile restore) must not compound it.
      object.userData ||= {};
      if (!object.userData.p27BaseEyeScale) {
        object.userData.p27BaseEyeScale = object.scale.clone
          ? object.scale.clone()
          : { x: object.scale.x, y: object.scale.y, z: object.scale.z };
      }
      const base = object.userData.p27BaseEyeScale;
      object.scale.x = base.x * eyeScale[0];
      object.scale.y = base.y * eyeScale[1];
      object.scale.z = base.z;
    }
    if (!object.isMesh || !object.material) return;
    // Clone every material per mesh to isolate player instances and shared GLTF resources.
    const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material];
    const materials = sourceMaterials.map((material) => {
      if (!material?.clone) return material;
      const owned = material.clone();
      owned.userData ||= {};
      owned.userData.p27OwnedByPlayer = true;
      return owned;
    });
    object.material = Array.isArray(object.material) ? materials : materials[0];
    for (const material of materials) {
      const name = (material?.name || '').toLowerCase();
      // Only explicitly named football garments may receive club colours.
      // Never tint generic body/superhero materials: their atlas includes skin.
      if (/hair|eyebrow|brow/.test(name)) {
        material.color?.set(hairColor);
      } else if (/shirt|jersey|cloth|uniform|kit/.test(name) && !/skin|hair|eye/.test(name)) {
        material.color?.set(isGK ? accent : primary);
        if (material.roughness !== undefined) material.roughness = 0.82;
      } else if (/short|pant|trouser/.test(name)) material.color?.set(secondary);
    }
  });
}

export function cloneHairMaterials(source, appearance = null) {
  const hairColor = HAIR_COLOR_HEX[appearance?.hairColor] || HAIR_COLOR_HEX.dark;
  const list = Array.isArray(source) ? source : [source];
  const cloned = list.map((material) => {
    if (!material) return material;
    const copy = material.clone ? material.clone() : material;
    if (copy !== material) {
      copy.userData ||= {};
      copy.userData.p27OwnedByPlayer = true;
    }
    copy.color?.set?.(hairColor);
    if (copy.roughness !== undefined) copy.roughness = Math.max(copy.roughness, 0.78);
    return copy;
  });
  return Array.isArray(source) ? cloned : cloned[0];
}


/**
 * Libère uniquement les ressources possédées par une instance de joueur.
 * Les géométries du GLTF source sont partagées par le cache et ne doivent
 * jamais être détruites lors de la suppression d'un clone.
 */
export function disposePlayerVisualResources(model) {
  if (!model?.traverse || model.userData?.p27ResourcesDisposed) return;
  model.userData ||= {};
  model.userData.p27ResourcesDisposed = true;
  model.traverse((node) => {
    if (!node.isMesh) return;
    if (node.userData?.p27OwnsGeometry) node.geometry?.dispose?.();
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    materials.forEach((material) => {
      if (!material?.userData?.p27OwnedByPlayer) return;
      material.dispose?.();
      material.userData.p27OwnedByPlayer = false;
    });
  });
}


/**
 * Réglages de rendu prudents pour les appareils mobiles.
 * Le corps animé peut projeter une ombre, mais les meshes ne reçoivent pas
 * chacun les ombres de toute la scène. Les accessoires restent non-casters.
 */
export function configurePlayerMeshPerformance(model) {
  if (!model?.traverse) return;
  model.traverse((node) => {
    if (!node.isMesh) return;
    const isAccessory = /^custom_/i.test(node.name || '');
    node.castShadow = node.isSkinnedMesh === true && !isAccessory;
    node.receiveShadow = false;
    if (node.isSkinnedMesh) node.frustumCulled = false;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!material) continue;
      for (const key of ['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap','alphaMap','bumpMap']) {
        const texture = material[key];
        if (!texture?.isTexture) continue;
        texture.userData ||= {};
        if (texture.userData.p27SamplingConfigured) continue;
        texture.anisotropy = Math.max(texture.anisotropy || 1, 4);
        texture.generateMipmaps = true;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.needsUpdate = true;
        texture.userData.p27SamplingConfigured = true;
      }
    }
  });
}
