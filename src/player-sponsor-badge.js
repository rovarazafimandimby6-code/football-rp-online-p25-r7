import * as THREE from 'three';

const cleanSponsorName = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 48);

export function sponsorInitials(value) {
  const words = cleanSponsorName(value).split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  return (words.length > 1 ? words.slice(0, 2).map(word => Array.from(word)[0]) : Array.from(words[0]).slice(0, 3)).join('').toUpperCase();
}

export function createPlayerSponsorBadge(sponsor, accent = '#ffffff') {
  const name = cleanSponsorName(sponsor?.name);
  if (!name) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 192; canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(8, 17, 28, .92)';
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(5, 5, 182, 86, 16);
  else ctx.rect(5, 5, 182, 86);
  ctx.fill();
  ctx.strokeStyle = /^#[0-9a-f]{6}$/i.test(accent) ? accent : '#ffffff';
  ctx.lineWidth = 5; ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 43px Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(sponsorInitials(name), 96, 48, 164);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  material.userData.p27OwnedByPlayer = true;
  const geometry = new THREE.PlaneGeometry(0.115, 0.058);
  geometry.userData ||= {}; geometry.userData.p27OwnsGeometry = true;
  const badge = new THREE.Mesh(geometry, material);
  badge.name = 'p27-sponsor-badge';
  badge.userData.p27SponsorBadge = true;
  badge.userData.p27SponsorTexture = texture;
  return badge;
}

export function disposePlayerSponsorBadge(badge) {
  if (!badge?.userData?.p27SponsorBadge || badge.userData.p27SponsorDisposed) return;
  badge.userData.p27SponsorDisposed = true;
  badge.geometry?.dispose?.();
  const materials = Array.isArray(badge.material) ? badge.material : [badge.material];
  materials.forEach(material => {
    material?.map?.dispose?.();
    material?.dispose?.();
  });
}
