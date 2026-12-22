/** Names the group that holds a tile (kind sat or dem) or a village's buildings (kind b, x = village). */
export const packName = (kind: 'sat' | 'dem' | 'b', z: number, x: number) => (kind === 'b' ? `b-${x >> 3}` : z < 12 ? `${kind}-low` : z === 12 ? `${kind}-12-${x >> 2}` : `${kind}-13-${x}`);
