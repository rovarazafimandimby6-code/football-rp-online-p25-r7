const HAIR_COLOR_HEX = Object.freeze({
  dark: '#171311', black: '#090909', brown: '#4a2f1d', auburn: '#713b24', blond: '#c6a35b', gray: '#888b91'
});

export function setKitMaterials(model, team, isGK, appearance) {
  const palette = appearance?.kitColors;
  const primary = palette?.primary || (team === 'blue' ? '#2676f2' : '#e03d35');
  const secondary = palette?.secondary || (team === 'blue' ? '#123269' : '#1b1d24');
  const accent = palette?.accent || '#f4f7fb';
  model.traverse((object) => {
    if (!object.isMesh || !object.material) return;
    // Clone every material per mesh to isolate player instances and shared GLTF resources.
    const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material];
    const materials = sourceMaterials.map(material => material?.clone ? material.clone() : material);
    object.material = Array.isArray(object.material) ? materials : materials[0];
    for (const material of materials) {
      const name = (material?.name || '').toLowerCase();
      // Only explicitly named football garments may receive club colours.
      // Never tint generic body/superhero materials: their atlas includes skin.
      if (/shirt|jersey|cloth|uniform|kit/.test(name) && !/skin|hair|eye/.test(name)) {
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
    copy.color?.set?.(hairColor);
    if (copy.roughness !== undefined) copy.roughness = Math.max(copy.roughness, 0.78);
    return copy;
  });
  return Array.isArray(source) ? cloned : cloned[0];
}
