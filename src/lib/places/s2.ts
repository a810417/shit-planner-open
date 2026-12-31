/**
 * Google 地點代碼（0x…:0x…）的前半段是 S2 cell id，也就是地球表面上的一小格，
 * 可以直接換算成座標：不連網、不用金鑰。手機 App 分享的連結常常只有這個代碼、沒有座標。
 * 算法照 S2 Geometry 的公開定義（Hilbert 曲線 + 二次投影）。
 */

const POS_TO_IJ = [
  [0, 1, 3, 2],
  [0, 2, 3, 1],
  [3, 2, 0, 1],
  [3, 1, 0, 2],
];
const POS_TO_ORIENTATION = [1, 0, 0, 3];

const uv = (s: number) => (s >= 0.5 ? (4 * s * s - 1) / 3 : (1 - 4 * (1 - s) ** 2) / 3);

export function s2CellToLatLng(hex: string): { lat: number; lng: number } | null {
  if (!/^0x[0-9a-f]{1,16}$/i.test(hex)) return null;
  const id = BigInt(hex);
  const face = Number(id >> BigInt(61));
  if (id === BigInt(0) || face > 5) return null;

  let i = 0;
  let j = 0;
  let orientation = face & 1;
  for (let k = 0; k < 30; k++) {
    const pos = Number((id >> BigInt(59 - 2 * k)) & BigInt(3));
    const ij = POS_TO_IJ[orientation][pos];
    i = i * 2 + (ij >> 1);
    j = j * 2 + (ij & 1);
    orientation ^= POS_TO_ORIENTATION[pos];
  }
  const u = uv((i + 0.5) / 2 ** 30);
  const v = uv((j + 0.5) / 2 ** 30);
  const [x, y, z] = [
    [1, u, v],
    [-u, 1, v],
    [-u, -v, 1],
    [-1, -v, -u],
    [v, -1, -u],
    [v, u, -1],
  ][face];
  const deg = 180 / Math.PI;
  return { lat: Math.atan2(z, Math.hypot(x, y)) * deg, lng: Math.atan2(y, x) * deg };
}
