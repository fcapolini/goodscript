import { createNoise2D, createNoise3D, createNoise4D } from './simplex-noise';
function mulberry(a: number): () => number { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const n2 = createNoise2D(mulberry(1)), n3 = createNoise3D(mulberry(2)), n4 = createNoise4D(mulberry(3));
for (let i = 0; i < 5; i++) console.log(n2(i / 3, i / 7), n3(i / 3, i / 7, i / 5), n4(i / 3, i / 7, i / 5, i / 2));
